import {diagnosticFrom} from '../extension/model.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accepts,originOf,eventFrom,report,autoDestination} from '../extension/model.js';
import {zip} from '../extension/zip.js';
test('current tab + origin + run token required; paused and stale submissions fail',()=>{
 const s={status:'recording',tabId:7,origin:'https://fixture.test',token:'fresh'};
 assert.equal(accepts(s,7,'https://fixture.test/path?password=secret','fresh'),true);
 assert.equal(accepts(s,7,'https://fixture.test/path','stale'),false);
 assert.equal(accepts(s,8,'https://fixture.test/path','fresh'),false);
 assert.equal(accepts(s,7,'https://example.com','fresh'),false);
 assert.equal(accepts({...s,status:'paused'},7,'https://fixture.test','fresh'),false);
 assert.equal(originOf('chrome://settings'),null);
});
test('payload fields containing fixture secrets are dropped',()=>{
 const e=eventFrom({kind:'edit',tag:'input',role:'any-secret',value:'secret',url:'https://fixture.test/?token=secret',selector:'secret',text:'secret'});
 assert.deepEqual(e,{kind:'edit',tag:'input'});
 assert.equal(eventFrom({kind:'key',key:'a'}),null);
 assert.equal(report({origin:'https://fixture.test',created:1,events:[e],images:[]}).includes('secret'),false);
});
test('zip has matching records, UTF-8 file path and EOCD',async()=>{
 const b=new Uint8Array(await (await zip([['步骤.md','test'],['screenshots/check.png',new Blob([Uint8Array.of(1,2,3)])]])).arrayBuffer()), v=new DataView(b.buffer);
 assert.equal(v.getUint32(0,true),0x04034b50);
 assert.equal(v.getUint32(14,true),0xd87f7e0c);
 assert.equal(v.getUint32(b.length-22,true),0x06054b50);
 assert.equal(v.getUint16(b.length-12,true),2);
 assert.equal(new TextDecoder().decode(b.slice(30,30+v.getUint16(26,true))),'步骤.md');
});
test('semantic description uses fixed categories and suppresses arbitrary hints',()=>{
 const e=eventFrom({kind:'edit',tag:'input',intent:'username',value:'secret',checked:true});
 assert.deepEqual(e,{kind:'edit',tag:'input',intent:'username'});
 const s={origin:'https://fixture.test',created:1,events:[e],images:[]};
 assert.match(report(s),/账号/);
 assert.equal(report(s).includes('secret'),false);
 assert.deepEqual(eventFrom({kind:'click',tag:'button',intent:'customer-123'}),{kind:'click',tag:'button'});
});

test('auto destination accepts one host, not wildcard, path, userinfo, query or nonweb scheme',()=>{
 assert.deepEqual(autoDestination('https://SITE.example:9443'),{origin:'https://site.example:9443',pattern:'https://site.example/*'});
 for(const input of ['https://*.example','https://user:pass@site.example','https://site.example/login','https://site.example/?secret=1','file:///'])assert.equal(autoDestination(input),null,input);
});

test('diagnostic persistence revalidates untrusted route, search key and console category',()=>{
 const msg={kind:'resource',initiator:'fetch',party:'first',durationMs:65,status:200,route:'/api/v1/resources/:redacted',
   queryKeys:['page','token','searchText'],url:'https://example.test/private?token=secret',body:'secret'};
 const e=diagnosticFrom(msg);
 assert.equal(e.route,'/api/v1/resources/:redacted');
 assert.deepEqual(e.queryKeys,['page']);
 assert.doesNotMatch(JSON.stringify(e),/secret|token/);
 assert.equal(diagnosticFrom({...msg,route:'/api/v1/alice?token=secret'}).route,undefined);
 assert.equal(diagnosticFrom({...msg,party:'third'}).route,undefined);
 assert.equal(diagnosticFrom({kind:'console',level:'error',summary:'secret'}).summary,undefined);
 assert.equal(diagnosticFrom({kind:'console',level:'error',summary:'timeout'}).summary,'timeout');
});

test('ambiguous markers cannot survive as exact locators and input values are omitted',()=>{
 const e=eventFrom({kind:'edit',tag:'input',quality:'ambiguous',inputType:'search',locator:{kind:'qa',value:'qa-search'},value:'private',textContent:'private'});
 assert.deepEqual(e,{kind:'edit',quality:'ambiguous',inputType:'search',tag:'input'});
});
