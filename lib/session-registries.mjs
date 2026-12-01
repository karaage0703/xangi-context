import {lstat,readdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const connectionIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const appIdPattern=/^[a-zA-Z0-9_-]+$/;

export async function connectionRegistries(registryPath){
  const root=join(dirname(registryPath),'agent-connections');
  try{
    if(!(await lstat(root)).isDirectory())return [];
    const dirs=await readdir(root,{withFileTypes:true});
    const sources=[];
    for(const dir of dirs){
      if(!dir.isDirectory()||!connectionIdPattern.test(dir.name))continue;
      const path=join(root,dir.name,'sessions.json');
      try{if((await lstat(path)).isFile())sources.push({path,connectionId:dir.name});}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    return sources;
  }catch(error){if(error.code==='ENOENT')return [];throw error;}
}

export function connectedSessionRef(id){
  const [prefix,connectionId,sessionId,extra]=id.split(':');
  if(prefix==='connection'&&extra===undefined&&connectionIdPattern.test(connectionId??'')&&appIdPattern.test(sessionId??'')){
    return {connectionId,sessionId};
  }
}

export function scopedSessionId(connectionId,id){
  if(!connectionId)return id;
  // xangi exposes connection sessions with a namespaced ID in its session API.
  return appIdPattern.test(id)?`connection:${connectionId}:${id}`:null;
}
