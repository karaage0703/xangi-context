import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMacroParser} from "../lib/macro-events.mjs";
import {createCompositionTracker} from '../lib/composition.mjs';
import {openMacroStore} from '../lib/macro-store.mjs';
import {safeTitle} from '../lib/macro-metadata.mjs';
test('usage titles cannot copy runtime prompt envelopes into the dashboard',()=>{
  assert.equal(safeTitle('[runtime] private prompt envelope'),'');
  assert.equal(safeTitle('<system-context>private</system-context>'),'');
  assert.equal(safeTitle('[system-context] private'),'');
  assert.equal(safeTitle('runtime設定の見直し'),'runtime設定の見直し');
});
test('composition accumulates observed context sizes across requests, replaces pins and resets on compaction',()=>{
  const p=createCompositionTracker();
  p.push({type:'session_meta',payload:{base_instructions:'A'.repeat(40)}});
  p.push({type:'turn_context',payload:{developer_instructions:'B'.repeat(20)}});
  p.push({type:'response_item',payload:{type:'message',role:'system',content:[{text:'B'.repeat(20)}]}}); // pinned replay is not extra
  p.push({type:'response_item',payload:{type:'function_call_output',output:'T'.repeat(80)}});
  p.checkpoint('2026-11-08','model');
  p.push({type:'turn_context',payload:{developer_instructions:'C'.repeat(4)}});
  p.checkpoint('2026-11-08','model');
  p.push({type:'compacted',payload:{replacement_history:[{type:'message',role:'user',content:[{text:'U'.repeat(8)}]}]}});
  p.checkpoint('2026-11-08','model');
  const rows=p.finish(),get=category=>rows.find(r=>r.category===category);
  assert.equal(get('instructions').chars,60+44+44);assert.equal(get('tool_results').chars,160);assert.equal(get('user').chars,8);
  assert.equal(get('instructions').samples,3);assert.equal(get('definitions').tokens,0);
  assert.equal(JSON.stringify(rows).includes('BBBB'),false);
  p.push({type:'turn_context',payload:{developer_instructions:''}});p.checkpoint('2026-11-09','model');
  assert.equal(p.finish().find(r=>r.day==='2026-11-09'&&r.category==='instructions').chars,40);
});
test('composition filters and model details use matching sessions',()=>{
  const store=openMacroStore(':memory:');
  try{
    const entry={provider:'file:session',sessionId:'session',workspace:'workbench',agent:'bolt',agentName:'ボルト',platform:'web',source:'file',title:'PR確認',backend:'codex'};
    store.replace({...entry,provider:'native',source:'codex'},'native',{usage:[{day:'2026-11-08',model:'gpt-6-sol',input:1000,output:100,cached:0,cacheInput:1000,cacheKnown:1,requests:1}],activity:[],composition:[{day:'2026-11-08',model:'gpt-6-sol',category:'instructions',chars:400,tokens:100,samples:1}]});
    store.replaceTranscript(entry,'file',{usage:[],activity:[]});
    const d=store.overview({period:'all',model:'gpt-6-sol'});
    assert.equal(d.totals.total,1100);assert.equal(d.modelSessions[0].title,'PR確認');assert.equal(d.modelSessions[0].id,'session');
    assert.equal(d.composition.categories.find(r=>r.category==='instructions').tokens,100);
    store.forget('native');assert.equal(store.overview({period:'all'}).composition.samples,0);
  }finally{store.close();}
});
test('initial context freezes before output and groups first reports by agent and capacity',()=>{
  const store=openMacroStore(':memory:');
  try{
    for(const [provider,agent,input,capacity] of [['a','bolt',100,800],['b','bolt',200,800],['c','bolt',300,0],['d','other',400,800]]){
      const parser=createMacroParser(provider);
      const push=(type,payload)=>parser.push({type,payload,timestamp:'2026-11-08T00:00:00Z'});
      push('session_meta',{id:provider,base_instructions:'12345678'});
      push('turn_context',{model:'test',user_instructions:'abcd'});
      push('response_item',{type:'message',role:'user',content:'test'});
      push('response_item',{type:'message',role:'assistant',content:'response'});
      push('response_item',{type:'message',role:'user',content:'later'});
      for(const n of [input,900])push('event_msg',{type:'token_count',info:{model_context_window:capacity,last_token_usage:{input_tokens:n,output_tokens:5}}});
      store.replace({provider,sessionId:provider,workspace:'test',agent,platform:'web'},'sig',parser.finish());
    }
    const rows=store.overview({period:'all',agent:'bolt'}).initial;
    assert.equal(rows.length,2);
    assert.equal(rows[0].capacity,null);
    assert.equal(rows[1].samples,2);
    assert.equal(rows[1].input,150);
    assert.equal(rows[1].base,2);
    assert.equal(rows[1].classified,2);
    assert.equal(rows[1].instructions,1);
    assert.equal(rows[1].xangi,0);
    assert.equal(rows[1].skills,0);
    assert.equal(rows[1].agents,0);
    assert.equal(rows[1].user,1);
    store.forget('a');
    assert.equal(store.overview({period:'all',agent:'bolt'}).initial[1].input,200);
  }finally{store.close();}
});

test('tool calls alone cannot establish the size of initial definitions',()=>{
  const tracker=createCompositionTracker();
  tracker.push({type:'response_item',payload:{type:'function_call',name:'example',arguments:'{}'}});
  assert.equal(tracker.initialTokens().definitions,0);
  tracker.push({type:'session_meta',payload:{dynamic_tools:[]}});
  assert.equal(tracker.initialTokens().definitions,0);
  const dynamic_tools=[{name:'example'}];
  tracker.push({type:'session_meta',payload:{dynamic_tools}});
  assert.equal(tracker.initialTokens().definitions,Math.ceil(Buffer.byteLength(JSON.stringify(dynamic_tools))/4));
});

test('initial breakdown excludes old combined rows until reindexed',()=>{
  const store=openMacroStore(':memory:');
  try{
    const save=(provider,values)=>store.replace({provider,sessionId:provider,workspace:'test',agent:'test',platform:'web'},'sig',{
      initial:{day:'2026-11-08',model:'test',capacity:800,definitions:0,user:1,instructions:4,xangi:2,...values},
      usage:[],activity:[],composition:[],
    });
    save('legacy',{input:100,base:10,skills:70,agents:0});
    save('current',{input:200,base:20,agents:30,skills:50,toolsGuide:4,conversation:2,definitions:12});
    const row=()=>store.overview({day:'2026-11-08'}).initial[0];
    assert.equal(row().input,150);
    assert.equal(row().classified,1);
    assert.equal(row().base,20);
    assert.equal(row().skills,50);
    assert.equal(row().agents,30);
    assert.equal(row().definitions,12);
    save('legacy',{input:100,base:10,agents:0,skills:70,toolsGuide:2,conversation:0});
    assert.equal(row().classified,2);
    assert.equal(row().agents,15);
    assert.equal(row().skills,60);
    assert.equal(row().toolsGuide,3);
    assert.equal(row().conversation,1);
    assert.equal(row().definitionSamples,1);
    assert.equal(row().measuredDefinitions,12);
    assert.equal(row().definitions,null);
  }finally{store.close();}
});
