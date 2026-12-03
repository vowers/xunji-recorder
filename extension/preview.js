import {send,$} from './ui.js';
const id=location.hash.slice(1);
let busy=false,ready=false,heartbeat;
$('keep').onclick=()=>finish('keep');
$('discard').onclick=()=>finish('discard');
function forget(){
 clearInterval(heartbeat);ready=false;
 $('shot').hidden=true;$('shot').removeAttribute('src');$('keep').disabled=true;
}
async function closePreview(){
 forget();
 try{const tab=await chrome.tabs.getCurrent();if(Number.isInteger(tab?.id)){await chrome.tabs.remove(tab.id);return;}}catch{}
 window.close();
}
async function finish(type){
 if(busy)return;
 busy=true;$('keep').disabled=true;$('discard').disabled=true;$('error').textContent='';
 try{
   await send(type,{id});
   await closePreview();
 }catch(e){
   $('error').textContent=e.message;
   if(type==='discard'){await closePreview();return;}
   try{await send('previewStatus',{id});}catch{forget();}
   $('keep').disabled=!ready;
   $('discard').disabled=false;
 }finally{busy=false;}
}
try{
 const p=await send('preview',{id});
 if(!busy){
   if(p.trigger)$('trigger').textContent=p.trigger==='error'?'自动候选 · 异常':'自动候选 · 页面跳转';
   $('shot').src=p.url;$('shot').hidden=false;$('keep').disabled=false;
   ready=true;
   // Keep the in-memory worker preview active while this window is open.
   heartbeat=setInterval(async()=>{
     if(busy||!ready)return;
     try{await send('previewStatus',{id});}
     catch(e){if(!busy){forget();$('error').textContent=e.message;}}
   },15000);
 }
}catch(e){if(!busy)$('error').textContent=e.message;}
