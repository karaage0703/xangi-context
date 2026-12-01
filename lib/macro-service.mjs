import {Worker} from 'node:worker_threads';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {openMacroStore} from './macro-store.mjs';

export function createMacroService({workspace,dataDir,registryPath=process.env.XANGI_CONTEXT_SESSIONS_FILE||join(process.env.DATA_DIR||join(workspace,'.xangi'),'sessions.json'),codexHome=process.env.CODEX_HOME||join(homedir(),'.codex'),baseUrl,hostToken,intervalMs=300000}={}){
  const dbPath=join(dataDir,'macro-v3.sqlite'),store=openMacroStore(dbPath);
  let worker,timer,stopped=false;
  function start(){
    if(worker||stopped)return;
    worker=new Worker(new URL('./macro-worker.mjs',import.meta.url),{workerData:{workspace,dbPath,registryPath,codexHome,baseUrl,hostToken}});
    worker.on('error',()=>{if(!stopped)store.setStatus({...store.status(),phase:'unavailable',reason:'集計processが終了しました。次回再試行します'});});
    worker.on('exit',()=>{worker=undefined;if(!stopped){timer=setTimeout(start,intervalMs);timer.unref?.();}});
  }
  return {start,pricingModels:()=>store.pricingModels(),overview:filters=>store.overview(filters),async stop(){stopped=true;clearTimeout(timer);await worker?.terminate();store.close();}};
}
