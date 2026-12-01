import {summarizeCosts} from './pricing.mjs';
import {usageBreakdown} from './optimization.mjs';

const dayMs=86400000;
export function previousRange(from,to){
  const start=Date.parse(`${from}T00:00:00Z`),end=Date.parse(`${to}T00:00:00Z`);
  const days=Math.round((end-start)/dayMs)+1;
  return {from:new Date(start-days*dayMs).toISOString().slice(0,10),to:new Date(start-dayMs).toISOString().slice(0,10),days};
}
function summary(rows){
  const requests=rows.reduce((n,r)=>n+r.requests,0),cost=summarizeCosts(rows);
  return {requests,total:requests?rows.reduce((n,r)=>n+r.input+r.output,0):null,cost,usd:requests&&!cost.unknownRequests?cost.usd:null};
}
function difference(current,previous){
  const delta=(a,b)=>a===null||b===null?null:a-b;
  const percent=(a,b)=>a===null||b===null||b===0?null:(a-b)/b;
  return {tokens:delta(current.total,previous.total),tokensRate:percent(current.total,previous.total),usd:delta(current.usd,previous.usd),usdRate:percent(current.usd,previous.usd)};
}
export function compareUsage(currentRows,previousRows,range){
  const current=summary(currentRows),previous=summary(previousRows),changes={};
  for(const [key,field,label] of [['model','model','model'],['agent','agent','agentName'],['channel','channel','channelName']]){
    const a=new Map(usageBreakdown(currentRows,field,label).map(r=>[r.name,r]));
    const b=new Map(usageBreakdown(previousRows,field,label).map(r=>[r.name,r]));
    changes[key]=[...new Set([...a.keys(),...b.keys()])].map(name=>{
      const now=a.get(name),before=b.get(name);
      const left={requests:now?.requests??0,total:now?.total??null,cost:now?.cost??null,usd:now&&!now.cost.unknownRequests?now.cost.usd:null};
      const right={requests:before?.requests??0,total:before?.total??null,cost:before?.cost??null,usd:before&&!before.cost.unknownRequests?before.cost.usd:null};
      return {name,label:now?.label||before?.label||'未取得',current:left,previous:right,delta:difference(left,right)};
    });
  }
  return {available:true,...range,current,previous,delta:difference(current,previous),changes};
}

export function rankSessions(rows,metadata){
  const info=new Map(metadata.map(r=>[r.id,r]));
  return usageBreakdown(rows,'id','id').map(r=>({...info.get(r.name),id:r.name,input:r.input,output:r.output,total:r.total,requests:r.requests,cost:r.cost}))
    .sort((a,b)=>b.total-a.total||a.id.localeCompare(b.id));
}
