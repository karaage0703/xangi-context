import {test} from 'node:test';
import assert from 'node:assert/strict';
import {channelBreakdown,channelChartRows,optimizationInsights} from '../lib/optimization.mjs';
import {openMacroStore} from '../lib/macro-store.mjs';
const row=(channel,model,input,output=0,extra={})=>({channel,channelName:channel,model,backend:'codex',day:'2026-11-08',input,output,cached:0,cacheInput:input,cacheKnown:1,requests:1,...extra});

test('token and cost rankings differ by model; known cache is discounted and partial cache coverage stays explicit',()=>{
  const channels=channelBreakdown([row('cheap','gpt-6-luna',100000),row('expensive','gpt-6-astra',2000),row('cached','gpt-6.1-sol',1000,100,{cached:900})]);
  assert.equal(channelChartRows(channels,'tokens')[0].name,'cheap');assert.equal(channelChartRows(channels,'cost')[0].name,'expensive');
  const cached=channels.find(r=>r.name==='cached');assert.equal(cached.cacheRate,.9);assert.equal(cached.cost.usd,.00129);assert.equal(cached.components.outputUsd,.001);
  assert.equal(channelBreakdown([row('partial','gpt-6.1-sol',100000,0,{cached:990,cacheInput:1000})])[0].cacheCoverage,.01);
});
test('top channel bars plus remaining preserve tokens/cost and model stacks; unknown cost differs from local zero',()=>{
  const rows=Array.from({length:20},(_,i)=>row(`channel-${i}`,'gpt-6.1-sol',(i+1)*1000));rows.push(row('unknown','unpriced',1234),row('local','qwen',9999,0,{backend:'local-llm'}));
  const channels=channelBreakdown(rows);
  for(const metric of ['tokens','cost']){
    const chart=channelChartRows(channels,metric);assert.equal(chart.length,13);assert.equal(chart.at(-1).name,'__other_channels__');
    const expected=channels.reduce((n,r)=>n+(metric==='tokens'?r.total:r.cost.usd),0);
    assert.ok(Math.abs(chart.reduce((n,r)=>n+r.amount,0)-expected)<1e-8);
    for(const r of chart)assert.ok(Math.abs(r.models.reduce((n,m)=>n+m.amount,0)-r.amount)<1e-8);
  }
  assert.equal(channels.find(r=>r.name==='unknown').effectiveUsdPerMillion,null);
  assert.equal(channels.find(r=>r.name==='local').cost.usd,0);assert.equal(channels.find(r=>r.name==='unknown').cost.unknownRequests,1);
});
test('recommendations use evidence, distinguish output/cache/model choices, and never promise savings or change settings',()=>{
  const channels=channelBreakdown([row('partial','gpt-6.1-sol',100000,0,{cached:990,cacheInput:1000}),row('output','gpt-6-astra',1000,10000),row('local','qwen',5000,0,{backend:'local-llm'})]);
  const r=optimizationInsights(channels);
  assert.equal(r.recommendations.length,2);assert.match(r.recommendations.find(r=>r.subject.startsWith('partial')).title,/入力量/);
  assert.match(r.recommendations.find(r=>r.subject.startsWith('output')).title,/出力/);
  assert.ok(r.recommendations.every(r=>r.caution.includes('削減できる予測ではない')));
});
test('channel costs reconcile with the whole selection and model/channel/day filters; read snapshots end before writes',()=>{
  const store=openMacroStore(':memory:');try{
    for(const [id,channel,model] of [['a','cheap','gpt-6-luna'],['b','expensive','gpt-6-astra']])store.replace({provider:id,sessionId:id,workspace:'w',agent:'a',platform:'web',channel,channelName:channel},'v4',{usage:[row(channel,model,1000)],activity:[]});
    const d=store.overview({period:'all'});assert.equal(d.channelBreakdown.length,2);assert.ok(Math.abs(d.channelBreakdown.reduce((n,r)=>n+r.cost.usd,0)-d.cost.usd)<1e-10);
    const filtered=store.overview({period:'all',channel:'cheap',model:'gpt-6-luna'});assert.equal(filtered.channels.length,1);assert.equal(filtered.totals.total,1000);
    assert.equal(store.overview({period:'all',day:'2026-11-07'}).channels.length,0);
    store.setStatus({phase:'ready'});assert.equal(store.status().phase,'ready');
  }finally{store.close();}
});
