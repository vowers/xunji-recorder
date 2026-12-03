import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../extension/popup.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const owned=value=>JSON.parse(JSON.stringify(value));
async function harness({videoWithActions, permission=true, debuggerPermission=false, debuggerAPI=debuggerPermission, debuggerDiagnostics, diagnosticsStatus}={}){
 const nodes=new Map(),calls=[],listeners={},permissionCalls=[];
 let phase='idle',status='stopped',reviewAvailable=true,poll;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{dataset:{},textContent:'',hidden:false,disabled:false,checked:false,attributes:{},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];}});return nodes.get(id);};
 const context={$,controls:st=>({start:st!=='recording',pause:st==='recording',stop:st==='recording',capture:st==='recording',resume:false}),send:async(type,data)=>{
  calls.push({type,data});
  if(type==='settings')return {videoSeconds:300,diagnosticMode:'errors',videoWithActions,debuggerDiagnostics};
  if(type==='videoState'||type==='videoReview')return {phase,reviewAvailable:phase==='pending'&&reviewAvailable};
  if(type==='start'){status='recording';if(data.video)phase='recording';}
  if(type==='stop'){status='stopped';if(phase==='recording')phase='pending';}
  return {status,events:[],images:[],...(diagnosticsStatus&&{diagnosticsStatus})};
 },window:{addEventListener:(type,fn)=>listeners[type]=fn},setInterval:fn=>{poll=fn;},chrome:{runtime:{getManifest:()=>({permissions:debuggerPermission?['debugger']:[]})},debugger:debuggerAPI?{attach(){throw Error('popup must not attach directly');}}:undefined,permissions:{request:async params=>{
  permissionCalls.push(owned(params));if(permission instanceof Error)throw permission;return permission;
 }}}};
 vm.runInNewContext(source,context);await tick();
 return {$,calls,listeners,permissionCalls,async changePhase(value,available=true){phase=value;reviewAvailable=available;await poll();}};
}
test('the normal Start requests permission within its click and Stop leaves video available for review',async()=>{
 const h=await harness();
 assert.equal(h.permissionCalls.length,0);
 assert.equal(h.calls.some(c=>c.type==='start'),false);
 assert.match(h.$('diagnostic-summary').textContent,/仅异常/);
 h.$('checkpoints').checked=true;
 const started=h.$('start').onclick();
 assert.deepEqual(h.permissionCalls,[{permissions:['tabCapture','offscreen']}]);
 assert.equal(h.calls.some(c=>c.type==='start'),false);
 await started;
 assert.deepEqual(owned(h.calls.find(c=>c.type==='start').data),{checkpoints:true,videoRequested:true,video:true});
 assert.equal(h.$('video-review').hidden,true);
 await h.$('stop').onclick();
 assert.equal(h.$('video-review').hidden,false);await h.$('video-review').onclick();
 assert.equal(h.calls.filter(c=>c.type==='videoReview').length,1);
 assert.equal(h.permissionCalls.length,1);
});
test('denied browser permission falls back to action recording, with visible feedback',async()=>{
 for(const permission of [false,new Error('permission unavailable')]){
  const h=await harness({permission});
  h.$('checkpoints').checked=true;await h.$('start').onclick();
  assert.match(h.$('video-status-note').textContent,/仅录制操作/);
  assert.deepEqual(owned(h.calls.find(c=>c.type==='start').data),{checkpoints:true,videoRequested:true});
 }
});
test('turning off video in settings applies immediately in the open popup and skips permission',async()=>{
 const h=await harness({videoWithActions:true});
 h.listeners['capture-config-saved']({detail:{videoWithActions:false,videoSeconds:60,diagnosticMode:'off'}});
 assert.equal(h.$('video-review').hidden,true);
 await h.$('start').onclick();
 assert.equal(h.permissionCalls.length,0);
 assert.deepEqual(owned(h.calls.find(c=>c.type==='start').data),{checkpoints:false});
});

test('processing video reserves no space, and preview disappears when unavailable',async()=>{
 const h=await harness();
 assert.equal(h.$('video-review').hidden,true);
 await h.changePhase('pending',false);
 assert.equal(h.$('video-review').hidden,true);
 await h.changePhase('pending');
 assert.equal(h.$('video-review').hidden,false);
 await h.changePhase('idle');
 assert.equal(h.$('video-review').hidden,true);
});

test('advanced diagnostics require enhanced build capabilities and a manual Start',async()=>{
 for(const options of [{debuggerPermission:false,debuggerAPI:true},{debuggerPermission:true,debuggerAPI:false}]){
  const h=await harness({videoWithActions:false,debuggerDiagnostics:true,...options});
  assert.equal(h.$('debugger-diagnostics-reminder').hidden,true);
  assert.equal(h.$('start').attributes['aria-describedby'],undefined);
  await h.$('start').onclick();
  assert.deepEqual(owned(h.calls.find(c=>c.type==='start').data),{checkpoints:false});
 }
 const h=await harness({videoWithActions:false,debuggerPermission:true});
 assert.equal(h.$('debugger-diagnostics-reminder').hidden,false);
 assert.equal(h.$('start').attributes['aria-describedby'],'debugger-diagnostics-reminder');
 assert.equal(h.calls.some(c=>c.type==='start'||c.type==='resume'),false);
 await h.$('start').onclick();
 assert.deepEqual(owned(h.calls.find(c=>c.type==='start').data),{checkpoints:false,debuggerDiagnostics:true});
 assert.equal(h.$('debugger-diagnostics-reminder').hidden,true);
 assert.equal(h.permissionCalls.length,0);
});
test('saved advanced preference applies to the next session and fallback stays visible',async()=>{
 const h=await harness({videoWithActions:false,debuggerPermission:true,debuggerDiagnostics:true,diagnosticsStatus:{phase:'fallback',message:'Chrome 调试连接不可用，已使用基础诊断。'}});
 await h.$('start').onclick();
 assert.match(h.$('diagnostics-status-note').textContent,/调试连接不可用，已使用基础诊断/);
 await h.$('stop').onclick();
 assert.equal(h.$('debugger-diagnostics-reminder').hidden,false);
 h.listeners['capture-config-saved']({detail:{videoWithActions:false,videoSeconds:60,diagnosticMode:'off',debuggerDiagnostics:false}});
 assert.equal(h.$('debugger-diagnostics-reminder').hidden,true);
 await h.$('start').onclick();
 assert.deepEqual(h.calls.filter(c=>c.type==='start').map(c=>owned(c.data)),[
  {checkpoints:false,debuggerDiagnostics:true},{checkpoints:false}
 ]);
 assert.equal(h.permissionCalls.length,0);
 const off=await harness({videoWithActions:false,debuggerPermission:true,debuggerDiagnostics:false});
 assert.equal(off.$('debugger-diagnostics-reminder').hidden,true);
});

test('finished session quota notice stays out of the idle and stopped toolbar',async()=>{
 const h=await harness({diagnosticsStatus:{phase:'fallback',message:'已达条数上限'}});
 const line=h.$('diagnostics-status-note');
 assert.equal(line.hidden,true);
 await h.$('start').onclick();assert.match(line.textContent,/条数上限/);
 await h.$('stop').onclick();assert.equal(line.hidden,true);assert.equal(line.textContent,'');
});
