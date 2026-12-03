export const $=id=>document.getElementById(id);
export async function send(type,extra={}){
 const r=await chrome.runtime.sendMessage({type,...extra});
 if(r?.error||!r)throw new Error(r?.error||'无法连接录制服务');
 return r.data;
}
