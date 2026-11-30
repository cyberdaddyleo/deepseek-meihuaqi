// Run by the installed app's Node runtime. The upstream installer retains its
// compatibility checks, profile lock, and package-operation rollback.
import {join,delimiter,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {homedir} from 'node:os';
import {copyFileSync,mkdirSync,existsSync,readFileSync,realpathSync,lstatSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {root} from './paths.mjs';
import {resolvePnpm} from './native-runtime.mjs';
import {inspectCompatibility} from './compatibility.mjs';
const app=process.env.HARNESS_APP||'/Applications/DeepSeek Harness.app';
const resources=join(app,'Contents/Resources'), runtime=join(resources,'app.asar/dsh');
const remove=process.argv.includes('--remove');
const sourceIndex=process.argv.indexOf('--source');
const source=sourceIndex<0?undefined:process.argv[sourceIndex+1];
const expected=join(root,'.local/managed-plugin');
function assertHarnessStopped() {
 const listing=spawnSync('/bin/ps',['-axo','pid=,command='],{encoding:'utf8',timeout:5000});
 if(listing.status!==0)throw new Error('无法确认 Harness 是否退出，已停止安装。');
 const executable=join(app,'Contents/MacOS/DeepSeek Harness');
 const running=listing.stdout.split('\n').some(row=>{
  const match=/^\s*(\d+)\s+(.*)$/.exec(row);if(!match||Number(match[1])===process.pid)return false;
  return match[2]===executable||match[2].startsWith(executable+' ');
 });
 if(running)throw new Error('Harness 正在运行；请正常退出后再安装，不会中断当前任务。');
}
assertHarnessStopped();
if(!remove) {
 if(!source||resolve(source)!==expected||lstatSync(expected).isSymbolicLink()||realpathSync(expected)!==expected)throw new Error('安装来源必须是本项目的 .local/managed-plugin。');
 const owner=JSON.parse(readFileSync(join(expected,'.cyberdaddy-owner.json'),'utf8'));
 if(owner.source!==root)throw new Error('受管插件目录不属于当前项目。');
 const check=await inspectCompatibility({app});
 if(!check.compatible)throw new Error(check.reason);
 const {evaluatePluginCompatibility,getDshRuntimeVersion}=await import(pathToFileURL(join(runtime,'node_modules/@deepseek-ai/dsh-app-boot/lib/index.js')));
 const manifest=JSON.parse(readFileSync(join(source,'package.json'),'utf8'));
 if(manifest.name!=='@cyberdaddy/harness-dressup'||evaluatePluginCompatibility(manifest,{},getDshRuntimeVersion())!==undefined)throw new Error('受管插件未通过官方兼容检查。');
}
const {runPluginCommand}=await import(pathToFileURL(join(runtime,'node_modules/@deepseek-ai/dsh-plugin-manager/lib/types/operations.js')));
const profile=join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles/desktop');
if(!existsSync(join(profile,'package.json')))throw new Error('请先打开一次原生 Harness 初始化桌面配置。');
const backup=join(root,'.local','install-backups',`${Date.now()}-${process.pid}`);mkdirSync(backup,{recursive:true,mode:0o700});
for(const file of ['package.json','pnpm-lock.yaml','cordis.patch.yml']) if(existsSync(join(profile,file)))copyFileSync(join(profile,file),join(backup,file));
const pnpm=resolvePnpm(resources);
const args=remove?['remove','@cyberdaddy/harness-dressup']:['add','link:'+source,'--ignore-scripts'];
assertHarnessStopped();
const result=await runPluginCommand({profile:'desktop',dir:profile,installAnchor:join(runtime,'node_modules/@deepseek-ai/dsh/package.json'),cwd:root},args,{command:process.execPath,args:['--expose-internals',pnpm],env:{ELECTRON_RUN_AS_NODE:'1',DSH_DESKTOP_NODE_EXECUTABLE:process.execPath,PATH:join(resources,'runtime/bin')+delimiter+process.env.PATH},execution:'service',outputBytes:10000,onOutput:text=>process.stdout.write(text),activateNewBundles:true,lockWaitMs:5000,idleTimeoutMs:30000});
if(result.exitCode!==0) {console.error('官方安装器未完成：',JSON.stringify(result));process.exitCode=1;}
else console.log(remove?'原生换装器已卸载，美化设置与自定义素材仍保留在本项目。':'原生桌面插件配置已更新。请运行 ./run.sh start。');
