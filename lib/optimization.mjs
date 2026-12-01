import {rateFor,summarizeCosts} from './pricing.mjs';

const sums=rows=>rows.reduce((a,r)=>{for(const key of ['input','output','cached','cacheInput','cacheKnown','requests'])a[key]+=r[key]??0;return a;},{input:0,output:0,cached:0,cacheInput:0,cacheKnown:0,requests:0});
export function costComponents(rows){
  const result={normalInputUsd:0,cachedInputUsd:0,outputUsd:0};
  for(const r of rows){const rate=rateFor(r.model,r.backend);if(!rate)continue;const cached=Math.min(r.input,Math.max(0,r.cached??0));result.normalInputUsd+=(r.input-cached)*rate.input/1e6;result.cachedInputUsd+=cached*rate.cached/1e6;result.outputUsd+=r.output*rate.output/1e6;}
  return result;
}
function metrics(rows){
  const values=sums(rows),total=values.input+values.output;
  // Pricing conditions live once at overview.cost; don't repeat the full table per channel/model.
  const {currency,usd,pricedRequests,unknownRequests,unknownCacheInput,localInput,localOutput,localReports}=summarizeCosts(rows);
  const cost={currency,usd,pricedRequests,unknownRequests,unknownCacheInput,localInput,localOutput,localReports};
  return {...values,total,cost,components:costComponents(rows),cacheRate:values.cacheInput?values.cached/values.cacheInput:null,cacheCoverage:values.input?values.cacheInput/values.input:null,effectiveUsdPerMillion:cost.unknownRequests?null:total?cost.usd/total*1e6:0};
}
export function usageBreakdown(rows,keyField,labelField=keyField){
  const channels=new Map();
  for(const row of rows){const key=row[keyField]??'',group=channels.get(key)??{name:key,label:row[labelField]||key||'未取得',rows:[]};group.rows.push(row);channels.set(key,group);}
  return [...channels.values()].map(({rows,...channel})=>{
    const models=new Map();for(const row of rows){const key=JSON.stringify([row.model,row.backend]),group=models.get(key)??{name:row.model,backend:row.backend,rows:[]};group.rows.push(row);models.set(key,group);}
    return {...channel,...metrics(rows),models:[...models.values()].map(({rows,...model})=>({...model,...metrics(rows)})).sort((a,b)=>b.cost.usd-a.cost.usd||b.total-a.total)};
  }).sort((a,b)=>b.total-a.total);
}
export const channelBreakdown=rows=>usageBreakdown(rows,'channel','channelName');
export function usageChartRows(channels,metric='cost',limit=12,label='件',remainder='__other__'){
  const rows=channels.map(r=>({name:r.name,label:r.label,amount:metric==='tokens'?r.total:r.cost.usd,models:r.models.map(m=>({name:m.name,amount:metric==='tokens'?m.total:m.cost.usd}))})).filter(r=>r.amount>0).sort((a,b)=>b.amount-a.amount);
  const shown=rows.slice(0,limit),rest=rows.slice(limit);
  if(rest.length){const models=new Map();for(const r of rest)for(const m of r.models)models.set(m.name,(models.get(m.name)??0)+m.amount);shown.push({name:remainder,label:`表示外${rest.length}${label}（合計）`,amount:rest.reduce((n,r)=>n+r.amount,0),models:[...models].map(([name,amount])=>({name,amount}))});}
  return shown;
}
export const channelChartRows=(rows,metric='cost',limit=12)=>usageChartRows(rows,metric,limit,'チャンネル','__other_channels__');
export function optimizationInsights(channels){
  const recommendations=[],models=channels.flatMap(channel=>channel.models.map(model=>({...model,channel:channel.name,channelLabel:channel.label})));
  const priced=models.filter(r=>r.cost.usd>0).sort((a,b)=>b.cost.usd-a.cost.usd);
  for(const row of priced.slice(0,3)){
    const outputHeavy=row.components.outputUsd>=row.cost.usd*.5,highCache=row.cacheRate!==null&&row.cacheRate>=.8&&(row.cacheCoverage??0)>=.8;
    recommendations.push({id:JSON.stringify(['cost',row.channel,row.name,row.backend]),title:outputHeavy?'出力・推論の予算を用途別に見直す':highCache?'高単価モデルを使う用途を選別する':'入力量とモデル選択を同じ条件で比較する',
      subject:`${row.channelLabel} / ${row.name}`,evidence:{tokens:row.total,usd:row.cost.usd,components:row.components,unitRates:rateFor(row.name,row.backend),cacheRate:row.cacheRate,cacheCoverage:row.cacheCoverage,requests:row.requests,unknownRequests:row.cost.unknownRequests,effectiveUsdPerMillion:row.effectiveUsdPerMillion},
      action:outputHeavy?'必要な回答長・生成量を決め、短い出力で正答率が落ちないか比較する。出力には非表示の推論等が含まれる場合もある。':highCache?'大量入力でもcache割引が効いている。定型の分類・抽出・要約だけ軽量モデルで品質比較し、複雑な調査や設計は高性能モデルへ残す。':'検索結果やJSONの必要なキー・行だけを渡す。固定の指示・ツール定義を安定させ、実際のcache込みコストと品質を比較する。',
      caution:'金額は見直し対象の参考費用で、全額を削減できる予測ではない。モデル変更の品質は未検証。会話の要約や分割でcache再利用が減る可能性も比較する。',filters:{channel:row.channel,model:row.name,backend:row.backend}});
  }
  return {recommendations};
}
