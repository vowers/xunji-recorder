(() => {
 // This file is both a classic content script and a module side-effect import.
 // No caller can promote arbitrary page strings to report fields.
 if(globalThis.__qaDiagnosticDetail)return;
 const masked=':redacted';
 const safeSegments=new Set('api rest graphql rpc v1 v2 v3 v4 v5 v6 versions status health healthz readiness livez metrics ping info openapi swagger docs search query list count detail stats filters config resources resource alarms alarm events event monitoring monitor projects project orders order instances instance jobs job tasks task users user groups group roles role tenants tenant inventories inventory logs log profile profiles account accounts organization organizations department departments team teams directory directories permissions menu menus capabilities preferences settings notifications extensions members member entitlement entitlements catalog catalogs lookup resolve validate summary summaries logs log service services cluster clusters nodes node pods pod workloads workload namespaces namespace dashboard dashboards alerts alert rules rule policies policy reports report tests test fixture index.html diagnostics.html missing-qa-fixture.json'.split(' '));
 const safeQueryKeys=['page','pageSize','pageNum','pageNumber','size','limit','offset','sort','order','direction','ascending','descending','fields','include','exclude','lang','locale','format','version','fixture'];
 const summaryLabels=Object.freeze({network:'网络请求失败',timeout:'操作超时',validation:'参数或表单校验失败',permission:'权限或登录限制',
   notFound:'目标不存在',assertion:'断言失败',deprecation:'兼容性或弃用提示',qaFixture:'测试夹具示例'});
 const patterns=[
   ['qaFixture',/^(?:synthetic fixture|synthetic-qa-fixture)(?:\s|$)/i],
   ['timeout',/\b(?:timed?\s*out|timeout)\b|超时/i],
   ['network',/failed\s+to\s+fetch|\bnetwork\s*(?:error|failed)\b|请求失败|网络错误/i],
   ['permission',/\b(?:unauthorized|forbidden|permission denied|access denied)\b|未授权|权限不足|拒绝访问/i],
   ['notFound',/\bnot found\b|不存在|未找到/i],
   ['validation',/\b(?:validation (?:error|failed)|invalid (?:argument|parameter|input|form))\b|校验失败|参数无效/i],
   ['assertion',/\bassert(?:ion)? (?:error|failed)\b|断言失败/i],
   ['deprecation',/\bdeprecat(?:ed|ion)\b|弃用/i]
 ];
 const cleanSummary=value=>typeof value==='string'&&Object.hasOwn(summaryLabels,value)?value:undefined;
 const cleanQueryKeys=keys=>{
   if(!Array.isArray(keys)||keys.length>64)return undefined;
   const result=safeQueryKeys.filter(key=>keys.includes(key)).slice(0,8);
   return result.length?result:undefined;
 };
 const cleanRoute=route=>{
   if(typeof route!=='string'||!route.startsWith('/')||route.length>320)return undefined;
   if(route==='/')return route;
   const segments=route.slice(1).split('/');
   return segments.length<=12&&segments.every(s=>s===masked||safeSegments.has(s))?route:undefined;
 };
 function fromURL(url){
   const parts=url.pathname.split('/').filter(Boolean);
   const route=parts.length>12?'/' + [...parts.slice(0,11).map(s=>safeSegments.has(s)?s:masked),masked].join('/'):
     parts.length?'/' + parts.map(s=>safeSegments.has(s)?s:masked).join('/'):'/';
   const queryKeys=safeQueryKeys.filter(key=>url.searchParams.has(key)).slice(0,8);
   return {route,...(queryKeys.length?{queryKeys}:{})};
 }
 function summarize(value){
   if(typeof value!=='string')return undefined;
   const subject=value.slice(0,160);
   return patterns.find(([,re])=>re.test(subject))?.[0];
 }
 // Closed value sets prevent arbitrary strings (including credentials) crossing the bridge.
 const methods=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
 const auth=/(?:auth|login|logout|signin|sign-in|sso|oauth|saml|token|session|cookie|secret|password|credential|apikey|api-key|keycloak|identity|keystone)/i;
 const queryNums=new Set(['page','pageSize','pageNum','pageNumber','size','limit','offset']);
 const enums={order:['asc','desc'],direction:['asc','desc'],sort:['name','status','created','updated','time'],
   ascending:['true','false'],descending:['true','false'],lang:['en','zh','en-US','zh-CN'],locale:['en','zh','en-US','zh-CN'],
   format:['json','xml','text'],version:['v1','v2','v3','v4','v5','v6']};
 const headerValues={'content-type':['application/json','application/problem+json','application/x-www-form-urlencoded','text/plain','text/html','application/xml'],
   accept:['application/json','application/problem+json','text/plain','application/xml','*/*']};
 const bodyNumbers=new Set([...queryNums,'total','count','status']);
 const bodyEnums={...enums,status:['ok','success','error','failed','pending','running','active','inactive'],
   code:['OK','INVALID_ARGUMENT','NOT_FOUND','CONFLICT','VALIDATION_ERROR','INTERNAL_ERROR','TIMEOUT']};
 const own=(o,k)=>Object.hasOwn(o,k)?o[k]:undefined;
 const bounded=(v,max)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=max;
 function cleanBody(text){
   if(typeof text!=='string'||text.length>4096)return undefined;
   let body;
   try{body=JSON.parse(text);}catch{return undefined;}
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length>32)return undefined;
   const out={};
   for(const [k,v] of Object.entries(body)){
     if((bodyNumbers.has(k)&&bounded(v,10000000))||own(bodyEnums,k)?.includes(v)||(['success','enabled','hasMore'].includes(k)&&typeof v==='boolean'))out[k]=v;
   }
   return Object.keys(out).length?JSON.stringify(out):undefined;
 }
 function cleanHeaders(o){
   if(!o||typeof o!=='object'||Array.isArray(o))return undefined;
   const out={};
   for(const [k,values] of Object.entries(headerValues)){
     const v=own(o,k);
     if(values.includes(v))out[k]=v;
   }
   return Object.keys(out).length?out:undefined;
 }
 function cleanQuery(o){
   if(!o||typeof o!=='object'||Array.isArray(o))return undefined;
   const out={};
   for(const k of safeQueryKeys){
     const v=own(o,k);
     if((queryNums.has(k)&&typeof v==='string'&&/^(0|[1-9]\d{0,5})$/.test(v))||own(enums,k)?.includes(v))out[k]=v;
   }
   return Object.keys(out).length?out:undefined;
 }
 function cleanNetwork(o){
   if(!o||typeof o!=='object'||Array.isArray(o))return undefined;
   const fields={query:cleanQuery(o.query),requestHeaders:cleanHeaders(o.requestHeaders),responseHeaders:cleanHeaders(o.responseHeaders),
     requestBody:cleanBody(o.requestBody),responseBody:cleanBody(o.responseBody)};
   return Object.values(fields).some(Boolean)?Object.fromEntries(Object.entries(fields).filter(([,v])=>v)):undefined;
 }
 function observableURL(url){
   if(url.origin!==location.origin||url.username||url.password||url.pathname.length>240||url.search.length>2048)return false;
   try{return !auth.test(decodeURIComponent(url.pathname));}catch{return false;}
 }
 const safeURL=url=>observableURL(url)&&url.pathname.split('/').some(x=>['api','rest','graphql','rpc'].includes(x));
 globalThis.__qaDiagnosticDetail=Object.freeze({cleanRoute,cleanQueryKeys,cleanSummary,fromURL,summarize,summaryLabels,methods: Object.freeze([...methods]),safeURL,observableURL,cleanNetwork,cleanQuery,headerValues});
})();
