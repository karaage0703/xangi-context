import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openMacroStore} from '../lib/macro-store.mjs';
const now=Date.parse('2026-11-12T05:00:00Z');
const usage=(day,input,model='gpt-6.1-sol',extra={})=>({day,input,output:0,model,cached:0,cacheInput:input,cacheKnown:1,requests:1,...extra});
function put(store,id,rows,extra={}){store.replace({provider:id,sessionId:id,workspace:'work',agent:'bolt',agentName:'ボルト',channel:'dev',channelName:'開発',platform:'web',title:id,...extra},'fixture',{usage:rows,activity:[]});}

test('equal JST calendar windows and filtered comparisons use recorded usage, with unknown/zero baselines kept distinct',()=>{
  const store=openMacroStore(':memory:');try{
    put(store,'a',[usage('2026-11-12',200),usage('2026-11-05',100)]);
    put(store,'b',[usage('2026-11-11',700),usage('2026-11-04',300)],{channel:'other',channelName:'別'});
    const result=store.overview({period:'7'},now);
    assert.equal(result.comparison.from,'2026-10-30');assert.equal(result.comparison.to,'2026-11-05');assert.equal(result.comparison.days,7);
    assert.equal(result.comparison.current.total,900);assert.equal(result.comparison.previous.total,400);assert.equal(result.comparison.delta.tokens,500);assert.equal(result.comparison.delta.tokensRate,1.25);
    assert.ok(Math.abs(result.comparison.current.usd-result.cost.usd)<1e-10);
    const filtered=store.overview({period:'7',channel:'dev'},now);
    assert.equal(filtered.comparison.current.total,200);assert.equal(filtered.comparison.previous.total,100);
    assert.equal(filtered.comparison.changes.channel.length,1);assert.equal(filtered.comparison.changes.agent[0].label,'ボルト');
    const today=store.overview({period:'1',model:'gpt-6.1-sol'},now).comparison;
    assert.equal(today.from,'2026-11-11');assert.equal(today.previous.total,700);assert.equal(today.current.total,200);
    const day=store.overview({period:'all',day:'2026-11-05'},now).comparison;
    assert.equal(day.from,'2026-11-04');assert.equal(day.days,1);assert.equal(day.delta.tokens,-200);
    assert.equal(store.overview({period:'all'},now).comparison.available,false);
    const none=store.overview({period:'7',channel:'missing'},now).comparison;
    assert.equal(none.current.total,null);assert.equal(none.delta.tokens,null);assert.equal(none.delta.usd,null);
  }finally{store.close();}
});

test('absent groups are not converted to zero, unpriced models suppress cost changes and local measured zero has no infinite percentage',()=>{
  const store=openMacroStore(':memory:');try{
    put(store,'unknown',[usage('2026-11-12',500,'unknown-model'),usage('2026-11-05',200,'unknown-model')]);
    put(store,'new',[usage('2026-11-12',20)],{agent:'new',agentName:'新規'});
    put(store,'old',[usage('2026-11-05',30)],{agent:'old',agentName:'旧'});
    put(store,'local',[usage('2026-11-12',0,'local'),usage('2026-11-05',0,'local')],{backend:'local-llm'});
    const d=store.overview({period:'7'},now);
    assert.equal(d.comparison.delta.usd,null);assert.equal(d.comparison.current.cost.unknownRequests,1);
    const newGroup=d.comparison.changes.agent.find(r=>r.name==='new');assert.equal(newGroup.previous.total,null);assert.equal(newGroup.delta.tokens,null);
    const oldGroup=d.comparison.changes.agent.find(r=>r.name==='old');assert.equal(oldGroup.current.total,null);assert.equal(oldGroup.delta.usd,null);
    const local=store.overview({period:'7',backend:'local-llm'},now).comparison;
    assert.equal(local.delta.tokens,0);assert.equal(local.delta.usd,0);assert.equal(local.delta.usdRate,null);assert.equal(local.delta.tokensRate,null);
  }finally{store.close();}
});

test('conversation ranking combines backends by application session and limits to selected dates; coverage has explicit global scope',()=>{
  const store=openMacroStore(':memory:');try{
    put(store,'native',[usage('2026-11-12',200),usage('2026-10-01',900000)],{sessionId:'shared',title:'同一会話'});
    put(store,'turn',[usage('2026-11-12',50,'qwen')],{sessionId:'shared',backend:'local-llm',title:'同一会話'});
    put(store,'file:shared',[],{sessionId:'shared',source:'file'});
    put(store,'file:missing',[],{sessionId:'missing',source:'file'});
    put(store,'other',[usage('2026-11-12',1000,'unpriced')]);
    const d=store.overview({period:'7'},now);
    assert.equal(d.sessionRanking.length,2);assert.equal(d.sessionRanking[0].id,'other');assert.equal(d.sessionRanking[0].cost.unknownRequests,1);
    assert.equal(d.sessionRanking[1].id,'shared');assert.equal(d.sessionRanking[1].total,250);assert.equal(d.sessionRanking[1].title,'同一会話');
    assert.equal(d.sessionRanking.reduce((n,r)=>n+r.total,0),d.totals.total);
    assert.equal(d.sessionRanking[1].cost.localInput,50);
    assert.deepEqual({...d.usageCoverage},{registered:2,withUsage:1,withoutUsage:1});
    const f=store.overview({period:'7',model:'gpt-6.1-sol'},now);
    assert.equal(f.sessionRanking.length,1);assert.equal(f.sessionRanking[0].total,200);assert.deepEqual(f.usageCoverage,d.usageCoverage);
    assert.equal(store.overview({period:'7',day:'2026-11-01'},now).sessionRanking.length,0);
  }finally{store.close();}
});

test('ranking is deterministic and capped at fifty while totals cover every matching conversation',()=>{
  const store=openMacroStore(':memory:');try{
    for(let i=0;i<65;i++)put(store,`session-${String(i).padStart(2,'0')}`,[usage('2026-11-12',i*10)]);
    const d=store.overview({period:'1'},now);
    assert.equal(d.sessionRanking.length,50);assert.equal(d.sessionRanking[0].total,640);assert.equal(d.totals.sessions,65);
    assert.equal(d.sessionRanking.at(-1).total,150);
    // End-of-month/year boundaries do not depend on the machine time zone.
    assert.equal(store.overview({period:'7'},Date.parse('2027-01-01T00:00:00Z')).comparison.from,'2026-12-19');
  }finally{store.close();}
});

test('custom dates include both JST endpoints and compare the preceding five days',()=>{
  const store=openMacroStore(':memory:');try{
    put(store,'a',[2,3,7,8].map(d=>usage('2026-11-0'+d,d)));
    const r=store.overview({period:'all',day:'2026-11-03',endDay:'2026-11-07'},now);
    assert.equal(r.totals.input,10);
    assert.equal(r.comparison.from,'2026-10-29');
    assert.equal(r.comparison.previous.total,2);
  }finally{store.close();}
});
