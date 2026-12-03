import {createAdvancedDiagnostics} from './advanced-diagnostics.js';
import {createVideoController} from './video-worker.js';
import {get,set,all,save,remove,putSession,getSavedVideoInfo,allSavedVideoInfo} from './db.js';
import {accepts,eventFrom,diagnosticFrom,originOf,autoDestination,MAX_EVENTS,MAX_IMAGES,MAX_IMAGE_BYTES} from './model.js';

const videoStatusLive=new Map();
const videoMessages={
 'not-started':'本次没有启动视频。',
 recording:'正在录制视频。',
 'pending-review':'视频待审核，可在有效期内打开预览。',
 'saved-local':'视频已保存到这条本地记录。',
 expired:'临时视频已过期；操作记录仍在。',
 'download-requested':'已发起本地视频下载；请查看浏览器下载记录。',
};
const notStartedVideo={
 permission:'未允许浏览器录屏权限，只录制了操作步骤。',
 disabled:'设置已关闭随操作录制视频。',
 restricted:'页面正在变化或有受保护的敏感区域，视频未启动。',
 unavailable:'浏览器未能启动视频，只录制了操作步骤。',
};
const discardedVideo={
 tabClosed:'录制标签页已关闭，视频已丢弃。',
 tab:'切换了浏览器标签页，视频已停止并丢弃。',
 focus:'离开了录制窗口，视频已停止并丢弃。',
 permission:'浏览器录屏权限已撤销，视频已丢弃。',
 closed:'视频预览窗口已关闭，临时副本已清除。',
 discarded:'已手动丢弃视频。',
 encoding:'浏览器编码失败，视频已丢弃。',
 stream:'浏览器停止了视频流，视频已丢弃。',
 connection:'录制连接中断，视频已丢弃。',
 empty:'视频未产生有效画面，未保留副本。',
 storage:'视频未能写入本地存储。请检查空间后重试；操作记录仍在。',
 replaced:'新的录制已替换上一条临时视频。',
 unfinished:'视频未能完成，操作记录仍在。',
};
function setVideoStatus(sessionId,phase,reason){
 if(!sessionId)return;
 const status={phase,message:phase==='discarded'?(Object.hasOwn(discardedVideo,reason)?discardedVideo[reason]:'视频已丢弃；操作记录仍在。'):phase==='not-started'&&Object.hasOwn(notStartedVideo,reason)?notStartedVideo[reason]:videoMessages[phase]};
 videoStatusLive.set(sessionId,status);
 serial(async()=>{
   const s=await get('sessions',sessionId);
   if(s)await putSession({...s,videoStatus:status});
   if(videoStatusLive.get(sessionId)===status)videoStatusLive.delete(sessionId);
 }).catch(console.warn);
}
const video=createVideoController(chrome,Date.now,setVideoStatus,getSavedVideoInfo);
let videoNotice=null;
const noteVideo=(s,message)=>{videoNotice={sessionId:s.id,message};};
const diagnosticModes=['off','errors','all'];
const diagnosticMode=s=>diagnosticModes.includes(s?.capturePrefs?.diagnosticMode)?s.capturePrefs.diagnosticMode:(s?.capturePrefs?.diagnostics?'all':'off');
const advancedAvailable=()=>chrome.runtime.getManifest?.()?.permissions?.includes('debugger')===true&&
 typeof chrome.debugger?.attach==='function'&&typeof chrome.debugger?.sendCommand==='function';
const normalizeConfig=c=>({
 followTabs:c?.followTabs!==false,
 advancedRows:Number.isInteger(c?.advancedRows)&&c.advancedRows>=200&&c.advancedRows<=2000?c.advancedRows:1000,
 gifSeconds:Number.isInteger(c?.gifSeconds)&&c.gifSeconds>=1&&c.gifSeconds<=60?c.gifSeconds:60,
 videoSeconds:Number.isInteger(c?.videoSeconds)&&c.videoSeconds>=15&&c.videoSeconds<=600?c.videoSeconds:300,
 diagnosticMode:diagnosticModes.includes(c?.diagnosticMode)?c.diagnosticMode:'off',
 videoWithActions:c?.videoWithActions!==false,
 debuggerDiagnostics:advancedAvailable()&&c?.debuggerDiagnostics!==false
});
async function captureConfig(){return normalizeConfig(await get('meta','captureConfig'));}
async function consoleMode(tabId,documentId,mode,inject=false,summaryOnly=false){
 if(mode==='off'&&inject)return;
 try{
  const target={tabId,documentIds:[documentId]};
  if(inject)await chrome.scripting.executeScript({target,world:'MAIN',files:['diagnostics-detail.js','console-diagnostics.js',...(summaryOnly?[]:['network-diagnostics.js'])]});
  await chrome.scripting.executeScript({target,world:'MAIN',func:(m,limited)=>{globalThis.__qaConsoleDiagnostics?.(m);globalThis.__qaNetworkDiagnostics?.(limited?'off':m);},args:[mode,summaryOnly]});
 }catch{} // Browser policy may prevent MAIN-world instrumentation; isolated diagnostics still work.
}
let queue=Promise.resolve();
function serial(fn){const p=queue.then(fn);queue=p.catch(()=>{});return p;}
const current = async()=>{const id=await get('meta','current');return id?get('sessions',id):null;};
const advanced=createAdvancedDiagnostics(chrome,{
 record:(run,event)=>serial(async()=>{
   const s=await current();
   if(s?.id!==run.id||s.status!=='recording'||s.origin!==run.origin||!advanced.matches(s.id)||s.capped)return;
   if(s.autoBound&&!await granted(s.origin))return;
   step(s,event.kind==='network'?{...event,sourcePage:run.origin,targetOrigin:run.origin}:event);await save(s);
   if(event.kind==='scriptError'||event.kind==='network'&&event.status>=500)scheduleCheckpoint(s,'error');
 }).catch(()=>{}),
 notice:(id,status)=>serial(async()=>{
   const s=await current();
   if(s?.id===id&&!advanced.isCapturing(id)){
     if(advanced.matches(id))await advanced.stop(undefined,s.tabId);
     s.diagnosticsStatus=status;await save(s);
   }
 }).catch(()=>{})
});
let captureEpoch=0,lastCapture=0,preview=null;
const PREVIEW_TTL=120000;
const revisions=new Map();
let checkpoint=null, checkpointTimer=null, checkpointExpiry=null, checkpointAt=0;
const checkpointTTL=60000;
function clearCheckpoint(){checkpoint=null;clearTimeout(checkpointExpiry);checkpointExpiry=null;}
function currentCheckpoint(s){
 if(checkpoint?.session!==s?.id||!checkpoint||Date.now()-checkpoint.at>=checkpointTTL)return null;
 return checkpoint;
}
async function checkpointSafe(s){
 try{
  const [r]=await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[s.documentId]},func:(o)=>{
    return location.origin===o&&document.visibilityState==='visible'&&!document.querySelector(
      'input[type=password],input[autocomplete=one-time-code],[data-qa-private]');
  },args:[s.origin]});
  return r?.result===true&&r.documentId===s.documentId;
 }catch{return false;}
}
function scheduleCheckpoint(s,trigger){
 if(!s.capturePrefs?.checkpoints||s.status!=='recording'||!s.documentId||!s.token||
   s.origin!==(s.initialOrigin||s.origin)||currentCheckpoint(s)||checkpointTimer)return;
 const epoch=captureEpoch,rev=revision(s.tabId),stepIndex=s.events.length;
 checkpointTimer=setTimeout(()=>{
  checkpointTimer=null;
  serial(async()=>{
   const next=await current();
   if(next?.id!==s.id||next.status!=='recording'||next.token!==s.token||
     next.documentId!==s.documentId||rev!==revision(s.tabId)||epoch!==captureEpoch||
     currentCheckpoint(next)||preview||Date.now()-checkpointAt<2500||!await checkpointSafe(next))return;
   checkpointAt=Date.now();
   try{
    const shot=await capture(next);
    if(epoch!==captureEpoch||rev!==revision(s.tabId)||!await checkpointSafe(next)||
      epoch!==captureEpoch||rev!==revision(s.tabId))return;
    checkpoint={...shot,trigger,step:stepIndex};
    const p=checkpoint;
    checkpointExpiry=setTimeout(()=>{if(checkpoint===p)clearCheckpoint();},checkpointTTL);
   }catch{}
  }).catch(()=>{});
 },trigger==='error'?150:450);
}
function clearPreview(expected=preview,close=true){
 if(!expected||preview!==expected)return;
 preview=null;
 clearTimeout(expected.timer);
 if(close&&Number.isInteger(expected.windowId))
   void chrome.windows.remove(expected.windowId).catch(()=>{});
}
function previewFor(m,sender){
 const p=preview;
 if(p&&Date.now()-p.at>=PREVIEW_TTL){clearPreview(p);return null;}
 return p&&m.id===p.id&&sender.frameId===0&&sender.tab?.windowId===p.windowId
   &&sender.url===chrome.runtime.getURL('preview.html')+'#'+p.id?p:null;
}
const revision=id=>revisions.get(id)||0;
async function granted(origin){
 const d=autoDestination(origin);
 return !!d&&(await chrome.permissions.contains({origins:[d.pattern]}));
}
// Only browser-reported opener relationships qualify. Keep document capabilities
// in worker memory so a restarted worker fails closed.
const children=new Map();
let portalClick=null;
function followOrigin(raw){
 try{
   const u=new URL(raw), path=decodeURIComponent(u.pathname);
   if(u.username||u.password||u.hash||u.search||/auth|login|logout|sign[-_]?in|sso|oauth|saml|token|session|cookie|secret|password|credential|apikey|identity|keystone|keycloak/i.test(path))return null;
   return originOf(raw);
 }catch{return null;}
}
const pendingChildren=new Map();
const trustList=async()=>await get('meta','trustedServices')||[];
const badge=(id,text)=>chrome.action?.setBadgeText({tabId:id,text})?.catch(()=>{});
function dropCandidate(id){
 const p=pendingChildren.get(id);if(!p)return;
 clearTimeout(p.timer);pendingChildren.delete(id);badge(id,'');
}
function offerChild(id,entry){
 if(pendingChildren.size>=16)return;
 const candidate={entry,rev:revision(id),expires:Date.now()+120000};
 candidate.timer=setTimeout(()=>dropCandidate(id),120000);
 pendingChildren.set(id,candidate);badge(id,'?');
}
async function childAllowed(s,origin,entry){
 if(!origin)return false;
 if(entry?.once)return entry.origin===origin&&entry.onceRev===revision(entry.tabId);
 const trusted=await trustList();
 if((await get('meta','removedServiceOrigins')||[]).includes(origin))return false;
 return (trusted.includes(origin)||origin===s.origin||origin===s.autoOrigin&&origin===await get('meta','autoOrigin'))&&await granted(origin);
}
async function bindChild(id,entry){
 const s=await current();
 if(!s||s.id!==entry.session||s.status!=='recording'||!s.token||children.get(id)!==entry)return;
 const rev=revision(id),tab=await chrome.tabs.get(id);
 if(tab.pendingUrl||tab.status!=='complete')return;
 const origin=followOrigin(tab.url);
 if(entry.origin&&origin!==entry.origin||!await childAllowed(s,origin,entry)){
   children.delete(id);
   if(!entry.origin&&(!tab.url||origin)){
     offerChild(id,entry);s.followNotice='请在新服务标签点击带 ? 的录制器图标，确认站点后继续。';await save(s);return;
   }
   if(!tab.url){
     const rootGranted=await granted(s.origin);
     s.followNotice=rootGranted?'Chrome 未提供子标签地址，无法验证服务站点。':'Chrome 未提供子标签地址，且原站点没有持续主机授权。请在录制器设置中授权需要续录的测试站点。';
   }else if(!origin)s.followNotice='子标签地址属于排除范围，未续录。';
   else if(entry.origin&&origin!==entry.origin)s.followNotice='子标签已更换站点，已停止续录。';
   else if(origin!==s.origin&&origin!==s.autoOrigin)s.followNotice='服务站点未配置。请在录制器设置中确认目标站点。';
   else s.followNotice='目标站点没有有效的续录授权，请在录制器设置中确认。';
   await save(s);return;
 }
 const [ready]=await chrome.scripting.executeScript({target:{tabId:id},func:()=>!document.querySelector('input[type=password],input[autocomplete=one-time-code]')});
 if(!ready?.result||!ready.documentId||rev!==revision(id))return;
 if(entry.document===ready.documentId&&entry.token)return;
 const target={tabId:id,documentIds:[ready.documentId]},token=crypto.randomUUID();
 await chrome.scripting.executeScript({target,files:['collector.js']});
 const [bound]=await chrome.scripting.executeScript({target,func:(t)=>{globalThis.__qaCollector(t,false);return true;},args:[token]});
 if(!bound?.result||rev!==revision(id)||children.get(id)!==entry)return;
 Object.assign(entry,{origin,document:ready.documentId,token,page:(entry.page||0)+1});
 step(s,{kind:'navigate',tabNumber:entry.number,pageNumber:entry.page});
 s.followNotice='服务标签仅记录操作，视频与高级诊断仅覆盖原标签。';await save(s);
}
chrome.tabs.onCreated?.addListener(tab=>{
 if(!Number.isInteger(tab.openerTabId))return;
 const created=Date.now();
 // The click message and the browser creation event use separate queues.
 setTimeout(()=>serial(async()=>{
   const s=await current(),click=portalClick;
   if(!s?.followTabs||s.status!=='recording'||!s.token||click?.tabId!==tab.openerTabId||s.windowId!==tab.windowId||
      click?.session!==s.id||click.document!==(s.tabId===tab.openerTabId?s.documentId:children.get(tab.openerTabId)?.document)||Math.abs(created-click.at)>1000||Date.now()-click.at>2000)return;
   portalClick=null;
   if(children.size>=16)return;
   const entry={session:s.id,origin:null,number:(s.lastTabNumber||1)+1};
   s.lastTabNumber=entry.number;children.set(tab.id,entry);await save(s);await bindChild(tab.id,entry);
 }).catch(()=>children.delete(tab.id)),100);
});
function step(s,event){if(s.followTabs&&!event.tabNumber)event={...event,tabNumber:1};if(s.events.length<MAX_EVENTS)s.events.push({at:Date.now(),...event});else s.capped=true;}
function protectedRoute(raw){
 try{return /(?:^|[\/_.-])(?:login|logout|sign[-_]?in|sso|oauth2?|saml|oidc|auth|password|mfa)(?:$|[\/_.-])/i.test(decodeURIComponent(new URL(raw).pathname));}catch{return true;}
}
async function inspectPage(tab){
 if(!tab||tab.pendingUrl||tab.status==='loading'||!originOf(tab.url)||protectedRoute(tab.url))return null;
 try{
   const [page]=await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},func:origin=>location.origin===origin&&!document.querySelector('input[type=password],input[autocomplete=one-time-code],input[autocomplete=current-password],input[autocomplete=new-password],[data-qa-private]'),args:[originOf(tab.url)]});
   return page?.result&&page.documentId||null;
 }catch{return null;}
}
async function actionDocument(tab){
 if(!originOf(tab?.url)||tab.pendingUrl||tab.status==='loading')return null;
 try{
   const [frame]=await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},func:origin=>location.origin===origin,args:[originOf(tab.url)]});
   return frame?.result&&frame.documentId||null;
 }catch{return null;}
}
async function bind(s, previous=s, expected=revision(s.tabId),confirmedDocument=null){
  const valid = t => t && !t.pendingUrl && t.status!=='loading' && originOf(t.url)===s.origin && revision(s.tabId)===expected;
  try{
    if(!valid(await chrome.tabs.get(s.tabId))||(s.autoBound&&!await granted(s.origin)))throw new Error('页面正在变化');
    const tab=await chrome.tabs.get(s.tabId);
    const doc=await actionDocument(tab);
    if(!doc||confirmedDocument&&doc!==confirmedDocument)throw new Error('页面不适合录制');
    s.summaryOnly=doc!==await inspectPage(tab);
    if(s.summaryOnly&&advanced.owns(s.tabId))await advanced.stop('当前页面仅使用脱敏摘要。',s.tabId);
    const [injected]=await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[doc]},files:diagnosticMode(s)!=='off'?['collector.js','diagnostics-detail.js','diagnostics.js']:['collector.js']});
    if(!injected?.documentId||!valid(await chrome.tabs.get(s.tabId)))throw new Error('页面正在变化');
    const [{result}] = await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[injected.documentId]}, func:(origin,token,visible,diagnostics,summaryOnly)=>{
      if(location.origin!==origin || !globalThis.__qaCollector)return false;
      globalThis.__qaCollector(token,visible);globalThis.__qaDiagnostics?.(token,diagnostics,summaryOnly);return true;
    },args:[s.origin,s.token,await get('meta','floating')!==false,diagnosticMode(s),s.summaryOnly===true]});
    if(!result||!valid(await chrome.tabs.get(s.tabId))||(s.autoBound&&!await granted(s.origin)))throw new Error('页面正在变化');
    s.documentId=injected.documentId;
    if(diagnosticMode(s)!=='off')await consoleMode(s.tabId,s.documentId,diagnosticMode(s),true,s.summaryOnly);
    if(!valid(await chrome.tabs.get(s.tabId)))throw new Error('页面正在变化');
    if(previous.origin!==s.origin)step(s,{kind:s.autoBound?'autoOriginChange':'originChange',origin:s.origin});
    s.pageNumber=(s.pageNumber||0)+1;
    step(s,{kind:'navigate',pageNumber:s.pageNumber}); await save(s);
    if(previous.documentId&&previous.documentId!==s.documentId&&previous.origin===s.origin)scheduleCheckpoint(s,'navigation');
  }catch{
    await setFloating(s,s.token,false);
    await save({...previous,status:'paused',reason:'页面尚未加载完成或无法访问，请在目标页重新打开扩展后继续',token:null});
    throw new Error('未能继续录制。请等页面加载完成，再从目标页打开扩展。');
  }
}
function publicVideoStatus(s){
 const value=videoStatusLive.get(s.id)||s.videoStatus;
 if(value?.phase==='recording'&&video.state()?.sessionId!==s.id)return {phase:'discarded',message:discardedVideo.connection};
 if(value?.phase==='pending-review')return {phase:'expired',message:videoMessages.expired};
 return value;
}
const publicSession=(s,info=null)=>s?{...Object.fromEntries(Object.entries(s).filter(([k])=>!['token','tabId','windowId','documentId'].includes(k))),videoStatus:info&& !['recording','download-requested'].includes(publicVideoStatus(s)?.phase)?{phase:'saved-local',message:videoMessages['saved-local']}:publicVideoStatus(s),videoAvailable:!!info,...(s.diagnosticsStatus?.phase==='active'&&!advanced.matches(s.id)&&{
 diagnosticsStatus:{phase:'fallback',message:'高级诊断未连接；请在新录制中重新启用。'}}),...(currentCheckpoint(s)&&{pendingCheckpoint:true}),...(videoNotice?.sessionId===s.id&&{videoNotice:videoNotice.message})}:null;
async function publicSessionWithVideo(s){return s?publicSession(s,await getSavedVideoInfo(s.id)):null;}
async function active(s){
  const [tab]=await chrome.tabs.query({active:true,windowId:s.windowId});
  const win=await chrome.windows.get(s.windowId);
  return win.focused && tab?.id===s.tabId && !tab.pendingUrl && originOf(tab.url)===s.origin;
}
async function setFloating(s,token,visible){
 if(!s?.tabId||!token)return;
 try{await chrome.scripting.executeScript({target:{tabId:s.tabId},func:(t,v)=>globalThis.__qaVisibility?.(t,v),args:[token,visible]});}catch{}
}
async function changeState(s,action){
 await set('meta','resumeConfirmation',null);
 if(action!=='resume'){
   for(const [id,c] of children){if(c.document&&c.token)try{await chrome.scripting.executeScript({target:{tabId:id,documentIds:[c.document]},func:t=>globalThis.__qaChangeState?.(t,null,false,'stopped'),args:[c.token]});}catch{}}
   for(const id of pendingChildren.keys())dropCandidate(id);children.clear();portalClick=null;
 }
 const old=s.token;
 if(action!=='resume'&&advanced.owns(s.tabId)){
   await advanced.stop(undefined,s.tabId);
   s.diagnosticsStatus=action==='stop'?{phase:'complete',message:'本次高级诊断已完成。'}:
     {phase:'fallback',message:'高级诊断已断开；继续操作会使用普通记录，可在新录制中重新启用。'};
 }
 s.status={pause:'paused',resume:'recording',stop:'stopped'}[action];
 if(action==='stop')s.token=null;
 if(action==='resume')s.token=crypto.randomUUID();
 s.reason=null;delete s.waitingForAutoSite;clearPreview();
 try{await save(s);}catch(e){if(action!=='resume')invalidateVideoIf(v=>v.tabId===s.tabId);throw e;}
 if(action!=='resume'){
   const v=video.state();
   try {
     if(v?.tabId===s.tabId&&v.windowId===s.windowId)await video.stop(v);
   }catch{
     noteVideo(s,(await getSavedVideoInfo(s.id))?'视频已保留，可在本地记录中打开。':'操作记录已保留，视频未能完成。');
   }
 }
 if(!old||!s.documentId)return;
 try{
   await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[s.documentId]},
     func:(prior,next,visible,mode,diagnostics,summaryOnly)=>{globalThis.__qaChangeState?.(prior,next,visible,mode);globalThis.__qaDiagnostics?.(next,mode==='recording'?diagnostics:'off',summaryOnly);},
     args:[old,s.token,await get('meta','floating')!==false,s.status,diagnosticMode(s),s.summaryOnly===true]});
   if(diagnosticMode(s)!=='off')await consoleMode(s.tabId,s.documentId,s.status==='recording'?diagnosticMode(s):'off');
 }catch{}
}
async function capture(s){
 if(s?.status!=='recording'||s.images.length>=MAX_IMAGES)throw new Error('未在录制，或已达到截图上限');
 const epoch=captureEpoch;
 if(!await active(s))throw new Error('请返回录制的标签页再截图');
 if(s.summaryOnly||!await checkpointSafe(s))throw new Error('当前页面不允许截图');
 if(Date.now()-lastCapture<650)throw new Error('请稍后再截图');
 lastCapture=Date.now();let url;
 try{url=await chrome.tabs.captureVisibleTab(s.windowId,{format:'png'});}
 catch(e){
   if(/activeTab|all_urls|permission|权限/i.test(e.message||''))throw new Error('截图需要临时权限：请在录制页点一次工具栏扩展图标，再截图。');
   throw new Error('浏览器未能截图，请确认页面已加载且当前标签页可见。');
 }
 if(!await active(s)||!await checkpointSafe(s)||epoch!==captureEpoch)throw new Error('截图时标签或页面变化，截图已丢弃');
 if(url.length>MAX_IMAGE_BYTES*4/3)throw new Error('截图过大，请减小窗口后重试');
 return {id:crypto.randomUUID(),session:s.id,url,at:Date.now(),step:s.events.length};
}
async function openPreview(s){
 const expected=revision(s?.tabId),epoch=captureEpoch;
 const p=await capture(s);
 if(epoch!==captureEpoch)throw new Error('截图时标签或页面变化，截图已丢弃');
 await showPreview(s,p,expected);
}
async function showPreview(s,p,expected=revision(s.tabId)){
 try{
   const win=await chrome.windows.create({url:chrome.runtime.getURL('preview.html')+'#'+p.id,
     type:'popup',focused:false,width:860,height:680});
   if(!Number.isInteger(win?.id))throw new Error('Missing preview window ID');
   p.windowId=win.id;
 }catch{
   throw new Error('无法打开截图确认窗口，请重新截图。');
 }
 if(revision(s.tabId)!==expected){
   void chrome.windows.remove(p.windowId).catch(()=>{});
   throw new Error('打开确认窗口时录制页面变化，截图已丢弃');
 }
 // Do not invalidate the preceding preview unless the replacement window actually opened.
 clearPreview();preview=p;
 p.timer=setTimeout(()=>{clearPreview(p);},Math.max(0,PREVIEW_TTL-(Date.now()-p.at)));
 // Mark this exact owned window before it can take focus. Other windows
 // continue to trigger the normal video interruption check.
 try{await chrome.windows.update?.(p.windowId,{focused:true});}catch{}
}
function videoState(){
 const v=video.state();
 return {phase:v?.status==='recording'?'recording':v||video.previewPending()?'pending':'idle',reviewAvailable:video.previewPending(),...(v&&{seconds:v.seconds})};
}
let videoFocusRevision=0;
function invalidateVideoIf(fn,reason){
 const v=video.state();if(v&&fn(v))void video.invalidate(reason);
}
async function startVideoFor(s,t,config){
 if(!chrome.tabCapture||!chrome.offscreen)throw new Error('请允许此功能使用标签页录屏权限');
 const focusRev=videoFocusRevision,rev=revision(s.tabId);
 if(s.summaryOnly||!await checkpointSafe(s)||focusRev!==videoFocusRevision||rev!==revision(s.tabId))
   throw new Error('页面正在变化或含密码等敏感区域，无法启动视频');
 await video.start({tabId:t.id,windowId:t.windowId,seconds:config.videoSeconds,origin:s.origin,sessionId:s.id});
}
async function command(m,sender){
 if(['videoState','videoStart','videoStop','videoReview'].includes(m.type)){
   if(m.type==='videoReview'&&sender.id===chrome.runtime.id&&sender.url===chrome.runtime.getURL('history.html')&&sender.tab&&sender.frameId===0){
     if(typeof m.sessionId!=='string'||!await getSavedVideoInfo(m.sessionId))throw new Error('此记录没有已保存的本地视频');
     await video.openReview(m.sessionId);return {phase:'saved-local',reviewAvailable:true};
   }
   if(sender.url!==chrome.runtime.getURL('popup.html')||sender.tab)throw new Error('请从扩展工具栏操作视频');
   if(m.type==='videoState')return videoState();
   if(m.type==='videoReview'){const s=await current();await video.openReview(s?.id);return videoState();}
   if(m.type==='videoStop'){
     const v=video.state();
     if(!v)throw new Error('当前没有正在录制的视频');
     await video.stop(v);return videoState();
   }
   const s=await current();
   const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
   if(s?.status!=='recording'||t?.id!==s.tabId||t.windowId!==s.windowId||originOf(t?.url)!==s.origin)
     throw new Error('请在当前录制的测试标签页启动视频');
   await startVideoFor(s,t,await captureConfig());
   return videoState();
 }
 const s=await current();
 if(m.type==='diagnostic'){
   if(diagnosticMode(s)==='off'||sender.frameId!==0||sender.documentId!==s.documentId||!accepts(s,sender.tab?.id,sender.url,m.token))return null;
   if(s.autoBound&&!await granted(s.origin))return null;
   const e=diagnosticFrom(m,{summaryOnly:s.summaryOnly===true});
   if(!e||s.capped)return null;
   if(advanced.isCapturing(s.id)&&(e.kind==='console'||e.kind==='scriptError'||e.kind==='network'&&e.party==='first'))return null;
   if(diagnosticMode(s)==='errors'&&(e.kind==='console'&&!['warn','error'].includes(e.level)||e.kind==='network'&&!(e.status>=400)))return null;
   if(e.kind==='network'){
     // The source comes from Chrome's validated sender, not the page's diagnostic message.
     e.sourcePage=s.origin;
     if(!s.summaryOnly&&!protectedRoute(sender.url)){
       const route=globalThis.__qaDiagnosticDetail.fromURL(new URL(sender.url)).route;
       if(route.split('/').some(segment=>segment&&segment!==':redacted'))e.sourcePage+=route;
     }
     if(e.party==='first')e.targetOrigin=s.origin;
   }
   step(s,e);await save(s);
   if(['scriptError','promiseError'].includes(e.kind)||e.kind==='network'&&e.status>=500)scheduleCheckpoint(s,'error');
   return null;
 }
 if(m.type==='event'){
   const child=children.get(sender.tab?.id);
   if(child){
     if(s?.status!=='recording'||!s.token||s.id!==child.session||sender.frameId!==0||!child.token||child.token!==m.token||
        sender.documentId!==child.document||followOrigin(sender.url)!==child.origin||!await childAllowed(s,child.origin,child))return null;
     const tab=await chrome.tabs.get(sender.tab.id);
     if(tab.pendingUrl||tab.status!=='complete'||followOrigin(tab.url)!==child.origin)return null;
     if(m.kind==='click')portalClick=['a','button'].includes(m.tag)?{at:Date.now(),session:s.id,tabId:tab.id,document:child.document}:null;
     const e=eventFrom(m);if(e&&!s.capped){step(s,{...e,tabNumber:child.number,pageNumber:child.page});await save(s);}return null;
   }
   if(sender.frameId!==0||sender.documentId!==s?.documentId||!accepts(s,sender.tab?.id,sender.url,m.token))return null;
   if(s.autoBound&&!await granted(s.origin))return null;
   if(m.kind==='click'&&s.followTabs&&followOrigin(sender.url)){
     portalClick=['a','button'].includes(m.tag)?{at:Date.now(),session:s.id,tabId:s.tabId,document:s.documentId}:null;
   }
   const e=eventFrom(m); if(e&&!s.capped){step(s,{...e,pageNumber:s.pageNumber||1});await save(s);if(e.kind==='spa')scheduleCheckpoint(s,'navigation');} return null;
 }
 if(m.type==='floatControl'){
   if(sender.frameId!==0||!s?.documentId||sender.documentId!==s.documentId||sender.tab?.id!==s.tabId||
      !s.token||m.token!==s.token||originOf(sender.url)!==s.origin)throw new Error('录制状态已变化，请打开扩展');
   const t=await chrome.tabs.get(s.tabId);
   if(!t.active||t.pendingUrl||t.status==='loading'||originOf(t.url)!==s.origin||!await active(s)||
      (s.autoBound&&!await granted(s.origin)))throw new Error('页面已变化，请打开扩展继续');
   if(!((m.action==='stop'&&['recording','paused'].includes(s.status))||(m.action==='pause'&&s.status==='recording')||
      (m.action==='resume'&&s.status==='paused')))throw new Error('当前不能执行此操作');
   await changeState(s,m.action);
   return {status:s.status};
 }
 if(m.type==='floatCapture'){
   if(sender.frameId!==0||!accepts(s,sender.tab?.id,sender.url,m.token))throw new Error('录制状态已变更');
   if(s.autoBound&&!await granted(s.origin))throw new Error('自动续录站点权限已撤销');
   await openPreview(s);
   return null;
 }
 const source=sender.url?.split('#')[0];
 const isPreview=source===chrome.runtime.getURL('preview.html');
 if(!isPreview&&!['popup.html','history.html'].some(p=>source===chrome.runtime.getURL(p)))throw new Error('请求来源不允许');
 if(isPreview&&!['preview','previewStatus','keep','discard'].includes(m.type))throw new Error('预览页操作不允许');
 if(m.type==='preview'||m.type==='previewStatus'){
   const p=isPreview&&previewFor(m,sender);
   if(!p)throw new Error('截图已过期，请重新截图');
   return m.type==='preview'?{id:p.id,url:p.url,trigger:p.trigger}:null;
 }
 if(['serviceOffer','serviceTrust','serviceSkip','serviceList','serviceRemove'].includes(m.type)){
   if(source!==chrome.runtime.getURL('popup.html')||sender.tab||sender.id!==chrome.runtime.id||(sender.frameId!=null&&sender.frameId!==0))throw new Error('请从工具栏确认服务站点');
   const list=await trustList();
   if(m.type==='serviceList')return list;
   if(m.type==='serviceRemove'){
     if(!list.includes(m.origin))return list;
     const keep=list.filter(x=>x!==m.origin);
     await set('meta','removedServiceOrigins',[...new Set([...(await get('meta','removedServiceOrigins')||[]),m.origin])]);
     await set('meta','trustedServices',keep);
     for(const [id,entry] of children)if(entry.origin===m.origin)children.delete(id);
     const dest=autoDestination(m.origin),legacy=autoDestination(await get('meta','autoOrigin'));
     if(dest&&legacy?.pattern!==dest.pattern&&!keep.some(x=>autoDestination(x)?.pattern===dest.pattern))await chrome.permissions.remove({origins:[dest.pattern]});
     return keep;
   }
   const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
   const id=tab?.id,p=pendingChildren.get(id),origin=followOrigin(tab?.url);
   if(!p||s?.id!==p.entry.session||s.status!=='recording'||!s.token||tab.windowId!==s.windowId||
      p.rev!==revision(id)||Date.now()>=p.expires||!origin||tab.pendingUrl||tab.status!=='complete')return null;
   if(m.type==='serviceOffer'){
     p.nonce=crypto.randomUUID();p.origin=origin;return {id:p.nonce,origin};
   }
   if(!p.nonce||m.id!==p.nonce||p.origin!==origin)throw new Error('服务页面已变化，请重新打开扩展');
   dropCandidate(id);
   if(m.type==='serviceSkip')return true;
   if(m.remember===true&&!await granted(origin))throw new Error('站点权限尚未授予');
   const entry=Object.assign(p.entry,{origin,tabId:id,once:true,onceRev:p.rev});
   children.set(id,entry);
   try{
     await bindChild(id,entry);
     if(!entry.token||revision(id)!==p.rev)throw new Error('页面变化或受保护，未续录');
     if(m.remember===true){
       if(!list.includes(origin))await set('meta','trustedServices',[...list,origin]);
       await set('meta','removedServiceOrigins',(await get('meta','removedServiceOrigins')||[]).filter(x=>x!==origin));
       entry.once=false;
     }
     return true;
   }catch(e){children.delete(id);throw e;}
 }
 if(m.type==='settings')return {siteConfigEditable:!s||s.status==='stopped',floating:await get('meta','floating')!==false,autoOrigin:await get('meta','autoOrigin')||'',...await captureConfig()};
 if(m.type==='saveCaptureConfig'){
   if(source!==chrome.runtime.getURL('popup.html'))throw new Error('请从扩展设置修改采集偏好');
   const previous=await get('meta','captureConfig');
   const preference=m.debuggerDiagnostics===undefined?previous?.debuggerDiagnostics:m.debuggerDiagnostics;
   const c=normalizeConfig({...m,advancedRows:m.advancedRows??previous?.advancedRows,followTabs:m.followTabs??previous?.followTabs,gifSeconds:m.gifSeconds??previous?.gifSeconds,debuggerDiagnostics:preference});
   if((m.advancedRows!==undefined&&m.advancedRows!==c.advancedRows)||(m.gifSeconds!==undefined&&m.gifSeconds!==c.gifSeconds)||c.videoSeconds!==m.videoSeconds||c.diagnosticMode!==m.diagnosticMode||
      (m.videoWithActions!==undefined&&typeof m.videoWithActions!=='boolean')||
      (m.debuggerDiagnostics!==undefined&&typeof m.debuggerDiagnostics!=='boolean'))throw new Error('采集设置无效');
   // Keep capability separate from the stored preference, including across build variants.
   const {debuggerDiagnostics:effective,...core}=c;
   await set('meta','captureConfig',{...core,...(typeof preference==='boolean'&&{debuggerDiagnostics:preference})});
   return {...core,debuggerDiagnostics:effective};
 }
 if(m.type==='autoSite'){
   if(source!==chrome.runtime.getURL('popup.html'))throw new Error('请从工具栏配置');
   if(s&&s.status!=='stopped')throw new Error('请先结束当前录制');
   const saved=await get('meta','autoOrigin');
   if(m.origin===''){
     const previous=autoDestination(saved);
     if(previous&&await granted(previous.origin)){
       const removed=await chrome.permissions.remove({origins:[previous.pattern]});
       if(!removed&&await granted(previous.origin))throw new Error('无法移除浏览器站点权限，请重试');
     }
     await set('meta','autoOrigin','');return '';
   }
   const dest=autoDestination(m.origin);
   if(saved&&saved!==dest?.origin)throw new Error('请先移除现有站点授权');
   if(!dest||!await granted(dest.origin))throw new Error('站点权限尚未授予');
   await set('meta','autoOrigin',dest.origin);
   return dest.origin;
 }
 if(m.type==='floating'){
   if(source!==chrome.runtime.getURL('popup.html')||typeof m.enabled!=='boolean')throw new Error('无效设置');
   await set('meta','floating',m.enabled);
   if(['recording','paused'].includes(s?.status))await setFloating(s,s.token,m.enabled);
   return {floating:m.enabled};
 }
 if(m.type==='state') return publicSessionWithVideo(s);
 if(m.type==='reviewCheckpoint'){
   if(source!==chrome.runtime.getURL('popup.html'))throw new Error('请从工具栏审核自动截图');
   const p=currentCheckpoint(s);
   if(!p)throw new Error('自动截图已过期或当前没有待审核画面');
   await showPreview(s,p);
   if(checkpoint===p)clearCheckpoint();
   return publicSession(s);
 }
 if(m.type==='stop'||m.type==='pause'){
   if(s&&s.status!=='stopped')await changeState(s,m.type);
   return publicSessionWithVideo(s);
 }
 if(m.type==='resumeOffer'||m.type==='resume'){
   if(source!==chrome.runtime.getURL('popup.html'))throw new Error('请从工具栏打开录制器');
   const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
   const origin=originOf(t?.url);
   const sameTab=s?.status==='paused'&&t?.id===s.tabId;
   const doc=sameTab&&origin?await actionDocument(t):null;
   const usable=!!doc;
   if(m.type==='resumeOffer'){
     if(!usable)return {origin:null,hint:sameTab?'请完成登录，等目标页加载完毕，再在该页点击工具栏图标。':'请返回原录制标签，或在带问号的服务标签打开扩展。'};
     const prior=await get('meta','resumeConfirmation');
     if(prior?.session===s.id&&prior.documentId===doc&&prior.origin===origin&&prior.expires>Date.now())return {id:prior.id,origin};
     const offer={id:crypto.randomUUID(),session:s.id,tabId:t.id,origin,documentId:doc,expires:Date.now()+120000};
     await set('meta','resumeConfirmation',offer);return {id:offer.id,origin};
   }
   const offer=await get('meta','resumeConfirmation');
   if(!usable||!offer||offer.session!==s.id||offer.tabId!==t.id||m.id!==offer.id||origin!==offer.origin||offer.documentId!==doc||Date.now()>offer.expires)
     throw new Error('页面已变化，请核对当前站点后再次确认');
   await set('meta','resumeConfirmation',null);
   const next={...s,events:[...s.events],origin,initialOrigin:s.initialOrigin||s.origin,windowId:t.windowId,
     token:crypto.randomUUID(),status:'recording',reason:null,autoBound:false};
   delete next.waitingForAutoSite;
   clearPreview();
   await bind(next,s,revision(t.id),doc);
   return publicSession(next);
 }
 if(m.type==='start'){
   const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
   if(!originOf(t?.url)||t.pendingUrl||t.status==='loading')throw new Error('请在已加载的 HTTP(S) 测试页面中操作');
   if(s&&s.status!=='stopped')throw new Error('请先结束已有录制');
   const autoOrigin=await get('meta','autoOrigin'), config=await captureConfig();
   clearCheckpoint();videoNotice=null;
   const attachAdvanced=config.debuggerDiagnostics&&m.debuggerDiagnostics===true&&sender.id===chrome.runtime.id&&!sender.tab&&sender.url===chrome.runtime.getURL('popup.html');
   for(const id of pendingChildren.keys())dropCandidate(id);children.clear();portalClick=null;
   const next={followTabs:config.followTabs,capturePrefs:{diagnosticMode:attachAdvanced?'all':config.diagnosticMode,checkpoints:m.checkpoints===true,...(attachAdvanced&&{debuggerDiagnostics:true,advancedRows:config.advancedRows})},id:crypto.randomUUID(),created:Date.now(),tabId:t.id,windowId:t.windowId,origin:originOf(t.url),events:[],images:[],videoStatus:{phase:'not-started',message:!config.videoWithActions?notStartedVideo.disabled:m.videoRequested===true&&m.video!==true?notStartedVideo.permission:videoMessages['not-started']},autoOrigin:autoOrigin&&await granted(autoOrigin)?autoOrigin:null,
     token:crypto.randomUUID(),status:'recording',reason:null};
   const startRev=revision(t.id);
   await bind(next);
   if(m.video===true&&config.videoWithActions){
     try{await startVideoFor(next,t,config);}
     catch(e){
       const known=['请允许此功能使用标签页录屏权限','页面正在变化或含密码等敏感区域，无法启动视频'];
       noteVideo(next,'操作已开始录制；视频未启动。'+(known.includes(e?.message)?e.message:'浏览器未能开启标签页视频，可先继续记录操作。'+(e?.videoDiagnostic?' ['+e.videoDiagnostic+']':'')));
       if(!videoStatusLive.has(next.id)||videoStatusLive.get(next.id).phase==='not-started')setVideoStatus(next.id,'not-started',e?.message===known[0]?'permission':e?.message===known[1]?'restricted':'unavailable');
     }
   }
   if(attachAdvanced&&next.summaryOnly){next.diagnosticsStatus={phase:'fallback',message:'当前页面仅采集脱敏摘要，未连接高级诊断。'};await save(next);}
   if(attachAdvanced&&!next.summaryOnly){
     const [selected]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
     const focus=videoFocusRevision;
     next.diagnosticsStatus=await advanced.start(next,()=>selected?.id===t.id&&selected.windowId===t.windowId&&
       !selected.pendingUrl&&originOf(selected.url)===next.origin&&revision(t.id)===startRev&&videoFocusRevision===focus);
     await save(next);
   }
   return publicSession(next);
 }
 if(m.type==='capture'){
   if(source!==chrome.runtime.getURL('popup.html'))throw new Error('请从工具栏截图');
   if(s?.autoBound&&!await granted(s.origin))throw new Error('自动续录站点权限已撤销');
   await openPreview(s);return publicSession(s);
 }
 if(m.type==='keep'){
   const p=isPreview&&previewFor(m,sender);
   if(!s||!p||p.session!==s.id||(!p.trigger&&s.status!=='recording')||s.images.length>=MAX_IMAGES)throw new Error('截图预览已过期，请重新截图');
   const raw=atob(p.url.split(',')[1]);const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
   s.images.push({id:p.id,at:p.at,step:p.step,...(p.trigger&&{trigger:p.trigger})});await save(s,new Blob([bytes],{type:'image/png'}));clearPreview(p,false);
   return publicSession(s);
 }
 if(m.type==='discard'){if(isPreview)clearPreview(previewFor(m,sender),false);return null;}
 if(m.type==='history'){
   const [sessions, infos]=await Promise.all([all('sessions'),allSavedVideoInfo()]);
   const byId=new Map(infos.map(info=>[info.sessionId,info]));
   return sessions.map(s=>publicSession(s,byId.get(s.id)));
 }
 if(m.type==='remove'){const item=await get('sessions',m.id);if(item?.status!=='stopped')throw new Error('只能删除已结束的录制');if(item.id===checkpoint?.session)clearCheckpoint();await remove(item);await video.forgetSession(item.id);return null;}
 throw new Error('未知操作');
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m?.videoTarget==='offscreen')return;
 if(m?.type==='videoState'){
   reply(s.url===chrome.runtime.getURL('popup.html')&&!s.tab?{data:videoState()}:{error:'请从扩展工具栏查看视频'});return;
 }
 if(['videoOffscreenEvent','videoPreview','videoDiscard','videoDownloadIssued'].includes(m?.type)){
   Promise.resolve(video.handleMessage(m,s)).then(async data=>m.type==='videoPreview'?{...data,gifSeconds:(await captureConfig()).gifSeconds}:data).then(data=>reply({data}),e=>reply({error:e.message||String(e)}));
   return true;
 }
 serial(()=>command(m,s)).then(data=>reply({data}),e=>reply({error:e.message||String(e)}));
 return true;
});
chrome.tabs.onActivated.addListener(info=>{captureEpoch++;if(info)videoFocusRevision++;const v=video.state();if(v&&v.windowId===info?.windowId&&v.tabId!==info.tabId){if(v.status==='recording')void video.stop(v,{sourceDeselected:true}).catch(()=>{});else if(v.status==='starting')void video.invalidate('tab');}});
let noBrowserWindowTimer,focusSignal=0;
function allowedScreenshotFocus(v,id){
 return !!v&&Number.isInteger(id)&&preview?.windowId===id&&preview.session===v.sessionId;
}
chrome.windows.onFocusChanged.addListener(id=>{
 const signal=++focusSignal;captureEpoch++;clearTimeout(noBrowserWindowTimer);
 if(id===(chrome.windows.WINDOW_ID_NONE??-1)){
   // Chromium can emit NONE between focus transitions, including its action
   // popup/permission surface. Do not let that event kill a valid start.
   noBrowserWindowTimer=setTimeout(()=>{
     const v=video.state();
     if(v)(async()=>{
       const ownPreview=allowedScreenshotFocus(v,preview?.windowId)?preview.windowId:null;
       const focused=async id=>{try{return !!(await chrome.windows.get(id)).focused;}catch{return false;}};
       if(await focused(v.windowId)||(ownPreview!==null&&await focused(ownPreview)&&allowedScreenshotFocus(v,ownPreview)))return;
       if(signal===focusSignal)invalidateVideoIf(current=>current.sessionId===v.sessionId&&current.windowId===v.windowId,'focus');
     })();
   },350);
   return;
 }
 videoFocusRevision++;
 invalidateVideoIf(v=>v.windowId!==id&&!allowedScreenshotFocus(v,id),'focus');
});
chrome.windows.onRemoved.addListener(id=>{
 video.closeReview(id);
 // Serialized behind openPreview, including a close that occurs before create resolves.
 serial(()=>{if(preview?.windowId===id)clearPreview(preview,false);}).catch(console.warn);
});
chrome.tabs.onUpdated.addListener((id,info)=>{
 if(!(info.status||info.url))return;
 // Loading is not a site change. Keep the scoped debugger attached while
 // CDP checks the committed main document, even if tabs hides its URL.
 if(info.url&&!advanced.allowsURL(id,info.url)){
   void advanced.stop('已离开原测试站点或进入受限页面；高级诊断已断开。普通记录按站点权限继续。',id);
 }
 // The user authorized video for this exact tab, including its navigations.
 // Action/diagnostic recording follows its separate document/origin checks.
 captureEpoch++;
 revisions.set(id,revision(id)+1);
 const expected=revision(id);
 dropCandidate(id);
 const child=children.get(id);
 if(child){if(info.url||info.status==='loading')child.token=null;
   if(info.status==='complete')serial(()=>bindChild(id,child)).catch(()=>children.delete(id));return;}
 serial(async()=>{
   const s=await current();
   const waiting=s?.status==='paused'&&s.waitingForAutoSite===true;
   if((s?.status!=='recording'&&!waiting)||s.tabId!==id||revision(id)!==expected)return;
   const tab=await chrome.tabs.get(id);
   const origin=originOf(tab.url);
   const destination=tab.pendingUrl||tab.url;
   const clip=video.state();
   if(clip?.tabId===id&&clip.status==='recording'&&(originOf(destination)!==s.origin||protectedRoute(destination)||tab.status==='complete'&&!await inspectPage(tab))){
     await video.stop(clip,{sourceDeselected:true}).catch(()=>{});
   }
   // A redirect may conceal intermediate URLs while activeTab is revoked.
   // Invalidate the current document while loading; only decide on the final document.
   if(tab.status==='loading'||tab.pendingUrl){
     if(s.token)await save({...s,token:null});clearPreview();return;
   }
   if(info.status!=='complete'&&s.token&&origin===s.origin)return;
   const autoAllowed=!!origin&&s.autoOrigin===origin&&await get('meta','autoOrigin')===origin&&await granted(origin);
   if(waiting&&!autoAllowed)return;
   if(!origin||(origin!==s.origin&&!autoAllowed)||(s.autoBound&&!autoAllowed)){
     const waitingForAutoSite=!!s.autoOrigin&&await get('meta','autoOrigin')===s.autoOrigin&&await granted(s.autoOrigin);
     await save({...s,status:'paused',token:null,waitingForAutoSite,reason:waitingForAutoSite?
       '当前站点未获授权，跳到已授权业务站点后会自动继续':'目标站点未授权自动续录，请确认后继续'});
     clearPreview();return;
   }
   if(!s.token||info.status==='complete'){
     const next={...s,origin,initialOrigin:s.initialOrigin||s.origin,autoBound:!!s.autoBound||autoAllowed,events:[...s.events],token:crypto.randomUUID(),status:'recording',reason:null};
     delete next.waitingForAutoSite;
     await bind(next,s,expected);
   }
 }).catch(console.warn);
});
chrome.tabs.onRemoved.addListener(id=>{
 dropCandidate(id);
 children.delete(id);
 void advanced.stop('测试标签页已关闭，高级诊断已断开。',id);
 invalidateVideoIf(v=>v.tabId===id,'tabClosed');
 captureEpoch++;revisions.delete(id);serial(async()=>{const s=await current();if(s?.tabId===id&&s.status!=='stopped'){s.status='stopped';s.token=null;clearPreview();await save(s);}}).catch(console.warn);
});
// Reopened profiles may reuse numerical tab IDs; never resume implicitly after browser startup.
chrome.runtime.onStartup.addListener(()=>{serial(async()=>{const s=await current();if(s&&s.status!=='stopped'){s.status='stopped';s.token=null;await save(s);}}).catch(console.warn);});

chrome.permissions?.onRemoved.addListener(p=>{if(p?.permissions?.some(x=>['tabCapture','offscreen'].includes(x)))void video.invalidate('permission');serial(async()=>{
 const s=await current();
 if(s?.status!=='recording'||!s.autoBound||await granted(s.origin))return;
 await advanced.stop(undefined,s.tabId);
 clearPreview();clearCheckpoint();
 await save({...s,status:'paused',token:null,reason:'自动续录站点权限已撤销，请重新确认'});
 await setFloating(s,s.token,false);
 }).catch(console.warn);});
