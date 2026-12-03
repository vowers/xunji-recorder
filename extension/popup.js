import {send,$} from './ui.js';
import {controls} from './popup-state.js';
let session,offer,busy=false,ready=false,configLoading=true,videoNotice='';
let video={phase:'idle'},videoBusy=false,config={diagnosticMode:'off',videoWithActions:false,debuggerDiagnostics:false};
const advancedAvailable=chrome.runtime.getManifest().permissions?.includes('debugger')&&typeof chrome.debugger?.attach==='function';
function render(){
 const st=session?.status;
 const status=$('status');
 status.dataset.state=st||'idle';
 status.textContent=!ready?'正在读取':({recording:'录制中',paused:'已暂停',stopped:'已结束'}[st]||'待开始');
 $('steps').textContent=session?.events.length||0;
 $('images').textContent=session?.images.length||0;
 const current=st==='recording'||st==='paused';
 const diagnosticsStatus=current?session.diagnosticsStatus:null;
 const diagnosticsNotice=diagnosticsStatus?.message||({
  active:'Chrome 高级诊断已开启',
  fallback:'Chrome 高级诊断不可用'
 }[diagnosticsStatus?.phase]);
 $('session-note').textContent=[current&&session.reason,current&&session.followNotice,current&&session.capped?'步骤已达上限':null,st==='stopped'?'可在下方记录中查看和导出。':null].filter(Boolean).join(' · ');
 $('session-note').hidden=!$('session-note').textContent;
 for(const [id,note] of [['video-status-note',session?.videoStatus?.message||videoNotice],['diagnostics-status-note',diagnosticsNotice]]){
   const line=$(id);line.hidden=!note;line.textContent=note||'';
 }
 const visible=controls(st);
 for(const [id,v] of Object.entries(visible)){
   $(id).hidden=!ready||!v;
   $(id).disabled=busy||!ready||!v||(id==='resume'&&!offer?.id)||(id==='start'&&configLoading);
 }
 $('capture-prefs').hidden=!visible.start;
 const reminder=$('debugger-diagnostics-reminder');
 reminder.hidden=!ready||!visible.start||!config.debuggerDiagnostics;
 if(reminder.hidden)$('start').removeAttribute('aria-describedby');
 else $('start').setAttribute('aria-describedby','debugger-diagnostics-reminder');
 $('review-checkpoint').hidden=!session?.pendingCheckpoint;
 $('review-checkpoint').disabled=busy;
 $('secondary').hidden=!ready||!(visible.pause||visible.stop);
 $('resume').textContent=offer?.origin&&offer.origin!==session?.origin?'确认站点并继续':'继续录制';
 $('destination').hidden=st!=='paused';
 renderVideo();
 $('destination').textContent=offer?.origin?'继续录制站点：'+offer.origin:(offer?.hint||'正在检查当前标签页…');
}
async function act(type){
 if(busy||(type==='start'&&configLoading))return;
 busy=true;render();$('error').textContent='';
 try{
  let params={};
  if(type==='resume')params={id:offer?.id};
  if(type==='start'){
   params={checkpoints:$('checkpoints').checked};
   if(config.debuggerDiagnostics)params.debuggerDiagnostics=true;
   videoNotice='';
   if(config.videoWithActions){
    params.videoRequested=true;
    try{
     // Invoke before yielding the click gesture. Chrome prompts only for ungranted permissions.
     if(await chrome.permissions.request({permissions:['tabCapture','offscreen']}))params.video=true;
     else videoNotice='未授权标签页视频，将仅录制操作。';
    }catch{videoNotice='无法获取标签页视频权限，将仅录制操作。';}
   }
  }
  session=await send(type,params);
 }catch(e){
  $('error').textContent=e.message;
  try{session=await send('state');}catch{}
 }finally{
  ready=true;offer=null;
  if(session?.status==='paused')try{offer=await send('resumeOffer');}catch{}
  if(type!=='state')await refreshVideo();
  busy=false;render();
 }
}
for(const id of ['start','pause','resume','stop','capture'])$(id).onclick=()=>act(id);
$('review-checkpoint').onclick=()=>act('reviewCheckpoint');
function renderConfig(){
 $('diagnostic-summary').textContent=(advancedAvailable?'基础诊断：':'诊断：')+({off:'关闭',errors:'仅异常',all:'全部（含请求详情）'}[config.diagnosticMode]||'关闭')+'。可在设置中调整，开始新会话时生效。';
}
function renderVideo(){
 const review=$('video-review');
 review.hidden=video.phase!=='pending'||!video.reviewAvailable;
 review.disabled=videoBusy;
}
$('video-review').onclick=async()=>{
 if(videoBusy||$('video-review').hidden)return;
 videoBusy=true;renderVideo();$('error').textContent='';
 try{video=await send('videoReview');}
 catch(e){$('error').textContent=e.message;}
 finally{videoBusy=false;await refreshVideo();}
};
function applyConfig(value){
 config={
  diagnosticMode:value.diagnosticMode??'off',
  videoWithActions:value.videoWithActions??true,
  debuggerDiagnostics:!!advancedAvailable&&value.debuggerDiagnostics!==false,
 };
 renderConfig();render();
}
let configSaved=false;
window.addEventListener('capture-config-saved',e=>{configSaved=true;applyConfig(e.detail);});
async function refreshVideo(){
 if(videoBusy)return;
 try{const state=await send('videoState');if(!videoBusy)video=state;}catch{}
 renderVideo();
}
async function initialize(){
 await act('state');
 try{const initial=await send('settings');if(!configSaved)applyConfig(initial);}
 catch(e){$('error').textContent=e.message;}
 finally{configLoading=false;render();}
 await refreshVideo();
}
initialize();
setInterval(refreshVideo,1000);

