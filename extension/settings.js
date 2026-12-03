import {send,$} from './ui.js';
import {settingsCatalog} from './settings-catalog.js';
import {autoDestination} from './model.js';

const entry=$('open-settings'), back=$('back-settings'), field=$('floating');
const status=$('settings-status'), error=$('settings-error');
const seconds=$('video-seconds'), mode=$('diagnostic-mode'), save=$('save-capture-config');
const video=$('video-with-actions'), advanced=$('debugger-diagnostics');
const advancedAvailable=chrome.runtime.getManifest().permissions?.includes('debugger')&&typeof chrome.debugger?.attach==='function';
$('advanced-diagnostics-setting').hidden=!advancedAvailable;
const quota=$('advanced-rows');
$('advanced-limit-setting').hidden=!advancedAvailable;
const gif=$('gif-seconds');
const followTabs=$('follow-tabs');
const captureFields=[followTabs,video,gif,seconds,mode,save];
if(advancedAvailable)captureFields.push(advanced,quota);
function setCaptureDisabled(disabled){
  for(const control of captureFields)control.disabled=disabled;
}
function applyCaptureConfig(config){
  followTabs.checked=config.followTabs!==false;
  quota.value=config.advancedRows??1000;
  gif.value=config.gifSeconds??60;
  seconds.value=config.videoSeconds??300;
  mode.value=config.diagnosticMode??'off';
  video.checked=config.videoWithActions??true;
  advanced.checked=!!advancedAvailable&&config.debuggerDiagnostics!==false;
}
function showSettings(show){
  $('recorder-view').hidden=show;
  $('settings-view').hidden=!show;
  if(show)$('settings-title').focus();
  else entry.focus();
}
entry.addEventListener('click',()=>{showSettings(true);if(!loaded)load();});
back.addEventListener('click',()=>showSettings(false));
$('settings-view').addEventListener('keydown',e=>{
  if(e.key==='Escape'){e.preventDefault();showSettings(false);}
});
function item(tag,cls,label){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(label)el.textContent=label;
  return el;
}
for(const group of settingsCatalog){
  const entry=item('details','settings-plan');
  entry.id=group.id;
  const heading=item('summary','settings-summary',group.title);
  const list=item('ul','settings-list');
  for(const [name,note] of group.items){
    const text=item('li','');
    text.append(item('strong','',name),item('span','',note));
    list.append(text);
  }
  entry.append(heading,list);
  $('settings-catalog').append(entry);
}
const site=$('configured-site'), siteOrigin=$('site-origin'), allowSite=$('allow-site'), clearSite=$('clear-site'), siteFeedback=$('site-feedback');
let loaded=false, reading=false, configuredSite='', siteBusy=false, siteEditable=true;
function showSite(){
  site.hidden=!configuredSite;
  site.textContent=configuredSite?'已配置的自动续录站点：'+configuredSite:'';
  siteOrigin.disabled=!loaded||siteBusy||!siteEditable||!!configuredSite;
  allowSite.hidden=!!configuredSite;
  allowSite.disabled=siteOrigin.disabled;
  clearSite.hidden=!configuredSite;
  clearSite.disabled=!loaded||siteBusy||!siteEditable;
}
allowSite.addEventListener('click',async()=>{
  if(allowSite.disabled)return;
  let dest;
  try{
    const url=new URL(siteOrigin.value.trim());
    if(!url.username&&!url.password)dest=autoDestination(url.origin);
  }catch{}
  if(!dest){siteFeedback.textContent='请输入有效的 HTTP 或 HTTPS 站点地址。';siteOrigin.focus();return;}
  siteBusy=true;showSite();
  const permission={origins:[dest.pattern]};
  let alreadyGranted=false, approved=false, recorded=false;
  try{
    // Both calls start in the original click handler. Awaiting a lookup first
    // would lose Chrome's user gesture for the permission prompt.
    const existing=chrome.permissions.contains(permission);
    const requested=chrome.permissions.request(permission);
    [alreadyGranted,approved]=await Promise.all([existing,requested]);
    if(!approved){siteFeedback.textContent='未授权，自动续录站点未更改。';return;}
    configuredSite=await send('autoSite',{origin:dest.origin});
    recorded=true;siteOrigin.value='';
    siteFeedback.textContent='已授权。下次录制跳转到此站点时会自动继续。';
  }catch(e){
    if(approved&&!alreadyGranted&&!recorded)try{await chrome.permissions.remove(permission);}catch{}
    siteFeedback.textContent=e.message;
  }finally{siteBusy=false;showSite();}
});
clearSite.addEventListener('click',async()=>{
  if(clearSite.disabled)return;
  siteBusy=true;showSite();
  try{
    configuredSite=await send('autoSite',{origin:''});
    siteFeedback.textContent='已移除站点授权。';
  }catch(e){siteFeedback.textContent=e.message;}
  finally{siteBusy=false;showSite();}
});
field.disabled=true;
async function load(){
  if(reading)return;
  reading=true;
  field.disabled=true;
  status.textContent='正在读取设置…';error.textContent='';
  try{
    const config=await send('settings');
    field.checked=config.floating;
    applyCaptureConfig(config);
    configuredSite=config.autoOrigin||'';
    siteEditable=config.siteConfigEditable!==false;
    if(!siteEditable)siteFeedback.textContent='请先结束当前录制，再修改站点授权。';
    loaded=true;showSite();
  }catch(e){
    error.textContent='无法读取设置，返回后可重新打开重试。'+e.message;
  }finally{
    reading=false;
    status.textContent='';
    field.disabled=!loaded;setCaptureDisabled(!loaded);
  }
}
field.addEventListener('change',async()=>{
  const enabled=field.checked;
  field.disabled=true;
  status.textContent=error.textContent='';
  try{
    field.checked=(await send('floating',{enabled})).floating;
    status.textContent=field.checked?'已显示悬浮工具条':'已隐藏悬浮工具条';
  }catch(e){field.checked=!enabled;error.textContent=e.message;}
  finally{field.disabled=false;}
});

save.addEventListener('click',async()=>{
  const videoSeconds=Number(seconds.value),diagnosticMode=mode.value,videoWithActions=video.checked;
  error.textContent=status.textContent='';
  const advancedRows=Number(quota.value);
  if(advancedAvailable&&(!Number.isInteger(advancedRows)||advancedRows<200||advancedRows>2000)){error.textContent='高级诊断上限须为 200–2000 条的整数。';quota.focus();return;}
  const gifSeconds=Number(gif.value);
  if(!Number.isInteger(gifSeconds)||gifSeconds<1||gifSeconds>60){error.textContent='GIF 时长须为 1–60 秒的整数。';gif.focus();return;}
  if(!Number.isInteger(videoSeconds)||videoSeconds<15||videoSeconds>600){error.textContent='视频时长须为 15–600 秒的整数。';seconds.focus();return;}
  if(!['off','errors','all'].includes(diagnosticMode)){error.textContent='请选择有效的诊断模式。';return;}
  setCaptureDisabled(true);
  try{
    const update={...(advancedAvailable&&{advancedRows}),followTabs:followTabs.checked,gifSeconds,videoSeconds,diagnosticMode,videoWithActions};
    if(advancedAvailable)update.debuggerDiagnostics=advanced.checked;
    const config=await send('saveCaptureConfig',update);
    applyCaptureConfig(config);
    window.dispatchEvent(new CustomEvent('capture-config-saved',{detail:config}));
    status.textContent='已保存；采集设置在下次开始录制时生效。';
  }catch(e){error.textContent=e.message;}
  finally{setCaptureDisabled(false);}
});
