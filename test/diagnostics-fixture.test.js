import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('diagnostics fixture exercises both JSON transports and separates safe from sensitive console fixtures', async () => {
 const html = readFileSync(new URL('../fixture/diagnostics.html', import.meta.url), 'utf8');
 const source = html.match(/<script>([\s\S]+)<\/script>/)[1];
 const nodes = new Map();
 const requests = [];
 const logs = [];
 const node = id => {
  if (!nodes.has(id)) nodes.set(id, {});
  return nodes.get(id);
 };
 class XHR {
  open(method, url) { this.method = method; this.url = url; this.headers = {}; }
  setRequestHeader(name, value) { this.headers[name] = value; }
  send(body) {
   requests.push({method: this.method, url: this.url, headers: this.headers, body});
   this.status = 200;
   this.onload();
  }
 }
 const console = Object.fromEntries(['log','info','warn','debug','error'].map(level => [
  level, (...args) => logs.push({level, args})
 ]));
 vm.runInNewContext(source, {
  document: {getElementById: node},
  location: {hostname: '127.0.0.1', search: ''},
  URLSearchParams,
  XMLHttpRequest: XHR,
  fetch: async (url, options) => { requests.push({url, ...options}); return {status: 200}; },
  console,
 });
 await node('demo-fetch').onclick();
 node('demo-xhr').onclick();
 node('logs').onclick();
 assert.equal(requests.length, 2);
 for (const request of requests) {
  assert.equal(request.url, '/product/api/custom/v1/users?limit=20&offset=0&status=active');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(request.headers.Authorization, 'Bearer fixture-header-secret');
  const body = JSON.parse(request.body);
  assert.equal(body.offset, 0);
  assert.equal(body.filters.team, 'quality');
  assert.equal(body.token, 'fixture-token-secret');
 }
 assert.equal(logs[0].args[0], 'Loaded active users');
 assert.equal(logs[1].args[1].count, 2);
 assert.equal(logs[2].args[1].token, 'fixture-console-token-secret');
});
