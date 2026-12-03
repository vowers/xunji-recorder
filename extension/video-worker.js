export const VIDEO_DEFAULT_SECONDS=300;
export const VIDEO_MAX_BYTES=64*1024*1024;
export const VIDEO_REVIEW_MS=120000;
export function validateVideoSeconds(seconds=VIDEO_DEFAULT_SECONDS){
 if(!Number.isInteger(seconds)||seconds<15||seconds>600)throw new Error('视频时限须为 15–600 秒');
 return seconds;
}
export function videoErrorKind(error){
 const names=['NotAllowedError','NotReadableError','NotSupportedError','OverconstrainedError','InvalidStateError','SecurityError','AbortError','TypeError'];
 if(names.includes(error?.name))return error.name;
 const msg=String(error?.message||'');
 if(/not been invoked|activeTab permission/i.test(msg))return 'tab-invocation';
 if(/active stream|already.*captur/i.test(msg))return 'capture-in-use';
 if(/receiving end does not exist/i.test(msg))return 'no-receiver';
 return 'other';
}
export function createVideoController(api=chrome, clock=Date.now, onStatus=()=>{}, loadInfo=async()=>null){
 let active=null, review=null, generation=0, creating=null, lastSession=null;
 const offscreenURL=api.runtime.getURL('video-offscreen.html');
 const previewPath=api.runtime.getURL('video-preview.html');
 const message=(cmd,fields={})=>api.runtime.sendMessage({videoTarget:'offscreen',cmd,...fields});
 const badge=(tabId,text)=>{
   try{const task=api.action?.setBadgeText?.({tabId,text});task?.catch?.(()=>{});}catch{}
 };
 const discard=id=>id&&message('discard',{id}).catch(()=>{});
 function invalidate(reason='connection'){
   generation++;const a=active;active=null;
   if(a){badge(a.tabId,'');onStatus(a.sessionId,'discarded',reason);}
   return discard(a?.id);
 }
 async function ensureDocument(){
   if(creating)return creating;
   creating=(async()=>{
     const contexts=await api.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[offscreenURL]});
     if(!contexts.length)await api.offscreen.createDocument({url:'video-offscreen.html',reasons:['USER_MEDIA','BLOBS'],justification:'Capture a user-selected QA tab without audio and hold the local video briefly for review.'});
   })();
   try{await creating;}finally{creating=null;}
 }
 async function verifyTab(tabId,windowId,origin,{stopping=false}={}){
   if(!Number.isInteger(tabId)||tabId<0||!Number.isInteger(windowId)||windowId<0)throw new Error('没有符合条件的录制标签页');
   const [parts, win]=await Promise.all([api.tabs.query({active:true,windowId}),api.windows.get(windowId)]);
   const tab=parts[0];
   if(tab?.id!==tabId||(tab.windowId!==undefined&&tab.windowId!==windowId))throw new Error('当前选中的标签页已变化，请切回原录制标签页');
   let found;
   if(!stopping){
     if(tab.pendingUrl||tab.status==='loading')throw new Error('录制页正在加载或跳转，请等地址稳定后重试');
     found=webOrigin(tab.url);
     if(!found)throw new Error('无法读取录制页地址，请在 HTTP(S) 测试页重新点击工具栏扩展图标再试');
     if(origin&&found!==origin)throw new Error('录制页站点已变化，请在授权测试页重新开始');
   }
   // Some platforms report the browser as unfocused while its own action popup or
   // permission prompt has focus. A genuine window switch is tracked separately.
   if(win.focused!==true){
     const focused=await api.windows.getLastFocused?.({windowTypes:['normal']});
     if(focused?.id!==windowId)throw new Error('当前浏览器窗口已变化，请切回原录制窗口');
   }
   return found;
 }
 function webOrigin(url){
   try {const parsed=new URL(url);return /^https?:$/.test(parsed.protocol)?parsed.origin:null;}
   catch{return null;}
 }
 async function start({tabId,windowId,seconds,origin,sessionId}){
   seconds=validateVideoSeconds(seconds);
   if(active)throw new Error('视频正在录制或处理中');
   const rev=++generation;
   const run={id:crypto.randomUUID(),tabId,windowId,origin,sessionId,status:'starting',seconds};
   active=run;
   let stage="target-before";
   try{
     run.origin=await verifyTab(tabId,windowId,run.origin);if(rev!==generation)throw new Error('录制标签页已变化');
     stage="offscreen-document";
     await ensureDocument();
     stage="target-after-document";
     await verifyTab(tabId,windowId,run.origin);
     if(rev!==generation)throw new Error('录制标签页已变化');
     stage="stream-id";
     const streamId=await api.tabCapture.getMediaStreamId({targetTabId:tabId});
     if(rev!==generation)throw new Error('录制标签页已变化');
     stage="offscreen-message";
     const result=await message('start',{id:run.id,sessionId:run.sessionId,streamId,seconds});
     if(['open-stream','validate-tracks','encoder','encoder-start'].includes(result?.stage))stage=result.stage;
     if(!result?.ok && result?.kind && /^[A-Za-z]+Error$/.test(result.kind)){
       const error=new Error('offscreen start failed');error.name=result.kind;throw error;
     }
     if(!result?.ok||rev!==generation)throw new Error(result?.error||'无法开始标签页视频');
     stage="target-after-start";
     await verifyTab(tabId,windowId,run.origin);
     if(rev!==generation)throw new Error('录制标签页已变化');
     run.status='recording';badge(run.tabId,'REC');onStatus(run.sessionId,'recording');return state();
   }catch(e){e.videoDiagnostic=stage+"/"+videoErrorKind(e);if(active===run){active=null;badge(run.tabId,'');}await discard(run.id);throw e;}
 }
 async function stop({tabId,windowId},{open=false,sourceDeselected=false}={}){
   const run=active, rev=generation;
   if(run?.status!=='recording'||run.tabId!==tabId||run.windowId!==windowId)throw new Error('原标签页没有正在录制的视频');
   try{
     if(!sourceDeselected)await verifyTab(tabId,windowId,null,{stopping:true});
     if(rev!==generation)throw new Error('录制标签页已变化');
     run.status='stopping';
     const result=await message('stop',{id:run.id});
     if(!result?.ok||rev!==generation||active!==run)throw new Error(result?.error||'视频录制已中断');
     active=null;badge(run.tabId,'');
     lastSession=run.sessionId;
     onStatus(run.sessionId,'saved-local');
   }catch(e){
     if(active===run){active=null;badge(run.tabId,'');onStatus(run.sessionId,'discarded','unfinished');await discard(run.id);}
     if(lastSession!==run.sessionId||!(await loadInfo(run.sessionId)))throw e;
   }
   // Preview-window failures must not delete a valid clip.
   if(open)await openReview(run.sessionId);
   return state();
 }
 async function openReview(sessionId=lastSession){
   if(typeof sessionId!=='string'||!await loadInfo(sessionId))throw new Error('此记录没有已保存的本地视频');
   if(review?.sessionId===sessionId&&review.windowId!==null){
     try{await api.windows.update(review.windowId,{focused:true});return true;}
     catch{review=null;}
   }
   if(review?.sessionId===sessionId&&review.opening)return review.opening;
   // One private playback window at a time. Do not leave an old Blob URL
   // open after a different history item replaces the review authorization.
   const previous=review;review=null;
   if(previous?.windowId!=null)try{await api.windows.remove(previous.windowId);}catch{}
   const r={id:crypto.randomUUID(),sessionId,windowId:null,tabId:null,opening:null};
   review=r;
   r.opening=(async()=>{
     const win=await api.windows.create({url:previewPath+'#'+r.id,type:'popup',width:840,height:640,focused:true});
     if(review!==r){
       if(win.id!=null)api.windows.remove(win.id).catch(()=>{});
       throw new Error('视频预览已失效');
     }
     r.windowId=win.id;r.tabId=win.tabs?.[0]?.id??null;
     return true;
   })();
   try{return await r.opening;}catch(e){if(review===r)review=null;throw e;}finally{r.opening=null;}
 }
 async function forgetSession(sessionId){
   if(lastSession===sessionId)lastSession=null;
   if(review?.sessionId===sessionId){
     const r=review;review=null;
     if(r.windowId!==null)try{await api.windows.remove(r.windowId);}catch{}
   }
 }
 function closeReview(windowId){if(review?.windowId===windowId)review=null;}
 function state(){return active?{status:active.status,tabId:active.tabId,windowId:active.windowId,seconds:active.seconds,sessionId:active.sessionId,origin:active.origin}:null;}
 function previewWindow(){return review?.windowId??null;}
 function previewPending(sessionId){return !!lastSession&&(sessionId===undefined||sessionId===lastSession);}
 async function handleMessage(m,sender){
   if(m?.type==='videoOffscreenEvent'){
     if(sender.id!==api.runtime.id||sender.url!==offscreenURL||sender.tab)return {ok:false};
     if(m.event==='heartbeat')return {ok:active?.id===m.id};
     if(m.event==='abort'&&active?.id===m.id){badge(active.tabId,'');onStatus(active.sessionId,active.status==='starting'?'not-started':'discarded',m.reason||'stream');active=null;generation++;return {ok:true};}
     if(m.event==='ready'&&active?.id===m.id&&active.status==='recording'){
       const sessionId=active.sessionId;badge(active.tabId,'');active=null;
       lastSession=sessionId;
       onStatus(sessionId,'saved-local');
       return {ok:true};
     }
     return {ok:false};
   }
   if(!['videoPreview','videoDiscard','videoDownloadIssued'].includes(m?.type))return undefined;
   const r=review;
   if(sender.id!==api.runtime.id||!r||m.id!==r.id||sender.url!==previewPath+'#'+r.id||
      !sender.tab||(r.windowId!==null&&sender.tab.windowId!==r.windowId)||(r.tabId!==null&&sender.tab.id!==r.tabId) )
      throw new Error('视频预览已失效');
   if(m.type==='videoDownloadIssued'){onStatus(r.sessionId,'download-requested');return null;}
   if(m.type==='videoDiscard'){review=null;return null;}
   const info=await loadInfo(r.sessionId);
   if(review!==r||!info)throw new Error('视频预览已失效');
   return {sessionId:r.sessionId,bytes:info.bytes,durationMs:info.durationMs};
 }
 return {start,stop,state,invalidate,handleMessage,previewWindow,previewPending,openReview,closeReview,forgetSession};
}
