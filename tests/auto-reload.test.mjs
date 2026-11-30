import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,symlinkSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runAutoCommand,getAutoStatus} from '../scripts/auto-reload.mjs';
const make=()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'cyber-auto-test-')));
 const app=join(root,'Official Harness.app'),profile=join(root,'dsh/profiles/desktop');
 mkdirSync(join(app,'Contents/Resources'),{recursive:true});mkdirSync(join(app,'Contents/MacOS'));
 for(const p of ['Info.plist','Resources/app.asar','MacOS/DeepSeek Harness'])writeFileSync(join(app,'Contents',p),'fixture');
 for(const p of ['lib','scripts','assets'])mkdirSync(join(root,p));
 writeFileSync(join(root,'lib/index.js'),'export const name="fixture";');writeFileSync(join(root,'lib/client.js'),'export const name="fixture-client";');
 writeFileSync(join(root,'package.json'),JSON.stringify({name:'@cyberdaddy/harness-dressup',version:'1.2.0',main:'./lib/index.js',exports:{'.':'./lib/index.js','./client':'./lib/client.js'},peerDependencies:{'@deepseek-ai/dsh-client-ui-theme':'0.2.2-rc.5'},files:['lib/','scripts/','assets/']}));
 writeFileSync(join(root,'cordis.patch.yml'),'- insert: []\n');mkdirSync(profile,{recursive:true});
 writeFileSync(join(profile,'package.json'),JSON.stringify({dependencies:{'@cyberdaddy/harness-dressup':'link:'+root},dsh:{profile:{bundles:['@cyberdaddy/harness-dressup']}}}));
 let selection={installed:true,enabled:true,dependency:'link:'+root,linkedRoot:root};let running=false, installs=0;
 const compatibility={compatible:true,version:'0.2.2-rc.6',mode:'matching-fingerprint',fingerprint:'fixture-compatible',reason:'接入代码一致',changedFiles:[]};
 const deps={inspectCompatibility:async()=>compatibility,inspectPluginSelection:async()=>selection,isRunning:()=>running,
  enableService:async()=>({installed:true,loaded:true}),disableService:async()=>({installed:false,loaded:false}),
  install:async({source})=>{installs++;selection={...selection,dependency:'link:'+source,linkedRoot:source};}};
 const opts={root,app,profile,node:process.execPath,deps};
 return {root,opts,deps,compatibility,get installs(){return installs;},set running(v){running=v;},set selection(v){selection=v;},cleanup:()=>rmSync(root,{recursive:true,force:true})};
};

test('automatic recovery is available as a real module',()=>assert.equal(typeof runAutoCommand,'function'));
test('disabled monitoring never probes or modifies the installation',async t=>{
 const f=make();t.after(f.cleanup);
 f.deps.inspectCompatibility=()=>{throw Error('must not probe');};
 assert.equal((await runAutoCommand('tick',f.opts)).enabled,false);assert.equal(f.installs,0);assert.equal(existsSync(join(f.root,'.local/managed-plugin')),false);
});
test('compatible recovery uses an exact managed manifest, preserves source, and is idempotent',async t=>{
 const f=make();t.after(f.cleanup);
 const original=readFileSync(join(f.root,'package.json'),'utf8');
 const result=await runAutoCommand('enable',f.opts);assert.equal(result.status,'ready');assert.equal(f.installs,1);
 const managed=JSON.parse(readFileSync(join(f.root,'.local/managed-plugin/package.json')));
 assert.equal(managed.peerDependencies['@deepseek-ai/dsh-client-ui-theme'],'0.2.2-rc.5 || 0.2.2-rc.6');
 assert.equal(readFileSync(join(f.root,'package.json'),'utf8'),original);
 assert.equal(realpathSync(join(f.root,'.local/managed-plugin/lib/index.js')),join(f.root,'lib/index.js'));
 await runAutoCommand('tick',f.opts);assert.equal(f.installs,1);assert.equal(getAutoStatus(f.root).enabled,true);
});
test('running Harness postpones profile writes and resumes after a normal exit',async t=>{
 const f=make();t.after(f.cleanup);f.running=true;
 const waiting=await runAutoCommand('enable',f.opts);assert.equal(waiting.status,'waiting');assert.equal(f.installs,0);
 assert.equal(existsSync(join(f.root,'.local/managed-plugin/package.json')),false);
 f.running=false;assert.equal((await runAutoCommand('tick',f.opts)).status,'ready');assert.equal(f.installs,1);
});
test('changed or missing compatibility contracts never generate an approved manifest',async t=>{
 const f=make();t.after(f.cleanup);
 Object.assign(f.compatibility,{compatible:false,mode:'blocked',reason:'启动接口已变化',changedFiles:['frontend.js']});
 assert.equal((await runAutoCommand('enable',f.opts)).status,'blocked');assert.equal(f.installs,0);assert.equal(existsSync(join(f.root,'.local/managed-plugin/package.json')),false);
});
test('explicit upstream disable, removal, or another project is respected',async t=>{
 
 for(const selection of [{installed:true,enabled:false},{installed:false,enabled:false},{installed:true,enabled:true,linkedRoot:'/another/project',dependency:'link:/another/project'}]){
 const f=make();try{f.selection=selection;const result=await runAutoCommand('enable',f.opts);assert.equal(result.status,'disabled');assert.equal(f.installs,0);}finally{f.cleanup();}}
});
test('installation failure rolls back the managed manifest and preserves appearance and imports',async t=>{
 const f=make();t.after(f.cleanup);await runAutoCommand('enable',f.opts);
 const managed=join(f.root,'.local/managed-plugin/package.json'),before=readFileSync(managed,'utf8');
 for(const name of ['appearance.json','custom-presets.json'])writeFileSync(join(f.root,'.local',name),'private-user-state');
 f.selection={installed:true,enabled:true,linkedRoot:f.root,dependency:'link:'+f.root};
 Object.assign(f.compatibility,{version:'0.2.2-rc.7',fingerprint:'another-fixture'});f.deps.install=async()=>{throw Error('official install rejected');};
 const result=await runAutoCommand('repair',f.opts);assert.equal(result.status,'error');assert.equal(readFileSync(managed,'utf8'),before);
 for(const name of ['appearance.json','custom-presets.json'])assert.equal(readFileSync(join(f.root,'.local',name),'utf8'),'private-user-state');
});
test('concurrent repair attempts perform only one official installation',async t=>{
 const f=make();t.after(f.cleanup);f.running=true;await runAutoCommand('enable',f.opts);f.running=false;
 const install=f.deps.install;f.deps.install=async opts=>{await new Promise(r=>setTimeout(r,60));return install(opts);};
 await Promise.all([runAutoCommand('repair',f.opts),runAutoCommand('repair',f.opts)]);assert.equal(f.installs,1);assert.equal(getAutoStatus(f.root).status,'ready');
});
test('turning monitoring off leaves the current plugin and all personal settings in place',async t=>{
 const f=make();t.after(f.cleanup);await runAutoCommand('enable',f.opts);
 const before=readFileSync(join(f.root,'.local/managed-plugin/package.json'),'utf8');await runAutoCommand('disable',f.opts);
 assert.equal(getAutoStatus(f.root).enabled,false);assert.equal(readFileSync(join(f.root,'.local/managed-plugin/package.json'),'utf8'),before);
 await runAutoCommand('tick',f.opts);assert.equal(f.installs,1);
});
test('failed LaunchAgent registration cannot falsely report monitoring enabled',async t=>{
 const f=make();t.after(f.cleanup);f.deps.enableService=async()=>{throw Error('bootstrap refused');};
 const result=await runAutoCommand('enable',f.opts);assert.equal(result.enabled,false);assert.equal(result.status,'error');assert.equal(f.installs,0);
});
test('read-only check reports compatibility without linking or registering a service',async t=>{
 const f=make();t.after(f.cleanup);f.deps.enableService=()=>{throw Error('must not enable');};
 assert.equal((await runAutoCommand('check',f.opts)).status,'ready');assert.equal(f.installs,0);assert.equal(existsSync(join(f.root,'.local/managed-plugin')),false);
});

test('a deleted managed link is repaired instead of reusing a ready receipt',async t=>{
 const f=make();t.after(f.cleanup);await runAutoCommand('enable',f.opts);
 rmSync(join(f.root,'.local/managed-plugin/lib'));
 await runAutoCommand('tick',f.opts);assert.equal(f.installs,2);assert.equal(realpathSync(join(f.root,'.local/managed-plugin/lib')),join(f.root,'lib'));
});
test('a changed managed manifest is restored before reporting ready',async t=>{
 const f=make();t.after(f.cleanup);await runAutoCommand('enable',f.opts);
 const file=join(f.root,'.local/managed-plugin/package.json');writeFileSync(file,'{}');
 await runAutoCommand('repair',f.opts);assert.equal(f.installs,2);assert.equal(JSON.parse(readFileSync(file)).name,'@cyberdaddy/harness-dressup');
});
test('disable stops its service even when configuration is corrupt',async t=>{
 const f=make();t.after(f.cleanup);await runAutoCommand('enable',f.opts);let stopped=0;
 f.deps.disableService=()=>{stopped++;};writeFileSync(join(f.root,'.local/auto-reload/config.json'),'broken');
 const result=await runAutoCommand('disable',f.opts);assert.equal(stopped,1);assert.equal(result.enabled,false);assert.equal(result.status,'disabled');
});
test('post-install inspection failure keeps the package already linked by the official installer valid',async t=>{
 const f=make();t.after(f.cleanup);const inspect=f.deps.inspectPluginSelection;let calls=0;
 f.deps.inspectPluginSelection=async()=>{if(++calls>1)throw Error('verification unavailable');return inspect();};
 assert.equal((await runAutoCommand('enable',f.opts)).status,'error');assert.ok(existsSync(join(f.root,'.local/managed-plugin/package.json')));
});
test('background installation failures back off while manual repair can retry',async t=>{
 const f=make();t.after(f.cleanup);let attempts=0;f.deps.install=async()=>{attempts++;throw Error('offline');};
 await runAutoCommand('enable',f.opts);await runAutoCommand('tick',f.opts);assert.equal(attempts,1);
 await runAutoCommand('repair',f.opts);assert.equal(attempts,2);
});
test('an application changed during inspection is not installed against stale evidence',async t=>{
 const f=make();t.after(f.cleanup);f.deps.inspectCompatibility=async()=>{writeFileSync(join(f.opts.app,'Contents/Resources/app.asar'),'updated mid-inspection');return f.compatibility;};
 assert.equal((await runAutoCommand('enable',f.opts)).status,'waiting');assert.equal(f.installs,0);
});

test('transient blocked probes are retried after the cache expires',async t=>{
 const f=make();t.after(f.cleanup);Object.assign(f.compatibility,{compatible:false,reason:'timeout'});
 await runAutoCommand('enable',f.opts);const path=join(f.root,'.local/auto-reload/status.json'),previous=JSON.parse(readFileSync(path));
 writeFileSync(path,JSON.stringify({...previous,checkedAt:new Date(Date.now()-301000).toISOString()}));f.compatibility.compatible=true;
 assert.equal((await runAutoCommand('tick',f.opts)).status,'ready');assert.equal(f.installs,1);
});

test('disable does not depend on a valid saved profile path',async t=>{
 const f=make();t.after(f.cleanup);await runAutoCommand('enable',f.opts);let stopped=0;
 f.deps.disableService=()=>{stopped++;};const path=join(f.root,'.local/auto-reload/config.json');
 writeFileSync(path,JSON.stringify({...JSON.parse(readFileSync(path)),profile:'invalid'}));
 const result=await runAutoCommand('disable',{root:f.root,deps:f.deps});assert.equal(stopped,1);assert.equal(result.enabled,false);
});

test('official Electron ASAR metadata does not falsely signal a changed installation', {skip:process.env.HARNESS_TEST_OFFICIAL!=='1'||process.platform!=='darwin'}, async t=>{
 const f=make();t.after(f.cleanup);const {spawnSync}=await import('node:child_process');
 const script=`import {runAutoCommand} from ${JSON.stringify(new URL('../scripts/auto-reload.mjs',import.meta.url).href)};
 const options=${JSON.stringify({...f.opts,deps:undefined,app:'/Applications/DeepSeek Harness.app'})};
 options.deps={inspectPluginSelection:async()=>({installed:true,enabled:true,linkedRoot:options.root}),inspectCompatibility:async()=>({compatible:true,version:'0.2.2-rc.5',reason:'fixture compatibility'}),isRunning:()=>false};
 console.log(JSON.stringify(await runAutoCommand('check',options)));`;
 const result=spawnSync('/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness',['--input-type=module','-e',script],{encoding:'utf8',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},timeout:15000});
 assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout.trim()).status,'ready');
});

test('startup waits for an existing repair and never launches during an unbounded busy state',async()=>{
 const {waitForPreflight}=await import('../scripts/launch.mjs');let instant=0,calls=0;
 const timing={now:()=>instant,wait:async ms=>{instant+=ms;},timeoutMs:2500,intervalMs:1000};
 const ready=await waitForPreflight(async()=>({busy:++calls<3,status:'ready'}),timing);
 assert.equal(ready.busy,false);assert.equal(instant,2000);
 instant=0;const timeout=await waitForPreflight(async()=>({busy:true}),timing);
 assert.equal(timeout.timedOut,true);assert.equal(instant,2500);
 const blocked=await waitForPreflight(async()=>({status:'blocked'}),timing);assert.equal(blocked.status,'blocked');assert.equal(instant,2500);
});
