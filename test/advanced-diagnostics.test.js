import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAdvancedDiagnostics} from '../extension/advanced-diagnostics.js';

const origin='https://qa.example', tab={tabId:12}, id='session';
function fixture(){
 const handlers={}, calls=[], rows=[], statuses=[];
 const emit=(method,params,src=tab)=>handlers.event(src,method,params);
 const chrome={debugger:{
   onEvent:{addListener:fn=>handlers.event=fn},onDetach:{addListener:fn=>handlers.detach=fn},
   async attach(source){calls.push(['attach',source]);},
   async detach(source){calls.push(['detach',source]);},
   async sendCommand(source,name,params){
     calls.push([name,source,params]);
     if(name==='Page.getFrameTree')return {frameTree:{frame:{id:'main',url:origin+'/dashboard'}}};
     if(name==='Runtime.enable')emit('Runtime.executionContextCreated',{context:{id:14,origin,auxData:{frameId:'main',isDefault:true}}});
     if(name==='Network.getResponseBody')return {body:JSON.stringify({status:'processed',access_token:'PLAIN_PRIVATE',records:[{name:'Order A',password:'PLAIN_PRIVATE'}]}),base64Encoded:false};
   }
 }};
 const controller=createAdvancedDiagnostics(chrome,{now:()=>1000,record:(r,e)=>rows.push([r.id,e]),notice:(...x)=>statuses.push(x)});
 const start=(valid=()=>true)=>controller.start({id,tabId:tab.tabId,origin},valid);
 return {controller,chrome,calls,rows,statuses,emit,handlers,start};
}
const addr=origin+'/product/api/custom/v1/users?item=desk&item=chair&access_token=PLAIN_PRIVATE';
function request(f, overrides={},src){
 f.emit('Network.requestWillBeSent',{requestId:'1',type:'Fetch',frameId:'main',wallTime:1.1,timestamp:2,documentURL:origin+'/dashboard',
  request:{url:addr,method:'POST',headers:{Authorization:'PLAIN_PRIVATE','X-Department':'Billing','Content-Type':'application/json'},
  postData:'{"order":"desk","token":"PLAIN_PRIVATE","limit":2}'},...overrides},src);
}
function finish(f, overrides={}){
 f.emit('Network.responseReceived',{requestId:'1',response:{url:addr,status:200,headers:{'set-cookie':'PLAIN_PRIVATE','content-type':'application/json','content-length':'150'},...overrides}});
 f.emit('Network.loadingFinished',{requestId:'1',timestamp:2.01,encodedDataLength:348});
}
const drain=()=>new Promise(resolve=>setImmediate(resolve));

test('browser transport is passive until opt-in and preserves sanitized business diagnostics',async()=>{
 const f=fixture();
 assert.deepEqual(f.calls,[]);
 assert.equal((await f.start()).phase,'active');
 request(f);
 finish(f);
 await drain();
 const [session,row]=f.rows[0];
 assert.equal(session,id);
 assert.equal(row.source,'browser');
 assert.equal(row.method,'POST');
 assert.equal(row.route,'/:redacted/api/:redacted/v1/users');
 assert.equal(row.details.address,origin+'/product/api/custom/v1/users');
 assert.deepEqual(row.details.queryPairs,[['item','desk'],['item','chair']]);
 assert.equal(row.details.requestHeaders['x-department'],'Billing');
 assert.equal(row.details.responseBodyState,'captured');
 assert.deepEqual(JSON.parse(row.details.requestBody),{order:'desk',limit:2});
 assert.deepEqual(JSON.parse(row.details.responseBody),{status:'processed',records:[{name:'Order A'}]});
 assert.equal(JSON.stringify(f.rows).includes('PLAIN_PRIVATE'),false);
 await f.controller.stop();
 assert.deepEqual(f.calls.map(x=>x[0]),['attach','Page.getFrameTree','Page.enable','Runtime.enable','Network.enable','Network.getResponseBody','detach']);
 assert.ok(f.calls.every(c=>c[1].tabId===tab.tabId));
});

test('scopes frame, origin, session, age, auth and buffered console; removal detaches',async()=>{
 const f=fixture();await f.start();
 for(const [overrides,src] of [
  [{},{tabId:13}],[{},{...tab,sessionId:'child'}],[{frameId:'iframe'}],[{documentURL:origin+'/oauth/token'}],[{wallTime:.5}],
  [{request:{url:'https://outside.example/api/user',method:'GET'}}],[{request:{url:origin+'/api/login',method:'POST'}}],
  [{request:{url:origin+'/%6cogin',method:'POST'}}]
 ]){request(f,overrides,src);finish(f);}
 assert.equal(f.rows.length,0);
 request(f); finish(f,{status:401});
 assert.equal(f.rows.length,1);
 assert.equal(f.rows[0][1].status,401);
 assert.equal(f.rows[0][1].details,undefined);
 f.rows.length=0;
 const emit=(overrides)=>f.emit('Runtime.consoleAPICalled',{type:'log',executionContextId:14,timestamp:1200,
   args:[{type:'string',value:'Inventory processing'},{type:'string',value:'access_token=PLAIN_PRIVATE'},{type:'object',description:'PLAIN_PRIVATE'}],
   stackTrace:{callFrames:[{url:origin+'/custom.js',lineNumber:3,columnNumber:8},{url:'https://outside.example/token.js'}]},...overrides});
 emit({timestamp:800});emit({executionContextId:999});emit();
 assert.equal(f.rows.length,1);
 assert.equal(f.rows[0][1].text,'Inventory processing [已遮盖]');
 assert.deepEqual(f.rows[0][1].stack,[{route:'/custom.js',line:4,column:9}]);
 f.handlers.detach(tab);
 emit();
 assert.equal(f.rows.length,1);
 assert.equal(f.statuses[0][1].phase,'fallback');
});

test('navigation or pause while response read is outstanding cannot persist stale results',async()=>{
 const f=fixture();
 const original=f.chrome.debugger.sendCommand;
 let release;
 f.chrome.debugger.sendCommand=async (...args)=>args[1]==='Network.getResponseBody'?new Promise(resolve=>{release=resolve;}):original(...args);
 await f.start();request(f);finish(f);
 await f.controller.stop(undefined,12);
 release({body:'{"count":1}',base64Encoded:false});
 await drain();
 assert.deepEqual(f.rows,[]);
 assert.equal(f.calls.at(-1)[0],'detach');
});

test('invalidated attachment during handshake is immediately detached and reports fallback',async()=>{
 const f=fixture();
 let release;
 f.chrome.debugger.attach=()=>new Promise(resolve=>{release=resolve;});
 const beginning=f.start();
 await drain();
 await f.controller.stop('navigation',12);
 release();
 assert.equal((await beginning).phase,'fallback');
 assert.deepEqual(f.calls.map(x=>x[0]),['detach']);
 assert.equal(f.statuses[0][0],id);
});

test('decoded byte counters allow bounded compressed and chunked JSON, skip overflow and base64',async()=>{
 for(const [declared,extra,parts,expected] of [
   ['120',{'content-encoding':'gzip'},[80,110],true],
   [undefined,{},[75,100],true],
   [undefined,{},[4096,4097],false],
   ['120',{'content-encoding':'gzip'},[],false],
 ]){
   const f=fixture();await f.start();request(f);
   f.emit('Network.responseReceived',{requestId:'1',response:{status:200,url:addr,
     headers:{'content-type':'application/json','content-length':declared,...extra}}});
   for(const dataLength of parts)f.emit('Network.dataReceived',{requestId:'1',dataLength});
   f.emit('Network.loadingFinished',{requestId:'1',timestamp:2.01,encodedDataLength:348});
   await drain();
   assert.equal(f.calls.some(([c])=>c==='Network.getResponseBody'),expected);
   assert.equal(f.rows[0][1].details.responseBodyState,expected?'captured':'unavailable');
 }
});

test('console inline preview keeps safe work context and never dereferences objects and getters',async()=>{
 const f=fixture();await f.start();
 f.emit('Runtime.consoleAPICalled',{type:'log',executionContextId:14,timestamp:1200,args:[{type:'object',
   objectId:'opaque',description:'PLAIN_PRIVATE',preview:{properties:[
     {name:'status',type:'string',value:'Order created'},
     {name:'mapping',type:'number',value:'3'},
     {name:'access_token',type:'string',value:'PLAIN_PRIVATE'},
     {name:'getter',type:'accessor',value:'PLAIN_PRIVATE'},
   ]}}]});
 assert.equal(f.rows[0][1].text,'{"status":"Order created","mapping":3}');
 assert.equal(JSON.stringify(f.rows).includes('PLAIN_PRIVATE'),false);
 assert.ok(!f.calls.some(([x])=>x==='Runtime.getProperties'));
});

test('quota sends one visible fallback after last queued row and stops suppressing basic view',async()=>{
 const f=fixture();await f.start();
 for(let i=0;i<1001;i++)f.emit('Runtime.consoleAPICalled',{type:'log',executionContextId:14,timestamp:1200,args:[{type:'string',value:'Business status'}]});
 assert.equal(f.rows.length,1000);
 assert.equal(f.statuses.length,1);
 assert.equal(f.statuses[0][1].phase,'fallback');
 assert.equal(f.controller.isCapturing(id),false);
 assert.equal(f.controller.matches(id),true,'already queued rows remain authorized before worker fallback notice');
});

test('same-site reload keeps capture, records safe form navigation metadata, and detaches on hidden cross-site commit',async()=>{
 const f=fixture();await f.start();
 request(f,{type:'Document',loaderId:'search-loader'});
 f.emit('Runtime.executionContextsCleared',{});
 f.emit('Page.frameNavigated',{frame:{id:'main',loaderId:'search-loader',url:origin+'/search'}});
 finish(f);
 assert.equal(f.rows[0][1].initiator,'navigation');
 assert.equal(f.rows[0][1].status,200);
 assert.equal(f.rows[0][1].details,undefined);
 assert.equal(f.calls.some(([cmd])=>cmd==='Network.getResponseBody'),false);
 f.emit('Page.frameNavigated',{frame:{id:'iframe',parentId:'main',url:'https://third.example/'}});
 f.emit('Runtime.executionContextCreated',{context:{id:17,origin,auxData:{frameId:'main',isDefault:true}}});
 f.emit('Runtime.consoleAPICalled',{type:'log',executionContextId:17,timestamp:1300,args:[{type:'string',value:'Search rendered'}]});
 assert.equal(f.rows.at(-1)[1].text,'Search rendered');
 request(f,{documentURL:origin+'/search'});finish(f);await drain();
 assert.equal(f.rows.at(-1)[1].details.responseBodyState,'captured');
 f.emit('Page.frameNavigated',{frame:{id:'main',url:'https://third.example/results'}});
 request(f);finish(f);await drain();
 assert.equal(f.rows.length,3);
 assert.equal(f.calls.at(-1)[0],'detach');
 assert.equal(f.statuses.at(-1)[1].phase,'fallback');
});

test('credential routes stop Chrome capture even with the same origin',async()=>{
 const f=fixture();await f.start();
 f.emit('Page.frameNavigated',{frame:{id:'main',url:origin+'/sso/login'}});
 await drain();
 assert.equal(f.calls.at(-1)[0],'detach');
 assert.equal(f.controller.isCapturing(id),false);
});

test('main form redirects emit only safe summaries for both hops',async()=>{
 for(const [destination,expected] of [[origin+'/results',2],[origin+'/sso/login',0],['https://other.example/results',0]]){
  const f=fixture();await f.start();
  const nav={type:'Document',loaderId:'loader'};
  request(f,{...nav,request:{url:origin+'/search',method:'POST',postData:'PRIVATE_FORM'}});
  request(f,{...nav,timestamp:2.2,redirectResponse:{url:origin+'/search',status:303,headers:{authorization:'PRIVATE_HEADER'}},request:{url:destination,method:'GET'}});
  finish(f,{url:destination});
  assert.equal(f.rows.length,expected);
  if(expected)assert.deepEqual(f.rows.map(([,e])=>[e.method,e.status,e.details]),[['POST',303,undefined],['GET',200,undefined]]);
  assert.ok(!JSON.stringify(f.rows).includes('PRIVATE'));
  assert.ok(!f.calls.some(([name])=>name==='Network.getResponseBody'));
 }
});

test('custom count belongs to one run; another session starts at zero',async()=>{
 const f=fixture();
 const start=id=>f.controller.start({id,tabId:12,origin,capturePrefs:{advancedRows:200}},()=>true);
 const log=()=>f.emit('Runtime.consoleAPICalled',{type:'log',executionContextId:14,timestamp:1200,args:[]});
 await start('A');for(let i=0;i<201;i++)log();
 assert.equal(f.rows.length,200);assert.match(f.statuses[0][1].message,/条数（200 条）/);
 await start('B');log();assert.equal(f.rows.at(-1)[0],'B');assert.equal(f.controller.isCapturing('B'),true);
});
test('large redacted network rows exhaust byte budget before row count',async()=>{
 const f=fixture();
 await f.controller.start({id,tabId:12,origin,capturePrefs:{advancedRows:200}},()=>true);
 const headers=Object.fromEntries(Array.from({length:40},(_,i)=>['x-test-'+i,'样本 '.repeat(50)]));
 for(let i=0;i<200;i++){
  request(f,{request:{url:addr,method:'GET',headers}});
  finish(f);await drain();
 }
 assert.ok(f.rows.length>0&&f.rows.length<200);assert.match(f.statuses[0][1].message,/容量/);
});

test('advanced business identifiers require exact header names and a top-level JSON UUID',async()=>{
 const f=fixture();await f.start();
 const cloud='02345678-1234-4abc-8123-123456789abc',conversation='12345678-1234-4abc-9123-123456789abc',trace='1234567890abcdef1234567890abcdef';
 const headers={'Cloud-ID':cloud,'Region-ID':'cn-north-1','X-Client-Trace-ID':trace,'content-type':'application/json',roarand:'PRIVATE_CANARY',Authorization:'PRIVATE_CANARY'};
 request(f,{request:{url:addr,method:'POST',headers,postData:JSON.stringify({conversation_id:conversation,nested:{conversation_id:conversation},session_id:'PRIVATE_CANARY'})}});
 finish(f);await drain();
 const details=f.rows[0][1].details,body=JSON.parse(details.requestBody);
 assert.equal(details.requestHeaders['cloud-id'],cloud);assert.equal(details.requestHeaders['region-id'],'cn-north-1');assert.equal(details.requestHeaders['x-client-trace-id'],trace);
 assert.equal(body.conversation_id,conversation);assert.equal(body.nested.conversation_id,'[已遮盖]');
 assert.doesNotMatch(JSON.stringify(details),/PRIVATE_CANARY/);
 request(f,{request:{url:addr,method:'POST',headers:{...headers,'Cloud-ID':'PRIVATE_CANARY','Region-ID':'Bearer CANARY','X-Client-Trace-ID':'abcdef.abcdef.abcdef'},postData:'{"conversation_id":"PRIVATE_CANARY"}'}});
 finish(f);await drain();
 const blocked=f.rows[1][1].details;
 for(const name of ['cloud-id','region-id','x-client-trace-id'])assert.equal(blocked.requestHeaders[name],'[已遮盖]');
 assert.equal(JSON.parse(blocked.requestBody).conversation_id,'[已遮盖]');
});

test('401 exposes only fixed header observations and status',async()=>{
 const f=fixture();await f.start();
 request(f,{request:{url:addr,method:'POST',headers:{Authorization:'AUTH_CANARY',cOoKiE:'COOKIE_CANARY'},postData:'PASSWORD_CANARY'}});
 finish(f,{status:401,headers:{'set-cookie':'RESPONSE_CANARY'}});await drain();
 const row=f.rows[0][1];
 assert.deepEqual(row.headerPresence,{authorization:true,cookie:true});
 assert.equal(row.status,401);assert.equal(row.details,undefined);
 assert.doesNotMatch(JSON.stringify(row),/CANARY|PLAIN_PRIVATE/);
});
