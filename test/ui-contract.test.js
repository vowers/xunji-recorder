import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../extension/' + name, import.meta.url), 'utf8');

test('toolbar popup has a fixed width independent of its initial viewport', () => {
  const markup = read('popup.html');
  const css = read('ui.css');
  assert.match(markup, /<html[^>]+class="[^"]*\bpopup-root\b/);
  assert.ok(/(?:^|[{}])\s*[^{}]*\.popup-root[^{}]*\{[^}]*\b(?:min-)?width\s*:\s*(?:380px|var\(--[\w-]+\))/.test(css));
  assert.ok(/380px/.test(css));
  assert.doesNotMatch(css, /[^{}]*\.popup(?:-root)?\b[^{}]*\{[^}]*max-width\s*:\s*100vw/);
});

test('redesigned screens retain their JS controls and local-only assets', () => {
  const idsByPage = {
    popup: ['status','destination','start','pause','resume','stop','capture','steps','images','secondary','session-note','floating','error'],
    history: ['error','refresh','sessions','count'],
    preview: ['error','shot','keep','discard'],
  };
  for (const [page, ids] of Object.entries(idsByPage)) {
    const markup = read(page + '.html');
    for (const id of ids) {
      assert.equal([...markup.matchAll(new RegExp(`\\bid=["']${id}["']`, 'g'))].length, 1, page + ': ' + id);
    }
    assert.doesNotMatch(markup, /(?:href|src)=["'](?:https?:)?\/\//);
    assert.match(markup, new RegExp(`src=["']${page}\\.js["']`));
  }
  assert.doesNotMatch(read('ui.css'), /@import\b|url\(\s*['"]?(?:https?:)?\/\//);
});
