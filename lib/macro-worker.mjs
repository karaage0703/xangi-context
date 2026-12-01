import {parentPort,workerData} from 'node:worker_threads';
import {readFile,stat,realpath,readdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join,basename,dirname,sep} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {openMacroStore} from './macro-store.mjs';
import {createMacroParser} from './macro-events.mjs';
import {createTranscriptParser} from './transcript-events.mjs';
import {readNames,readChannelNames,sessionLabels,safeTitle} from './macro-metadata.mjs';
import {connectionRegistries,scopedSessionId} from './session-registries.mjs';

const {dbPath,registryPath,codexHome,workspace,baseUrl,hostToken}=workerData;
const store=openMacroStore(dbPath),status={phase:'indexing',scanned:0,total:0,indexed:0,missing:0,oversized:0,failed:0,unsupported:0,unmapped:0,duplicateMappings:0,malformedLines:0,local:{total:0,indexed:0},startedAt:new Date().toISOString(),updatedAt:null};
let lastNotify=0;
function publish(force=false){if(!force&&Date.now()-lastNotify<500)return;lastNotify=Date.now();status.updatedAt=new Date().toISOString();store.setStatus(status);parentPort.postMessage(status);}
try{
  publish(true);
  const native=new Map(),files=new Map(),secret=new Set(),scopes=new Map();
  const [freshNames,connections]=await Promise.all([readNames(dirname(registryPath)),connectionRegistries(registryPath)]);
  const names=store.rememberNames('agents',freshNames);
  for(const {path,connectionId} of [{path:registryPath},...connections]){
    const metadata=await stat(path);if(metadata.size>128*1024*1024)throw new Error('registry-limit');
    const state=JSON.parse(await readFile(path,'utf8'));
    const transcriptDir=join(dirname(path),'logs','sessions');
    for(const [id,s] of Object.entries(state.sessions??{})){
      const provider=s.agent?.providerSessionId,backend=s.agent?.backend||'不明';
      if(s.secret||id.startsWith('secret_')){if(provider)secret.add(provider);continue;}
      const sessionId=scopedSessionId(connectionId,id);
      if(!sessionId||id==='.'||id==='..'||/[\\/\0]/.test(id)){status.unmapped++;continue;}
      const entry={provider:`file:${sessionId}`,backend,sessionId,transcriptDir,transcriptName:`${id}.jsonl`,workspace:basename(s.workspacePath||workspace),...sessionLabels(s,names),platform:s.platform||'不明',createdAt:s.createdAt,updatedAt:s.updatedAt,source:'file',nativeId:provider,title:safeTitle(s.title)};
      if(connectionId&&s.selectedAgentId&&['discord','slack'].includes(s.platform)){
        scopes.set(JSON.stringify([s.platform,s.selectedAgentId]),{platform:s.platform,agentId:s.selectedAgentId});
      }
      files.set(sessionId,entry);if(backend==='local-llm')status.local.total++;
      if(!['codex','codex-cli'].includes(backend))continue;
      if(typeof provider!=='string'||!/^[a-f0-9-]{36}$/i.test(provider)){status.unmapped++;continue;}
      const previous=native.get(provider);if(previous)status.duplicateMappings++;
      if(!previous||(entry.updatedAt??'')>(previous.updatedAt??''))native.set(provider,{...entry,provider,source:'codex'});
    }
  }
  for(const id of secret)native.delete(id);
  for(const [id,entry] of files)if(secret.has(entry.nativeId))files.delete(id);
  const freshChannels=await readChannelNames(baseUrl,hostToken,[...scopes.values()]);
  const channels=store.rememberNames('channels',freshChannels);
  for(const entries of [native,files])for(const entry of entries.values()){
    entry.channelName=channels.get(entry.channel)??entry.channelName;
  }
  status.agentNames=names.size;status.channelNames=channels.size;status.connectionRegistries=connections.length;
  for(const r of store.registrations()){
    const keep=r.source==='file'||r.source==='transcript'?files.has(r.sessionId):native.has(r.provider);
    if(!keep)store.forget(r.provider);
  }
  status.total=native.size+files.size;publish(true);
  const root=await realpath(join(codexHome,'sessions')).catch(()=>null),directories=new Map();
  async function filesFor(day){
    if(!root)return new Map();if(directories.has(day))return directories.get(day);
    const entries=await readdir(join(root,day),{withFileTypes:true}).catch(()=>[]),out=new Map();
    if(entries.length>100000)throw new Error('directory-limit');
    for(const entry of entries){const id=entry.name.match(/-([a-f0-9-]{36})\.jsonl$/i)?.[1];if(entry.isFile()&&entry.name.startsWith('rollout-')&&id){const arr=out.get(id)??[];arr.push(join(root,day,entry.name));out.set(id,arr);}}
    directories.set(day,out);return out;
  }
  // Resolve primary native records first. Common transcript usage is a fallback
  // for Codex, and must not be added again to native request-level usage.
  for(const entry of [...native.values()].sort(recent)){
    try{
      const times=[Date.parse(entry.createdAt),Date.parse(entry.updatedAt)],days=new Set();
      if(entry.provider[14]==='7')times.push(parseInt(entry.provider.replaceAll('-','').slice(0,12),16));
      for(const time of times)if(Number.isFinite(time))for(const delta of [-1,0,1])days.add(new Date(time+delta*86400000).toISOString().slice(0,10).replaceAll('-','/'));
      const paths=new Set();for(const day of days)for(const file of (await filesFor(day)).get(entry.provider)??[])paths.add(file);
      if(paths.size!==1){store.mark(entry,'missing');status.missing++;continue;}
      const path=await realpath([...paths][0]);if(!path.startsWith(root+sep))throw new Error('path');
      const info=await stat(path),signature=`usage-v5:${info.mtimeMs}:${info.size}`;
      if(store.signature(entry.provider)===signature){store.touch(entry,signature);status.indexed++;continue;}
      if(!info.isFile()||info.size>64*1024*1024){store.mark(entry,'oversized');status.oversized++;continue;}
      const result=await parseFile(path,createMacroParser(entry.provider));status.malformedLines+=result.malformed;
      store.replace(entry,signature,result);status.indexed++;
    }catch{store.mark(entry,'unavailable');status.failed++;}
    finally{await progress();}
  }
  const transcriptFolders=new Map();
  for(const entry of [...files.values()].sort(recent)){
    try{
      if(!transcriptFolders.has(entry.transcriptDir)){
        transcriptFolders.set(entry.transcriptDir,await realpath(entry.transcriptDir).catch(()=>null));
      }
      const folder=transcriptFolders.get(entry.transcriptDir);
      const path=folder?await realpath(join(folder,entry.transcriptName)).catch(()=>null):null;
      if(!path||!path.startsWith(folder+sep)){store.mark(entry,'missing');status.missing++;continue;}
      const info=await stat(path);
      if(!info.isFile()||info.size>64*1024*1024){store.mark(entry,'oversized');status.oversized++;continue;}
      const excludeCodex=!!entry.nativeId&&native.has(entry.nativeId)&&store.hasUsage(entry.nativeId);
      // Duplicate app mappings to one native provider have the same primary source.
      const signature=`usage-v5:${Number(excludeCodex)}:${info.mtimeMs}:${info.size}`;
      if(store.signature(entry.provider)===signature){store.touch(entry,signature);status.indexed++;if(entry.backend==='local-llm')status.local.indexed++;continue;}
      const result=await parseFile(path,createTranscriptParser({excludeCodex}));status.malformedLines+=result.malformed;
      store.replaceTranscript(entry,signature,result);status.indexed++;if(entry.backend==='local-llm')status.local.indexed++;
    }catch{store.mark(entry,'unavailable');status.failed++;}
    finally{await progress();}
  }
  status.phase='ready';publish(true);
}catch(error){status.phase='unavailable';status.reason=error.message==='registry-limit'?'セッション台帳が解析上限を超えています':'ローカル実行記録の集計元を取得できません';publish(true);}
finally{store.close();}
function recent(a,b){return(b.updatedAt??'').localeCompare(a.updatedAt??'');}
async function progress(){status.scanned++;publish();if(status.scanned%10===0)await delay(1);}
async function parseFile(path,parser){
  const stream=createReadStream(path,{encoding:'utf8'}),reader=createInterface({input:stream,crlfDelay:Infinity});let bytes=0,skipped=0;
  try{for await(const line of reader){const size=Buffer.byteLength(line);bytes+=size+1;if(bytes>64*1024*1024)throw new Error('file-limit');if(size>4*1024*1024){skipped++;continue;}if(line.trim())parser.push(line);}}finally{reader.close();stream.destroy();}
  const result=parser.finish();result.malformed+=skipped;return result;
}
