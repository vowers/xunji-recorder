import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {settingsCatalog} from '../extension/settings-catalog.js';
const read=f=>readFileSync(new URL('../extension/'+f, import.meta.url),'utf8');
test('shipping popup exposes separate settings without replacing session opt-in',()=>{
 const html=read('popup.html');
 const [rec,settings]=html.split('<div id="settings-view"');
 assert.match(rec,/id="open-settings"/);
 assert.doesNotMatch(rec,/id="floating"|mock\.js/);
 assert.doesNotMatch(rec,/id="diagnostics"/);
 assert.match(rec,/id="diagnostic-summary"[\s\S]*id="checkpoints"[\s\S]*id="review-checkpoint"/);
 assert.match(settings,/id="floating"/);
 assert.match(settings,/type="module" src="settings\.js"/);
 assert.doesNotMatch(rec,/id="video-(start|stop)"/);
 assert.doesNotMatch(read('popup.js'),/diagnostics:/);
 assert.equal(settingsCatalog.length,4);
});
test('settings persists bounded capture config; roadmap is informational',()=>{
 const script=read('settings.js');
 assert.match(script,/send\('settings'\)/);
 assert.match(script,/send\('floating',\{enabled\}\)/);
 assert.doesNotMatch(script,/mock\.js|localStorage|fetch\(/);
 assert.match(script,/entry\.focus\(\)/);
 assert.match(script,/e\.key==='Escape'/);
});

test('capture controls describe scope, limits, and redacted diagnostics',()=>{
 const html=read('popup.html');
 assert.match(html,/min="15" max="600" step="1" value="300"/);
 for(const value of ['off','errors','all'])assert.ok(html.includes('value="'+value+'"'));
 assert.match(html,/<option value="all">全部（含请求详情）<\/option>/);
 assert.match(html,/控制台类别、网络摘要和有限的同源 Fetch\/XHR 请求详情。数据仅保存在本地/);
 const [rec]=html.split('<div id="settings-view"');
 assert.doesNotMatch(rec,/标签页视频|video-controls/);
 assert.doesNotMatch(rec,/id="debugger-diagnostics"/);
 assert.match(rec,/id="debugger-diagnostics-reminder"[^>]*hidden[^>]*>[^<]*Chrome 会显示正在调试的提示/);
 assert.match(html,/录制与画面[\s\S]*id="diagnostics-title"[\s\S]*id="advanced-diagnostics-setting"[\s\S]*站点信任[\s\S]*<h2>导出<\/h2>[\s\S]*后续规划/);
 assert.match(html,/<details class="settings-roadmap">/);
 assert.match(rec,/<button id="video-review"[^>]*hidden[^>]*>预览本次视频<\/button>/);
 assert.match(read('settings.js'),/send\('saveCaptureConfig',update\)/);
});

test('optional help and icon actions expose keyboard and touch controls',()=>{
 const html=read('popup.html');
 const titles=[...html.matchAll(/<label for="([^"]+)">([^<]+)<\/label><button type="button" class="help-trigger"[^>]+aria-describedby="([^"]+)"/g)];
 assert.equal(titles.length,7);
 for(const [,key,,tip] of titles){
  assert.equal(tip,key+'-help');
  assert.ok(html.includes('role="tooltip" id="'+tip+'" hidden'));
 }
 assert.match(read('settings.css'),/\.help-tip \{ position:fixed/);
 for(const [page,name] of [[html,'返回录制'],[read('history.html'),'刷新记录']])
  assert.ok(page.includes('aria-label="'+name+'" title="'+name+'"'));
});

test('bounded numeric settings share the inset field and preserve native number inputs',()=>{
 const html=read('popup.html'),css=read('settings.css');
 const fields=[...html.matchAll(/<input id="([^"]+)" type="number"/g)].map(match=>match[1]);
 assert.deepEqual(fields.sort(),['advanced-rows','gif-seconds','video-seconds']);
 const field=css.match(/\.capture-setting input\[type=number\]\{([^}]+)\}/)[1];
 for(const rule of ['padding:6px 12px','font:inherit','var(--inset)','clamp(96px,26vw,112px)','height:40px','tabular-nums'])assert.ok(field.includes(rule));
 assert.match(css,/input\[type=number\]:focus\{\s*outline:2px solid var\(--accent\)/);
});

test('settings captions suppress the general popup label inset',()=>{
 const rule=read('settings.css').match(/\.popup \.setting-caption label \{([^}]+)\}/)[1];
 assert.match(rule,/box-shadow:none/);
 assert.match(rule,/border-radius:0/);
 assert.doesNotMatch(rule,/font-size/);
});
