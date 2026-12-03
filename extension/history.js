import {clipGIF} from './local-gif.js';
import {$,send} from './ui.js';
import {get,getSavedVideo,VIDEO_CLIP_LIMIT} from './db.js';
import {describe,report} from './model.js';
import {zip} from './zip.js';
import {replayDraft} from './replay.js';
function make(tag,value,parent){
 const node=document.createElement(tag);node.textContent=value;parent.append(node);return node;
}
async function safe(fn){$('error').textContent='';try{await fn();}catch(e){$('error').textContent=e.message;}}
async function action(button,fn){button.disabled=true;try{await safe(fn);}finally{button.disabled=false;}}
const diagnosticGroups=[
 ['网络请求',new Set(['network'])],
 ['控制台',new Set(['console'])],
 ['未捕获异常',new Set(['scriptError','promiseError'])]
];
const diagnosticKind=kind=>diagnosticGroups.some(([,kinds])=>kinds.has(kind));
function diagnosticMode(s){
 const mode=s.capturePrefs?.diagnosticMode;
 return ['off','errors','all'].includes(mode)?mode:(s.capturePrefs?.diagnostics?'all':null);
}
function detailList(card,title,empty,append){
 const details=make('details','',card);
 make('summary',title,details);
 details.addEventListener('toggle',()=>{
  if(!details.open||details.dataset.rendered)return;
  details.dataset.rendered='yes';
  if(append)append(details);else make('p',empty,details);
 });
 return details;
}
function rows(parent,events,created,withTime=false){
 const ol=make('ol','',parent);
 for(const e of events){
  const narrative=describe(e);
  const elapsed=withTime&&Number.isFinite(e.at)&&Number.isFinite(created)?((Math.max(0,e.at-created))/1000).toFixed(1):null;
  make('li',elapsed===null?narrative:`+${elapsed} 秒 · ${narrative}`,ol);
 }
}
const summaryFields=['at','kind','source','initiator','party','method','route','queryKeys','sourcePage','targetOrigin','status','durationMs','level','summary'];
const includeFields=(record,fields)=>Object.fromEntries(fields.filter(key=>Object.hasOwn(record,key)).map(key=>[key,record[key]]));
const summaryEvent=e=>diagnosticKind(e.kind)?includeFields(e,summaryFields):e;
const diagnosticFields=[...summaryFields,'pathRef','queryValues'];
function headerPresence(event){
 const p=event.headerPresence;
 if(event.source==='browser'&&event.kind==='network'&&typeof p?.authorization==='boolean'&&typeof p.cookie==='boolean'){
  return {authorization:p.authorization,cookie:p.cookie};
 }
}
function diagnosticItem(event){
 const item=includeFields(event,diagnosticFields);
 const observation=headerPresence(event);
 if(observation)item.headerPresence=observation;
 if(event.kind==='network'&&event.details&&typeof event.details==='object'){
  const keys=['address','query','queryPairs','requestHeaders','responseHeaders','requestBody','responseBody','responseBodyState','truncated'];
  item.details=includeFields(event.details,keys);
 }
 if(event.source==='browser'&&event.kind!=='network'){
  if(typeof event.text==='string')item.text=event.text;
  if(Array.isArray(event.stack))item.stack=event.stack.filter(frame=>frame&&typeof frame==='object').map(frame=>includeFields(frame,['route','line','column']));
 }
 return item;
}
function diagnosticJSON(s,diagnostics){
 return JSON.stringify({schemaVersion:1,type:'qa-diagnostics',sessionId:s.id,created:s.created,
  origin:s.initialOrigin||s.origin,events:diagnostics.map(diagnosticItem)},null,2);
}
async function evidenceParts(s){
 const screenshots=[],images=[],notes=[];
 let missingImages=0;
 for(const image of s.images){
  let blob;
  try{blob=await get('images',image.id);}catch{}
  if(blob instanceof Blob&&blob.size>0&&blob.type==='image/png'){
   screenshots.push([`screenshots/${image.id}.png`,blob]);images.push(image);
  }else missingImages++;
 }
 if(missingImages)notes.push(`${missingImages} 张截图无法读取，将省略`);
 let video,durationMs;
 try{
  const saved=await getSavedVideo(s.id);
  if(saved?.sessionId===s.id&&saved.blob instanceof Blob&&saved.blob.type==='video/webm'&&
   saved.bytes===saved.blob.size&&saved.bytes>0&&saved.bytes<=VIDEO_CLIP_LIMIT){video=saved.blob;durationMs=saved.durationMs;}
  else if(saved||s.videoAvailable===true)notes.push('会话视频缺失、超限或无法读取，将省略');
 }catch{notes.push('无法读取本地视频，将省略');}
 return {images,screenshots,video,durationMs,notes};
}
function downloadLocal(blob,filename){
 const url=URL.createObjectURL(blob);
 const a=make('a','',document.body);a.href=url;a.download=filename;
 try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
}
const diagnosticSource=event=>event.source==='browser'?'浏览器跟踪':'页面摘要';
function consoleRows(parent,events,created){
 const list=make('ol','',parent);list.className='network-rows';
 for(const event of events){
  const li=make('li','',list),elapsed=Number.isFinite(event.at)&&Number.isFinite(created)?((Math.max(0,event.at-created))/1000).toFixed(1):null;
  const headline=[elapsed===null?null:`+${elapsed} 秒`,describe(summaryEvent(event)),diagnosticSource(event)].filter(Boolean).join(' · ');
  const empty='没有可展示的正文或调用栈。旧记录不会补录；浏览器不可用或未通过脱敏的内容会省略。';
  if(event.source!=='browser'){make('span',headline,li);continue;}
  if(!event.text&&!event.stack?.length){make('span',headline+' · 无可展示的详情',li);continue;}
  detailList(li,headline,empty,node=>{
   if(event.text){make('h4','脱敏消息',node);make('pre',event.text,node).className='network-value';}
   const stack=Array.isArray(event.stack)?event.stack:[];
   if(stack.length){
    make('h4','脱敏调用栈',node);
    const frames=make('ol','',node);
    for(const f of stack){
     if(!f||typeof f!=='object')continue;
     const loc=[f.route||'位置不可用',f.line,f.column].filter(value=>value!=null).join(':');
     make('li',loc,frames);
    }
   }else make('p','没有可展示的调用栈。',node);
  });
 }
}
function entriesText(map){
 if(!map||typeof map!=='object'||Array.isArray(map))return '';
 return Object.entries(map).filter(([,v])=>typeof v==='string'||Number.isFinite(v))
  .map(([key,value])=>`${key}: ${value}`).join('\n');
}
const targetAddress=event=>event.details?.address||(event.targetOrigin&&event.route?event.targetOrigin+event.route:event.route)||
 (event.party==='third'?'跨站请求（未采集目标地址）':'目标地址未采集');
function networkDetails(parent,event){
 const d=event.details;
 const meta=make('dl','',parent);meta.className='network-meta';
 for(const [key,value] of [
  ['采集时页面',event.sourcePage||'这条记录没有保存页面位置'],
  ['目标地址',targetAddress(event)],
  ['采集来源',diagnosticSource(event)],
  ...(event.pathRef?[['同页接口编号',event.pathRef]]:[]),
  ['方法',event.method||'未采到 GET / POST 等方法'],
  ['HTTP 状态',event.status||'不可用'],
  ['耗时',Number.isFinite(event.durationMs)?event.durationMs+' ms':'不可用']
 ]){
  make('dt',key,meta);make('dd',value,meta);
 }
 const observation=headerPresence(event);
 if(observation){
  const seen=value=>value?'已观测到':'未观测到';
  make('p','请求头线索 · Authorization：'+seen(observation.authorization)+' · Cookie：'+seen(observation.cookie)+'（仅反映 Chrome 此事件可见的头名称）',parent);
 }
 if(event.initiator==='navigation'){make('p','页面导航只记录脱敏摘要，不保存表单内容。',parent);return;}
 const knownQuery=Array.isArray(event.queryKeys)?event.queryKeys:[];
 const values=new Map(Object.entries({...event.queryValues,...d?.query}));
 const pairs=Array.isArray(d?.queryPairs)?d.queryPairs.filter(pair=>Array.isArray(pair)&&pair.length===2&&
  typeof pair[0]==='string'&&(typeof pair[1]==='string'||Number.isFinite(pair[1])||pair[1]===null)):[];
 const paired=new Set(pairs.map(([key])=>key));
 const fallback=[...new Set([...knownQuery,...values.keys()])].filter(k=>!paired.has(k)).map(key=>[key,values.get(key)]);
 make('h4','查询参数',parent);
 if(pairs.length||fallback.length){
  const query=make('dl','',parent);query.className='network-meta';
  for(const [key,value] of [...pairs,...fallback]){make('dt',key,query);make('dd',value??'值已隐藏',query);}
 }else make('p','未记录可展示的参数，不代表原请求没有参数。',parent);
 if(!d){make('p','这条记录没有请求头或正文等详情。旧记录不会补录；页面摘要只保留浏览器已看到的有限字段。',parent);return;}
 if(d.truncated===true)make('p','部分内容因长度或安全规则未记录。',parent);
 for(const [label,content,unavailable] of [
  ['请求头',entriesText(d.requestHeaders)],
  ['请求体',d.requestBody],
  ['响应头',entriesText(d.responseHeaders)],
  ['响应体',d.responseBody,{
   captured:'记录中没有可展示的响应体。',
   unavailable:'浏览器未提供可读取的响应体，或此类型不在采集范围内。',
   failed:'读取响应体失败，已保留其他请求信息。'
  }[d.responseBodyState]]
 ]){
  make('h4',label,parent);
  if(typeof content==='string'&&content){
   const pre=make('pre',content,parent);pre.className='network-value';
  }else make('p',unavailable||'没有可展示的内容（可能为空、已省略或浏览器不可读取）。',parent);
 }
}
function networkRows(parent,events,created){
 const list=make('ol','',parent);list.className='network-rows';
 for(const event of events){
  const li=make('li','',list);
  const elapsed=Number.isFinite(event.at)&&Number.isFinite(created)?((Math.max(0,event.at-created))/1000).toFixed(1):null;
  const target=targetAddress(event);
  const type=event.initiator==='navigation'?'页面导航':event.initiator==='xmlhttprequest'?'XHR':'Fetch';
  const narrative=[event.method||type+'（方法未采到）',target,event.status?'HTTP '+event.status:'状态未采到',
    Number.isFinite(event.durationMs)?event.durationMs+' ms':null,elapsed!==null?'+'+elapsed+' 秒':null].filter(Boolean).join(' · ');
  const box=detailList(li,narrative,'',pane=>networkDetails(pane,event));
  if(event.sourcePage)make('small','采集时页面：'+event.sourcePage,box.querySelector?.('summary')||box.children[0]).className='network-source-line';
 }
}
function browseDiagnostics(parent,groups,created){
 const categories=make('div','',parent);categories.className='diagnostic-categories';
 const filters=make('div','',parent);filters.className='network-filters';
 const search=make('input','',filters);search.type='search';search.maxLength=100;
 search.setAttribute('aria-label','搜索当前分类');search.placeholder='搜索当前分类';
 const select=make('select','',filters);select.setAttribute('aria-label','筛选网络状态');
 for(const [value,label] of [['all','所有状态'],['2xx','成功 2xx'],['error','错误 4xx/5xx'],['unknown','状态不可用']])make('option',label,select).value=value;
 const shown=make('small','',filters);shown.setAttribute('aria-live','polite');
 const output=make('div','',parent);output.className='diagnostic-results';
 const pager=make('div','',parent);pager.className='diagnostic-pager';
 const prev=make('button','上一页',pager),next=make('button','下一页',pager);
 let active=groups.findIndex(([,events])=>events.length),page=0;
 const buttons=groups.map(([name,events],index)=>{
  const button=make('button',name+' '+events.length,categories);
  button.onclick=()=>{active=index;search.value='';select.value='all';reset();};
  return button;
 });
 function render(){
  const [name,events]=groups[active],network=name==='网络请求';
  buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===active)));
  select.hidden=!network;
  const term=(search.value||'').trim().toLowerCase();
  const matches=events.filter(event=>{
   const status=event.status;
   if(network&&select.value==='2xx'&&!(status>=200&&status<300))return false;
   if(network&&select.value==='error'&&!(status>=400&&status<600))return false;
   if(network&&select.value==='unknown'&&status)return false;
   if(!term)return true;
   const fields=network?[targetAddress(event),event.sourcePage,event.method,event.initiator,event.pathRef,status,diagnosticSource(event),...Object.keys(event.queryValues||{})]:
    [describe(summaryEvent(event)),event.kind,event.level,event.text,diagnosticSource(event)];
   return fields.filter(Boolean).join(' ').toLowerCase().includes(term);
  });
  const pages=Math.max(1,Math.ceil(matches.length/25));
  shown.textContent='显示 '+matches.length+'/'+events.length+' 条 · 第 '+(page+1)+'/'+pages+' 页';
  prev.disabled=page===0;next.disabled=page+1>=pages;
  output.replaceChildren();
  if(!matches.length){make('p','没有匹配的记录',output);return;}
  (network?networkRows:consoleRows)(output,matches.slice(page*25,page*25+25),created);
 }
 function reset(){page=0;render();}
 prev.onclick=()=>{if(!prev.disabled){page--;render();}};
 next.onclick=()=>{if(!next.disabled){page++;render();}};
 search.addEventListener('input',reset);select.addEventListener('change',reset);
 select.value='all';render();
}
function showDiagnostics(card,s,diagnostics){
 const mode=diagnosticMode(s);
 const browserRequested=s.capturePrefs?.debuggerDiagnostics===true;
 const label=browserRequested?'Chrome 高级诊断':{off:'关闭',errors:'仅异常',all:'全部'}[mode];
 const browserNotice=browserRequested?s.diagnosticsStatus?.message:null;
 const counts=diagnosticGroups.map(([title,kinds])=>[title,diagnostics.filter(({kind})=>kinds.has(kind))]);
 const noData=mode==='off'?'本次会话的诊断模式为关闭。请在设置中保存诊断模式，再点击「开始录制」创建新会话。':mode?
   '没有可见的诊断事件。只统计点击「开始录制」后，录制页面上新发生且浏览器可见的事件；设置更改从新会话生效。':
   '这条记录没有诊断摘要。旧会话不会补录；请保存诊断设置后点击「开始录制」创建新会话。';
 detailList(card,`网络请求与控制台（${diagnostics.length}${label?`，${label}`:''}）`,browserNotice?browserNotice+' '+noData:noData,diagnostics.length?details=>{
  if(browserNotice)make('p',browserNotice,details);
  browseDiagnostics(details,counts,s.created);
 }:null);
}
const videoRows=new Map();
const videoCopy={
 recording:['录制中','请回到录制标签页，从扩展工具栏结束视频。'],
 'saved-local':['已保存到本机','可随时在此播放。需要副本时，可在播放窗口下载 WebM。'],
 'pending-review':['旧版待审核','这段视频尚未保存到本机历史记录。'],
 'download-requested':['已发起下载','请到浏览器的下载记录中查找 WebM 文件。'],
 unavailable:['无法读取','没有找到可播放的本机文件。'],
 discarded:['已丢弃','这段视频不可下载。'],
 expired:['已过期','临时视频已清除，无法下载。'],
 'not-started':['未开始','这次会话没有启动视频录制。可检查视频选项与浏览器权限。'],
 unknown:['没有本地视频状态','较早的会话可能没有保留视频状态。']
};
function renderVideoRow(row,s){
 const value=s.videoStatus?.phase;
 const playable=s.videoAvailable===true;
 const status=value==='saved-local'&&!playable?'unavailable':Object.hasOwn(videoCopy,value)?value:'unknown';
 if(row.dataset.status===status&&row.dataset.playable===String(playable))return;
 row.replaceChildren();row.dataset.status=status;row.dataset.playable=String(playable);
 const [label,hint]=videoCopy[status];
 make('strong','视频：'+label,row);
 make('span',hint,row);
 if(playable){
  const review=make('button','播放视频',row);review.type='button';
  review.onclick=()=>action(review,async()=>{
   try{await send('videoReview',{sessionId:s.id});}
   finally{await refreshVideoRows();}
  });
 }
}
async function refreshVideoRows(){
 if(!videoRows.size)return;
 try{
  const items=await send('history');
  for(const item of items){const row=videoRows.get(item.id);if(row)renderVideoRow(row,item);}
 }catch{/* Explicit refresh still reports errors. */}
}
async function refresh(){
 const items=await send('history'), host=$('sessions');host.replaceChildren();videoRows.clear();
 $('count').textContent=`${items.length} 条记录`;
 if(!items.length){
  const empty=make('section','',host);empty.className='archive-empty';
  make('h2','还没有录制',empty);
  make('p','打开测试页，在工具栏点「开始录制」。完成后回到这里查看步骤和导出证据。',empty);
 }
 for(const s of items.sort((a,b)=>b.created-a.created)){
  const card=make('section','',host);card.className='card';
  const heading=make('div','',card);heading.className='archive-card-head';
  make('h2',s.initialOrigin||s.origin,heading);
  const state=make('span',({recording:'录制中',paused:'已暂停',stopped:'已结束'}[s.status]||'未知状态'),heading);
  state.className='archive-state';state.dataset.state=s.status;
  const context=make('p',new Date(s.created).toLocaleString(),card);context.className='archive-date';
  const stats=make('div','',card);stats.className='archive-metrics';
  const steps=s.events.filter(({kind})=>!diagnosticKind(kind));
  const diagnostics=s.events.filter(({kind})=>diagnosticKind(kind));
  make('span',`${steps.length} 个操作步骤`,stats);
  make('span',`${s.images.length} 张关键截图`,stats);
  make('span',`${diagnostics.length} 条诊断`,stats);
  if(s.capped)make('p','达到记录上限，后续事件未保存。',card);
  detailList(card,`查看操作步骤（${steps.length}）`,'该会话没有操作步骤。',steps.length?node=>rows(node,steps,s.created,true):null);
  showDiagnostics(card,s,diagnostics);
  const videoRow=make('div','',card);videoRow.className='archive-video';videoRow.setAttribute('aria-live','polite');
  videoRows.set(s.id,videoRow);renderVideoRow(videoRow,s);
  if(s.status!=='stopped'){make('p','请先在插件中结束录制，再导出。',card);continue;}
  const actions=make('div','',card);actions.className='archive-actions';
  const exp=make('button','导出证据 ZIP',actions);exp.className='rec-primary';
  exp.onclick=()=>action(exp,async()=>{
   const {images,screenshots,video,durationMs,notes}=await evidenceParts(s);
   const included=['操作步骤和录制摘要、问题单草稿、回放草稿',
    ...(images.length?[`${images.length} 张本地截图`]:[]),
    ...(diagnostics.length?[`${diagnostics.length} 条脱敏诊断（含已采集的网络或控制台详情）`]:[]),
    ...(video?[`会话 WebM 视频（${(video.size/(1024*1024)).toFixed(1)} MiB）及本地生成的 GIF`]:[])];
   if(!confirm(`导出此会话的证据 ZIP？文件只会下载到本机。\n包含：${included.join('；')}。${notes.length?'\n'+notes.join('；')+'。':''}\n分享前请检查内部信息和画面。`))return;
   let gif;
   if(video){
    let url;
    try{
     const prefs=await send('settings');url=URL.createObjectURL(video);
     exp.textContent='正在生成 GIF…';
     gif=await clipGIF(url,durationMs,prefs.gifSeconds??60,p=>{exp.textContent='正在生成 GIF '+p+'%';});
    }catch{notes.push('GIF 转换失败，已保留原始 WebM。');}
    finally{if(url)URL.revokeObjectURL(url);exp.textContent='导出证据 ZIP';}
   }
   const {videoStatus:_,videoAvailable:__,...exportable}=s; // Keep session.json on the concise summary schema.
   exportable.images=images;exportable.events=s.events.map(summaryEvent);
   const mode=diagnosticMode(s);
   const extras=[
    '- 采集范围：录制标签页中浏览器可见的脱敏网络、控制台及异常事件。',
    '- 采集状态：'+(s.diagnosticsStatus?.message||({off:'未开启',errors:'仅异常',all:'全部可见事件'}[mode]||'旧记录未保存设置'))+'；'+(diagnostics.length?diagnostics.length+' 条事件':'未保存事件')+'。',
    '- 网络正文的可用性见各请求的 responseBodyState。',
    ...(diagnostics.length?['- [脱敏网络与控制台诊断](diagnostics.json)']:[]),
    ...(video?['- [会话视频](video/session.webm)']:[]),
    ...(gif?['- [工单动图](video/session.gif)']:[]),
    ...notes.map(note=>'- '+note)
   ];
   const reportText=report(exportable)+(extras.length?'\n\n## 其他证据\n\n'+extras.join('\n')+'\n':'');
   const files=[['session.json',JSON.stringify({schemaVersion:1,...exportable},null,2)],['report.md',reportText],['replay.draft.spec.ts',replayDraft(exportable.events)]];
   if(diagnostics.length)files.push(['diagnostics.json',diagnosticJSON(s,diagnostics)]);
   files.push(...screenshots);
   if(video)files.push(['video/session.webm',video]);
   if(gif)files.push(['video/session.gif',gif]);
   downloadLocal(await zip(files),`qa-${s.id}.zip`);
  });
  if(diagnostics.length){
   const extra=make('button','导出脱敏诊断 JSON',actions);
   extra.onclick=()=>action(extra,async()=>{
    if(!confirm('导出此会话的脱敏网络和控制台诊断？报告可能包含内部站点和测试信息，请在分享前检查。文件只会下载到本机。'))return;
    downloadLocal(new Blob([diagnosticJSON(s,diagnostics)],{type:'application/json'}),`qa-${s.id}-diagnostics.json`);
   });
  }
  const del=make('button','删除本地记录',actions);del.className='danger';
  del.onclick=()=>action(del,async()=>{if(!confirm('确定删除这条录制及其本地截图和视频？此操作不会删除已下载的副本。'))return;await send('remove',{id:s.id});await refresh();});
 }
}
globalThis.addEventListener?.('focus',refreshVideoRows);
$('refresh').onclick=()=>safe(refresh);safe(refresh);
