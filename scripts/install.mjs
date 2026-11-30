import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {mkdirSync,existsSync,lstatSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import lockfile from 'proper-lockfile';
import {root} from './paths.mjs';
import {doctor} from './doctor.mjs';
import {inspectCompatibility} from './compatibility.mjs';
import {runAutoCommand,prepareManagedPackage,isHarnessRunning} from './auto-reload.mjs';

const remove=process.argv.includes('--remove'),noAuto=process.argv.includes('--no-auto');
if(process.argv.slice(2).some(arg=>!['--remove','--no-auto'].includes(arg)))throw new Error('安装参数：--no-auto；卸载参数：--remove。');
const app=process.env.HARNESS_APP||'/Applications/DeepSeek Harness.app';

// Stop monitoring first, including when an incompatible/absent/running app
// prevents uninstalling. A later failure must not re-enable recovery.
if(remove) {
 const state=await runAutoCommand('disable',{root,app});
 console.log(state.message);
 if(state.enabled)throw new Error('自动检查尚未关闭，已停止卸载。');
}
await doctor({checkCompatibility:!remove});
if(isHarnessRunning(app))throw new Error('请先使用 Cmd+Q 完全退出原生 Harness，再运行安装/卸载命令；不会强制中断你的任务。');

for(const path of [join(root,'.local'),join(root,'.local/auto-reload')]) {
 if(existsSync(path)&&(!lstatSync(path).isDirectory()||lstatSync(path).isSymbolicLink()))throw new Error('安装记录目录不是普通目录，已停止写入。');
 mkdirSync(path,{recursive:true,mode:0o700});
}
const release=await lockfile.lock(join(root,'.local/auto-reload/operation'),{realpath:false,stale:120000,update:15000,retries:0});
let installed=false;
try {
 if(isHarnessRunning(app))throw new Error('Harness 刚刚启动，安装已延后；请正常退出后重试。');
 let prepared;
 if(!remove) {
  const check=await inspectCompatibility({app});
  if(!check.compatible)throw new Error(check.reason);
  prepared=prepareManagedPackage(root,check.version);
 }
 const args=['--expose-internals',join(root,'scripts/install-worker.mjs'),...(remove?['--remove']:['--source',prepared.source])];
 const env={...process.env,HARNESS_APP:app,ELECTRON_RUN_AS_NODE:'1'};
 delete env.NODE_OPTIONS;delete env.ELECTRON_NO_ASAR;delete env.ELECTRON_LOG_ASAR_READS;
 const result=spawnSync(join(app,'Contents/MacOS/DeepSeek Harness'),args,{stdio:'inherit',env,timeout:90000,killSignal:'SIGTERM'});
 if(result.status!==0) {
  if(prepared) {
   let linked=false,unknown=false;
   const profile=join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles/desktop');
   try{linked=realpathSync(join(profile,'node_modules/@cyberdaddy/harness-dressup'))===prepared.source;}
   catch(error){unknown=!['ENOENT','ENOTDIR'].includes(error.code);}
   if(!linked&&!unknown)prepared.rollback();
   else console.warn('官方安装结果尚未完全确认；保留受管包以免中断已提交的链接，请稍后运行 ./run.sh auto check。');
  }
  process.exitCode=result.status??1;
  if(result.error)console.error(result.error.code==='ETIMEDOUT'?'官方安装器超时，已停止本次安装。':'无法运行官方安装器。');
 }else installed=!remove;
}finally{await release();}

// Once the official operation succeeded its link is valid: monitor errors must
// never roll its manifest back or delete the package now used by the profile.
if(installed&&!noAuto) {
 try {
  const state=await runAutoCommand('enable',{root,app});
  console.log(state.message);
  if(!state.enabled||state.status==='error')console.warn('美化插件已安装；可稍后运行 ./run.sh auto enable 重试自动检查。');
 }catch(error){console.warn('美化插件已安装，自动检查尚未开启：'+error.message);}
}else if(installed)console.log('美化插件已安装，本次未自动开启后台检查。需要时运行 ./run.sh auto enable。');
