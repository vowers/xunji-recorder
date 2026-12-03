import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {autoDestination} from '../extension/model.js';
const source=readFileSync(new URL('../extension/settings.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function harness({debuggerPermission=false,debuggerDiagnostics,autoOrigin,approveSite=true}={}){
 const nodes=new Map(),calls=[],events=[],requests=[];let fail=false;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,disabled:false,handlers:{},addEventListener(type,fn){this.handlers[type]=fn;},focus(){},append(){}});return nodes.get(id);};
 vm.runInNewContext(source,{$,URL,autoDestination,settingsCatalog:[],chrome:{permissions:{contains:async()=>false,request:p=>{requests.push(p);return Promise.resolve(approveSite);}},runtime:{getManifest:()=>({permissions:debuggerPermission?['debugger']:[]})},debugger:debuggerPermission?{attach(){throw Error('settings must not attach');}}:undefined},document:{},window:{dispatchEvent:e=>events.push(e)},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}},send:async(type,data)=>{calls.push({type,data});if(type==='autoSite')return data.origin;if(type==='saveCaptureConfig'){if(fail)throw Error('write failed');return data;}return {floating:true,videoSeconds:300,diagnosticMode:'off',debuggerDiagnostics,autoOrigin};}});
 $('open-settings').handlers.click();await tick();
 return {$,calls,events,requests,fail:()=>fail=true};
}
test('capture config rejects invalid duration and saves exact bounded values',async()=>{
 const h=await harness();assert.equal(h.$('video-seconds').value,300);assert.equal(h.$('diagnostic-mode').value,'off');assert.equal(h.$('video-with-actions').checked,true);
 h.$('video-with-actions').checked=false;
 for(const value of ['',14,601,15.5]){h.$('video-seconds').value=value;await h.$('save-capture-config').handlers.click();}
 assert.equal(h.calls.filter(c=>c.type==='saveCaptureConfig').length,0);
 for(const value of [15,600]){h.$('video-seconds').value=value;h.$('diagnostic-mode').value='all';await h.$('save-capture-config').handlers.click();}
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls.at(-1))),{type:'saveCaptureConfig',data:{followTabs:true,gifSeconds:60,videoSeconds:600,diagnosticMode:'all',videoWithActions:false}});
 assert.equal(h.events.length,2);
});
test('failed capture config save does not publish a successful config change',async()=>{
 const h=await harness();h.fail();h.$('video-seconds').value=120;await h.$('save-capture-config').handlers.click();
 assert.equal(h.events.length,0);assert.match(h.$('settings-error').textContent,/write failed/);assert.equal(h.$('save-capture-config').disabled,false);
});

test('enhanced settings default Chrome diagnostics on and persist an explicit off',async()=>{
 const h=await harness({debuggerPermission:true,autoOrigin:'https://qa.example.test'});
 assert.equal(h.$('advanced-diagnostics-setting').hidden,false);
 assert.equal(h.$('debugger-diagnostics').checked,true);
 assert.equal(h.$('configured-site').hidden,false);
 assert.match(h.$('configured-site').textContent,/https:\/\/qa\.example\.test/);
 h.$('debugger-diagnostics').checked=false;
 await h.$('save-capture-config').handlers.click();
 assert.equal(h.calls.at(-1).data.debuggerDiagnostics,false);
 assert.equal(h.events.at(-1).detail.debuggerDiagnostics,false);
 assert.equal(h.$('debugger-diagnostics').checked,false);
 const savedOff=await harness({debuggerPermission:true,debuggerDiagnostics:false});
 assert.equal(savedOff.$('debugger-diagnostics').checked,false);
});
test('standard settings suppress advanced configuration and omit it from saves',async()=>{
 const h=await harness({debuggerDiagnostics:true});
 assert.equal(h.$('advanced-diagnostics-setting').hidden,true);
 assert.equal(h.$('debugger-diagnostics').checked,false);
 assert.equal(h.$('configured-site').hidden,true);
 await h.$('save-capture-config').handlers.click();
 assert.equal(Object.hasOwn(h.calls.at(-1).data,'debuggerDiagnostics'),false);
});

test('site permission is requested from the click and only saves the exact destination origin',async()=>{
 const h=await harness();
 h.$('site-origin').value='https://qa.example.test:9443/home?token=not-saved';
 const click=h.$('allow-site').handlers.click();
 assert.deepEqual(JSON.parse(JSON.stringify(h.requests)),[{origins:['https://qa.example.test/*']}]);
 await click;
 assert.equal(h.calls.at(-1).type,'autoSite');
 assert.equal(h.calls.at(-1).data.origin,'https://qa.example.test:9443');
 assert.equal(h.$('site-origin').value,'');
 assert.equal(h.$('clear-site').hidden,false);
 await h.$('clear-site').handlers.click();
 assert.equal(h.calls.at(-1).data.origin,'');
 assert.equal(h.$('allow-site').disabled,false);
});
test('a denied permission or invalid destination never enables auto continuation',async()=>{
 const h=await harness({approveSite:false});
 h.$('site-origin').value='https://*.example.test';
 await h.$('allow-site').handlers.click();
 assert.equal(h.requests.length,0);
 h.$('site-origin').value='https://qa.example.test';
 await h.$('allow-site').handlers.click();
 assert.equal(h.requests.length,1);
 assert.equal(h.calls.some(c=>c.type==='autoSite'),false);
 assert.match(h.$('site-feedback').textContent,/未授权/);
});

test('legacy settings default GIF to 60 and reject invalid limits before saving',async()=>{
 const h=await harness(),gif=h.$('gif-seconds');
 assert.equal(gif.value,60);
 for(const value of [0,61,2.5,'']){gif.value=value;await h.$('save-capture-config').handlers.click();}
 assert.equal(h.calls.filter(c=>c.type==='saveCaptureConfig').length,0);
 gif.value=3;await h.$('save-capture-config').handlers.click();assert.equal(h.calls.at(-1).data.gifSeconds,3);
});

test('advanced quota defaults for old settings and validates before save',async()=>{
 const h=await harness({debuggerPermission:true}),quota=h.$('advanced-rows'),save=h.$('save-capture-config');
 assert.equal(quota.value,1000);
 for(const value of ['',199,2001,300.5]){quota.value=value;await save.handlers.click();}
 assert.equal(h.calls.filter(c=>c.type==='saveCaptureConfig').length,0);
 for(const value of [200,2000]){quota.value=value;await save.handlers.click();assert.equal(h.calls.at(-1).data.advancedRows,value);}
});
