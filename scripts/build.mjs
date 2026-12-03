import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';

const [edition,out,...rest]=process.argv.slice(2);
if(!['standard','internal'].includes(edition)||!out||rest.length)throw Error('Usage: node scripts/build.mjs standard|internal <new output directory>');
const dest=resolve(out);
mkdirSync(dest); // must not overwrite a live extension or old package
for(const name of ['extension','fixture','README.md','DESIGN.md','REPLAY-PLAN.md','package.json','test','scripts']){
 cpSync(new URL('../'+name,import.meta.url),join(dest,name),{recursive:true});
}
const path=join(dest,'extension','manifest.json');
const manifest=JSON.parse(readFileSync(path,'utf8'));
// Normalize packaged inputs too, so rebuilding either edition is idempotent.
manifest.name="寻迹";
manifest.description="手动启动的本地测试操作记录器";
manifest.minimum_chrome_version="116";
manifest.permissions=manifest.permissions.filter(p=>p!=="debugger");
if(edition==='internal'){
 manifest.name='寻迹';
 manifest.description='本地测试录制器，显式启用时采集指定测试标签页的浏览器诊断';
 manifest.permissions=[...manifest.permissions,'debugger'];
 // Chrome 118 keeps the MV3 worker alive while the tab debugger is attached.
 manifest.minimum_chrome_version='118';
}
writeFileSync(join(dest,'build-edition.json'),JSON.stringify({edition})+'\n');
writeFileSync(path,JSON.stringify(manifest,null,2)+'\n');
console.log(dest);
