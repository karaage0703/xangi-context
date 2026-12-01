import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openMacroStore} from '../lib/macro-store.mjs';
const day='2026-11-08',older='2026-11-07';
const usage=(model='gpt-6.1-sol',input=1000,extra={})=>({day,model,input,output:100,cached:900,cacheInput:input,cacheKnown:1,requests:1,...extra});
const skill=(name,kind='skill-context',tokens=100,extra={})=>({day,model:'gpt-6.1-sol',kind,name,calls:2,chars:tokens*4,estimatedTokens:tokens,known:2,...extra});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

test('agent/workspace model costs, cache and long-tail bars reconcile with the selected usage',()=>{
  const store=openMacroStore(':memory:');try{
    for(let i=0;i<16;i++)store.replace({platform:'web',provider:`p${i}`,sessionId:`s${i}`,agent:`agent-${i}`,agentName:`担当${i}`,workspace:`workspace-${i}`,channel:'same',backend:i===15?'local-llm':'codex'},'v',{usage:[usage(i===14?'unpriced':i===15?'qwen':'gpt-6.1-sol',1000+i)],activity:[]});
    const data=store.overview({period:'all'});
    for(const [rows,charts] of [[data.agents,data.agentCharts],[data.workspaces,data.workspaceCharts]]){
      assert.equal(rows.length,16);close(rows.reduce((n,r)=>n+r.cost.usd,0),data.cost.usd);
      assert.equal(rows.reduce((n,r)=>n+r.total,0),data.totals.total);
      for(const metric of ['cost','tokens']){const target=metric==='cost'?data.cost.usd:data.totals.total;close(charts[metric].reduce((n,r)=>n+r.amount,0),target);for(const r of charts[metric])close(r.models.reduce((n,m)=>n+m.amount,0),r.amount);}
      assert.ok(charts.tokens.at(-1).label.includes('表示外'));
    }
    assert.equal(data.agents.find(r=>r.name==='agent-14').cost.unknownRequests,1);
    assert.equal(data.workspaces.find(r=>r.name==='workspace-15').cost.usd,0);
    const filtered=store.overview({period:'all',agent:'agent-0',workspace:'workspace-0',model:'gpt-6.1-sol'});
    assert.equal(filtered.agents.length,1);assert.equal(filtered.totals.total,1100);close(filtered.agents[0].cost.usd,.00129);
  }finally{store.close();}
});
test('skill text estimates retain model rates; related usage is deduplicated per session and overlaps between skills',()=>{
  const store=openMacroStore(':memory:');try{
    store.replace({platform:'web',provider:'native',sessionId:'shared',backend:'codex',agent:'a',workspace:'w'},'v',{usage:[usage()],activity:[skill('alpha','skill',25),skill('alpha'),skill('beta')]});
    store.replace({platform:'web',provider:'duplicate-membership',sessionId:'shared',backend:'codex',agent:'a',workspace:'w'},'v',{usage:[],activity:[skill('alpha')]});
    store.replace({platform:'web',provider:'local',sessionId:'shared',backend:'local-llm',agent:'a',workspace:'w'},'v',{usage:[usage('qwen',1000)],activity:[]});
    store.replace({platform:'web',provider:'other-day',sessionId:'old',backend:'codex',agent:'a',workspace:'w'},'v',{usage:[usage('gpt-6-astra',1000,{day:older})],activity:[skill('alpha','skill-context',200,{day:older,model:'gpt-6-astra'})]});
    const d=store.overview({period:'all',day});const alpha=d.skills.find(r=>r.name==='alpha'),beta=d.skills.find(r=>r.name==='beta');
    assert.equal(alpha.contextTokens,200);close(alpha.contextCost.inputUsd,.0004);close(alpha.contextCost.cachedInputUsd,.00002);close(alpha.injectionCost.inputUsd,.00005);
    assert.equal(alpha.sessions,1);assert.equal(alpha.relatedUsage.total,2200);close(alpha.relatedUsage.cost.usd,.00129);
    close(beta.relatedUsage.cost.usd,alpha.relatedUsage.cost.usd);
    assert.ok(d.skills.reduce((n,r)=>n+r.relatedUsage.cost.usd,0)>d.cost.usd,'Skill groups overlap; this is not cost allocation');
    assert.equal(d.skillCharts.tokens.reduce((n,r)=>n+r.amount,0),300);
    close(d.skillCharts.cost.reduce((n,r)=>n+r.amount,0),.0006);
    const scoped=store.overview({period:'all',day,skill:'alpha',backend:'codex'});assert.equal(scoped.totals.total,1100);assert.equal(scoped.skills.find(r=>r.name==='alpha').relatedUsage.total,1100);
    const old=store.overview({period:'all',day:older});assert.equal(old.skills[0].contextCost.models[0].name,'gpt-6-astra');close(old.skills[0].contextCost.inputUsd,.002);
  }finally{store.close();}
});
test('unmeasured skill text remains missing; unknown prices and measured local zero stay distinct; all skills survive the old top-20 cap',()=>{
  const store=openMacroStore(':memory:');try{
    const activity=Array.from({length:23},(_,i)=>skill(`skill-${i}`));
    activity.push(skill('missing','skill',0,{known:0}),skill('unknown','skill-context',500,{model:'unpriced'}));
    store.replace({platform:'web',provider:'a',sessionId:'a',backend:'codex',agent:'a',workspace:'w'},'v',{usage:[usage()],activity});
    store.replace({platform:'web',provider:'b',sessionId:'b',backend:'local-llm',agent:'a',workspace:'w'},'v',{usage:[usage('qwen')],activity:[skill('local','skill-context',50,{model:'qwen'})]});
    const d=store.overview({period:'all'});assert.equal(d.skills.length,26);
    const missing=d.skills.find(r=>r.name==='missing');assert.equal(missing.contextCost,null);assert.equal(missing.injectionCost,null);assert.ok(missing.relatedUsage.cost.usd>0);
    assert.equal(d.skills.find(r=>r.name==='unknown').contextCost.unknownTokens,500);
    assert.equal(d.skills.find(r=>r.name==='local').contextCost.inputUsd,0);
    assert.equal(d.skillCharts.tokens.reduce((n,r)=>n+r.amount,0),2850);
  }finally{store.close();}
});
