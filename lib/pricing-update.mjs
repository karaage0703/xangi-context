import {randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import bundled from './pricing-catalog.json' with {type:'json'};
import {dayOf} from './macro-events.mjs';
import {setPricingCatalog,validatePricingCatalog} from './pricing.mjs';
import {pricingHosts} from './pricing-research.mjs';

const providerFor=model=>/^gpt-[\w.-]{1,110}$/.test(model)?'openai':/^claude-[\w.-]{1,110}$/.test(model)?'anthropic':null;
const noChanges={models:[],exchangeRate:null};

function merge(base,changes){
  const models=new Map(base.models.map(row=>[row.model,row]));
  for(const row of changes.models){
    if(!models.has(row.model)||row.checkedAt>=models.get(row.model).checkedAt)models.set(row.model,row);
  }
  const exchangeRate=changes.exchangeRate&&changes.exchangeRate.date>=base.exchangeRate.date
    ?changes.exchangeRate:base.exchangeRate;
  return {models:[...models.values()],exchangeRate};
}

function combineChanges(base,changes){
  const models=new Map([...base.models,...changes.models].map(row=>[row.model,row]));
  return {models:[...models.values()],exchangeRate:changes.exchangeRate??base.exchangeRate};
}

function writeChanges(file,changes){
  const directory=dirname(file),temp=join(directory,`.${randomUUID()}.json`);
  mkdirSync(directory,{recursive:true,mode:0o700});
  try{
    writeFileSync(temp,JSON.stringify(changes,null,2)+'\n',{flag:'wx',mode:0o600});
    renameSync(temp,file);
  }finally{rmSync(temp,{force:true});}
}

function candidateFrom(result,requested,current,day){
  if(!result||!Array.isArray(result.models)||result.models.length>requested.size||!Object.hasOwn(result,'exchangeRate'))throw new Error('Invalid proposal');
  const original=new Map(current.models.map(row=>[row.model,row]));
  const seen=new Set();
  const models=[];
  for(const {model,input,cached,output,source} of result.models){
    const provider=requested.get(model);
    if(!provider||seen.has(model)||typeof source!=='string'||source.length>500)throw new Error('Invalid model');
    seen.add(model);
    const url=new URL(source);
    if(url.protocol!=='https:'||url.username||url.password||url.port||!pricingHosts[provider].includes(url.hostname))throw new Error('Invalid source');
    const row={model,provider,input,cached,output,source,checkedAt:day};
    validatePricingCatalog({models:[row],exchangeRate:current.exchangeRate});
    const old=original.get(model);
    if(!old||old.input!==input||old.cached!==cached||old.output!==output)models.push(row);
  }
  let exchangeRate=null;
  if(result.exchangeRate!==null){
    const {jpyPerUsd,date,source}=result.exchangeRate;
    if(typeof source!=='string'||source.length>500||date>day)throw new Error('Invalid exchange rate');
    const url=new URL(source);
    if(url.username||url.password||url.port||!url.pathname.startsWith('/statistics/market/forex/fxdaily/'))throw new Error('Invalid exchange rate source');
    const next={jpyPerUsd,date,source};
    validatePricingCatalog({models:current.models,exchangeRate:next});
    if(date>=current.exchangeRate.date&&(date!==current.exchangeRate.date||jpyPerUsd!==current.exchangeRate.jpyPerUsd))exchangeRate=next;
  }
  return {models,exchangeRate};
}

export function createPricingUpdater({file,observedModels=()=>[],research,clock=Date.now,onCatalog=setPricingCatalog}){
  let saved=noChanges,current=bundled,proposal,controller,pending,state={status:'idle'};
  try{
    const persisted=JSON.parse(readFileSync(file,'utf8'));
    const merged=merge(bundled,persisted);
    validatePricingCatalog(merged);
    saved=persisted;
    current=merged;
  }catch(error){
    if(error.code!=='ENOENT')state={status:'error',message:'保存済みの料金表を読み込めませんでした。同梱の料金表を使用しています。'};
  }
  onCatalog(current);

  // Continue past unresolved IDs on the next user-initiated research run.
  let nextMissing;
  async function prepare(signal){
    try{
      const original=new Map(current.models.map(row=>[row.model,row]));
      const missing=observedModels().filter(model=>!original.has(model)&&providerFor(model));
      const offset=Math.max(0,missing.indexOf(nextMissing));
      const recent=missing.slice(offset,offset+25);
      if(recent.length<25)recent.push(...missing.slice(0,Math.min(offset,25-recent.length)));
      const ids=[...new Set([...recent,...original.keys()])].filter(model=>providerFor(model)).slice(0,50);
      const requested=new Map(ids.map(model=>[model,providerFor(model)]));
      const models=ids.map(model=>{
        const old=original.get(model);
        return old?{model,input:old.input,cached:old.cached,output:old.output}:{model};
      });
      const day=dayOf(clock());
      const result=await research({models,exchangeRate:current.exchangeRate,day},signal);
      if(signal.aborted)return;
      proposal=candidateFrom(result,requested,current,day);
      nextMissing=missing.length>25?missing[(offset+25)%missing.length]:undefined;
      const gaps={
        unresolved:recent.filter(id=>!proposal.models.some(row=>row.model===id)),
        deferred:missing.length-recent.length,
      };
      if(!proposal.models.length&&!proposal.exchangeRate){state={status:'unchanged',...gaps};return;}
      state={status:'review',id:randomUUID(),...gaps,
        models:proposal.models.map(after=>({before:original.get(after.model)??null,after})),
        exchangeRate:proposal.exchangeRate?{before:current.exchangeRate,after:proposal.exchangeRate}:null};
    }catch(error){
      if(signal.aborted)return;
      let message='料金調査に失敗しました。親 xangi の Web Chat、既定エージェント、調査セッションの結果を確認してください。';
      if(error.name==='TimeoutError')message='料金調査が3分以内に完了しませんでした。時間をおいて再試行してください。';
      state={status:'error',message};
    }finally{controller=undefined;pending=undefined;}
  }

  return {
    researchAvailable:!!research,
    status:()=>state,
    start(){
      if(controller||state.status==='review')return state;
      if(!research)return {status:'error',message:'料金調査には親 xangi の Web Chat が必要です。'};
      controller=new AbortController();
      state={status:'running'};
      pending=prepare(controller.signal);
      return state;
    },
    apply(id){
      if(state.status==='applied'&&state.id===id)return state;
      if(state.status!=='review'||state.id!==id)return null;
      const changes=combineChanges(saved,proposal),next=merge(bundled,changes);
      try{writeChanges(file,changes);}catch{return {...state,error:'料金表を保存できませんでした。設定を確認して再試行してください。'};}
      onCatalog(next);
      saved=changes;current=next;proposal=undefined;
      state={status:'applied',id};
      return state;
    },
    discard(id){
      if(state.status!=='review'||state.id!==id)return null;
      proposal=undefined;state={status:'idle'};
      return state;
    },
    stop(){controller?.abort();return pending;},
  };
}
