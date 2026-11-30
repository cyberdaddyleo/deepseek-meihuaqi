import {readFileSync,writeFileSync,mkdirSync,renameSync,existsSync,lstatSync,realpathSync,symlinkSync,readlinkSync,unlinkSync,statSync} from 'node:fs';
import {join,resolve,dirname,isAbsolute} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync,spawn} from 'node:child_process';
import lockfile from 'proper-lockfile';
import {createRequire} from 'node:module';
import {candidateManifest} from './compatibility.mjs';

// Electron's ASAR stat synthesizes a new inode on each call. Use the real
// archive's disk metadata so host actions and the Node service share a stamp.
const diskStat=process.versions.electron?createRequire(import.meta.url)('original-fs').statSync:statSync;
const packageName='@cyberdaddy/harness-dressup';
const localDir=root=>join(root,'.local','auto-reload');
const configFile=root=>join(localDir(root),'config.json');
const statusFile=root=>join(localDir(root),'status.json');
const digest=value=>createHash('sha256').update(value).digest('hex');
function readJSON(path,fallback) {try{return JSON.parse(readFileSync(path,'utf8'));}catch(error){if(error.code==='ENOENT')return fallback;throw new Error('自动检查记录损坏；请先保留备份，再重新开启自动检查。');}}
function atomicJSON(path,value) {const temp=path+'.'+randomUUID()+'.tmp';try{writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});renameSync(temp,path);}finally{if(existsSync(temp))unlinkSync(temp);}}
function ensureDirectory(path) {if(existsSync(path)&&(!lstatSync(path).isDirectory()||lstatSync(path).isSymbolicLink()))throw new Error('自动检查目录不是普通目录，已停止写入。');mkdirSync(path,{recursive:true,mode:0o700});}
function readConfig(root) {const c=readJSON(configFile(root),{schema:1,enabled:false});if(c.schema!==1||typeof c.enabled!=='boolean')throw new Error('自动检查配置版本无法识别，已停止自动恢复。');return c;}
function cleanMessage(value) {return String(value??'').replace(/[\r\n]+/g,' ').slice(0,400);}
export function getAutoStatus(root) {
 try {const c=readConfig(root),s=readJSON(statusFile(root),{});return {enabled:c.enabled,status:s.status||'disabled',message:s.message||(c.enabled?'等待下一次自动检查':'自动检查未开启'),checkedAt:s.checkedAt||null,version:s.version||null,mode:s.mode||null};}
 catch(error){return {enabled:false,status:'error',message:cleanMessage(error.message),checkedAt:null,version:null,mode:null};}
}
export function isHarnessRunning(app) {
 const result=spawnSync('/bin/ps',['-axo','command='],{encoding:'utf8',timeout:5000});
 if(result.status!==0)throw new Error('无法确认 Harness 是否退出，已停止恢复。');
 const executable=join(app,'Contents/MacOS/DeepSeek Harness');
 return result.stdout.split('\n').some(row=>row===executable||row.startsWith(executable+' '));
}
function installedSourceMatches(selection,root,profile) {
 const managed=join(root,'.local/managed-plugin');
 if(selection.linkedRoot){const path=existsSync(selection.linkedRoot)?realpathSync(selection.linkedRoot):resolve(selection.linkedRoot);return [root,managed].includes(path);}
 if(!selection.dependency?.startsWith('link:'))return false;
 return [root,managed].includes(resolve(profile,selection.dependency.slice(5)));
}
function sourceDigest(root) {return digest(['package.json','lib/index.js','lib/client.js','lib/startup.js','scripts/compatibility.mjs','scripts/compatibility-worker.mjs','compatibility/harness-0.2.2-rc.5.json'].map(name=>name+':'+(existsSync(join(root,name))?digest(readFileSync(join(root,name))):'missing')).join('\n'));}
function managedEntries(root) {return [...new Set([...(readJSON(join(root,'package.json'),{}).files||[]).map(p=>p.replace(/\/$/,'')),'cordis.patch.yml'])].filter(name=>existsSync(join(root,name)));}
function linkSignature(path) {try{const s=lstatSync(path);return s.isSymbolicLink()?'link:'+readlinkSync(path):'not-link:'+s.ino;}catch{return 'missing';}}
function managedHealthy(root) {return managedEntries(root).every(name=>linkSignature(join(root,'.local/managed-plugin',name))==='link:'+join(root,name));}
function managedDigest(root) {try{return digest(readFileSync(join(root,'.local/managed-plugin/package.json')));}catch{return null;}}
function metadataKey({root,app,profile}) {
 const paths=['Contents/Info.plist','Contents/Resources/app.asar','Contents/MacOS/DeepSeek Harness'].map(p=>join(app,p));
 paths.push(join(profile,'package.json'),join(profile,'cordis.patch.yml'),join(root,'.local/managed-plugin/package.json'));
 return digest(paths.map(p=>{try{const s=diskStat(p);return [p,s.size,s.mtimeMs,s.ino].join(':');}catch{return p+':missing';}}).join('\n')+'\n'+sourceDigest(root)+'\n'+linkSignature(join(profile,'node_modules',packageName))+'\n'+managedEntries(root).map(name=>name+':'+linkSignature(join(root,'.local/managed-plugin',name))).join('\n'));
}
export function prepareManagedPackage(root,version) {
 if(!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version))throw new Error('无效的 Harness 版本。');
 const source=join(root,'.local/managed-plugin'),owner=join(source,'.cyberdaddy-owner.json');
 if(existsSync(source)&&(!existsSync(owner)||readJSON(owner,{}).source!==root))throw new Error('受管插件目录不属于此项目，已停止写入。');
 ensureDirectory(source);
 if(!existsSync(owner))atomicJSON(owner,{schema:1,source:root});
 const original=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
 if(original.name!==packageName)throw new Error('项目不是 Harness 换装器。');
 const file=join(source,'package.json'),previous=existsSync(file)?readFileSync(file):null;
 if(existsSync(file)&&lstatSync(file).isSymbolicLink())throw new Error('受管 manifest 不可为符号链接。');
 const entries=new Set([...(original.files||[]).map(p=>p.replace(/\/$/,'')),'cordis.patch.yml']);
 for(const name of entries) {
  if(!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(name)||name==='package.json')throw new Error('项目 files 包含不安全路径。');
  const target=join(root,name),link=join(source,name);if(!existsSync(target))continue;
  try {const s=lstatSync(link);if(!s.isSymbolicLink()||resolve(dirname(link),readlinkSync(link))!==target)throw new Error('受管内容路径已被修改：'+name);}
  catch(error){if(error.code==='ENOENT')symlinkSync(target,link);else throw error;}
 }
 const manifest=candidateManifest(original,version);
 atomicJSON(file,manifest);
 return {source,rollback(){if(previous){const temp=file+'.rollback';writeFileSync(temp,previous,{mode:0o600});renameSync(temp,file);}else if(existsSync(file))unlinkSync(file);}};
}
async function installManaged({root,source,app,profile}) {
 const logFile=join(localDir(root),'install.log');let output='';
 const env={...process.env,HARNESS_APP:app,DSH_HOME:dirname(dirname(profile)),ELECTRON_RUN_AS_NODE:'1'};
 delete env.NODE_OPTIONS;delete env.ELECTRON_NO_ASAR;delete env.ELECTRON_LOG_ASAR_READS;
 await new Promise((accept,reject)=>{
  const child=spawn(join(app,'Contents/MacOS/DeepSeek Harness'),['--expose-internals',join(root,'scripts/install-worker.mjs'),'--source',source],{env,stdio:['ignore','pipe','pipe']});
  const capture=data=>{output=(output+data.toString()).slice(-65536);};child.stdout.on('data',capture);child.stderr.on('data',capture);
  const timeout=setTimeout(()=>child.kill('SIGTERM'),90000);
  child.once('error',error=>{clearTimeout(timeout);reject(error);});
  child.once('close',(code,signal)=>{clearTimeout(timeout);writeFileSync(logFile,output,{mode:0o600});code===0?accept():reject(new Error(signal?'官方安装器超时，已停止本次恢复。':'官方安装器未完成恢复；详情见 .local/auto-reload/install.log。'));});
 });
}
async function dependencies(overrides={}) {
 const compat=await import('./compatibility.mjs');const service=await import('./auto-service.mjs');
 return {inspectCompatibility:compat.inspectCompatibility,inspectPluginSelection:compat.inspectPluginSelection,isRunning:isHarnessRunning,install:installManaged,enableService:service.enableAutoService,disableService:service.disableAutoService,...overrides};
}
export async function runAutoCommand(action,options={}) {
 const root=realpathSync(options.root||resolve(import.meta.dirname,'..'));
 if(action==='status')return getAutoStatus(root);
 if(!['tick','start','check','repair','enable','disable'].includes(action))throw new Error('未知自动检查命令。');
 ensureDirectory(join(root,'.local'));ensureDirectory(localDir(root));
 let release;
 try {release=await lockfile.lock(join(localDir(root),'operation'),{realpath:false,stale:120000,update:15000,retries:0});}
 catch(error){if(error.code==='ELOCKED')return {...getAutoStatus(root),busy:true,message:'已有检查正在运行，请稍后再试。'};throw error;}
 try {
  const deps=await dependencies(options.deps);
  let config;
  try{config=readConfig(root);}catch(error){
   if(action!=='disable')throw error;
   if(existsSync(configFile(root)))renameSync(configFile(root),configFile(root)+'.invalid-'+Date.now());
   config={schema:1,enabled:false};
  }
  const app=options.app||config.app||process.env.HARNESS_APP||'/Applications/DeepSeek Harness.app';
  const profile=options.profile||config.profile||join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles/desktop');
  if(action!=='disable'&&(!isAbsolute(profile)||profile!==join(dirname(dirname(profile)),'profiles','desktop')))throw new Error('自动检查只使用完整的原生 profiles/desktop 配置路径。');
  const node=options.node||config.node||(!process.versions.electron?process.execPath:join(root,'.runtime/node/bin/node'));
  const params={root,app,profile,node};
  const save=(status,message,extra={})=>{atomicJSON(statusFile(root),{schema:1,status,message:cleanMessage(message),checkedAt:new Date().toISOString(),...extra});return getAutoStatus(root);};
  if(action==='disable') {
   config={...config,schema:1,enabled:false};atomicJSON(configFile(root),config);
   try{await deps.disableService(params);return save('disabled','自动检查已关闭，当前美化保持不变。');}catch(error){return save('error','自动检查已停止；服务清理失败：'+error.message);}
  }
  if(action==='enable') {
   const runtime=spawnSync(node,['-e','process.exit(!process.versions.electron && Number(process.versions.node.split(".")[0])>=24 ? 0 : 1)'],{encoding:'utf8',timeout:5000,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
   if(runtime.error||runtime.status!==0)throw new Error('自动检查需要可用的独立 Node.js 24+；请运行 ./run.sh setup，再用 ./run.sh auto enable。');
   config={schema:1,enabled:true,enabledAt:new Date().toISOString(),app,profile,node};atomicJSON(configFile(root),config);
   try{await deps.enableService(params);}catch(error){config.enabled=false;atomicJSON(configFile(root),config);return save('error','自动检查未能开启：'+error.message);}
  }
  if(['tick','start'].includes(action)&&!config.enabled)return getAutoStatus(root);
  if(action==='tick')atomicJSON(join(localDir(root),'heartbeat.json'),{checkedAt:new Date().toISOString()});
  const selection=await deps.inspectPluginSelection({app,profile});
  if(!selection.installed||!selection.enabled)return save('disabled',selection.reason||'原生插件已停用或卸载，自动恢复已暂停。');
  if(!installedSourceMatches(selection,root,profile))return save('disabled','原生插件由其他目录管理，请从原项目管理自动检查。');
  const previous=readJSON(statusFile(root),{}),key=metadataKey(params);
  const running=await deps.isRunning(app);
  if(['tick','start'].includes(action)&&previous.key===key){
   if(previous.status==='ready'&&managedHealthy(root))return save('ready',previous.message,{...previous,checkedAt:new Date().toISOString()});
   if(['blocked','error'].includes(previous.status)&&Date.now()-Date.parse(previous.checkedAt)<300000)return getAutoStatus(root);
  }
  const check=await deps.inspectCompatibility({app});
  const evidence={version:check.version||null,mode:check.mode,fingerprint:check.fingerprint||null,key};
  if(metadataKey(params)!==key)return save('waiting','检查期间应用或插件文件发生变化，稍后重新检查。',{...evidence,key:null});
  if(!check.compatible)return save('blocked',check.reason||'接入代码发生变化，需要适配新版后再恢复。',evidence);
  if(action==='check')return save('ready','只读检查通过：'+check.reason,{...evidence,key:null});
  const receipt=readJSON(join(localDir(root),'receipt.json'),{}),managed=join(root,'.local/managed-plugin');
  const code=sourceDigest(root);
  if(selection.linkedRoot===managed&&receipt.version===check.version&&receipt.fingerprint===check.fingerprint&&receipt.sourceDigest===code&&receipt.manifestDigest===managedDigest(root)&&managedHealthy(root))return save('ready','检查通过，换装器已装载；'+check.reason,evidence);
  if(running)return save('waiting','检查通过；请正常退出 Harness，后台将恢复装载。使用 ./run.sh start 会在启动前检查。',evidence);
  // A second check narrows the race with a user launching the official app.
  if(await deps.isRunning(app))return save('waiting','Harness 刚刚启动，恢复已延后，当前任务不会被中断。',evidence);
  const prepared=prepareManagedPackage(root,check.version);let installed=false;
  try {
   await deps.install({...params,source:prepared.source});installed=true;
   const after=await deps.inspectPluginSelection({app,profile});
   if(!after.installed||!after.enabled||after.linkedRoot!==managed)throw new Error('官方安装已完成，但无法确认装载状态；保留有效插件文件，请手动检查后重试。');
   atomicJSON(join(localDir(root),'receipt.json'),{schema:1,version:check.version,fingerprint:check.fingerprint,sourceDigest:code,manifestDigest:managedDigest(root),repairedAt:new Date().toISOString()});
   return save('ready','检查通过，已通过官方安装器恢复装载；'+check.reason,{...evidence,key:metadataKey(params)});
  } catch(error){
   if(!installed){
    // A worker may fail after committing its link. Never remove a package that
    // the official profile may already reference, even if verification fails.
    let rollbackSafe=false;
    try{const after=await deps.inspectPluginSelection({app,profile});rollbackSafe=!!after.linkedRoot&&after.linkedRoot!==managed;}catch{}
    if(rollbackSafe)prepared.rollback();
   }
   return save('error',error.message,{...evidence,key:metadataKey(params)});
  }
 } catch(error){atomicJSON(statusFile(root),{schema:1,status:'error',message:cleanMessage(error.message),checkedAt:new Date().toISOString()});return getAutoStatus(root);}
 finally {await release();}
}
