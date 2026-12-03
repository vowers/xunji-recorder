import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {videoErrorKind,VIDEO_MAX_BYTES,VIDEO_REVIEW_MS,validateVideoSeconds} from '../extension/video-worker.js';
function harness(){
 const base='chrome-extension://fixture/';
 const timers=new Map(), notifications=[], getMedia=[], saved=new Map();
 let seq=0, listener, stopped=0, recorder;
 const track={stop(){stopped++;}};
 const stream={getAudioTracks:()=>[],getVideoTracks:()=>[track],getTracks:()=>[track]};
 const create=(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id;};
 class Recorder {
   static isTypeSupported(){return true;}
   constructor(){recorder=this;this.state='inactive';}
   start(){this.state='recording';}
   stop(){this.state='inactive';this.onstop();}
 }
 const code=readFileSync(new URL('../extension/video-offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 const ctx={videoErrorKind,validateVideoSeconds,VIDEO_MAX_BYTES,VIDEO_REVIEW_MS,Blob,AbortController,MediaRecorder:Recorder,
   putSavedVideo:async r=>{saved.set(r.sessionId,r);return {bytes:r.bytes};},
   setTimeout:create,setInterval:create,clearTimeout:id=>timers.delete(id),clearInterval:id=>timers.delete(id),
   navigator:{mediaDevices:{getUserMedia:async opts=>{getMedia.push(opts);return stream;}}},
   chrome:{runtime:{id:'fixture',getURL:x=>base+x,sendMessage:async m=>{notifications.push(m);return {data:{ok:true}};},onMessage:{addListener:fn=>{listener=fn;}}}},
 };
 vm.runInNewContext(code,ctx);
 function ask(m,s={id:'fixture',url:base+'worker.js'}){
   return new Promise(resolve=>{if(listener({videoTarget:'offscreen',sessionId:'session',...m},s,resolve)!==true)resolve(undefined);});
 }
 return {ask,timers,getMedia,saved,notifications,recorder:()=>recorder,stopped:()=>stopped};
}
test('offscreen rejects tab senders, records without audio and stops when duration expires',async()=>{
 const h=harness();
 const msg={cmd:'start',id:'clip',streamId:'test',seconds:15};
 assert.equal(await h.ask(msg,{id:'fixture',tab:{id:7}}),undefined);
 assert.equal((await h.ask(msg)).ok,true);
 assert.equal(h.getMedia[0].audio,false);
 assert.equal(h.getMedia[0].video.mandatory.chromeMediaSource,'tab');
 [...h.timers.values()].find(x=>x.ms===15000).fn();
 assert.equal(h.stopped(),1);
 assert.ok(h.notifications.some(x=>x.event==='abort'));
 assert.equal((await h.ask({cmd:'view',id:'clip'})).ok,false);
});
test('oversize chunk fails closed; valid data persists locally without emitting bytes',async()=>{
 const h=harness();
 await h.ask({cmd:'start',id:'oversize',streamId:'test',seconds:15});
 h.recorder().ondataavailable({data:{size:VIDEO_MAX_BYTES+1}});
 assert.equal(h.stopped(),1);assert.equal(h.saved.size,0);
 await h.ask({cmd:'start',id:'review',streamId:'test',seconds:15});
 h.recorder().ondataavailable({data:new Blob(['test'])});
 assert.equal((await h.ask({cmd:'stop',id:'review'})).ok,true);
 assert.equal(h.saved.get('session').blob.size,4);
 assert.equal((await h.ask({cmd:'view',id:'review'})).ok,false);
 assert.equal(h.stopped(),2);
});
test('deadline writes frames locally without opening or downloading',async()=>{
 const h=harness();
 await h.ask({cmd:'start',id:'limit',streamId:'test',seconds:15});
 h.recorder().ondataavailable({data:new Blob(['some frames'])});
 [...h.timers.values()].find(x=>x.ms===15000).fn();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.stopped(),1);
 assert.equal(h.saved.get('session').blob.size,11);
 assert.equal(h.notifications.at(-1).event,'ready');
});
