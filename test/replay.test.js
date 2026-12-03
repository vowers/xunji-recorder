import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cleanLocator,replayDraft} from '../extension/replay.js';
test('only exact allowlisted names and semantic roles become locator hints',()=>{
 assert.deepEqual(cleanLocator({kind:'qa',value:'qa-search',raw:'private'}),{kind:'qa',value:'qa-search'});
 assert.deepEqual(cleanLocator({kind:'role',value:'button'}),{kind:'role',value:'button'});
 for(const raw of [{kind:'qa',value:'qa-search"]:scope'},{kind:'selector',value:'qa-search'},{kind:'testid',value:'jwt-token'},{kind:'role',value:'admin-only'}])assert.equal(cleanLocator(raw),null);
 const classic=readFileSync(new URL('../extension/collector.js',import.meta.url),'utf8');
 for(const [,value] of classic.match(/approvedLocatorNames=new Set\(\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g))assert.ok(cleanLocator({kind:'qa',value}));
});
test('Playwright ZIP draft is inert and retains no arbitrary recorded text',()=>{
 const draft=replayDraft([{kind:'click',locator:{kind:'testid',value:'qa-fixture-route'},origin:'https://internal.example/private'},
 {kind:'edit',locator:{kind:'qa',value:'secret-token'},value:'super-secret'},
 {kind:'submit',locator:{kind:'role',value:'button'}},{kind:'x\nawait page.goto("other")'}]);
 assert.match(draft,/test\.skip\(/);
 assert.match(draft,/getByRole\("button"\)/);
 assert.match(draft,/toHaveCount\(1\)/);
 assert.match(draft,/data-testid/);
 assert.doesNotMatch(draft,/internal|super-secret|secret-token|page\.goto|\.click\(|\.fill\(/);
 for(const line of draft.split('\n').filter(x=>x.includes('await ')))assert.match(line,/^\s*\/\//);
});
