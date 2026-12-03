import {clipGIF} from './local-gif.js';
import {$,send} from './ui.js';
import {getSavedVideo} from './db.js';

const id=location.hash.slice(1),video=$('video'),info=$('video-info'),link=$('video-download');
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
let src=null,disposed=false;
function clear(text){
 $('gif-export').hidden=true;
 video.pause();video.removeAttribute('src');video.load();video.hidden=true;
 link.removeAttribute('href');link.hidden=true;
 if(src){URL.revokeObjectURL(src);src=null;}
 if(text)info.textContent=text;
}
function dispose(){disposed=true;clear();}
window.addEventListener('pagehide',dispose,{once:true});
$('video-close').onclick=()=>{dispose();window.close();};
link.addEventListener('click',e=>{
 if(!e.isTrusted||!src||link.hidden||link.href!==src){e.preventDefault();return;}
 info.textContent='已请求浏览器下载副本，可在下载记录里查看进度。本机记录中的视频仍可播放。';
 void send('videoDownloadIssued',{id}).catch(()=>{});
});
try{
 if(!uuid.test(id))throw new Error('视频地址无效。请从本地测试记录打开视频。');
 const data=await send('videoPreview',{id});
 if(!uuid.test(data?.sessionId||'')||!Number.isInteger(data.bytes)||data.bytes<1||
    !Number.isFinite(data.durationMs)||data.durationMs<0)throw new Error('视频信息无效。');
 if(!disposed){
  const item=await getSavedVideo(data.sessionId);
  if(!disposed){
   if(item?.sessionId!==data.sessionId||!(item.blob instanceof Blob)||item.blob.size!==data.bytes||
      !/^video\/webm(?:\s*;|$)/i.test(item.blob.type))throw new Error('本地视频不可用，可能已被删除。');
   src=URL.createObjectURL(item.blob);
   video.addEventListener('error',()=>clear('浏览器无法播放此本地视频。'),{once:true});
   video.src=src;video.hidden=false;link.href=src;link.download='qa-tab.webm';link.hidden=false;
   const gif=$('gif-export');gif.hidden=false;gif.textContent='导出 GIF（最多 '+(data.gifSeconds??60)+' 秒）';
   gif.onclick=async()=>{
    if(gif.disabled||!src)return;
    gif.disabled=true;info.textContent='正在本机生成 GIF…';
    try{
     const config=await send('videoPreview',{id});
     const blob=await clipGIF(src,data.durationMs,config.gifSeconds??60,p=>{info.textContent='正在生成 GIF '+p+'%';});
     if(disposed||!src)return;
     const url=URL.createObjectURL(blob),out=document.createElement('a');
     out.href=url;out.download='qa-'+data.sessionId+'.gif';out.click();
     setTimeout(()=>URL.revokeObjectURL(url),30000);
     info.textContent='已生成 GIF，可在下载记录中查看。';
    }catch{if(!disposed)info.textContent='GIF 导出失败，请重试或下载原始 WebM。';}
    finally{gif.disabled=false;}
   };
   info.textContent=`${(data.durationMs/1000).toFixed(1)} 秒 · ${(data.bytes/(1024*1024)).toFixed(2)} MiB · 已保存到本机`;
  }
 }
}catch(e){if(!disposed)clear(e.message);}
