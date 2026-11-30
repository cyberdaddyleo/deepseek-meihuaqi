// Opt-in macOS integration check. The real official installer only receives a
// newly created DSH_HOME; no existing profile, UI, or LaunchAgent is touched.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {root as projectRoot} from '../scripts/paths.mjs';
import {inspectCompatibility,inspectPluginSelection} from '../scripts/compatibility.mjs';
import {prepareManagedPackage} from '../scripts/auto-reload.mjs';

assert.equal(process.platform,'darwin','隔离原生安装测试需要 macOS 和官方 Harness。');
const execute=promisify(execFile);
const root=realpathSync(projectRoot);
const app=process.env.HARNESS_APP||'/Applications/DeepSeek Harness.app';
const executable=join(app,'Contents/MacOS/DeepSeek Harness');
const packageName='@cyberdaddy/harness-dressup';
const check=await inspectCompatibility({app});
assert.equal(check.compatible,true,`实际官方兼容检查必须先通过：${check.reason}`);
console.log(`PASS 官方只读兼容检查：${check.version} / ${check.mode}`);

const temporary=realpathSync(mkdtempSync(join(tmpdir(),'cyberdaddy-auto-install-')));
const profile=join(temporary,'profiles/desktop');
const env={...process.env,HARNESS_APP:app,DSH_HOME:temporary,ELECTRON_RUN_AS_NODE:'1'};
delete env.NODE_OPTIONS;
delete env.ELECTRON_NO_ASAR;
delete env.ELECTRON_LOG_ASAR_READS;
let prepared;
async function installer(args) {
  try {
    const result=await execute(executable,['--expose-internals',join(root,'scripts/install-worker.mjs'),...args],
      {cwd:root,env,encoding:'utf8',timeout:120000,maxBuffer:2*1024*1024,killSignal:'SIGKILL'});
    if(result.stdout.trim())console.log(result.stdout.trim());
    if(result.stderr.trim())console.error(result.stderr.trim());
  } catch(error) {
    throw new Error(`隔离官方安装器失败：${error.stderr||error.stdout||error.message}`,{cause:error});
  }
}
try {
  mkdirSync(profile,{recursive:true});
  writeFileSync(join(profile,'package.json'),JSON.stringify({name:'cyberdaddy-auto-install-fixture',
    private:true,type:'module',dependencies:{},dsh:{profile:{bundles:[]}}},null,2)+'\n');
  writeFileSync(join(profile,'cordis.patch.yml'),'[]\n');
  prepared=prepareManagedPackage(root,check.version);
  const managed=join(root,'.local/managed-plugin');
  await installer(['--source',managed]);
  const manifest=JSON.parse(readFileSync(join(profile,'package.json'),'utf8'));
  assert.equal(manifest.dependencies[packageName],'link:'+managed,'官方安装器必须链接受管包，不能退回源码 manifest。');
  assert.ok(manifest.dsh.profile.bundles.includes(packageName),'官方安装必须实际选中此 bundle。');
  const selection=await inspectPluginSelection({app,profile});
  assert.equal(selection.installed,true,selection.reason);
  assert.equal(selection.enabled,true,selection.reason);
  assert.equal(selection.linkedRoot,managed,'原生解析必须指向受管包。');
  assert.equal(realpathSync(join(profile,'node_modules/@cyberdaddy/harness-dressup/lib/index.js')),
    join(root,'lib/index.js'),'实际宿主模块必须仍来自源码目录。');
  const paths=await execute(executable,['--expose-internals','--input-type=module','--eval',
    "import {pathToFileURL} from 'node:url'; import {join} from 'node:path'; const {root}=await import(pathToFileURL(join(process.env.CYBER_TEST_MANAGED,'scripts/paths.mjs'))); process.stdout.write(JSON.stringify({root,settings:join(root,'.local')}));"],
    {env:{...env,CYBER_TEST_MANAGED:managed},encoding:'utf8',timeout:10000,maxBuffer:8192});
  assert.deepEqual(JSON.parse(paths.stdout),{root,settings:join(root,'.local')},
    '官方 Electron 经受管链接导入后仍应沿用原设置目录，不能生成另一套设置。');
  console.log('PASS 官方安装、原生启用状态、受管链接及原设置目录保持');
  await installer(['--remove']);
  const removed=await inspectPluginSelection({app,profile});
  assert.equal(removed.installed,false,'官方卸载后依赖应移除。');
  assert.equal(removed.enabled,false,'官方卸载后不能保持启用。');
  const after=JSON.parse(readFileSync(join(profile,'package.json'),'utf8'));
  assert.equal(after.dependencies?.[packageName],undefined);
  assert.equal(after.dsh?.profile?.bundles?.includes(packageName)??false,false);
  console.log('PASS 官方卸载隔离 profile');
} finally {
  try {prepared?.rollback();}
  finally {rmSync(temporary,{recursive:true,force:true});}
}
console.log('自动恢复原生安装集成检查 PASS（临时 profile 已清理，受管 manifest 已还原）');
