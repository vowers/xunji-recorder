import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../extension/collector.js', import.meta.url), 'utf8');
test('floating grip captures drag within viewport, does not record a business action, and releases on hide', async () => {
  const globalHandlers = new Map(), messages = [];
  let response;
  class Node {
    attributes = {};
    children = [];
    dataset = {};
    listeners = new Map();
    style = new Map();
    constructor() {
      this.style.setProperty = (name, value) => this.style.set(name, value);
    }
    append(el) { this.children.push(el); el.isConnected = true; }
    remove() { this.isConnected = false; }
    attachShadow() { return (this.shadow = new Node()); }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    hasPointerCapture(id) { return this.capture === id; }
    setPointerCapture(id) { this.capture = id; }
    releasePointerCapture(id) { assert.equal(this.capture, id); this.capture = null; }
    getBoundingClientRect() {
      return {left: parseFloat(this.style.get('left')) || 624, top: parseFloat(this.style.get('top')) || 434, width: 160, height: 50};
    }
    closest(selector) { return selector.includes('data-qa-private') ? null : this; }
    matches() { return false; }
  }
  const root = new Node();
  root.clientWidth = 800; root.clientHeight = 500;
  const context = {
    Element: Node,
    addEventListener: (type, fn) => globalHandlers.set(type, fn),
    CSSStyleSheet: class { replaceSync() {} },
    ResizeObserver: class { observe() {} },
    chrome: {runtime: {sendMessage: async msg => { messages.push(msg); return response; }}},
    document: {createElement: () => new Node(), createElementNS: (_ns, name) => Object.assign(new Node(), {localName:name}), documentElement: root},
    location: {href: 'https://fixture.test/'}, setInterval() {}
  };
  runInNewContext(source, context);
  context.__qaCollector('fixture-token', true);
  const host = root.children[0], deck = host.shadow.children[0];
  const [grip,shot,pause,resume,stop,status] = deck.children;
  assert.deepEqual([grip,shot,pause,resume,stop].map(b=>b.className), ['grip','shot','pause','resume','stop']);
  assert.ok([grip,shot,pause,resume,stop].every(b=>!b.textContent&&b.title===b.getAttribute('aria-label')&&b.children[0].getAttribute('aria-hidden')==='true'));
  assert.equal(grip.children[0].children.filter(n=>n.localName==='circle').length,6);
  assert.equal(deck.getAttribute('aria-label'),'录制悬浮工具条');
  assert.equal(status.getAttribute('role'),'status');
  assert.equal(status.getAttribute('data-error'),null);
  assert.equal(status.textContent,'录制中');
  assert.deepEqual([shot.hidden,pause.hidden,resume.hidden],[false,false,true]);
  const fire = (type, more = {}) => {
    const event = {type, isTrusted: true, isPrimary: true, button: 0, pointerId: 7, clientX: 632, clientY: 450,
      composedPath: () => [host], preventDefault() { this.prevented = true; }, stopPropagation() {}, ...more};
    globalHandlers.get(type)?.(event);
    grip.listeners.get(type)?.(event);
    return event;
  };
  assert.ok(fire('pointerdown').prevented);
  assert.ok(grip.hasPointerCapture(7));
  fire('pointermove', {pointerId: 9, clientX: 110, clientY: 105});
  assert.equal(host.style.get('left'), 'auto');
  fire('pointermove', {clientX: -50, clientY: 1000});
  assert.equal(host.style.get('left'), '16px');
  assert.equal(host.style.get('top'), '434px');
  fire('pointerup'); fire('click');
  assert.ok(!grip.hasPointerCapture(7));
  assert.ok(fire('keydown', {key: 'ArrowRight'}).prevented);
  fire('keydown', {key: 'Enter'});
  assert.equal(host.style.get('left'), '32px');
  root.clientWidth = 175; root.clientHeight = 130;
  globalHandlers.get('resize')();
  assert.equal(host.style.get('left'), '7.5px');
  assert.equal(host.style.get('top'), '64px');
  fire('pointerdown');
  context.__qaVisibility('fixture-token', false);
  assert.ok(!grip.hasPointerCapture(7));
  assert.equal(grip.getAttribute('data-dragging'), null);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(messages, []);
  const other = new Node(); other.localName = 'button';
  globalHandlers.get('click')({type: 'click', isTrusted: true, composedPath: () => [other]});
  await new Promise(r => setImmediate(r));
  assert.deepEqual(messages.map(({kind}) => kind), ['click']);
  context.__qaChangeState('fixture-token','paused-token',true,'paused');
  assert.deepEqual([shot.hidden,pause.hidden,resume.hidden],[true,true,false]);
  assert.equal(status.textContent,'已暂停');
  response={error:'截图测试备用提示，错误需可见并换行'};
  await resume.listeners.get('click')({isTrusted:true});
  assert.equal(messages.at(-1).action,'resume');
  assert.equal(messages.at(-1).token,'paused-token');
  assert.notEqual(status.getAttribute('data-error'),null);
  assert.equal(status.textContent,response.error);
  context.__qaChangeState('paused-token','recording-token',true,'recording');
  assert.equal(status.getAttribute('data-error'),null);
  assert.equal(status.textContent,'录制中');
  assert.deepEqual([shot.hidden,pause.hidden,resume.hidden],[false,false,true]);
});
