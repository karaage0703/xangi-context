// Factual Standard API rates, USD per 1M tokens, checked against the linked source.
// This is a constant-rate comparison, not a reconstruction of historical invoices.
import bundledCatalog from './pricing-catalog.json' with {type:'json'};

export const pricingSource='https://developers.openai.com/api/docs/pricing';
export const claudePricingSource='https://platform.claude.com/docs/en/about-claude/pricing';

const isDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
function isSource(value,host){
  if(typeof value!=='string'||!URL.canParse(value))return false;
  const url=new URL(value);
  return url.protocol==='https:'&&(!host||url.hostname===host);
}

export function validatePricingCatalog({models,exchangeRate}){
  if(!Number.isFinite(exchangeRate?.jpyPerUsd)||exchangeRate.jpyPerUsd<=0||!isDate(exchangeRate.date)
      ||!isSource(exchangeRate.source,'www.boj.or.jp'))throw new Error('Invalid USD/JPY reference rate');
  if(!Array.isArray(models)||!models.length)throw new Error('Empty pricing catalog');
  const seen=new Set();
  for(const row of models){
    if(!row||typeof row!=='object')throw new Error('Invalid pricing entry');
    const {model,provider,input,cached,output,checkedAt,source}=row;
    if(typeof model!=='string'||!/^[\w.-]{1,120}$/.test(model)||model==='local-llm'||seen.has(model)
        ||![input,cached,output].every(n=>Number.isFinite(n)&&n>=0)||cached>input
        ||typeof provider!=='string'||!/^[a-z0-9-]+$/.test(provider)||!isDate(checkedAt)||!isSource(source)){
      throw new Error(`Invalid or duplicate pricing entry: ${model}`);
    }
    seen.add(model);
  }
}

export let prices;
export let pricingCheckedAt;
let exchangeRate,contextVariants,priceByModel;
const local=Object.freeze({model:'local-llm',input:0,cached:0,output:0});

// The managed process serves one instance. A catalog switch is synchronous so
// each overview uses a single set of prices across every breakdown.
export function setPricingCatalog(catalog=bundledCatalog){
  validatePricingCatalog(catalog);
  exchangeRate=Object.freeze({...catalog.exchangeRate});
  prices=Object.freeze(catalog.models.map(row=>Object.freeze({...row})));
  pricingCheckedAt=prices.map(row=>row.checkedAt).sort().at(-1);
  priceByModel=new Map(prices.map(row=>[row.model,row]));
  // Explicit Claude Code context-window variants; Standard covers the full window.
  contextVariants=new Map(prices.filter(p=>/^claude-opus-(?:4-7|4-8|5|5-5)$/.test(p.model)).map(p=>[`${p.model}[1m]`,p]));
}
setPricingCatalog();

export function rateFor(model,backend){return backend==='local-llm'?local:priceByModel.get(model)??contextVariants.get(model)??null;}
export function referenceCost(row,rate=rateFor(row.model,row.backend)){
  if(!rate)return null;
  // Missing cache counts are conservatively treated as uncached, never invented hits.
  const cached=Math.min(row.input,Math.max(0,row.cached??0));
  return ((row.input-cached)*rate.input+cached*rate.cached+row.output*rate.output)/1e6;
}
export function summarizeCosts(rows){
  const models=new Map(),daily=new Map();
  let usd=0,pricedRequests=0,unknownRequests=0,unknownCacheInput=0,localInput=0,localOutput=0,localReports=0;
  for(const row of rows){
    const amount=referenceCost(row),known=amount!==null;
    if(known){usd+=amount;pricedRequests+=row.requests;}else unknownRequests+=row.requests;
    if(known&&row.backend!=='local-llm')unknownCacheInput+=Math.max(0,row.input-row.cacheInput);
    if(row.backend==='local-llm'){localInput+=row.input;localOutput+=row.output;localReports+=row.requests;}
    const m=models.get(row.model)??{name:row.model,usd:0,pricedRequests:0,unknownRequests:0,localReports:0};
    if(known){m.usd+=amount;m.pricedRequests+=row.requests;}else m.unknownRequests+=row.requests;
    if(row.backend==='local-llm')m.localReports+=row.requests;models.set(row.model,m);
    const d=daily.get(row.day)??{day:row.day,usd:0,pricedRequests:0,unknownRequests:0};
    if(known){d.usd+=amount;d.pricedRequests+=row.requests;}else d.unknownRequests+=row.requests;daily.set(row.day,d);
  }
  return {currency:'USD',usd,pricedRequests,unknownRequests,unknownCacheInput,localInput,localOutput,localReports,
    source:pricingSource,sources:[{name:'OpenAI公式料金表',url:pricingSource},{name:'Anthropic公式料金表',url:claudePricingSource}],checkedAt:pricingCheckedAt,exchangeRate,rates:[...prices,local],models:[...models.values()],daily:[...daily.values()]};
}
