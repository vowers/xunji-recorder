(() => {
 // MAIN world: never transmit raw page data. This bridge is untrusted at both receivers.
 if(globalThis.__qaNetworkDiagnostics)return;
 const rules=globalThis.__qaDiagnosticDetail;
 const eventName='qa-recorder:network:v1';
 const dispatch=globalThis.dispatchEvent.bind(globalThis), EventClass=globalThis.CustomEvent;
 let run, patches=[];
 const XHR=globalThis.XMLHttpRequest?.prototype;
 const rawHeaders=globalThis.Headers;
 const rawRequest=globalThis.Request;
 const rawURL=globalThis.URL;
 const rawNow=performance.now.bind(performance);
 const rawObserve=globalThis.PerformanceObserver;
 const xhrHeader=XHR?.getResponseHeader;
 function headers(read) {
   const out={};
   for(const [name,allowed] of Object.entries(rules.headerValues)){
     const v=read(name);
     if(typeof v!=='string'||v.length>100)continue;
     const type=v.split(';',1)[0].trim().toLowerCase();
     if(allowed.includes(type))out[name]=type;
   }
   return out;
 }
 function ownValue(obj,key){
   if(!obj||typeof obj!=='object')return undefined;
   const d=Object.getOwnPropertyDescriptor(obj,key);
   if(d&&!Object.hasOwn(d,'value'))throw Error();
   return d?.value;
 }
 function known(method,value,requestHeaders,body,start=rawNow()) {
   if(!run||run.records.length>=100||typeof method!=='string'||typeof value!=='string'||value.length>2400)return;
   method=method.toUpperCase();
   if(!rules.methods.includes(method))return;
   const url=new rawURL(value,document.baseURI);
   if(!rules.observableURL(url))return;
   url.hash='';
   const detailed=rules.safeURL(url);
   const request={};
   for(const k of detailed?(rules.fromURL(url).queryKeys||[]):[])if(url.searchParams.getAll(k).length===1)request[k]=url.searchParams.get(k);
   const details=detailed?rules.cleanNetwork({query:request,requestHeaders,requestBody:requestHeaders?.['content-type']==='application/json'?body:undefined}):undefined;
   return {run,url:url.href,method,detailed,details,start,done:false,invalid:false};
 }
 function match(state,list) {
   if(run!==state)return;
   const resource=list.getEntries().slice(0,120);
   for(const e of resource){
     if((e.initiatorType!=='fetch'&&e.initiatorType!=='xmlhttprequest')||e.startTime<state.started)continue;
     // Join only an unambiguous request in the original document. No raw identifier leaves MAIN.
     const candidates=state.records.filter(r=>r.initiator===e.initiatorType&&r.url===e.name&&e.startTime-r.start>=-1&&e.startTime-r.start<20);
     if(candidates.length!==1||resource.filter(other=>other.name===e.name&&other.initiatorType===e.initiatorType&&Math.abs(other.startTime-e.startTime)<20).length!==1)continue;
     const r=candidates[0];
     setTimeout(()=>{
       if(run!==state||r.used||!r.done||r.invalid||state.sent>=100)return;
       r.used=true;state.sent++;
       const details=rules.cleanNetwork(r.details);
       try{dispatch(new EventClass(eventName,{detail:JSON.stringify({start:e.startTime,initiator:e.initiatorType,method:r.method,...(details&&{details})})}));}catch{}
     },30);
   }
   state.records=state.records.filter(r=>!r.used&&rawNow()-r.start<120000);
 }
 function complete(record,status,responseURL,responseHeaders,responseBody){
   if(record.run!==run)return;
   record.done=true;
   record.invalid=responseURL!==record.url||(run.mode==='errors'&&status<400)||status===401||status===403;
   if(!record.invalid&&record.detailed)record.details={...record.details,responseHeaders,responseBody};
 }
 function patch(object,key,wrap){
   if(!object)return;
   try{
     const desc=Object.getOwnPropertyDescriptor(object,key);
     if(typeof desc?.value!=='function')return;
     const wrapper=wrap(desc.value);
     Object.defineProperty(object,key,{...desc,value:wrapper});
     patches.push({object,key,desc,wrapper});
   }catch{}
 }
 globalThis.__qaNetworkDiagnostics=mode=>{
   if(run?.mode===mode)return;
   run?.observer?.disconnect();
   run=null;
   for(const {object,key,desc,wrapper} of patches)try{
     if(Object.getOwnPropertyDescriptor(object,key)?.value===wrapper)Object.defineProperty(object,key,desc);
   }catch{}
   patches=[];
   if(mode!=='all'&&mode!=='errors')return;
   if(!rawObserve)return;
   const state={mode,started:rawNow(),records:[],sent:0};
   try{state.observer=new rawObserve(list=>match(state,list));state.observer.observe({type:'resource',buffered:false});}catch{return;}
   run=state;
   patch(globalThis,'fetch',original=>function(...args){
     const start=rawNow();
     const result=Reflect.apply(original,this,args);
     if(run!==state)return result;
     try{
       // Some clients attach readiness or cancellation methods to their fetch promise.
       // Chaining would replace that object and discard the client's contract.
       if(Object.getOwnPropertyNames(result).length)return result;
       const [input,init]=args;
       if(init!=null&&Object.getPrototypeOf(init)!==Object.prototype&&Object.getPrototypeOf(init)!==null)return result;
       const req=rawRequest&&input instanceof rawRequest?input:null;
       const url=typeof input==='string'?input:req?.url;
       const h=ownValue(init,'headers')??req?.headers;
       // Avoid coercing arbitrary page objects or invoking getters/iterators twice.
       const picked=h instanceof rawHeaders?headers(n=>rawHeaders.prototype.get.call(h,n)):h&&Object.getPrototypeOf(h)===Object.prototype?
         headers(n=>ownValue(h,n)??ownValue(h,n==='content-type'?'Content-Type':'Accept')):undefined;
       const r=known(ownValue(init,'method')??req?.method??'GET',url,picked,ownValue(init,'body'),start);
       if(r){
         r.initiator='fetch';state.records.push(r);
         // Forward rejection to the returned promise so unhandled failures remain observable.
         // The original Response is returned intact; never clone it or read its body.
         return Promise.prototype.then.call(result,response=>{
           try{complete(r,response.status,response.url,r.detailed?headers(n=>response.headers.get(n)):undefined);}catch{}
           return response;
         });
       }
     }catch{}
     return result;
   });
   const requests=new WeakMap();
   patch(XHR,'open',original=>function(...args){
     const result=Reflect.apply(original,this,args);
     try{requests.delete(this);if(run===state&&typeof args[0]==='string'&&typeof args[1]==='string'&&args.length<=3)requests.set(this,{method:args[0],url:args[1],headers:{}});}catch{}
     return result;
   });
   patch(XHR,'setRequestHeader',original=>function(...args){
     const result=Reflect.apply(original,this,args);
     try{
       const r=requests.get(this);
       if(run===state&&r&&typeof args[0]==='string'&&args[0].length<=20&&typeof args[1]==='string'&&args[1].length<=100){
         const k=args[0].toLowerCase();
         if(Object.hasOwn(rules.headerValues,k))r.headers[k]=Object.hasOwn(r.headers,k)?null:headers(n=>n===k?args[1]:undefined)[k]??null;
       }
     }catch{}
     return result;
   });
   patch(XHR,'send',original=>function(...args){
     try{
       const x=requests.get(this);
       const h=x&&headers(n=>x.headers[n]);
       const r=run===state&&x&&known(x.method,x.url,h,args[0]);
       if(r){
         r.initiator='xmlhttprequest';state.records.push(r);
         this.addEventListener('loadend',()=>{
           try{
             if(run!==state||requests.get(this)!==x||!this.status||this.responseURL!==r.url||this.status===401||this.status===403)return;
             if(!r.detailed){complete(r,this.status,this.responseURL);return;}
             const responseHeaders=headers(n=>xhrHeader.call(this,n));
             // Only bounded already-complete JSON text with a small declared size; never binary or streamed.
             const length=xhrHeader.call(this,'content-length');
             const canRead=responseHeaders['content-type']==='application/json'&&/^[1-9][0-9]{0,3}$/.test(length||'')&&Number(length)<=4096&&
               !xhrHeader.call(this,'content-encoding')&&['','text'].includes(this.responseType);
             complete(r,this.status,this.responseURL,responseHeaders,canRead?this.responseText:undefined);
           }catch{}
         },{once:true});
       }
     }catch{}
     return Reflect.apply(original,this,args);
   });
 };
})();
