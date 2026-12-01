import {rateFor} from './pricing.mjs';
import {usageBreakdown,usageChartRows} from './optimization.mjs';

function textCosts(rows){
  let inputUsd=0,cachedInputUsd=0,pricedTokens=0,unknownTokens=0;
  const models=new Map();
  for(const row of rows){
    const tokens=row.estimatedTokens??0,rate=rateFor(row.model,row.backend),model=models.get(row.model)??{name:row.model,inputUsd:0,cachedInputUsd:0,tokens:0,unknownTokens:0};
    model.tokens+=tokens;
    if(rate){const normal=tokens*rate.input/1e6,cached=tokens*rate.cached/1e6;inputUsd+=normal;cachedInputUsd+=cached;pricedTokens+=tokens;model.inputUsd+=normal;model.cachedInputUsd+=cached;}
    else{unknownTokens+=tokens;model.unknownTokens+=tokens;}
    models.set(row.model,model);
  }
  return {inputUsd,cachedInputUsd,pricedTokens,unknownTokens,models:[...models.values()].sort((a,b)=>b.inputUsd-a.inputUsd)};
}

/** Skill text estimates and whole-session usage have different denominators. */
export function skillBreakdown(skills,parts,relatedRows){
  const usage=new Map(usageBreakdown(relatedRows,'skill').map(r=>[r.name,r]));
  const grouped=new Map();for(const row of parts){const rows=grouped.get(row.name)??[];rows.push(row);grouped.set(row.name,rows);}
  return skills.map(skill=>{
    const rows=grouped.get(skill.name)??[];
    const cost=kind=>{const measured=rows.filter(r=>r.kind===kind&&r.measured>0);return measured.length?textCosts(measured):null;};
    return {...skill,contextCost:cost('skill-context'),injectionCost:cost('skill'),relatedUsage:usage.get(skill.name)??null};
  });
}
export function skillChartRows(skills,metric='cost',limit=12){
  if(metric==='related-cost')return usageChartRows(skills.flatMap(r=>r.relatedUsage?[r.relatedUsage]:[]),'cost',limit,'スキル（重複あり）');
  const rows=skills.filter(r=>r.contextCost).map(r=>({name:r.name,label:r.name,total:r.contextTokens,cost:{usd:r.contextCost.inputUsd},models:r.contextCost.models.map(m=>({name:m.name,total:m.tokens,cost:{usd:m.inputUsd}}))}));
  return usageChartRows(rows,metric,limit,'スキル');
}
