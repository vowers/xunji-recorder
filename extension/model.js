import './diagnostics-detail.js';
import {cleanLocator} from './replay.js';
export const MAX_EVENTS = 3000, MAX_IMAGES = 20, MAX_IMAGE_BYTES = 3e6;
export function originOf(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : null; }
  catch { return null; }
}
export function accepts(s, tab, url, token) {
  return s?.status === 'recording' && s.tabId === tab && !!s.token && s.token === token && s.origin === originOf(url);
}
const tags = new Set('a button input select textarea label form summary div span li svg dialog'.split(' '));
const roles = new Set('button link checkbox radio combobox textbox tab menuitem dialog option'.split(' '));
export const intents = Object.freeze({username:'账号',email:'邮箱',login:'登录',search:'搜索',submit:'提交',confirm:'确认',cancel:'取消',next:'下一步',previous:'返回',remember:'记住账号',checkbox:'复选框',radio:'单选项',select:'下拉选择',field:'表单字段'});
export function eventFrom(msg) {
  const { kind, tag, role, key, intent, checked } = msg;
  if (!['click','edit','submit','key','spa','navigate','scroll'].includes(kind)) return null;
  if (kind === 'key' && !['Enter','Escape','Tab'].includes(key)) return null;
  const locator=msg.quality==='ambiguous'?null:cleanLocator(msg.locator);
  const quality=['unmarked','ambiguous'].includes(msg.quality)||msg.quality==='unique'&&['qa','testid'].includes(locator?.kind)?msg.quality:undefined;
  const inputType=tag==='input'&&['text','search','email','url','tel','number','checkbox','radio','submit','button'].includes(msg.inputType)?msg.inputType:undefined;
  return { kind, ...(quality&&{quality}), ...(inputType&&{inputType}), ...(locator&&{locator}), ...(tags.has(tag) && {tag}), ...(roles.has(role) && {role}), ...(kind === 'key' && {key}), ...(Object.hasOwn(intents,intent)&&{intent}), ...(kind==='edit'&&['checkbox','radio','remember'].includes(intent)&&typeof checked==='boolean'&&{checked}) };
}
export function diagnosticFrom(msg, {summaryOnly=false}={}){
  if(msg.kind==='console'){
    if(!['debug','log','info','warn','error'].includes(msg.level))return null;
    const summary=globalThis.__qaDiagnosticDetail.cleanSummary(msg.summary);
    return {kind:'console',level:msg.level,...(summary&&{summary})};
  }
  if(msg.kind==='windowError')return {kind:'scriptError'};
  if(msg.kind==='unhandledRejection')return {kind:'promiseError'};
  if(msg.kind!=='resource'||!['fetch','xmlhttprequest'].includes(msg.initiator)||!['first','third'].includes(msg.party))return null;
  const n=msg.durationMs;
  if(typeof n!=='number'||!Number.isFinite(n)||n<0)return null;
  const status=msg.status;
  const route=msg.party==='first'?globalThis.__qaDiagnosticDetail.cleanRoute(msg.route):null;
  const queryKeys=route?globalThis.__qaDiagnosticDetail.cleanQueryKeys(msg.queryKeys):null;
  const ordinary=route&&(Number.isInteger(status)&&status!==401&&status!==403);
  const enriched=ordinary&&msg.route.split('/').some(s=>['api','rest','graphql','rpc'].includes(s));
  const method=ordinary&&!summaryOnly&&globalThis.__qaDiagnosticDetail.methods.includes(msg.method)?msg.method:null;
  const fields=method&&enriched?globalThis.__qaDiagnosticDetail.cleanNetwork(msg.details):null;
  const queryValues=ordinary&&!summaryOnly&&queryKeys?.length&&msg.queryValues&&typeof msg.queryValues==='object'?
    globalThis.__qaDiagnosticDetail.cleanQuery(Object.fromEntries(queryKeys.filter(k=>Object.hasOwn(msg.queryValues,k)).map(k=>[k,msg.queryValues[k]]))):null;
  const pathRef=ordinary&&route.includes(':redacted')&&typeof msg.pathRef==='string'&&/^[0-9a-f]{8}-[1-9][0-9]{0,2}$/.test(msg.pathRef)?msg.pathRef:null;
  return {kind:'network',...(pathRef&&{pathRef}),...(method&&{method}),...(fields&&{details:fields}),...(queryValues&&{queryValues}),initiator:msg.initiator,party:msg.party,durationMs:Math.min(120000,Math.round(n/10)*10),
    ...(Number.isInteger(status)&&status>=100&&status<=599&&{status}),...(route&&{route}),...(queryKeys?.length&&{queryKeys})};
}
export const labels = {console:'控制台级别',scriptError:'未捕获脚本异常',promiseError:'未处理 Promise 拒绝',network:'网络请求', click:'点击',edit:'修改字段（未记录内容）',submit:'提交表单',key:'按键',spa:'站内路由变化',navigate:'打开或刷新页面',scroll:'滚动',originChange:'用户确认后切换站点',autoOriginChange:'切换到已预授权站点'};
export function describe(e) {
  if(e.kind==='console')return [labels.console,e.level,globalThis.__qaDiagnosticDetail.summaryLabels[globalThis.__qaDiagnosticDetail.cleanSummary(e.summary)]].filter(Boolean).join(' · ');
  if(e.kind==='network')return [labels.network,e.initiator==='navigation'?'页面导航':e.initiator==='xmlhttprequest'?'XHR':'fetch',e.party==='first'?'同源':'跨源',
    e.method,e.status?'HTTP '+e.status:'状态不可见',Number.isFinite(e.durationMs)?e.durationMs+' ms':null,
    e.targetOrigin&&e.route?e.targetOrigin+e.route:e.route,e.sourcePage?'采集时页面：'+e.sourcePage:null,Array.isArray(e.queryKeys)&&e.queryKeys.length?'参数：'+e.queryKeys.join('、'):null].filter(Boolean).join(' · ');
  const quality={unique:'唯一标记',ambiguous:'标记不唯一，需人工定位',unmarked:'无受支持的 QA 标记'};
  const target=cleanLocator(e.locator);
  const hint=e.quality==='unique'&&target?(target.kind==='qa'?'data-qa=':'data-testid=')+target.value:null;
  return [Number.isInteger(e.tabNumber)?'标签 '+e.tabNumber:null,Number.isInteger(e.pageNumber)?'页面 '+e.pageNumber:null,labels[e.kind],Object.hasOwn(intents,e.intent)?intents[e.intent]:(e.tag||''),e.role,e.inputType,quality[e.quality],hint,e.key,['originChange','autoOriginChange'].includes(e.kind)?e.origin:null,typeof e.checked==='boolean'?(e.checked?'已选中':'已取消选中'):''].filter(Boolean).join(' · ');
}
export function report(s) {
  return ['# 测试问题草稿','','- 测试站点：'+(s.initialOrigin||s.origin),'- 开始时间：'+new Date(s.created).toISOString(),'','## 操作记录','',...s.events.map((e,i)=>`${i+1}. ${describe(e)}`),'','## 截图','',...s.images.map((i,n)=>`- [截图 ${n+1}](screenshots/${i.id}.png)${i.trigger==='error'?' · 异常':i.trigger==='navigation'?' · 跳转':''}`),'','## 预期结果','','## 实际结果',''].join('\n');
}

// Chrome host match patterns cannot scope to a port. The recorder separately
// compares the normalized exact origin, including its port, before binding.
export function autoDestination(value) {
  try {
    const u=new URL(value);
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash||
      !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(u.hostname))return null;
    return {origin:u.origin, pattern:u.protocol+'//'+u.hostname+'/*'};
  }catch{return null;}
}
