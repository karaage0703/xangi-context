import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
const text=(v,max=150)=>typeof v==='string'&&v.length>0&&v.length<=max?v:null;
export function safeTitle(value){
  if(typeof value!=='string'||/\[runtime\]|\[システム注記:|(?:<|\[)system-context|<(?:prefetched-history|xangi_reply)|\[USER PROMPT HOOK|🧵 スレッド元|💬 返信元/.test(value))return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,160);
}
export async function readNames(dataDir){
  try{const p=join(dataDir,'project-catalog.json');if((await stat(p)).size>16*1024*1024)return new Map();
    const c=JSON.parse(await readFile(p,'utf8')),out=new Map();
    for(const a of c.agents??[])if(text(a.id)&&text(a.name))out.set(a.id,a.name);
    for(const t of c.teams??[])if(text(t.id)&&text(t.name))out.set(`team:${t.id}`,t.name);
    return out;
  }catch{return new Map();}
}
export async function readChannelNames(baseUrl,token,scopes=[]){
  const out=new Map();if(!baseUrl)return out;
  const sources=[...scopes,{platform:'discord'},{platform:'slack'}];
  async function lookup({platform,agentId}){
    const url=new URL('/api/runtime-settings/channels',baseUrl);
    url.searchParams.set('platform',platform);
    if(agentId)url.searchParams.set('agentId',agentId);
    const r=await fetch(url,{headers:token?{Authorization:`Bearer ${token}`}:{},signal:AbortSignal.timeout(12000),redirect:'error'});
    if(!r.ok)return [];
    const raw=await r.text();if(raw.length>2*1024*1024)return [];
    return (JSON.parse(raw).channels??[]).filter(c=>text(c?.id)&&text(c.name))
      .map(c=>[`${platform}:${c.id}`,`${platform==='discord'?'Discord':'Slack'} / ${c.name}`]);
  }
  for(let offset=0;offset<sources.length;offset+=8){
    const results=await Promise.allSettled(sources.slice(offset,offset+8).map(lookup));
    for(const result of results)if(result.status==='fulfilled'){
      for(const [key,label] of result.value)out.set(key,label);
    }
  }
  return out;
}
export function sessionLabels(s,names,channels){
  const agent=s.selectedAgentId||'既定',snapshot=text(s.selectedAgentConfig?.name);
  const agentName=names.get(agent)??snapshot??(agent==='既定'||agent==='xangi:default'?'既定':/^[a-f0-9-]{36}$|^team:/i.test(agent)?'削除済み・名称未取得':agent);
  const platform=s.platform||'不明';
  const id=s.agentBindingKey||(platform==='slack'?s.contextKey?.split(':')[0]:s.contextKey)||'不明';
  // Mail's dedicated-session marker is set by xangi-mail, not inferred from bodies.
  const channel=platform==='web'?(s.title?.startsWith('Mail:')?'web:mail':s.executionOrigin==='automation'||s.scope==='scheduler'?'web:automation':'web:manual'):`${platform}:${id}`;
  const channelName=channels?.get(channel)??({'web:mail':'Web / メール','web:automation':'Web / 自動実行（feed等）','web:manual':'Web / 手動'}[channel]??`${platform} / 名称未取得 ${id.slice(-6)}`);
  return {agent,agentName,channel,channelName};
}
