import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../extension/video-preview.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
const ticket='12345678-1234-4321-9876-abcdef012345';
const session='b1234567-1234-4321-9876-abcdef012345';
const movie=new Blob([new Uint8Array(12)],{type:'video/webm;codecs=vp8'});
const makeItem=()=>({sessionId:session,blob:movie});
async function open({id=ticket,result,get=makeItem}={}){
 const nodes=new Map(),requests=[],revoke=[],creates=[],listeners={};
 let closed=false;
 const $=id=>{
  if(!nodes.has(id))nodes.set(id,{hidden:true,listeners:{},
   addEventListener(name,fn){this.listeners[name]=fn;},
   removeAttribute(name){delete this[name];},pause(){},load(){}});
  return nodes.get(id);
 };
 const getSavedVideo=async which=>{requests.push(['db',which]);return get(which);};
 const send=async (kind,arg)=>{
  requests.push([kind,arg]);
  if(kind==='videoDownloadIssued')return null;
  if(result instanceof Error)throw result;
  return result||{sessionId:session,bytes:12,durationMs:1700};
 };
 const window={close(){closed=true;},addEventListener(name,fn){listeners[name]=fn;}};
 const URL={createObjectURL(blob){creates.push(blob);return 'blob:chrome-extension://x/local';},revokeObjectURL(url){revoke.push(url);}};
 const init=runInNewContext('(async()=>{'+source+'})()',{$,send,getSavedVideo,window,location:{hash:'#'+id},URL,Blob});
 await init;
 return {$,requests,revoke,creates,listeners,isClosed:()=>closed};
}
test('saved video starts from authenticated session, never downloads automatically, and closing does not discard',async()=>{
 const p=await open();
 assert.deepEqual(JSON.parse(JSON.stringify(p.requests)),[['videoPreview',{id:ticket}],['db',session]]);
 assert.deepEqual(p.creates,[movie]);
 assert.equal(p.$('video').hidden,false);
 assert.equal(p.$('video-download').href,'blob:chrome-extension://x/local');
 assert.match(p.$('video-info').textContent,/已保存到本机/);
 let prevented=false;
 p.$('video-download').listeners.click({isTrusted:false,preventDefault(){prevented=true;}});
 assert.ok(prevented);
 assert.equal(p.requests.length,2);
 p.$('video-download').listeners.click({isTrusted:true,preventDefault(){throw Error('trusted click should work');}});
 assert.equal(p.requests.at(-1)[0],'videoDownloadIssued');
 p.$('video-close').onclick();
 p.listeners.pagehide();
 assert.ok(p.isClosed());
 assert.deepEqual(p.revoke,['blob:chrome-extension://x/local']);
 assert.ok(!p.requests.some(([kind])=>kind==='videoDiscard'));
 const reopened=await open();
 assert.equal(reopened.$('video').hidden,false);
});
test('bad preview or missing/mismatched video never creates a Blob URL',async()=>{
 for(const params of [{id:'malformed'},{result:new Error('原会话无法访问')},{get:()=>null},
   {get:()=>({sessionId:ticket,blob:movie})}]){
  const p=await open(params);
  assert.deepEqual(p.creates,[]);
  assert.equal(p.$('video-download').hidden,true);
  if(params.id||params.result)assert.ok(!p.requests.some(([kind])=>kind==='db'));
 }
});
