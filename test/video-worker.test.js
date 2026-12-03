import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createVideoController,validateVideoSeconds} from '../extension/video-worker.js';
const base='chrome-extension://fixture/';
function harness(){
 const cfg={tab:{id:7,url:'https://qa.example/',status:'complete'},focused:true,lastFocused:null,clock:0,ops:[],contexts:[],window:null,reply:null};
 const api={runtime:{
  id:'fixture',getURL:x=>base+x,getContexts:async()=>cfg.contexts,
  sendMessage:async m=>{cfg.ops.push(m);return cfg.reply?cfg.reply(m):m.cmd==='view'?{url:'blob:'+base+'video',bytes:12}: {ok:true};}
 },tabs:{query:async()=>[cfg.tab]},windows:{
  get:async()=>({focused:cfg.focused}),getLastFocused:async()=>({id:cfg.lastFocused}),
  create:async m=>{cfg.window=m;return {id:12,tabs:[{id:83}]};}
 },tabCapture:{getMediaStreamId:async m=>{cfg.ops.push(m);return 'private-stream';}},
 offscreen:{createDocument:async m=>{cfg.contexts.push(m);}}};
 return {cfg,ctrl:createVideoController(api,()=>cfg.clock,()=>{},async id=>id==='session'?{bytes:12,durationMs:500}:null)};
}
const source={tabId:7,windowId:4,sessionId:'session'};
test('video cap accepts only 15–600 whole seconds',()=>{
 assert.equal(validateVideoSeconds(),300);
 assert.equal(validateVideoSeconds(15),15);assert.equal(validateVideoSeconds(600),600);
 for(const value of [14,601,0,'16',600.5,NaN,null])assert.throws(()=>validateVideoSeconds(value));
});
test('video recording binds active QA tab and restricts review to internal exact preview',async()=>{
 const {cfg,ctrl}=harness();
 assert.equal((await ctrl.start({...source,seconds:15})).status,'recording');
 assert.deepEqual(cfg.ops[0],{targetTabId:7});assert.deepEqual(cfg.contexts[0].reasons,['USER_MEDIA','BLOBS']);
 const id=cfg.ops[1].id;
 assert.equal((await ctrl.handleMessage({type:'videoOffscreenEvent',id,event:'heartbeat'},{id:'fixture',url:base+'video-offscreen.html'})).ok,true);
 assert.equal((await ctrl.handleMessage({type:'videoOffscreenEvent',id,event:'heartbeat'},{id:'fixture',url:'https://qa.example/',tab:{id:7}})).ok,false);
 await ctrl.stop(source,{open:true});
 assert.equal(ctrl.state(),null);
 assert.match(cfg.window.url,/video-preview\.html#/);
 const previewId=cfg.window.url.split('#')[1];
 const msg={type:'videoPreview',id:previewId};
 await assert.rejects(ctrl.handleMessage(msg,{id:'fixture',url:'https://qa.example/',tab:{id:7,windowId:4}}));
 await assert.rejects(ctrl.handleMessage(msg,{id:'fixture',url:cfg.window.url,tab:{id:81,windowId:12}}));
 const sender={id:'fixture',url:cfg.window.url,tab:{id:83,windowId:12}};
 assert.equal((await ctrl.handleMessage(msg,sender)).bytes,12);
 cfg.clock=121000;assert.equal((await ctrl.handleMessage(msg,sender)).sessionId,'session');
});
test('a focus change or concurrent invalidation discards a pending start',async()=>{
 const {cfg,ctrl}=harness();cfg.focused=false;
 await assert.rejects(ctrl.start(source));assert.equal(ctrl.state(),null);
 assert.ok(!cfg.ops.some(x=>x.targetTabId===7));
 cfg.focused=true;
 let release;const gate=new Promise(r=>{release=r;});
 cfg.reply=async m=>{if(m.cmd==='start')await gate;return {ok:true};};
 const p=ctrl.start(source);await new Promise(r=>setImmediate(r));
 await ctrl.invalidate();release();
 await assert.rejects(p);assert.equal(ctrl.state(),null);
 assert.ok(cfg.ops.some(x=>x.cmd==='discard'));assert.equal(cfg.window,null);
});
test('at the duration cap, saved metadata survives closing the private preview',async()=>{
 const {cfg,ctrl}=harness();
 await ctrl.start(source);const id=cfg.ops[1].id;
 await ctrl.handleMessage({type:'videoOffscreenEvent',id,event:'ready'},{id:'fixture',url:base+'video-offscreen.html'});
 assert.equal(ctrl.state(),null);assert.equal(ctrl.previewPending(),true);assert.equal(cfg.window,null);
 await ctrl.openReview();assert.match(cfg.window.url,/video-preview\.html#/);
 ctrl.closeReview(12);
 assert.equal(ctrl.previewPending(),true);
 assert.ok(!cfg.ops.some(x=>x.cmd==='discard'&&x.id===id));
});
test('action popup transient focus is accepted only in the last-focused expected window',async()=>{
 const {cfg,ctrl}=harness();cfg.focused=false;cfg.lastFocused=4;
 const active=await ctrl.start({...source,origin:'https://qa.example'});
 assert.equal(active.status,'recording');
 cfg.lastFocused=9;
 await assert.rejects(ctrl.stop(source),/浏览器窗口已变化/);
 assert.equal(ctrl.state(),null);
 assert.ok(cfg.ops.some(m=>m.cmd==='discard'));
});
test('loading, absent address and changed origin give distinct outcomes without requesting a stream',async()=>{
 for(const [url,patch,error] of [
   ['https://qa.example/',{pendingUrl:'https://other.example/'},/正在加载或跳转/],
   [undefined,{},/无法读取录制页地址/],
   ['https://other.example/',{},/站点已变化/],
 ]){
  const {cfg,ctrl}=harness();
  cfg.tab={...cfg.tab,url,...patch};
  await assert.rejects(ctrl.start({...source,origin:'https://qa.example'}),error);
  assert.ok(!cfg.ops.some(x=>x.targetTabId===7));
 }
});
test('origin is checked again after offscreen capture is requested and rerouting discards it',async()=>{
 const {cfg,ctrl}=harness();
 cfg.reply=async m=>{if(m.cmd==='start')cfg.tab={...cfg.tab,url:'https://other.example/'};return {ok:true};};
 await assert.rejects(ctrl.start({...source,origin:'https://qa.example'}),/站点已变化/);
 assert.equal(ctrl.state(),null);assert.ok(cfg.ops.some(x=>x.cmd==='discard'));
});

test('stopping accepts the still-selected tab even after cross-site navigation revokes URL access',async()=>{
 const {cfg,ctrl}=harness();
 await ctrl.start({...source,origin:'https://qa.example'});
 cfg.tab={...cfg.tab,url:undefined,pendingUrl:'https://other.example/',status:'loading'};
 await ctrl.stop(source,{open:true});
 assert.ok(cfg.ops.some(m=>m.cmd==='stop'));
 assert.ok(cfg.window.url.includes('video-preview.html'));
});

test('video start diagnostics distinguish message failure without exposing its payload',async()=>{
 const {ctrl,cfg}=harness();
 cfg.reply=m=>{if(m.cmd==='start')throw new Error('Receiving end does not exist: private-stream');return {ok:true};};
 await assert.rejects(ctrl.start(source),e=>e.videoDiagnostic==='offscreen-message/no-receiver');
});
