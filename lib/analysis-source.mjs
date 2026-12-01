import {readFile,realpath,stat,readdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {parseRollout,analyzeRollout} from './analysis.mjs';
import {connectedSessionRef,connectionRegistries} from './session-registries.mjs';

const MAX_BYTES=64*1024*1024;
async function readBounded(file,max=MAX_BYTES,code='file-limit'){const metadata=await stat(file);if(!metadata.isFile()||metadata.size>max)throw new Error(code);const text=await readFile(file,'utf8');if(Buffer.byteLength(text)>max)throw new Error(code);return text;}
const unavailable=reason=>({available:false,reason});
const reasons={
  'session-mismatch':'セッションとの対応を確認できませんでした。別セッションの記録は表示しません。',
  'file-limit':'記録が解析上限の64MiBを超えています。内容の一部を完全な内訳としては表示しません。',
  'item-limit':'記録内の項目が解析上限の20,000件を超えています。',
  'registry-limit':'セッション対応情報が128MiBの解析上限を超えています。',
  'step-not-found':'選択した時点は保持範囲外です。最新を選び直してください。',
  'item-not-found':'選択した時点の項目が見つかりません。時点を選び直してください。',
};

/** On-demand only. No workspace instructions, personal memory or unrelated rollouts are opened. */
export function createAnalysisSource({workspace,registryPath,codexHome=process.env.CODEX_HOME||join(homedir(),'.codex')}={}){
  const registry=registryPath||process.env.XANGI_CONTEXT_SESSIONS_FILE||join(process.env.DATA_DIR||join(workspace,'.xangi'),'sessions.json');
  const cache=new Map();
  let busy=false,mappingCache;
  return async function analysis(id,options={}){
    if(busy)return unavailable('解析中です。少し待って再表示してください。');
    if(!/^[a-zA-Z0-9._:-]{1,200}$/.test(id)||id.startsWith('secret_'))return unavailable('このセッションは解析できません。');
    busy=true;
    try{
      const connection=connectedSessionRef(id);
      const sessionId=connection?.sessionId??id;
      if(sessionId.startsWith('secret_'))return unavailable('このセッションは解析できません。');
      const source=connection?(await connectionRegistries(registry)).find(s=>s.connectionId===connection.connectionId)?.path:registry;
      if(!source)return unavailable('対応するセッション情報がありません。');
      const registryMeta=await stat(source),mappingKey=`${id}:${registryMeta.mtimeMs}:${registryMeta.size}`;
      if(mappingCache?.key!==mappingKey){
        const state=JSON.parse(await readBounded(source,128*1024*1024,'registry-limit'));
        const entry=Object.hasOwn(state.sessions??{},sessionId)?state.sessions[sessionId]:null;
        mappingCache={key:mappingKey,entry:entry?{secret:entry.secret,workspacePath:entry.workspacePath,createdAt:entry.createdAt,updatedAt:entry.updatedAt,agent:{backend:entry.agent?.backend,providerSessionId:entry.agent?.providerSessionId}}:null};
      }
      const entry=mappingCache.entry;
      if(!entry||entry.secret)return unavailable('対応するセッション情報がありません。');
      if(!['codex','codex-cli'].includes(entry.agent?.backend))return unavailable('詳細解析は現在Codexのローカル実行記録に対応しています。このバックエンドでは内訳を取得できません。');
      const providerId=entry.agent?.providerSessionId;
      if(typeof providerId!=='string'||!/^[a-f0-9-]{36}$/i.test(providerId))return unavailable('実行記録との対応IDがまだありません。');
      const days=new Set();
      const times=[Date.parse(entry.createdAt),Date.parse(entry.updatedAt)];
      if(providerId[14]==='7')times.push(parseInt(providerId.replaceAll('-','').slice(0,12),16));
      for(const time of times)if(Number.isFinite(time))for(const offset of [-1,0,1])days.add(new Date(time+offset*86400000).toISOString().slice(0,10).replaceAll('-','/'));
      const root=await realpath(join(codexHome,'sessions'));
      const matches=new Set();
      for(const day of days){
        const dir=join(root,day),entries=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
        if(entries.length>5000)continue;
        for(const file of entries)if(file.isFile()&&file.name.startsWith('rollout-')&&file.name.endsWith(`-${providerId}.jsonl`)){
          const canonical=await realpath(join(dir,file.name));
          if(canonical.startsWith(root+sep))matches.add(canonical);
        }
      }
      if(matches.size!==1)return unavailable('対応する実行記録が見つからないか、対応が曖昧です。');
      const file=[...matches][0],meta=await stat(file);
      const key=`${id}:${file}:${meta.mtimeMs}:${meta.size}`;
      let parsed=cache.get(key);
      if(!parsed){
        const text=await readBounded(file);
        parsed=parseRollout(text.split('\n').filter(Boolean),{providerSessionId:providerId,cwd:entry.workspacePath?resolve(entry.workspacePath):undefined});
        cache.clear();cache.set(key,parsed); // one selected session; no copied log on disk
      }
      return {...analyzeRollout(parsed,options),recordedAt:meta.mtime.toISOString()};
    }catch(error){return unavailable(reasons[error.message]??'実行記録を取得できません。保存場所・対応形式を確認してください。');}
    finally{busy=false;}
  };
}
