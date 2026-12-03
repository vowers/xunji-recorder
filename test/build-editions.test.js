import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('internal build is explicitly labeled; only it has the additional debugger permission',()=>{
 const temp=mkdtempSync(join(tmpdir(),'qa-recorder-editions-'));
 try{
  for(const edition of ['standard','internal'])execFileSync(process.execPath,['scripts/build.mjs',edition,join(temp,edition)]);
  const manifest=edition=>JSON.parse(readFileSync(join(temp,edition,'extension','manifest.json'),'utf8'));
  const standard=manifest('standard'),internal=manifest('internal');
  assert.deepEqual(standard.permissions,['activeTab','scripting']);
  assert.deepEqual(internal.permissions,['activeTab','scripting','debugger']);
  assert.equal(internal.name,'寻迹');
  assert.equal(internal.minimum_chrome_version,'118');
  assert.equal(standard.minimum_chrome_version,'116');
  for(const f of ['host_permissions','optional_host_permissions','optional_permissions','content_scripts','background','version'])
   assert.deepEqual(internal[f],standard[f]);
 }finally{rmSync(temp,{recursive:true,force:true});}
});
