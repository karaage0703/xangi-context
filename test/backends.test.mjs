import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTranscriptParser} from '../lib/transcript-events.mjs';
import {sessionLabels} from '../lib/macro-metadata.mjs';
import {openMacroStore} from '../lib/macro-store.mjs';
import {rateFor} from '../lib/pricing.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {providerId,record} from './analysis-fixtures.mjs';
const event=(id,backend,model,input=100,output=10)=>({id,role:'assistant',createdAt:'2026-11-07T16:00:00Z',modelExecution:{backend,effectiveModel:model},content:{usage:{inputTokens:input,outputTokens:output,cachedInputTokens:20},model}});
test('all backend IDs use dated common usage, including extensions and historical backend switches',()=>{
  const p=createTranscriptParser();
  const backends=['codex','claude-code','local-llm','openrouter','cursor','grok','antigravity','github-copilot','opencode','custom-extension'];
  for(const b of backends)p.push(JSON.stringify(event(b,b,`model-${b}`)));
  const r=p.finish();assert.equal(r.usage.length,backends.length);assert.equal(r.usage.every(r=>r.day==='2026-11-08'),true);
  assert.equal(r.usage.find(r=>r.backend==='openrouter').input,100);
});
test('native Codex usage and common turn totals are alternatives, not additive',()=>{
  const p=createTranscriptParser({excludeCodex:true});p.push(JSON.stringify(event('a','codex','gpt-6.1-sol')));p.push(JSON.stringify(event('b','local-llm','qwen')));
  assert.deepEqual(p.finish().usage.map(r=>r.backend),['local-llm']);
});
test('web annotation and nested runner usage are one turn, preserving zero and partial fields',()=>{
  const p=createTranscriptParser(),e=event('a','local-llm','qwen');e.usage={input_tokens:100,output_tokens:10,cached_input_tokens:20};
  p.push(JSON.stringify(e));p.push(JSON.stringify(e));const [r]=p.finish().usage;assert.equal(r.input,100);assert.equal(r.cached,20);assert.equal(r.requests,1);
});
test('verified Claude context variants use published standard rates; unrecognized tags stay unknown',()=>{
  assert.equal(rateFor('claude-opus-4-7[1m]','claude-code').input,5);
  assert.equal(rateFor('claude-opus-5-5','claude-code').cached,.2);
  assert.equal(rateFor('claude-haiku-4-5-20251001','claude-code').output,5);
  assert.equal(rateFor('claude-opus-4-7[unknown]','claude-code'),null);
});
test('execution backend is required; response shape and current registration cannot fill it in',()=>{
  const p=createTranscriptParser(),missing=event('missing','local-llm','qwen');delete missing.modelExecution;
  p.push(JSON.stringify(missing));
  p.push(JSON.stringify({id:'shape',role:'assistant',createdAt:'2026-11-08',content:{type:'result',modelUsage:{opus:{inputTokens:1,outputTokens:1,cacheReadInputTokens:1,cacheCreationInputTokens:1}}}}));
  p.push(JSON.stringify({...event('zero','grok','ignored'),modelExecution:{backend:'grok'},content:{usage:{inputTokens:0,outputTokens:0}}}));
  const r=p.finish();assert.equal(r.usage.length,1);assert.equal(r.usage[0].model,'不明');assert.equal(r.usage[0].input,0);assert.equal(r.unmeasured,2);
});
test('Claude native usage adds read/write cache once and honors per-model helper attribution',()=>{
  const p=createTranscriptParser();
  p.push(JSON.stringify({id:'a',role:'assistant',createdAt:'2026-11-08',modelExecution:{backend:'claude-code'},content:{usage:{input_tokens:10,output_tokens:4,cache_read_input_tokens:30,cache_creation_input_tokens:20}}}));
  p.push(JSON.stringify({id:'b',role:'assistant',createdAt:'2026-11-08',modelExecution:{backend:'claude-code'},content:{usage:{input_tokens:99999,output_tokens:99999},modelUsage:{opus:{inputTokens:10,outputTokens:5,cacheReadInputTokens:20,cacheCreationInputTokens:30},haiku:{inputTokens:1,outputTokens:2,cacheReadInputTokens:3,cacheCreationInputTokens:4}}}}));
  const r=p.finish();assert.deepEqual(r.usage.map(r=>[r.model,r.input,r.output,r.cached]),[['不明',60,4,30],['opus',60,5,20],['haiku',8,2,3]]);
});
test('names use the catalog/snapshot; channel binding groups threads; Web Mail and automation remain separate',()=>{
  const names=new Map([['uuid','メール担当']]),channels=new Map([['discord:parent','Discord / #dev']]);
  const s={selectedAgentId:'uuid',selectedAgentConfig:{name:'古い名前'},platform:'discord',contextKey:'thread',agentBindingKey:'parent'};
  assert.deepEqual(sessionLabels(s,names,channels),{agent:'uuid',agentName:'メール担当',channel:'discord:parent',channelName:'Discord / #dev'});
  assert.equal(sessionLabels({...s,selectedAgentId:'deleted',selectedAgentConfig:{name:'保存された名前'}},names,channels).agentName,'保存された名前');
  assert.equal(sessionLabels({platform:'web',title:'Mail: qwen',executionOrigin:'automation'},names,channels).channel,'web:mail');
  assert.equal(sessionLabels({platform:'web',executionOrigin:'automation'},names,channels).channel,'web:automation');
});
test('transcript replacement is atomic/idempotent across backend switches; channel and agent filters use stable keys',()=>{
  const store=openMacroStore(':memory:');try{
    const entry={provider:'file:s',source:'file',sessionId:'s',workspace:'w',agent:'uuid',agentName:'メール担当',channel:'web:mail',channelName:'Web / メール',platform:'web',backend:'local-llm'};
    const p=createTranscriptParser();p.push(JSON.stringify(event('a','local-llm','qwen')));p.push(JSON.stringify(event('b','openrouter','qwen')));
    store.replaceTranscript(entry,'one',p.finish());store.replaceTranscript(entry,'two',p.finish());
    const d=store.overview({period:'all',channel:'web:mail',agent:'uuid'});assert.equal(d.totals.total,220);assert.equal(d.totals.sessions,1);assert.equal(d.cost.localReports,1);assert.equal(d.cost.unknownRequests,1);assert.equal(d.agents[0].label,'メール担当');
    assert.equal(store.overview({period:'all',backend:'openrouter'}).totals.total,110);
    assert.equal(store.overview({period:'all',channel:'web:automation'}).totals.total,0);
    store.touch({...entry,agentName:'新しい名称'},'two');assert.equal(store.overview({period:'all'}).agents[0].label,'新しい名称');
    store.replace({provider:'native',sessionId:'s',workspace:'w',agent:'uuid',agentName:'新しい名称',platform:'web',backend:'codex',channel:'web:mail',channelName:'Web / メール'},'native',{usage:[],activity:[{day:'2026-11-08',model:'gpt-6.1-sol',kind:'skill',name:'example',calls:1,chars:1,estimatedTokens:1,known:1}]});
    assert.equal(store.overview({period:'all',skill:'example'}).totals.total,220,'activity filters match the session across backend source rows');
    store.rememberNames('agents',new Map([['id','known name']]));assert.equal(store.rememberNames('agents',new Map()).get('id'),'known name');
  }finally{store.close();}
});
test('worker uses current central records, prefers native Codex and never double counts on rescan',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-all-')),registryPath=join(dir,'sessions.json'),dbPath=join(dir,'macro.sqlite'),codexHome=join(dir,'codex');
  const folder=join(codexHome,'sessions','2026','11','08');mkdirSync(folder,{recursive:true});mkdirSync(join(dir,'logs','sessions'),{recursive:true});
  const session={createdAt:'2026-11-08T00:00:00Z',updatedAt:'2026-11-08T01:00:00Z',workspacePath:dir,platform:'web'};
  writeFileSync(registryPath,JSON.stringify({sessions:{s:{...session,agent:{backend:'codex',providerSessionId:providerId}},local:{...session,agent:{backend:'local-llm'},selectedAgentId:'uuid'},custom:{...session,agent:{backend:'custom'}},secret_test:{...session,secret:true,agent:{backend:'local-llm'}}}}));
  writeFileSync(join(dir,'project-catalog.json'),JSON.stringify({agents:[{id:'uuid',name:'Qwen担当',prompt:'PRIVATE PROMPT NEVER STORED'}]}));
  writeFileSync(join(folder,`rollout-test-${providerId}.jsonl`),[record('session_meta',{id:providerId}),record('turn_context',{model:'gpt-6.1-sol'}),{type:'event_msg',timestamp:'2026-11-08',payload:{type:'token_count',info:{last_token_usage:{input_tokens:100,output_tokens:10}}}}].map(JSON.stringify).join('\n'));
  writeFileSync(join(dir,'logs','sessions','s.jsonl'),JSON.stringify(event('c','codex','gpt-6.1-sol',999,999)));
  const localFile=join(dir,'logs','sessions','local.jsonl'),localData=[event('local','local-llm','qwen',500,50),event('or','openrouter','other',300,30)].map(JSON.stringify).join('\n');
  writeFileSync(join(dir,'logs','sessions','custom.jsonl'),JSON.stringify({id:'u',role:'assistant',createdAt:'2026-11-08',content:{result:'usage absent'}}));
  const store=openMacroStore(dbPath);
  try{
    writeFileSync(localFile,localData);
    for(let i=0;i<2;i++){
      const worker=new Worker(new URL('../lib/macro-worker.mjs',import.meta.url),{workerData:{dbPath,registryPath,codexHome,workspace:dir}});assert.equal((await once(worker,'exit'))[0],0);
      const data=store.overview({period:'all'});assert.equal(data.totals.total,990);assert.equal(data.totals.sessions,2);assert.equal(data.cost.localReports,1);
      assert.equal(data.backends.find(b=>b.name==='custom').input,null);
      assert.equal(data.agents.find(a=>a.name==='uuid').label,'Qwen担当');assert.equal(JSON.stringify(data).includes('PRIVATE PROMPT'),false);
    }
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
