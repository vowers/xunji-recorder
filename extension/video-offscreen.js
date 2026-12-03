import {videoErrorKind,validateVideoSeconds,VIDEO_MAX_BYTES} from './video-worker.js';
import {putSavedVideo} from './db.js';
let run=null;
const notify=(id,event,reason)=>chrome.runtime.sendMessage({type:'videoOffscreenEvent',id,event,reason}).catch(()=>null);
function tracksOff(stream){for(const track of stream?.getTracks()||[])track.stop();}
function release(r){
 clearTimeout(r.deadline);clearInterval(r.heartbeat);r.chunks.length=0;
 if(run===r)run=null;
 tracksOff(r.stream);
}
function cancel(r,error='录制已取消',reason='stream'){
 if(!r||run!==r)return;
 const finish=r.finish;r.finish=null;r.persist.abort();
 release(r);
 try{if(r.recorder&&r.recorder.state!=='inactive')r.recorder.stop();}catch{}
 finish?.({ok:false,error});
 void notify(r.id,'abort',reason);
}
function limit(r,reason){
 if(run!==r||r.finish||r.autoEnd)return;
 if(r.recorder?.state!=='recording'){cancel(r,reason);return;}
 r.autoEnd=true;
 try{r.recorder.stop();}catch{cancel(r,reason);}
}
async function start(m){
 if(run)throw new Error('已有活动视频录制');
 if(typeof m.id!=='string'||typeof m.streamId!=='string'||typeof m.sessionId!=='string'||!m.sessionId)throw new Error('录制参数无效');
 const seconds=validateVideoSeconds(m.seconds);
 const r={id:m.id,sessionId:m.sessionId,persist:new AbortController(),stream:null,recorder:null,chunks:[],bytes:0,finish:null,started:Date.now()};
 run=r;
 r.deadline=setTimeout(()=>limit(r,'视频已到时限'),seconds*1000);
 r.heartbeat=setInterval(async()=>{
   const reply=await notify(r.id,'heartbeat');
   if(reply?.data?.ok!==true)cancel(r,'扩展连接中断','connection');
 },10000);
 let stage='open-stream';
 try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:m.streamId,maxWidth:1280,maxHeight:720,maxFrameRate:20}}});
   if(run!==r){tracksOff(stream);throw new Error('录制已取消');}
   stage='validate-tracks';
   r.stream=stream;
   if(stream.getAudioTracks().length||stream.getVideoTracks().length!==1)throw new Error('标签页视频流无效');
   stage='encoder';
   const mime=['video/webm;codecs=vp8','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));
   if(!mime)throw new Error('浏览器不支持 WebM 录制');
   const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:1200000});r.recorder=recorder;
   recorder.ondataavailable=e=>{
     if(run!==r||!e.data.size||r.atByteLimit)return;
     if(r.bytes+e.data.size>VIDEO_MAX_BYTES){r.atByteLimit=true;if(!r.finish&&!r.autoEnd)limit(r,'视频达到 64 MiB 上限');return;}
     r.bytes+=e.data.size;r.chunks.push(e.data);
   };
   recorder.onerror=()=>cancel(r,'浏览器视频编码失败','encoding');
   recorder.onstop=async()=>{
     if(run!==r)return;
     const finish=r.finish;
     if((!finish&&!r.autoEnd)||!r.bytes){cancel(r,'没有可预览的视频','empty');return;}
     const blob=new Blob(r.chunks,{type:'video/webm'});
     if(blob.size>VIDEO_MAX_BYTES){cancel(r,'视频超过 64 MiB，已自动丢弃');return;}
     const durationMs=Date.now()-r.started;
     // Stop capture before waiting for storage. Keep the cancellation token
     // valid until the IndexedDB transaction commits or aborts.
     clearTimeout(r.deadline);tracksOff(r.stream);r.stream=null;
     r.chunks.length=0;
     try{
       const approved=await notify(r.id,'heartbeat');
       if(run!==r||approved?.data?.ok!==true){cancel(r,'录制已取消','connection');return;}
       const info=await putSavedVideo({sessionId:r.sessionId,captureId:r.id,blob,bytes:blob.size,durationMs},r.persist.signal);
       if(run!==r)return;
       release(r);
       if(finish)finish({ok:true,info});
       else void notify(r.id,'ready');
     }catch{cancel(r,'无法保存本地视频','storage');}
   };
   stream.getVideoTracks()[0].onended=()=>cancel(r,'标签页视频流中断');
   stage='encoder-start';
   recorder.start(500);
   return {ok:true};
 }catch(e){cancel(r);return {ok:false,stage,kind:videoErrorKind(e)};}
}
async function command(m){
 if(m.cmd==='start')return start(m);
 if(m.cmd==='discard'){
   if(run?.id===m.id)cancel(run);return {ok:true};
 }
 if(m.cmd==='stop'){
   const r=run;
   if(r?.id!==m.id||r.recorder?.state!=='recording'||r.finish)throw new Error('视频未在录制');
   return new Promise(resolve=>{
     r.finish=resolve;
     try{r.recorder.stop();}catch{cancel(r,'停止录制失败');}
   });
 }
 throw new Error('未知或过期的视频操作');
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m?.videoTarget!=='offscreen'||s.id!==chrome.runtime.id||s.tab||s.documentId||(s.url&&s.url!==chrome.runtime.getURL('worker.js')))return;
 command(m).then(reply,e=>reply({ok:false,error:e.message}));
 return true;
});
