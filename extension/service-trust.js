import {send,$} from './ui.js';
import {autoDestination} from './model.js';
const box=$('service-offer');
let offer;
async function finish(accept){
 const current=offer;if(!current)return;
 offer=null;box.hidden=true;
 try{
   const remember=accept&&$('remember-service').checked;
   if(remember){
     const dest=autoDestination(current.origin);
     if(!dest||!await chrome.permissions.request({origins:[dest.pattern]})){
       await send('serviceSkip',{id:current.id});throw new Error('未获得站点授权，门户仍在录制。');
     }
   }
   const ok=await send(accept?'serviceTrust':'serviceSkip',{id:current.id,remember});
   $('error').textContent=ok?(accept?'已开始记录本页操作。':'已跳过此页，门户仍在录制。'):'候选页已变化或过期。';
 }catch(e){$('error').textContent=e.message;}
}
$('trust-service').onclick=()=>finish(true);
$('skip-service').onclick=()=>finish(false);
send('serviceOffer').then(value=>{if(value){offer=value;$('service-origin').textContent=value.origin;box.hidden=false;}}).catch(()=>{});
async function showList(){
 const target=$('trusted-services');
 try{
   const list=await send('serviceList');target.replaceChildren();
   for(const origin of list){
     const row=document.createElement('p'),button=document.createElement('button');
     row.append(document.createTextNode(origin+' '));button.textContent='移除信任';
     button.onclick=async()=>{try{await send('serviceRemove',{origin});await showList();}catch(e){$('settings-error').textContent=e.message;}};
     row.append(button);target.append(row);
   }
 }catch(e){$('settings-error').textContent=e.message;}
}
$('open-settings').addEventListener('click',showList);
