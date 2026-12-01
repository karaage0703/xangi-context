import {test} from 'node:test';
import assert from 'node:assert/strict';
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
    const entry={provider:'file:session',sessionId:'session',workspace:'project-alpha',agent:'sample-assistant',agentName:'サンプル担当',platform:'web',source:'file',title:'PR確認',backend:'codex'};
    store.replace({...entry,provider:'native',source:'codex'},'native',{usage:[{day:'2026-11-08',model:'gpt-6-sol',input:1000,output:100,cached:0,cacheInput:1000,cacheKnown:1,requests:1}],activity:[],composition:[{day:'2026-11-08',model:'gpt-6-sol',category:'instructions',chars:400,tokens:100,samples:1}]});
    store.replaceTranscript(entry,'file',{usage:[],activity:[]});
    const d=store.overview({period:'all',model:'gpt-6-sol'});
    assert.equal(d.totals.total,1100);assert.equal(d.modelSessions[0].title,'PR確認');assert.equal(d.modelSessions[0].id,'session');
    assert.equal(d.composition.categories.find(r=>r.category==='instructions').tokens,100);
    store.forget('native');assert.equal(store.overview({period:'all'}).composition.samples,0);
  }finally{store.close();}
});
