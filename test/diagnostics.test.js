import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../extension/diagnostics.js',import.meta.url),'utf8');
const detailSource=readFileSync(new URL('../extension/diagnostics-detail.js',import.meta.url),'utf8');
function fixture(withDetails=false){
  let clock=100;
  const sent=[],handlers=new Map(),observers=[],timers=new Map();
  let timer=0;
  class Observer {
    constructor(cb){this.fire=(...entries)=>cb({getEntries:()=>entries});observers.push(this);}
    observe(config){this.config=config;}
    disconnect(){this.disconnected=true;}
  }
  class JsError {}
  const ctx={chrome:{runtime:{sendMessage:async m=>void sent.push(JSON.parse(JSON.stringify(m)))}},
    crypto:{getRandomValues:a=>{a[0]=0xdeadbeef;return a;}},
    ErrorEvent:JsError,location:{origin:'https://qa.example'},performance:{now:()=>clock},
    PerformanceObserver:Observer,URL,
    setTimeout:fn=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),
    addEventListener:(type,handler)=>handlers.set(type,handler),
    removeEventListener:(type,handler)=>{if(handlers.get(type)===handler)handlers.delete(type);}};
  if(withDetails)runInNewContext(detailSource,ctx);
  runInNewContext(source,ctx);
  return {sent,handlers,observers,toggle:ctx.__qaDiagnostics,JsError,tick:n=>{clock+=n;},flush(){for(const [id,fn] of timers){timers.delete(id);fn();}}};
}
const secret='DONT_EXPORT_3d';
const resource=(changes={})=>({entryType:'resource',startTime:101,initiatorType:'fetch',
  name:'https://qa.example/private?token='+secret,duration:126.3,responseStatus:500,...changes});

test('diagnostic payloads are enums, timing and optional status; no raw content',()=>{
  const {sent,handlers,observers,toggle,JsError}=fixture();
  assert.equal(handlers.size,0);
  toggle('run1',true);
  const error=new JsError();
  error.isTrusted=true;
  Object.defineProperty(error,'message',{get(){throw Error('Must not read error.message');}});
  handlers.get('error')(error);
  handlers.get('error')({isTrusted:true,src:secret}); // Resource error is not a JS ErrorEvent.
  handlers.get('error')(new JsError()); // A page-synthesized event is not trusted.
  handlers.get('unhandledrejection')({isTrusted:false,reason:secret});
  handlers.get('unhandledrejection')({isTrusted:true,get reason(){throw Error('Must not inspect rejection');}});
  assert.equal(observers[0].config.buffered,false);
  observers[0].fire(resource({startTime:99}),resource({initiatorType:'script'}),resource({name:'data:foo'}),
    resource({duration:NaN}),resource(),resource({name:'https://other.qa.example/api/'+secret,
      initiatorType:'xmlhttprequest',duration:999999,responseStatus:0}),
    resource({responseStatus:undefined}));
  assert.deepEqual(sent,[
    {type:'diagnostic',token:'run1',kind:'windowError'},
    {type:'diagnostic',token:'run1',kind:'unhandledRejection'},
    {type:'diagnostic',token:'run1',kind:'resource',initiator:'fetch',party:'first',durationMs:130,status:500},
    {type:'diagnostic',token:'run1',kind:'resource',initiator:'xmlhttprequest',party:'third',durationMs:120000},
    {type:'diagnostic',token:'run1',kind:'resource',initiator:'fetch',party:'first',durationMs:130}
  ]);
  assert.ok(!JSON.stringify(sent).includes(secret));
});

test('stop/resume drops stale callbacks and pre-resume requests and caps throughput',()=>{
  const {sent,handlers,observers,toggle,tick}=fixture();
  toggle('run1',true);
  toggle('run1',true);
  assert.equal(observers.length,1);
  const late=handlers.get('unhandledrejection');
  toggle(null,false);
  assert.equal(handlers.size,0);
  assert.equal(observers[0].disconnected,true);
  tick(1000);
  toggle('run2',true);
  late({isTrusted:true,reason:secret});
  observers[0].fire(resource({startTime:1101}));
  observers[1].fire(resource({startTime:1099}),resource({startTime:1100}));
  assert.deepEqual(sent,[]);
  observers[1].fire(...Array.from({length:30},()=>resource({startTime:1101})));
  assert.equal(sent.length,20);
  for(let i=0;i<30;i++){
    tick(1000);
    observers[1].fire(...Array.from({length:21},()=>resource({startTime:1101})));
  }
  assert.equal(sent.length,500);
  assert.ok(sent.every(m=>m.token==='run2'));
});

test('off/errors/all filters resource and low-trust console signals without reading event detail',()=>{
  const {sent,handlers,observers,toggle,tick}=fixture();
  const prefix='qa-recorder:console:v1:';
  toggle('run','off');
  assert.equal(handlers.size,0);
  toggle('run','errors');
  observers[0].fire(resource({responseStatus:204}),resource({responseStatus:401}),resource({responseStatus:0}),resource());
  assert.deepEqual(sent.map(m=>m.status),[401,500]);
  assert.equal(handlers.has(prefix+'log'),false);
  const warn=handlers.get(prefix+'warn');
  warn({get detail(){throw Error('must not read untrusted data');},isTrusted:false});
  assert.deepEqual(sent.at(-1),{type:'diagnostic',token:'run',kind:'console',level:'warn'});
  for(let i=0;i<40;i++)warn({detail:secret});
  assert.equal(sent.filter(m=>m.kind==='console').length,10);
  handlers.get('unhandledrejection')({isTrusted:true,reason:secret});
  assert.equal(sent.at(-1).kind,'unhandledRejection');
  toggle('run','all');
  tick(10);
  observers[1].fire(resource({responseStatus:200}),resource({responseStatus:0}));
  for(const level of ['debug','log','info','warn','error'])handlers.get(prefix+level)({detail:secret});
  assert.deepEqual(sent.slice(-7).map(m=>m.status??m.level??m.kind),[200,'resource','debug','log','info','warn','error']);
  toggle('run','off');
  assert.equal(handlers.size,0);
  assert.equal(observers[1].disconnected,true);
  const ended=sent.length;
  warn({detail:secret});
  assert.equal(sent.length,ended);
  assert.ok(!JSON.stringify(sent).includes(secret));
});

const mainSource=readFileSync(new URL('../extension/console-diagnostics.js',import.meta.url),'utf8');
test('MAIN console leaves raw args solely with original method and restores safely',()=>{
  const raw={get secret(){throw Error('untrusted object must not be inspected');}};
  const originalCalls=[],events=[];
  const receiver={};
  function original(...args){originalCalls.push({receiver:this,args});return 23;}
  const consoleFixture={debug:original,log:original,info:original,warn:original,error:original};
  const ctx={console:consoleFixture,performance:{now:()=>100},Event:class {constructor(type){this.type=type;}},
    dispatchEvent(event){events.push(event);if(event.type.endsWith('warn'))consoleFixture.error(raw);}};
  runInNewContext(detailSource,ctx);
  runInNewContext(mainSource,ctx);
  const originalDesc=Object.getOwnPropertyDescriptor(consoleFixture,'warn');
  ctx.__qaConsoleDiagnostics('errors');
  assert.equal(consoleFixture.log,original);
  assert.equal(consoleFixture.warn.call(receiver,raw,secret),23);
  assert.deepEqual(originalCalls.at(-1),{receiver,args:[raw,secret]});
  assert.equal(events.length,1,'page listener logging while dispatching must not recurse');
  assert.deepEqual(Object.keys(events[0]),['type']);
  assert.equal(events[0].type,'qa-recorder:console:v1:warn');
  const warnWrapper=consoleFixture.warn;
  ctx.__qaConsoleDiagnostics('all');
  assert.equal(consoleFixture.warn,warnWrapper);
  assert.notEqual(consoleFixture.log,original);
  consoleFixture.log(raw);
  assert.equal(events.at(-1).type,'qa-recorder:console:v1:log');
  consoleFixture.log('permission denied: '+secret,raw);
  assert.equal(events.at(-1).type,'qa-recorder:console:v1:log:permission');
  assert.ok(!JSON.stringify(events).includes(secret));
  const replacement=()=>42;
  consoleFixture.error=replacement;
  ctx.__qaConsoleDiagnostics('off');
  assert.deepEqual(Object.getOwnPropertyDescriptor(consoleFixture,'warn'),originalDesc);
  assert.equal(consoleFixture.error,replacement,'do not overwrite a site replacement');
  const before=events.length;
  warnWrapper(raw);
  assert.equal(events.length,before,'retained inactive wrapper should emit no event');
  ctx.__qaConsoleDiagnostics('all');
  warnWrapper(raw);
  assert.equal(events.length,before,'old wrapper must not resume when a fresh wrapper is installed');
});

test('enrichment emits only approved path shapes, allowed query keys, and fixed console categories',()=>{
  const {sent,handlers,observers,toggle,flush}=fixture(true);
  toggle('safe','all');
  const credentials='fixture-user:fixture-password@';
  const qs='?pageSize=private-value&token='+secret+'&'+secret+'=test&sort=email&%70age=2';
  observers[0].fire(
    resource({name:'https://qa.example/rest/api/v3/users/1234/'+secret+'/441e41e3-3945-46da-94cf-83ada4e5ba9a'+qs}),
    resource({name:'https://external.example/api/list'+qs}),
    resource({name:'https://'+credentials+'qa.example/api/list'+qs}),
    resource({name:'https://qa.example/api/%64etails/not-a-known-path#private-fragment'})
  );
  flush();
  handlers.get('qa-recorder:console:v1:error:timeout')({get detail(){throw Error('must not inspect detail');}});
  assert.equal(handlers.has('qa-recorder:console:v1:error:'+secret),false);
  assert.deepEqual(sent.map(({route,queryKeys,summary})=>[route,queryKeys,summary]),[
    [undefined,undefined,undefined],
    [undefined,undefined,undefined],
    ['/api/:redacted/:redacted',undefined,undefined],
    ['/rest/api/v3/users/:redacted/:redacted/:redacted',['page','pageSize','sort'],undefined],
    [undefined,undefined,'timeout']
  ]);
  const wire=JSON.stringify(sent);
  for(const forbidden of [secret,'private-value','external.example','fixture-user','fixture-password','441e41e3','private-fragment','email'])assert.ok(!wire.includes(forbidden),forbidden);
});

test('shared revalidation rejects raw or smuggled detail fields',()=>{
  const ctx={};
  runInNewContext(detailSource,ctx);
  const {cleanQueryKeys,cleanRoute,cleanSummary,summarize}=ctx.__qaDiagnosticDetail;
  assert.equal(cleanRoute('/rest/v3/alarms/:redacted'),'/rest/v3/alarms/:redacted');
  for(const raw of ['https://qa.example/api','/api/unknown','/api//alarms','/api/users?page=x',
    '/api#token','/api/%72est','/api/api/api/api/api/api/api/api/api/api/api/api/api'])assert.equal(cleanRoute(raw),undefined);
  assert.deepEqual([...cleanQueryKeys(['size','token','page','page','pageSize=private','authorization'])],['page','size']);
  assert.equal(cleanSummary('timeout'), 'timeout');
  assert.equal(cleanSummary('timeout: private user'),undefined);
  assert.equal(summarize({get message(){throw Error('no reading objects');}}),undefined);
});

test('exact observer entry is enriched once; forged signals do not add requests, and stop cancels pending details',()=>{
  const {sent,handlers,observers,toggle,flush,tick}=fixture(true);
  const signal='qa-recorder:network:v1';
  const addr='https://qa.example/api/orders?page=2&sort=name&token='+secret;
  const payload={start:101,initiator:'fetch',method:'POST',details:{
    query:{page:'2',sort:'name',token:secret},
    requestHeaders:{authorization:secret,'content-type':'application/json'},
    requestBody:JSON.stringify({page:2,password:secret,unknown:secret,meta:{token:secret}}),
    responseBody:'raw '+secret}};
  toggle('only','all');tick(100);
  handlers.get(signal)({detail:JSON.stringify(payload)}); // no native entry
  assert.equal(sent.length,0);
  observers[0].fire(resource({name:addr}));
  handlers.get(signal)({detail:JSON.stringify(payload)});
  flush();
  assert.equal(sent.length,1);
  assert.equal(sent[0].method,'POST');
  assert.deepEqual(sent[0].details,{query:{page:'2',sort:'name'},requestHeaders:{'content-type':'application/json'},requestBody:'{"page":2}'});
  assert.ok(!JSON.stringify(sent).includes(secret));
  observers[0].fire(resource({name:addr,startTime:102}));
  toggle(null,'off');
  flush();
  assert.equal(sent.length,1);
});

test('worker schema rejects unsafe resources and revalidates bounded detail fields',async()=>{
  const {diagnosticFrom}=await import('../extension/model.js');
  const base={kind:'resource',initiator:'xmlhttprequest',party:'first',durationMs:55,status:200,route:'/rest/v3/orders',
    method:'POST',details:{requestHeaders:{'content-type':'application/json',authorization:secret},query:{page:'2',sort:'password'},
      requestBody:JSON.stringify({count:2,token:secret}),responseBody:JSON.stringify({count:'private '+secret,status:'success'})}};
  const e=diagnosticFrom(base);
  assert.deepEqual(e.details,{requestHeaders:{'content-type':'application/json'},query:{page:'2'},requestBody:'{"count":2}',responseBody:'{"status":"success"}'});
  assert.equal(e.method,'POST');
  for(const m of [{party:'third'},{route:'/api/unknown'},{status:401},{status:403},{method:'INJECT'}]){
    assert.equal(diagnosticFrom({...base,...m}).details,undefined);
    assert.equal(diagnosticFrom({...base,...m}).method,undefined);
  }
});

const networkSource=readFileSync(new URL('../extension/network-diagnostics.js',import.meta.url),'utf8');
test('MAIN fetch leaves Response untouched, forwards errors, and strips private payloads before bridge',async()=>{
  const emitted=[],observers=[],timers=[];
  let clock=100;
  const ctx={location:{origin:'https://qa.example'},document:{baseURI:'https://qa.example/'},
    URL,Headers,Request,performance:{now:()=>clock},
    PerformanceObserver:class {
      constructor(cb){observers.push(cb);}
      observe(){}
      disconnect(){}
    },
    CustomEvent:class {constructor(type,x){Object.assign(this,{type,...x});}},
    setTimeout:fn=>timers.push(fn),dispatchEvent:e=>emitted.push(e),
    fetch:async input=>{
      if(input==='/api/fail')throw new Error('preserved');
      return {url:new URL(input,'https://qa.example').href,status:200,headers:new Headers({'content-type':'application/json','set-cookie':secret}),
        clone(){throw Error('must not clone');}};
    }};
  runInNewContext(detailSource,ctx);
  runInNewContext(networkSource,ctx);
  ctx.__qaNetworkDiagnostics('all');
  clock=101;
  const url='/api/orders?page=3&access_token='+secret;
  const response=await runInNewContext(`fetch(${JSON.stringify(url)},{method:'POST',headers:{'content-type':'application/json',Authorization:'${secret}'},body:'{"count":2,"password":"${secret}"}'})`,ctx);
  assert.equal(response.url,'https://qa.example'+url);
  clock=102;
  observers[0]({getEntries:()=>[{initiatorType:'fetch',name:response.url,startTime:101,length:0}]});
  timers.splice(0).forEach(fn=>fn());
  assert.deepEqual(JSON.parse(emitted[0].detail),{start:101,initiator:'fetch',method:'POST',details:{query:{page:'3'},
    requestHeaders:{'content-type':'application/json'},responseHeaders:{'content-type':'application/json'},requestBody:'{"count":2}' }});
  assert.ok(!JSON.stringify(emitted).includes(secret));
  await assert.rejects(ctx.fetch('/api/fail'),/preserved/);
  ctx.__qaNetworkDiagnostics('off');
});

test('two worlds produce one enriched row each for repeated identical QA requests plus summary fallback',async()=>{
  const isolated=fixture(true);
  const sent=[],timers=[],observers=[];
  let clock=100;
  const context={location:{origin:'https://qa.example'},document:{baseURI:'https://qa.example/'},URL,Headers,Request,
    performance:{now:()=>clock},
    PerformanceObserver:class{constructor(cb){observers.push(cb);}observe(){}disconnect(){}},
    CustomEvent:class{constructor(type,{detail}){Object.assign(this,{type,detail});}},
    setTimeout:fn=>timers.push(fn),
    dispatchEvent:e=>{sent.push(e);isolated.handlers.get(e.type)?.(e);},
    fetch:async addr=>({url:new URL(addr,'https://qa.example').href,status:200,headers:new Headers({'content-type':'application/json'})})};
  runInNewContext(detailSource,context);
  runInNewContext(networkSource,context);
  isolated.toggle('token','all');
  context.__qaNetworkDiagnostics('all');
  const addr='https://qa.example/api/orders?page=2&access_token='+secret;
  for(const [start,count] of [[110,1],[150,2]]){
    const step=start-clock;
    clock=start;isolated.tick(step);
    await runInNewContext(`fetch(${JSON.stringify(addr)},{method:'POST',headers:{'Content-Type':'application/json'},body:'{"count":${count},"password":"${secret}"}'})`,context);
    const entry=resource({name:addr,startTime:start,responseStatus:200});
    observers[0]({getEntries:()=>[entry]});
    isolated.observers[0].fire(entry);
    timers.splice(0).forEach(fn=>fn());
    isolated.flush();
  }
  isolated.observers[0].fire(resource({name:'https://external.example/api/orders',startTime:150}));
  assert.deepEqual(isolated.sent.map(x=>[x.party,x.method,x.details?.requestBody]),[
    ['first','POST','{"count":1}'],['first','POST','{"count":2}'],['third',undefined,undefined]
  ]);
  assert.equal(sent.length,2);
  assert.ok(!JSON.stringify({sent,wire:isolated.sent}).includes(secret));
});

test('masked paths are distinguishable without persisting raw names, queries or aliases for auth',async()=>{
  const f=fixture(true);
  f.toggle('abc','all');
  for(const [idx,path] of ['/api/service-A?limit=1','/api/service-B','/api/service-A?limit=7','/api/login-credentials'].entries()){
    f.observers[0].fire(resource({name:'https://qa.example'+path,startTime:101+idx}));
    f.flush();
  }
  const wire=JSON.stringify(f.sent);
  assert.ok(!/service-A|service-B|credentials|limit=/.test(wire));
  assert.deepEqual(f.sent.map(e=>e.pathRef),['deadbeef-1','deadbeef-2','deadbeef-1',undefined]);
  assert.ok(f.sent.every(e=>e.route==='/api/:redacted'));
  const {diagnosticFrom}=await import('../extension/model.js');
  assert.equal(diagnosticFrom(f.sent[0]).pathRef,'deadbeef-1');
  assert.equal(diagnosticFrom({...f.sent[0],pathRef:'rawname'}).pathRef,undefined);
});

test('XHR bridge observes only bounded plain JSON, no auth routes or encoded responses',()=>{
  const signals=[],observers=[],timers=[];
  let clock=100, reads=0;
  class XHR {
    open(method,url){this.responseURL=new URL(url,'https://qa.example/').href;}
    setRequestHeader(){}
    send(){this.end?.();}
    addEventListener(type,fn){assert.equal(type,'loadend');this.end=fn;}
    getResponseHeader(n){return {'content-type':'application/json','content-length':this.length,'content-encoding':this.encoding}[n];}
    get responseText(){reads++;return JSON.stringify({status:'success',count:2,password:secret});}
  }
  const ctx={XMLHttpRequest:XHR,location:{origin:'https://qa.example'},document:{baseURI:'https://qa.example/'},
    URL,Headers,Request,performance:{now:()=>clock},
    PerformanceObserver:class{constructor(cb){observers.push(cb);}observe(){}disconnect(){}},
    CustomEvent:class{constructor(type,x){Object.assign(this,{type,...x});}},
    setTimeout:fn=>timers.push(fn),dispatchEvent:e=>signals.push(JSON.parse(e.detail))};
  runInNewContext(detailSource,ctx);
  runInNewContext(networkSource,ctx);
  ctx.__qaNetworkDiagnostics('all');
  for(const [path,length,encoding] of [['/api/orders','120'],['/api/orders','9000'],['/api/orders','120','gzip'],['/api/login','120']]){
    clock+=30;
    const xhr=new ctx.XMLHttpRequest();
    Object.assign(xhr,{length,encoding,status:200,responseType:''});
    xhr.open('POST',path);
    xhr.setRequestHeader('Content-Type','application/json');
    xhr.setRequestHeader('Authorization',secret);
    xhr.send(JSON.stringify({limit:3,password:secret}));
    observers[0]({getEntries:()=>[{initiatorType:'xmlhttprequest',name:xhr.responseURL,startTime:clock}]});
    timers.splice(0).forEach(fn=>fn());
  }
  assert.equal(reads,1);
  assert.deepEqual(signals.map(x=>x.details.responseBody),['{"status":"success","count":2}',undefined,undefined]);
  assert.ok(signals.every(x=>x.details.requestBody==='{"limit":3}'));
  assert.ok(!JSON.stringify(signals).includes(secret));
});

test('non-API business route gets method and approved pagination, but not header/body or credential details', async()=>{
 const f=fixture(true),observers=[],timers=[];
 const url='https://qa.example/users/profile?limit=25&access_token='+secret;
 const isolated=f.handlers;
 let clock=100;
 const c={location:{origin:'https://qa.example'},document:{baseURI:'https://qa.example/'},URL,Headers,Request,
  performance:{now:()=>clock},
  PerformanceObserver:class{constructor(cb){observers.push(cb);}observe(){}disconnect(){}},
  CustomEvent:class{constructor(type,{detail}){Object.assign(this,{type,detail});}},
  setTimeout:fn=>timers.push(fn),dispatchEvent:e=>isolated.get(e.type)?.(e),
  fetch:async()=>({url,status:200,get headers(){throw Error('summary must not read response headers');}})};
 runInNewContext(detailSource,c);runInNewContext(networkSource,c);
 f.toggle('token','all');c.__qaNetworkDiagnostics('all');clock=101;f.tick(1);
 await runInNewContext(`fetch(${JSON.stringify(url)},{method:'POST',body:${JSON.stringify(secret)}})`,c);
 const entry=resource({name:url,startTime:101,responseStatus:200});
 f.observers[0].fire(entry);observers[0]({getEntries:()=>[entry]});
 timers.splice(0).forEach(fn=>fn());f.flush();
 const {diagnosticFrom}=await import('../extension/model.js');
 const row=diagnosticFrom(f.sent[0]);assert.equal(row.method,'POST');assert.equal(row.route,'/users/profile');
 assert.deepEqual(row.queryValues,{limit:'25'});
 assert.equal(row.details,undefined);assert.ok(!JSON.stringify(f.sent).includes(secret));
 const locked=diagnosticFrom(f.sent[0],{summaryOnly:true});
 assert.equal(locked.method,undefined);assert.equal(locked.queryValues,undefined);assert.equal(locked.details,undefined);
});

test('MAIN fetch preserves a client-decorated dependency promise by identity',async()=>{
 const dependency=Promise.resolve('menu-ready');
 dependency.whenReady=callback=>dependency.then(callback);
 const ctx={location:{origin:'https://qa.example'},document:{baseURI:'https://qa.example/'},URL,Headers,Request,
  performance:{now:()=>10},PerformanceObserver:class{observe(){} disconnect(){}},
  dispatchEvent(){},CustomEvent:class{},fetch:()=>dependency};
 runInNewContext(detailSource,ctx);runInNewContext(networkSource,ctx);
 ctx.__qaNetworkDiagnostics('all');
 const actual=ctx.fetch('/api/menu');
 assert.equal(actual,dependency);assert.equal(await actual.whenReady(value=>value),'menu-ready');
});
