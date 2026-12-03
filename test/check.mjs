import { existsSync,readdirSync,readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const m=JSON.parse(readFileSync('extension/manifest.json'));
const edition=existsSync('build-edition.json')?JSON.parse(readFileSync('build-edition.json')).edition:'standard';
const permissions=edition==='internal'?'activeTab,scripting,debugger':'activeTab,scripting';
if(m.manifest_version!==3||m.host_permissions||m.permissions.join(',')!==permissions)throw new Error('Unexpected permissions');
if(m.optional_permissions?.join(',')!=='tabCapture,offscreen')throw new Error('Unexpected optional permissions');
for(const f of readdirSync('extension').filter(f=>f.endsWith('.js')))execFileSync(process.execPath,['--check','extension/'+f]);
console.log('Manifest and JS syntax OK.');
