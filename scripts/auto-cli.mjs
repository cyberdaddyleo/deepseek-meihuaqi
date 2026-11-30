import {root} from './paths.mjs';
import {runAutoCommand} from './auto-reload.mjs';

const args=process.argv.slice(2),action=args[0]||'status';
if(!['enable','disable','status','check','repair','tick'].includes(action)
 ||args.slice(1).some(arg=>arg!=='--json')) {
 console.error('用法：./run.sh auto enable|disable|status|check|repair [--json]');
 process.exitCode=2;
}else {
 try {
  const result=action==='status'
   ? await (await import('./auto-status.mjs')).inspectAutoStatus(root)
   : await runAutoCommand(action,{root});
  if(args.includes('--json'))console.log(JSON.stringify(result,null,2));
  else if(action!=='tick') {
   console.log(`自动检查：${result.enabled?'已开启':'已关闭'}${result.version?' · Harness '+result.version:''}`);
   console.log(result.message);
   if(result.checkedAt)console.log('最近检查：'+result.checkedAt);
  }
  if(result.status==='error')process.exitCode=1;
  else if(result.status==='blocked'&&['check','repair','enable'].includes(action))process.exitCode=2;
 }catch(error){console.error('自动检查未完成：'+error.message);process.exitCode=1;}
}
