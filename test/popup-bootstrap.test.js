import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const popup = readFileSync(new URL('../extension/popup.html', import.meta.url),'utf8');
test('action popup bootstraps with nonzero intrinsic dimensions before external UI and JavaScript',()=>{
 const head=popup.match(/<head>([\s\S]+?)<\/head>/)?.[1]||'';
 const css=head.match(/<style>([\s\S]+?)<\/style>/)?.[1]||'';
 assert.match(css,/html\.popup-root,\s*body\.popup\s*\{[^}]*min-width:380px;[^}]*min-height:300px/);
 assert.doesNotMatch(head,/name=["']viewport/);
 assert.ok(head.indexOf('</style>')<head.indexOf('href="ui.css"'));
 assert.match(popup,/<h1>寻迹<\/h1>/);
 assert.match(popup,/<button id="start"[^>]*disabled[^>]*>开始录制<\/button>/);
});
