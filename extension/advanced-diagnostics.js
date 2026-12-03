import './diagnostics-detail.js';
const MAX_BODY=8192, MAX_INFLIGHT=40;
const authName=/(?:^(?:key|jwt|sid|ticket|code_verifier|code_challenge|client_secret|access|refresh|otp|code|pin)$)|(roarand|samlrequest|samlresponse|relaystate|pass(?:word|wd)?|secret|token|authorization|credential|cookie|api[-_ ]?key|private[-_ ]?key|session|csrf|xsrf|signature|certificate|assertion|ssn|credit.?card)/i;
const authRoute=/(?:^|[\/_.-])(?:login|logout|sign[-_]?in|sign[-_]?out|oidc|cas|saml2?|oauth2?|auth(?:entication|orization)?|token|sso|session|keystone|credentials?|password|twostep|mfa)(?:$|[\/_.-])/i;
const mask='[已遮盖]';
const own=(o,k)=>Object.hasOwn(o,k)?o[k]:undefined;
const types=['Fetch','XHR'];
const methods=new Set('GET HEAD POST PUT PATCH DELETE OPTIONS'.split(' '));
export function cleanText(s,max=480){
 if(typeof s!=='string')return undefined;
 // Limit work before pattern matching; never persist partial strings past the bound.
 if(s.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s))return undefined;
 if(/(?:password|passwd|secret|token|authorization|credential|cookie|api[ _-]?key|session|signature|csrf|otp|bearer|basic)\b/i.test(s)
    ||/\b[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b|https?:\/\/|-----BEGIN|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b[\da-f]{24,}\b|[A-Za-z0-9_+\/-]{24,}={0,2}|\b(?:\d[ -]?){12,19}\b/i.test(s))return mask;
 return s;
}
function address(raw,origin){
 if(typeof raw!=='string'||raw.length>2048)return;
 let u,path;
 try{u=new URL(raw);path=decodeURIComponent(u.pathname);}catch{return;}
 if(u.origin!==origin||u.username||u.password||path.length>320||authRoute.test(path)||/[\x00-\x20\x7f\\?#]/.test(path))return;
 const route=path.split('/').map(s=>cleanText(s,80)??mask).join('/');
 const query=[];
 for(const [k,v] of u.searchParams){
   if(query.length===16)break;
   const key=cleanText(k,50);
   if(!key||key===mask||!/^[-\w.]+$/.test(key)||authName.test(key))continue;
   query.push([key,cleanText(v,96)??mask]);
 }
 return {route,address:origin+route,query,summaryRoute:globalThis.__qaDiagnosticDetail.fromURL(u).route};
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const trace=/^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i;
const region=/^(?:us|eu|ap|cn|sa|ca|af|me)-(?:north|south|east|west|central|northeast|northwest|southeast|southwest)-[1-9]$/;
function businessId(name,value){
 if(typeof value!=='string'||value.length>36||value.trim()!==value)return mask;
 if(uuid.test(value))return value;
 if(name==='x-client-trace-id'&&trace.test(value))return value;
 if(name==='region-id'&&region.test(value))return value;
 return mask;
}
const businessHeaders=new Set(['cloud-id','region-id','x-client-trace-id']);
function observedHeaderNames(headers){
 const names=Object.keys(headers||{}).map(key=>key.toLowerCase());
 return {authorization:names.includes('authorization'),cookie:names.includes('cookie')};
}
function cleanHeaders(raw){
 if(!raw||typeof raw!=='object')return undefined;
 const output=Object.create(null);
 for(const [k,v] of Object.entries(raw).slice(0,40)){
   const name=k.toLowerCase();
   if(!/^[-a-z0-9]{1,48}$/.test(name)||authName.test(name)||
     /^(set-|proxy-|sec-|location$|referer$|origin$|www-authenticate$|forwarded$|x-forwarded|x-auth|cf-|via$)/i.test(name))continue;
   const value=businessHeaders.has(name)?businessId(name,v):cleanText(v,220);
   if(value!==undefined)output[name]=value;
 }
 return Object.keys(output).length?output:undefined;
}
function objectValue(v,depth,budget,businessJSON=false){
 if(--budget.left<0||depth>4)return mask;
 if(v===null||typeof v==='boolean')return v;
 if(typeof v==='number')return Number.isFinite(v)&&Math.abs(v)<1e12?v:mask;
 if(typeof v==='string')return cleanText(v,240)??mask;
 if(Array.isArray(v))return v.slice(0,16).map(x=>objectValue(x,depth+1,budget));
 if(!v||typeof v!=='object')return mask;
 const out=Object.create(null);
 for(const [k,x] of Object.entries(v).slice(0,24)){
   if(!/^[a-zA-Z0-9_.-]{1,48}$/.test(k)||authName.test(k)||cleanText(k)!==k||['__proto__','constructor','prototype'].includes(k))continue;
   if(k==='conversation_id'){
     out[k]=businessJSON&&depth===0?businessId(k,x):mask;
   }else{
     out[k]=objectValue(x,depth+1,budget);
   }
 }
 return out;
}
function objectPreview(p,depth=0,budget={left:25}){
 if(!p||typeof p!=='object'||depth>2||budget.left<=0||!Array.isArray(p.properties))return undefined;
 const out=Object.create(null);
 for(const item of p.properties.slice(0,12)){
   if(--budget.left<0)break;
   const k=item?.name;
   if(typeof k!=='string'||!/^[-a-zA-Z0-9_.]{1,48}$/.test(k)||authName.test(k)||cleanText(k)!==k||
      ['__proto__','constructor','prototype'].includes(k))continue;
   if(item.type==='string')out[k]=cleanText(item.value,140)??mask;
   else if(item.type==='number'&&typeof item.value==='string'&&item.value.length<14)out[k]=objectValue(Number(item.value),0,{left:1});
   else if(item.type==='boolean'&&['true','false'].includes(item.value))out[k]=item.value==='true';
   else if(item.subtype==='null')out[k]=null;
   else if(item.type==='object'&&item.valuePreview){const nested=objectPreview(item.valuePreview,depth+1,budget);if(nested)out[k]=nested;}
 }
 return Object.keys(out).length?out:undefined;
}
function preview(body,type){
 if(typeof body!=='string'||body.length>MAX_BODY||typeof type!=='string'||new TextEncoder().encode(body).length>MAX_BODY)return;
 if(!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(type))return;
 let parsed;
 try{parsed=JSON.parse(body);}catch{return;}
 if(!parsed||typeof parsed!=='object')return;
 const result=JSON.stringify(objectValue(parsed,0,{left:90},true));
 if(result.length<=4096)return result;
}
const pickHeader=(raw,key)=>{if(!raw||typeof raw!=='object')return;return Object.entries(raw).slice(0,50).find(([k])=>k.toLowerCase()===key)?.[1];};
const consoleLevels={debug:'debug',log:'log',info:'info',warning:'warn',warn:'warn',error:'error',assert:'error'};
const allowedCommands=new Set(['Page.getFrameTree','Page.enable','Runtime.enable','Network.enable','Network.getResponseBody']);
const fallback=(message='高级诊断未连接。浏览器未提供可确认的原因。')=>({phase:'fallback',message});
export function createAdvancedDiagnostics(chrome,{record,notice,now=Date.now}){
 const api=chrome.debugger;
 let run=null;
 const send=(r,name,p)=>{if(!allowedCommands.has(name))throw Error('Unsupported diagnostics command');return api.sendCommand(r.target,name,p);};
 const live=r=>r===run;
 const active=(r)=>live(r)&&r.ready&&!r.limited;
 const sourceMatches=(r,s)=>!!r&&r.target.tabId===s?.tabId&&!s.sessionId;
 async function stop(reason, only){
   const r=run;
   if(!r||(only!==undefined&&r.target.tabId!==only))return;
   run=null;r.ready=false;r.requests.clear();r.contexts.clear();
   if(r.attached)try{await api.detach(r.target);}catch{}
   if(reason)notice(r.id,fallback(reason));
 }
 function limit(r,reason){
   if(r.limited)return;
   r.limited=true;
   notice(r.id,fallback('高级诊断已达本次'+reason+'上限，后续继续保留普通诊断摘要。'));
 }
 function emit(r,row){
   if(!active(r)||r.rows>=r.maxRows)return;
   const bytes=new TextEncoder().encode(JSON.stringify(row)).length;
   if(bytes>18000)return;
   if(r.bytes+bytes>r.maxBytes){limit(r,'容量（'+Math.round(r.maxBytes/1024)+' KiB）');return;}
   r.bytes+=bytes;r.rows++;
   record(r,{source:'browser',...row});
   if(r.rows>=r.maxRows)limit(r,'条数（'+r.maxRows+' 条）');
 }
 api?.onDetach?.addListener((source)=>{
   const r=run;
   if(!sourceMatches(r,source))return;
   r.attached=false;
   void stop('浏览器已断开高级诊断；若打开了 DevTools，请关闭后重新开始。普通记录仍可继续。');
 });
 const stackOf=(frames,r)=>(Array.isArray(frames)?frames.slice(0,5):[]).flatMap(frame=>{
   const data=address(frame?.url,r.origin);
   if(!data)return [];
   const coord=n=>Number.isInteger(n)&&n>=0&&n<1000000?n+1:undefined;
   return [{route:data.route,line:coord(frame.lineNumber),column:coord(frame.columnNumber)}];
 });
 function runtime(r,name,p){
   if(name==='Runtime.executionContextCreated'){
     const c=p.context;
     if(c?.auxData?.frameId===r.frame&&c.auxData.isDefault===true&&c.origin===r.origin&&Number.isInteger(c.id)&&r.contexts.size<10)r.contexts.add(c.id);
   }else if(name==='Runtime.executionContextsCleared'){
     r.contexts.clear();
   }else if(name==='Runtime.executionContextDestroyed'){
     r.contexts.delete(p.executionContextId);
   }else if(name==='Runtime.consoleAPICalled'){
     const level=own(consoleLevels,p.type);
     if(!active(r)||!level||!r.contexts.has(p.executionContextId)||!Number.isFinite(p.timestamp)||p.timestamp<r.started)return;
     const args=(Array.isArray(p.args)?p.args.slice(0,5):[]).flatMap(a=>{
       if(a?.type==='string')return [cleanText(a.value,300)??mask];
       if(a?.type==='number'||a?.type==='boolean')return [objectValue(a.value,0,{left:1})];
       // Only inline Chromium previews. Never dereference handles, getters or unreviewed descriptions.
       if(a?.type==='object'){const value=objectPreview(a.preview);if(value)return [value];}
       return [];
     });
     const text=args.length?args.map(x=>typeof x==='object'?JSON.stringify(x):String(x)).join(' ').slice(0,600):undefined;
     const stack=stackOf(p.stackTrace?.callFrames,r);
     emit(r,{kind:'console',level,...(text&&{text}),...(stack.length&&{stack})});
   }else if(name==='Runtime.exceptionThrown'){
     const e=p.exceptionDetails;
     if(!active(r)||!r.contexts.has(e?.executionContextId)||!Number.isFinite(p.timestamp)||p.timestamp<r.started)return;
     const text=cleanText(e.text,200);
     const stack=stackOf(e.stackTrace?.callFrames,r);
     emit(r,{kind:'scriptError',...(text&&{text}),...(stack.length&&{stack})});
   }
 }
 async function done(r,p,failure){
   const e=r.requests.get(p.requestId);
   if(!e)return;
   r.requests.delete(p.requestId);
   if(!active(r)||!e.response&&!failure)return;
   const response=e.response;
   const durationMs=Number.isFinite(p.timestamp)?Math.max(0,Math.min(120000,Math.round((p.timestamp-e.started)*1000))):0;
   const base={kind:'network',initiator:e.initiator,party:'first',method:e.method,route:e.summaryRoute,durationMs,
     ...(response?.status&&{status:response.status}),...(e.headerPresence&&{headerPresence:e.headerPresence})};
   if(e.document||response?.private){emit(r,base);return;}
   let availability=failure?'failed':'unavailable';
   const details={address:e.address,queryPairs:e.query,...(e.requestHeaders&&{requestHeaders:e.requestHeaders}),
     ...(e.requestBody&&{requestBody:e.requestBody}),...(response?.headers&&{responseHeaders:response.headers})};
   const safeSize=e.decoded>0&&e.decoded<=MAX_BODY||e.decoded===0&&response?.size>0&&response.size<=MAX_BODY&&!response.encoded;
   if(response&&safeSize&&p.encodedDataLength>0&&p.encodedDataLength<=MAX_BODY+4096&&/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(response.type||'')&&r.bodyReads<70){
     r.bodyReads++;
     let deadline;
     try{
       const data=await Promise.race([send(r,'Network.getResponseBody',{requestId:p.requestId}),
         new Promise(resolve=>{deadline=setTimeout(()=>resolve(null),500);})]);
       const body=!data?.base64Encoded&&preview(data?.body,response.type);
       if(body){details.responseBody=body;availability='captured';}
     }catch{}finally{clearTimeout(deadline);}
   }
   if(!active(r)||e.generation!==r.generation)return;
   details.responseBodyState=availability;
   emit(r,{...base,details});
 }
 api?.onEvent?.addListener((s,name,p)=>{
   const r=run;
   if(!sourceMatches(r,s)||!p)return;
   if(name==='Page.frameNavigated'&&!p.frame?.parentId){
     const frame=p.frame;
     if(!frame?.id||frame.unreachableUrl||!address(frame.url,r.origin)){
       void stop('已离开原测试站点或进入受限页面；高级诊断已断开。普通记录按站点权限继续。',r.target.tabId);
       return;
     }
     if(r.frame!==frame.id)r.contexts.clear();
     r.frame=frame.id;
     r.generation++;
     // Keep only the new page's main document summary; do not read bodies
     // associated with outstanding requests from the previous document.
     for(const [key,e] of r.requests)if(!e.document||!e.loaderId||e.loaderId!==frame.loaderId)r.requests.delete(key);
     return;
   }
   if(name.startsWith('Runtime.')){runtime(r,name,p);return;}
   if(!active(r)||!name.startsWith('Network.')||typeof p.requestId!=='string'||p.requestId.length>80)return;
   if(name==='Network.requestWillBeSent'){
     const previous=r.requests.get(p.requestId);
     if(p.redirectResponse)r.requests.delete(p.requestId);
     const document=p.type==='Document';
     if((!document&&!types.includes(p.type))||p.frameId!==r.frame||!address(p.documentURL,r.origin)||!Number.isFinite(p.wallTime)||p.wallTime*1000<r.started||
        !Number.isFinite(p.timestamp)||r.requests.size>=MAX_INFLIGHT||r.rows>=r.maxRows)return;
     const q=p.request, a=address(q?.url,r.origin);
     if(!a||!methods.has(q?.method))return;
     if(p.redirectResponse){
       const prior=address(p.redirectResponse.url,r.origin);
       const status=p.redirectResponse.status;
       if(!document||!previous?.document||!p.loaderId||previous.loaderId!==p.loaderId||
          !prior||prior.address!==previous.address||JSON.stringify(prior.query)!==JSON.stringify(previous.query)||
          ![301,302,303,307,308].includes(status))return;
       emit(r,{kind:'network',initiator:'navigation',party:'first',method:previous.method,
         route:previous.summaryRoute,status,durationMs:Math.max(0,Math.min(120000,Math.round((p.timestamp-previous.started)*1000)))});
     }
     r.requests.set(p.requestId,{...a,method:q.method,initiator:document?'navigation':p.type==='XHR'?'xmlhttprequest':'fetch',started:p.timestamp,decoded:0,
       generation:r.generation,document,loaderId:p.loaderId,
       ...(!document&&{headerPresence:observedHeaderNames(q.headers),requestHeaders:cleanHeaders(q.headers),requestBody:preview(q.postData,pickHeader(q.headers,'content-type'))})});
   }else if(name==='Network.responseReceived'){
     const e=r.requests.get(p.requestId);
     if(!e)return;
     const response=p.response,status=response?.status;
     const a=address(response?.url,r.origin);
     if(!a||!Number.isInteger(status)||status<100||status>599||
       a.address!==e.address||JSON.stringify(a.query)!==JSON.stringify(e.query)){
       r.requests.delete(p.requestId);return;
     }
     if(e.document){e.response={status};return;}
     if(status===401||status===403){
       e.response={status,private:true};delete e.requestHeaders;delete e.requestBody;delete e.address;delete e.query;return;
     }
     const rawSize=pickHeader(response.headers,'content-length');
     e.response={status,headers:cleanHeaders(response.headers),size:typeof rawSize==='string'&&/^\d{1,5}$/.test(rawSize)?Number(rawSize):0,
       encoded:!!pickHeader(response.headers,'content-encoding'),type:pickHeader(response.headers,'content-type')};
   }else if(name==='Network.dataReceived'){
     const e=r.requests.get(p.requestId);
     if(e&&Number.isInteger(p.dataLength)&&p.dataLength>0)e.decoded=Math.min(MAX_BODY+1,e.decoded+p.dataLength);
   }else if(name==='Network.loadingFinished'||name==='Network.loadingFailed'){
     void done(r,p,name==='Network.loadingFailed');
   }
 });
 return {matches:(id)=>run?.id===id&&run.ready,isCapturing:id=>run?.id===id&&active(run),owns:tabId=>run?.target.tabId===tabId,allowsURL:(tabId,url)=>run?.target.tabId===tabId&&!!address(url,run.origin),
   stop,async start({id,tabId,origin,capturePrefs},valid){
     if(!api?.attach||!api?.sendCommand)return fallback('此扩展版本或浏览器不支持高级诊断，已保留普通记录。');
     await stop();
     if(run||!valid())return fallback('标签页已变化，未启用高级诊断。');
     const maxRows=capturePrefs?.advancedRows??1000;
     const maxBytes=Math.floor(maxRows*4194304/1000);
     const r={id,origin,maxRows,maxBytes,target:{tabId},requests:new Map(),contexts:new Set(),started:now(),generation:0,rows:0,bodyReads:0,bytes:0};
     run=r;
     try{
       await api.attach(r.target,'1.3');r.attached=true;
       if(!live(r)){try{await api.detach(r.target);}catch{}return fallback('录制已变化，未启用高级诊断。');}
       if(!valid())throw Error();
       const tree=await send(r,'Page.getFrameTree');
       if(!live(r)||!valid()||typeof tree?.frameTree?.frame?.id!=='string')throw Error();
       const frame=tree.frameTree.frame;
       if(!address(frame.url,origin))throw Error();
       r.frame=frame.id;
       await send(r,'Page.enable');
       if(!live(r)||!valid())throw Error();
       await send(r,'Runtime.enable');
       if(!live(r)||!valid())throw Error();
       await send(r,'Network.enable',{maxTotalBufferSize:MAX_BODY*12,maxResourceBufferSize:MAX_BODY,maxPostDataSize:MAX_BODY});
       if(!live(r)||!valid())throw Error();
       r.ready=true;
       return {phase:'active',message:'浏览器高级诊断已连接，只记录当前测试站点的脱敏数据。'};
     }catch{
       if(live(r))await stop();
       return fallback();
     }
   }};
}
