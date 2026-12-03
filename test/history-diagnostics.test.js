import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {zip as encodeZip} from '../extension/zip.js';
import {describe} from '../extension/model.js';

const source=readFileSync(new URL('../extension/history.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
const tick=()=>new Promise(r=>setImmediate(r));
class Node {
 constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.dataset={};}
 append(node){this.children.push(node);}
 replaceChildren(){this.children=[];}
 setAttribute(name,value){(this.attributes??={})[name]=value;}
 addEventListener(type,fn){this.listeners[type]=fn;}
 find(tag){return this.children.filter(n=>n.tag===tag);}
 allText(){return [this.textContent,...this.children.map(n=>n.allText())].filter(Boolean).join('\n');}
 openDetails(){this.open=true;this.listeners.toggle();}
}
const section=(node,name)=>node.children.find(child=>child.className===name);
const displayed=node=>section(node,'diagnostic-results').find('ol')[0]?.find('li')||[];
test('history separates user actions and diagnostic classes, preserves old sessions',async()=>{
 const base={id:'old',origin:'https://qa.example',status:'stopped',created:1000,images:[],events:[{kind:'click'}]};
 const all={...base,id:'new',created:2000,capturePrefs:{diagnosticMode:'all'},events:[{kind:'navigate'},
   {kind:'network',initiator:'fetch',party:'first',status:503,durationMs:180,at:2300},{kind:'console',level:'warn',at:2500},
   {kind:'scriptError',at:2700},{kind:'promiseError',at:2800}]};
 const off={...base,id:'off',created:3000,capturePrefs:{diagnosticMode:'off'}};
 const noEvents={...base,id:'clean',created:4000,capturePrefs:{diagnosticMode:'errors'}};
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 runInNewContext(source,{$,describe,send:async kind=>{assert.equal(kind,'history');return [base,all,off,noEvents];},
   document:{createElement:tag=>new Node(tag)}});
 await tick();
 const [cleanCard,offCard,allCard,oldCard]=$('sessions').find('section');
 const [actions,diag]=allCard.find('details');
 actions.openDetails();diag.openDetails();diag.openDetails();
 assert.match(actions.allText(),/查看操作步骤（1）[\s\S]*打开或刷新页面/);
 assert.doesNotMatch(actions.allText(),/网络请求|控制台|未捕获/);
 assert.match(diag.allText(),/网络请求与控制台（4，全部）[\s\S]*网络请求 1[\s\S]*控制台 1[\s\S]*未捕获异常 2/);
 assert.match(diag.allText(),/Fetch（方法未采到） · 目标地址未采集 · HTTP 503 · 180 ms · \+0\.3 秒/);
 assert.equal(displayed(diag).length,1);
 for(const [card,msg] of [[oldCard,/旧会话不会补录/],[offCard,/诊断模式为关闭/],[cleanCard,/没有可见的诊断事件/]]){
  const pane=card.find('details')[1];pane.openDetails();assert.match(pane.allText(),msg);
 }
 assert.equal(base.events.length,1);assert.equal(all.events.length,5);
});

test('history offers playback only for exact locally saved session, without a direct download, and refreshes status on focus',async()=>{
 const base={origin:'https://qa.example',status:'stopped',created:1000,images:[],events:[]};
 const pending={...base,id:'pending',created:2000,videoStatus:{phase:'saved-local',message:'仅本地'},videoAvailable:true};
 const expired={...base,id:'expired',created:3000,videoStatus:{phase:'expired'}};
 const downloaded={...base,id:'done',created:4000,videoStatus:{phase:'download-requested'}};
 const legacy={...base,id:'old'}, sessions=[pending,expired,downloaded,legacy];
 const ids=new Map(),calls=[],listeners={};
 const $=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 const send=async (kind,data)=>{calls.push([kind,data]);return kind==='history'?[...sessions]:{phase:'saved-local'};};
 runInNewContext(source,{$,describe,send,addEventListener:(name,fn)=>{listeners[name]=fn;},
   document:{createElement:tag=>new Node(tag)}});
 await tick();
 const [doneCard,expiredCard,pendingCard,oldCard]=$('sessions').find('section');
 const row=card=>card.children.find(n=>n.className==='archive-video');
 assert.match(row(doneCard).allText(),/已发起下载[\s\S]*下载记录.*WebM/);
 assert.match(row(expiredCard).allText(),/已过期/);
 assert.match(row(oldCard).allText(),/没有本地视频状态/);
 for(const card of [doneCard,expiredCard,oldCard])assert.equal(row(card).find('button').length,0);
 const pendingRow=row(pendingCard);
 assert.equal(pendingRow.find('button')[0].textContent,'播放视频');
 assert.equal(pendingRow.find('a').length,0);
 await pendingRow.find('button')[0].onclick();
 assert.deepEqual(JSON.parse(JSON.stringify(calls.find(([kind])=>kind==='videoReview'))),['videoReview',{sessionId:'pending'}]);
 pending.videoStatus.phase='discarded';pending.videoAvailable=false;
 await listeners.focus();
 assert.match(pendingRow.allText(),/已丢弃/);
 assert.equal(pendingRow.find('button').length,0);
 assert.equal(pendingCard,$('sessions').find('section')[2]);
});

test('network rows disclose local safe fields lazily, distinguish legacy records and filter by status and route',async()=>{
 const legacy={kind:'network',initiator:'fetch',party:'third',durationMs:40};
 const enriched={kind:'network',initiator:'xmlhttprequest',party:'first',method:'POST',route:'/api/jobs/:redacted',
  queryKeys:['page','sort'],status:503,durationMs:240,at:3000,
  details:{address:'https://qa.example/api/jobs/:redacted',queryPairs:[['type','first'],['type','second']],query:{page:3},requestHeaders:{'content-type':'application/json'},responseHeaders:{'cache-control':'no-cache'},
    requestBody:'{"keys":["page","format"]}',responseBody:'<script>only literal text</script>',truncated:true}};
 const base={id:'network',origin:'https://qa.example',status:'stopped',created:1000,images:[],events:[enriched,legacy]};
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 runInNewContext(source,{$,describe,send:async()=>[base],document:{createElement:tag=>new Node(tag)}});
 await tick();
 const card=$('sessions').find('section')[0],diag=card.find('details')[1];diag.openDetails();
 assert.match(diag.allText(),/网络请求 2/);
 assert.doesNotMatch(diag.allText(),/only literal text/);
 const [one,two]=displayed(diag);
 const expanded=one.find('details')[0];expanded.openDetails();
 assert.match(expanded.allText(),/地址[\s\S]*\/api\/jobs\/:redacted[\s\S]*方法[\s\S]*POST[\s\S]*503[\s\S]*240 ms/);
 assert.match(expanded.allText(),/查询参数[\s\S]*page\n3\nsort\n值已隐藏/);
 assert.match(expanded.allText(),/content-type: application\/json/);
 assert.match(expanded.allText(),/type\nfirst\ntype\nsecond/);
 assert.match(expanded.allText(),/<script>only literal text<\/script>/);
 assert.equal(expanded.find('script').length,0);
 assert.equal(expanded.find('pre').length,4);
 assert.match(expanded.allText(),/部分内容因长度或安全规则未记录/);
 const old=two.find('details')[0];old.openDetails();assert.match(old.allText(),/旧记录不会补录/);
 const filters=diag.find('div').find(n=>n.className==='network-filters');
 const search=filters.find('input')[0],status=filters.find('select')[0];
 status.value='error';status.listeners.change();assert.equal(displayed(diag).length,1);
 search.value='does-not-exist';search.listeners.input();assert.equal(displayed(diag).length,0);
 status.value='all';search.value='API/JOBS';search.listeners.input();assert.equal(displayed(diag).length,1);
 assert.match(filters.allText(),/显示 1\/2 条/);
});

test('evidence ZIP keeps summary files concise and puts advanced network detail in a separate entry',async()=>{
 const event={kind:'network',source:'browser',headerPresence:{authorization:true,cookie:false,unexpected:'DENIED_CANARY'},method:'POST',route:'/api/jobs/:redacted',status:500,sourcePage:'https://qa.example/orders',targetOrigin:'https://qa.example',queryValues:{limit:'25'},details:{address:'local-only-address',queryPairs:[['page','local-only-query']],requestHeaders:{'cloud-id':'02345678-1234-4abc-8123-123456789abc','region-id':'cn-north-1','x-client-trace-id':'1234567890abcdef'},requestBody:'{"conversation_id":"12345678-1234-4abc-9123-123456789abc"}',responseBody:'local-only-marker'}};
 const base={id:'zip',origin:'https://qa.example',status:'stopped',created:1000,images:[],events:[event]};
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 let files,archive;
 const document={body:new Node('body'),createElement:tag=>Object.assign(new Node(tag),{click(){},remove(){}})};
 runInNewContext(source,{$,describe,send:async()=>[base],document,
   report:s=>JSON.stringify(s),replayDraft:events=>JSON.stringify(events),
   zip:async x=>{files=x;archive=await encodeZip(x);return archive;},confirm:()=>true,getSavedVideo:async()=>null,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},setTimeout(){}});
 await tick();
 const card=$('sessions').find('section')[0];
 await card.children.find(node=>node.className==='archive-actions').find('button')[0].onclick();
 assert.equal($('error').textContent,'');
 assert.equal(files.length,4);
 for(const [,text] of files.slice(0,3)){assert.match(text,/\/api\/jobs\/:redacted/);assert.doesNotMatch(text,/local-only-/);}
 const pane=card.find('details')[1];pane.openDetails();
 const detail=displayed(pane)[0].find('details')[0];detail.openDetails();
 for(const value of [...Object.values(event.details.requestHeaders),JSON.parse(event.details.requestBody).conversation_id])assert.ok(detail.allText().includes(value));
 const diagnostics=JSON.parse(files.find(([name])=>name==='diagnostics.json')[1]).events[0];
 assert.match(detail.allText(),/Authorization：已观测到 · Cookie：未观测到/);
 assert.deepEqual(diagnostics.headerPresence,{authorization:true,cookie:false});
 assert.doesNotMatch(JSON.stringify(files),/DENIED_CANARY/);
 assert.equal(diagnostics.details.address,'local-only-address');
 assert.equal(diagnostics.sourcePage,'https://qa.example/orders');
 assert.equal(diagnostics.targetOrigin,'https://qa.example');
 assert.equal(diagnostics.queryValues.limit,'25');
 assert.deepEqual(diagnostics.details.requestHeaders,event.details.requestHeaders);
 assert.equal(diagnostics.details.requestBody,event.details.requestBody);
 const bytes=Buffer.from(await archive.arrayBuffer());
 assert.equal(bytes.readUInt32LE(),0x04034b50);
 assert.ok(bytes.includes(Buffer.from(files.find(([name])=>name==='diagnostics.json')[1])));

 assert.equal(event.details.responseBody,'local-only-marker');
});

test('browser console renders sanitized details lazily and isolates them to the diagnostics entry',async()=>{
 const consoleEvent={kind:'console',source:'browser',level:'warn',summary:'timeout',text:'<script>safe literal</script>',
   stack:[{route:'/api/jobs/:redacted',line:17,column:2}]};
 const base={id:'trace',origin:'https://qa.example',status:'stopped',created:1000,images:[],events:[consoleEvent]};
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 let files;
 const document={body:new Node('body'),createElement:tag=>Object.assign(new Node(tag),{click(){},remove(){}})};
 runInNewContext(source,{$,describe,send:async()=>[base],document,report:s=>JSON.stringify(s),replayDraft:events=>JSON.stringify(events),
   zip:async x=>{files=x;return {};},confirm:()=>true,getSavedVideo:async()=>null,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},setTimeout(){}});
 await tick();
 const card=$('sessions').find('section')[0],diagnostics=card.find('details')[1];diagnostics.openDetails();
 const line=displayed(diagnostics)[0],details=line.find('details')[0];
 assert.doesNotMatch(line.allText(),/safe literal/);
 details.openDetails();
 assert.match(details.allText(),/浏览器跟踪[\s\S]*脱敏消息[\s\S]*<script>safe literal<\/script>[\s\S]*脱敏调用栈[\s\S]*\/api\/jobs\/:redacted:17:2/);
 assert.equal(details.find('script').length,0);
 await card.children.find(node=>node.className==='archive-actions').find('button')[0].onclick();
 for(const [,text] of files.slice(0,3)){assert.match(text,/timeout/);assert.doesNotMatch(text,/safe literal|\/api\/jobs\/|column/);}
 assert.match(files.find(([name])=>name==='diagnostics.json')[1],/safe literal/);
});

test('separate diagnostic JSON downloads only after confirmation and intentionally excludes unrelated data',async()=>{
 const base={id:'bundle',origin:'https://qa.example',status:'stopped',created:1000,images:[{id:'image-not-in-json'}],events:[
  {kind:'click',locator:{value:'action-not-in-json'}},
  {kind:'network',source:'browser',details:{address:'https://qa.example/api/users/:redacted',queryPairs:[['format','json'],['format','csv']],responseBody:'approved-summary',unknown:'not-allowed'}},
  {kind:'console',source:'browser',text:'approved-console',raw:'no-raw-field'},
  {kind:'console',source:'page',text:'not-browser-source'}
 ]};
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 let approve=false, confirms=0, downloaded, contents;
 const document={body:new Node('body'),createElement:tag=>Object.assign(new Node(tag),{
  click(){downloaded=this.download;},remove(){}})};
 runInNewContext(source,{$,describe,send:async()=>[base],document,Blob,confirm:msg=>{++confirms;assert.match(msg,/只会下载到本机/);return approve;},
   URL:{createObjectURL:blob=>{contents=blob;return 'blob:test';},revokeObjectURL(){}},setTimeout(){}});
 await tick();
 const card=$('sessions').find('section')[0];
 const button=card.children.find(node=>node.className==='archive-actions').find('button').find(b=>b.textContent==='导出脱敏诊断 JSON');
 await button.onclick();
 assert.equal(confirms,1);assert.equal(downloaded,undefined);
 approve=true;await button.onclick();
 assert.equal(downloaded,'qa-bundle-diagnostics.json');assert.equal(confirms,2);
 const text=await contents.text(),result=JSON.parse(text);
 assert.equal(result.events.length,3);
 assert.equal(result.events[0].details.responseBody,'approved-summary');
 assert.equal(result.events[0].details.address,'https://qa.example/api/users/:redacted');
 assert.equal(result.events[0].details.queryPairs.length,2);
 assert.equal(result.events[1].text,'approved-console');
 assert.doesNotMatch(text,/action-not-in-json|image-not-in-json|not-browser-source|no-raw-field|not-allowed/);
});

test('whole evidence ZIP includes only actual files and requires an explicit confirmation before ZIP work',async()=>{
 const video=new Blob([Uint8Array.of(0x1a,0x45,0xdf,0xa3)],{type:'video/webm'});
 const screenshot=new Blob([Uint8Array.of(137,80,78,71)],{type:'image/png'});
 const base={id:'clip',origin:'https://qa.example',status:'stopped',created:1000,videoAvailable:true,
   images:[{id:'present'},{id:'missing'}],events:[{kind:'click'},{kind:'console',source:'browser',text:'bounded diagnostic'}]};
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 let conversions=0,failGIF=false;
 const animated=new Blob(['GIF89a'],{type:'image/gif'});
 let files,downloads=0,allow=false,videoSession='clip';
 const prompts=[];
 const document={body:new Node('body'),createElement:tag=>Object.assign(new Node(tag),{click(){downloads++;},remove(){}})};
 const getSavedVideo=async id=>{assert.equal(id,base.id);return {sessionId:videoSession,blob:video,bytes:video.size,durationMs:70000};};
 runInNewContext(source,{$,describe,send:async type=>type==='settings'?{gifSeconds:60}:[base],clipGIF:async(_url,ms,limit)=>{conversions++;assert.equal(ms,70000);assert.equal(limit,60);if(failGIF)throw Error('fixture');return animated;},document,report:s=>JSON.stringify(s),replayDraft:events=>JSON.stringify(events),
   getSavedVideo,VIDEO_CLIP_LIMIT:64*1024*1024,get:async(store,id)=>{assert.equal(store,'images');return id==='present'?screenshot:null;},
   Blob,confirm:msg=>{prompts.push(msg);return allow;},zip:async values=>{files=Object.fromEntries(values);return {};},
   URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},setTimeout(){}});
 await tick();
 const card=$('sessions').find('section')[0],button=card.children.find(n=>n.className==='archive-actions').find('button')[0];
 await button.onclick();
 assert.equal(conversions,0);assert.equal(downloads,0);assert.equal(files,undefined);
 assert.match(prompts[0],/下载到本机[\s\S]*1 张本地截图[\s\S]*1 条脱敏诊断[\s\S]*会话 WebM 视频[\s\S]*1 张截图无法读取/);
 allow=true;await button.onclick();
 assert.equal(downloads,1);assert.equal(files['video/session.webm'],video);assert.equal(files['screenshots/present.png'],screenshot);
 assert.equal(files['screenshots/missing.png'],undefined);assert.doesNotMatch(files['session.json'],/missing|bounded diagnostic/);
 assert.match(files['diagnostics.json'],/bounded diagnostic/);
 assert.match(files['report.md'],/\(diagnostics.json\)[\s\S]*\(video\/session.webm\)[\s\S]*1 张截图无法读取/);
 assert.equal(files['video/session.gif'],animated);assert.match(files['report.md'],/\(video\/session.gif\)/);
 failGIF=true;await button.onclick();assert.equal(files['video/session.gif'],undefined);assert.equal(files['video/session.webm'],video);assert.match(files['report.md'],/GIF 转换失败/);assert.doesNotMatch(files['report.md'],/\(video\/session.gif\)/);
 videoSession='different-session';
 await button.onclick();
 assert.equal(conversions,2);assert.equal(downloads,3);assert.equal(files['video/session.webm'],undefined);
 assert.match(prompts.at(-1),/视频缺失、超限或无法读取/);
 assert.doesNotMatch(prompts.at(-1),/会话 WebM 视频（/);
 assert.doesNotMatch(files['report.md'],/\(video\/session.webm\)/);
 assert.match(files['report.md'],/视频缺失、超限或无法读取/);
});

test('new page summaries show page and endpoint without guessing a method or empty query',async()=>{
 const events=[{kind:'network',initiator:'fetch',party:'first',sourcePage:'https://qa.example/dashboard',
  targetOrigin:'https://qa.example',route:'/users/profile',method:'POST',status:200,durationMs:50,at:61200,
  queryKeys:['limit','sort'],queryValues:{limit:'25'}}];
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 runInNewContext(source,{$,describe,send:async()=>[{id:'ctx',origin:'https://qa.example',status:'stopped',created:1000,
  images:[],events}],document:{createElement:tag=>new Node(tag)}});
 await tick();
 const diag=$('sessions').find('section')[0].find('details')[1];diag.openDetails();
 assert.match(diag.allText(),/POST · https:\/\/qa\.example\/users\/profile · HTTP 200 · 50 ms · \+60\.2 秒/);
 assert.match(diag.allText(),/采集时页面：https:\/\/qa\.example\/dashboard/);
 const row=displayed(diag)[0].find('details')[0];row.openDetails();
 assert.match(row.allText(),/limit\n25\nsort\n值已隐藏/);
 assert.match(row.allText(),/没有请求头或正文等详情/);
});

test('large sessions page a single category and search beyond the current page',async()=>{
 const events=Array.from({length:422},(_,i)=>({kind:'network',route:'/jobs/'+i,status:i===421?504:200}));
 events.push({kind:'console',source:'browser',text:'synthetic warning'});
 const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Node(id));return ids.get(id);};
 runInNewContext(source,{$,describe,send:async()=>[{id:'large',created:0,images:[],events}],document:{createElement:tag=>new Node(tag)}});
 await tick();
 const panel=$('sessions').find('section')[0].find('details')[1];panel.openDetails();
 const filters=section(panel,'network-filters'),search=filters.find('input')[0],status=filters.find('select')[0];
 assert.equal(displayed(panel).length,25);
 section(panel,'diagnostic-pager').find('button')[1].onclick();
 assert.match(filters.allText(),/第 2\/17 页/);
 status.value='error';status.listeners.change();
 assert.equal(displayed(panel).length,1);assert.match(panel.allText(),/HTTP 504/);
 assert.match(filters.allText(),/第 1\/1 页/);
 status.value='all';search.value='jobs/421';search.listeners.input();assert.equal(displayed(panel).length,1);
 section(panel,'diagnostic-categories').find('button')[1].onclick();
 assert.equal(status.hidden,true);assert.doesNotMatch(panel.allText(),/synthetic warning/);
 displayed(panel)[0].find('details')[0].openDetails();assert.match(panel.allText(),/synthetic warning/);
});
