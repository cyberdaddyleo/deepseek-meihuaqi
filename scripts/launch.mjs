import {spawnSync} from 'node:child_process';
import {existsSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {startPet} from './pet-process.mjs';
import {root} from './paths.mjs';
export async function waitForPreflight(check,{timeoutMs=120000,intervalMs=1000,now=Date.now,wait=ms=>new Promise(accept=>setTimeout(accept,ms))}={}) {
 const deadline=now()+timeoutMs;
 let state=await check();
 while(state.busy) {
  const remaining=deadline-now();
  if(remaining<=0)return {...state,timedOut:true};
  await wait(Math.min(intervalMs,remaining));
  state=await check();
 }
 return state;
}
async function launch() {
 if(process.argv.includes('--pet')) {startPet({standalone:true});return;}
 if(process.platform!=='darwin') throw new Error('当前已验证的原生接入仅支持 macOS。');
 const app=process.env.HARNESS_APP || '/Applications/DeepSeek Harness.app';
 if(!existsSync(app))throw new Error('请先安装并打开官方 DeepSeek Harness。');
 try {
  const {runAutoCommand}=await import('./auto-reload.mjs');
  const state=await waitForPreflight(()=>runAutoCommand('start',{root,app}));
  if(state.timedOut) {
   console.error('已有换装器安装或恢复操作尚未结束，暂未打开 Harness。请稍后重新运行 ./run.sh start。');
   process.exitCode=1;return;
  }
  if(state.enabled||state.status==='error')console.log('启动前检查：'+state.message);
 }catch(error){console.warn('换装器启动前检查未完成：'+error.message+'。继续打开原生 Harness。');}
 const result=spawnSync('open',['-a',app],{stdio:'inherit'});
 if(result.status!==0)process.exit(result.status||1);
 console.log('已打开原生 DeepSeek Harness。入口：账号菜单 → 设置 → 美化工具箱。');
}
if(process.argv[1]&&existsSync(process.argv[1])&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url))await launch();
