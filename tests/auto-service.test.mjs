import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, writeFileSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {enableAutoService, disableAutoService, getServiceStatus} from '../scripts/auto-service.mjs';

const label='com.cyberdaddy.harness-dressup.autoreload';
function fixture(t, options={}) {
 const base=mkdtempSync(join(tmpdir(),'cyber-auto-service-'));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const root=join(base,'项目 & "工作台"'), home=join(base,'用户 home &'), app=join(base,'DeepSeek & Harness.app');
 mkdirSync(root,{recursive:true}); mkdirSync(home,{recursive:true});
 const plist=join(home,'Library/LaunchAgents',label+'.plist');
 const calls=[];let loaded=false, jobScript=join(root,'scripts/auto-cli.mjs'), bootstrapFailures=options.bootstrapFailures??0;
 const run=(command,args,opts)=>{
  if(command==='/usr/bin/plutil')return spawnSync(command,args,opts);
  assert.equal(command,'/bin/launchctl');calls.push([...args]);
  if(args[0]==='print')return loaded?{status:0,stdout:`service = {\n  arguments = {\n    ${process.execPath}\n    ${jobScript}\n    tick\n  }\n}`,stderr:''}:{status:113,stdout:'',stderr:'Could not find service in domain for user gui: 501'};
  if(args[0]==='bootout') {if(options.bootoutFail)return {status:5,stderr:'permission denied'};loaded=false;return{status:0};}
  if(args[0]==='bootstrap') {if(bootstrapFailures-->0)return{status:5,stderr:'bootstrap rejected'};assert.equal(args[1],'gui/501');assert.equal(args[2],plist);assert.ok(existsSync(plist));loaded=true;return{status:0};}
  throw Error('Unexpected launchctl action '+args[0]);
 };
 return {root,home,app,profile:join(base,'dsh & home/profiles/desktop'),node:process.execPath,uid:501,run,plist,calls,setLoaded:v=>loaded=v,setJobScript:v=>jobScript=v,failNextBootstrap:()=>bootstrapFailures=1};
}
function decode(plist){const r=spawnSync('/usr/bin/plutil',['-convert','json','-o','-',plist],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}

test('enable writes an XML-safe per-user service and bootstrap receives an argv array',async t=>{
 const f=fixture(t);const state=await enableAutoService(f);assert.equal(state.installed,true);const p=decode(f.plist);
 assert.deepEqual(p.ProgramArguments,[f.node,join(f.root,'scripts/auto-cli.mjs'),'tick']);
 assert.deepEqual(p.EnvironmentVariables,{HARNESS_APP:f.app,DSH_HOME:dirname(dirname(f.profile))});
 assert.equal(p.WorkingDirectory,f.root);assert.equal(p.Label,label);assert.equal(p.StartInterval,30);assert.equal(p.ThrottleInterval,10);assert.equal(p.RunAtLoad,true);
 assert.equal(p.StandardOutPath,join(f.root,'.local/auto-reload/launchd.log'));assert.equal(p.StandardErrorPath,p.StandardOutPath);
 assert.equal(state.loaded,true);assert.equal(state.installed,true);
 assert.equal((await getServiceStatus(f)).loaded,true);
 assert.deepEqual(f.calls.filter(x=>x[0]==='bootstrap'),[['bootstrap','gui/501',f.plist]]);
});

test('enabling an unchanged loaded service is idempotent',async t=>{
 const f=fixture(t);await enableAutoService(f);const before=readFileSync(f.plist);f.calls.length=0;
 await enableAutoService(f);assert.deepEqual(readFileSync(f.plist),before);
 assert.deepEqual(f.calls.map(x=>x[0]),['print']);
});

test('another project cannot replace or remove the existing service',async t=>{
 const f=fixture(t);await enableAutoService(f);const before=readFileSync(f.plist);f.calls.length=0;
 const other=join(f.home,'another checkout');mkdirSync(other);
 await assert.rejects(async()=>enableAutoService({...f,root:other}),/其他项目|归属/);
 await assert.rejects(async()=>disableAutoService({...f,root:other}),/其他项目|归属/);
 assert.deepEqual(readFileSync(f.plist),before);assert.deepEqual(f.calls,[]);
});

test('initial bootstrap failure removes the new plist instead of pretending service is enabled',async t=>{
 const f=fixture(t,{bootstrapFailures:1});
 await assert.rejects(async()=>enableAutoService(f),/启动.*失败|bootstrap/);
 assert.equal(existsSync(f.plist),false);assert.equal((await getServiceStatus(f)).installed,false);
});

test('replacement bootstrap failure restores the old owned plist and service',async t=>{
 const f=fixture(t);await enableAutoService(f);const before=readFileSync(f.plist);f.failNextBootstrap();
 await assert.rejects(async()=>enableAutoService({...f,app:join(f.home,'New Harness.app')}),/启动.*失败|bootstrap/);
 assert.deepEqual(readFileSync(f.plist),before);assert.equal((await getServiceStatus(f)).loaded,true);
});

test('disable removes only the owned job and is safe to repeat',async t=>{
 const f=fixture(t);await enableAutoService(f);f.calls.length=0;
 const stopped=await disableAutoService(f);assert.equal(stopped.loaded,false);assert.equal(existsSync(f.plist),false);
 assert.ok(f.calls.some(x=>x[0]==='bootout'&&x[1]==='gui/501/'+label));
 f.calls.length=0;await disableAutoService(f);assert.equal(f.calls.filter(x=>x[0]==='bootout').length,0);
});

test('a failed bootout preserves the existing owned plist',async t=>{
 const f=fixture(t,{bootoutFail:true});await enableAutoService(f);const before=readFileSync(f.plist);
 await assert.rejects(async()=>disableAutoService(f),/停止.*失败/);assert.deepEqual(readFileSync(f.plist),before);
});

test('a symlink at the service plist is rejected without touching its target',async t=>{
 const f=fixture(t);mkdirSync(dirname(f.plist),{recursive:true});const target=join(f.home,'unrelated.txt');writeFileSync(target,'leave this alone');symlinkSync(target,f.plist);
 await assert.rejects(async()=>enableAutoService(f),/链接|普通文件/);
 await assert.rejects(async()=>disableAutoService(f),/链接|普通文件/);
 assert.equal(readFileSync(target,'utf8'),'leave this alone');assert.deepEqual(f.calls,[]);
});

test('an already-loaded label without an owned plist cannot be taken over',async t=>{
 const f=fixture(t);f.setLoaded(true);
 await assert.rejects(async()=>enableAutoService(f),/归属|同名/);assert.equal(existsSync(f.plist),false);
 assert.equal(f.calls.filter(x=>['bootstrap','bootout'].includes(x[0])).length,0);
});

test('launchctl inspection errors are not mistaken for a missing service',async t=>{
 const f=fixture(t);const run=(command,args,opts)=>command==='/bin/launchctl'?{status:5,stderr:'Operation not permitted'}:f.run(command,args,opts);
 await assert.rejects(async()=>enableAutoService({...f,run}),/检查.*失败/);assert.equal(existsSync(f.plist),false);
});


test('a stale owned plist cannot authorize stopping another project’s loaded job',async t=>{
 const f=fixture(t);await enableAutoService(f);const before=readFileSync(f.plist);f.setJobScript('/other/project/scripts/auto-cli.mjs');f.calls.length=0;
 await assert.rejects(async()=>disableAutoService(f),/归属|其他项目/);
 await assert.rejects(async()=>enableAutoService(f),/归属|其他项目/);
 assert.deepEqual(readFileSync(f.plist),before);assert.equal(f.calls.some(x=>['bootstrap','bootout'].includes(x[0])),false);
});

test('a missing plist does not conceal or prevent stopping this project’s loaded job',async t=>{
 const f=fixture(t);await enableAutoService(f);rmSync(f.plist);f.calls.length=0;
 const state=await getServiceStatus(f);assert.equal(state.installed,false);assert.equal(state.loaded,true);
 const stopped=await disableAutoService(f);assert.equal(stopped.loaded,false);assert.equal(stopped.installed,false);
 assert.equal((await getServiceStatus(f)).loaded,false);
 assert.equal(f.calls.filter(x=>x[0]==='bootout').length,1);
 await disableAutoService(f);assert.equal(f.calls.filter(x=>x[0]==='bootout').length,1);
});

test('a missing plist never authorizes stopping another project’s loaded job',async t=>{
 const f=fixture(t);f.setLoaded(true);f.setJobScript('/another/repo/scripts/auto-cli.mjs');
 await assert.rejects(async()=>getServiceStatus(f),/归属|其他项目/);
 await assert.rejects(async()=>disableAutoService(f),/归属|其他项目/);
 assert.equal(f.calls.some(x=>['bootstrap','bootout'].includes(x[0])),false);
 assert.equal(existsSync(f.plist),false);
});
