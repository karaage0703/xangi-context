import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {createAnalysisSource} from '../lib/analysis-source.mjs';
import {createMacroService} from '../lib/macro-service.mjs';
import {createMacroParser,dayOf} from '../lib/macro-events.mjs';
import {openMacroStore} from '../lib/macro-store.mjs';
import {providerId,record} from './analysis-fixtures.mjs';

const token=(last,total,time)=>({type:'event_msg',timestamp:time,payload:{type:'token_count',info:{last_token_usage:last,total_token_usage:total}}});
const usage=(input,output,cached=0)=>({input_tokens:input,output_tokens:output,cached_input_tokens:cached});
test('daily usage uses event dates in JST, models at each request, cumulative deltas and no cache double count',()=>{
  const p=createMacroParser(providerId);p.push(record('session_meta',{id:providerId}));p.push(record('turn_context',{model:'alpha'}));
  p.push(token(usage(100,10,50),usage(100,10,50),'2026-11-07T14:00:00Z'));
  p.push(token(usage(100,10,50),usage(100,10,50),'2026-11-07T14:00:01Z')); // repeated notification
  p.push(record('turn_context',{model:'beta'}));
  p.push(token(usage(200,20,80),usage(300,30,130),'2026-11-07T16:00:00Z'));
  const r=p.finish();assert.equal(r.usage.length,2);assert.equal(r.usageEvents,2);
  assert.deepEqual(r.usage.map(x=>[x.day,x.model,x.input,x.output,x.cached]),[['2026-11-07','alpha',100,10,50],['2026-11-08','beta',200,20,80]]);
  assert.equal(dayOf(null),null);
});
test('a resumed cumulative baseline is not assigned to the first day and resets are not negative',()=>{
  const p=createMacroParser(providerId);p.push(record('session_meta',{id:providerId}));
  p.push(token(usage(100,10),usage(10100,1010),'2026-11-08T00:00:00Z'));
  p.push(token(usage(50,5),usage(50,5),'2026-11-08T01:00:00Z'));
  assert.equal(p.finish().usage[0].input,150);assert.equal(p.finish().usage[0].output,15);
});
test('skill catalogs and patch mentions are not loads; named reads track observable injection and replay resets on compaction',()=>{
  const p=createMacroParser(providerId);p.push(record('session_meta',{id:providerId}));
  p.push(record('response_item',{type:'message',role:'user',content:[{type:'input_text',text:'<skills_instructions>Available skills: /skills/catalog/SKILL.md</skills_instructions>'}]}));
  p.push(record('response_item',{type:'custom_tool_call',name:'apply_patch',call_id:'patch',input:'Update docs with /skills/catalog/SKILL.md'}));
  p.push(record('response_item',{type:'custom_tool_call_output',call_id:'patch',output:'done'}));
  p.push(record('response_item',{type:'function_call',name:'exec_command',call_id:'read',arguments:JSON.stringify({cmd:'cat /workspace/skills/example/SKILL.md'})}));
  p.push(record('response_item',{type:'function_call_output',call_id:'read',output:'A'.repeat(400)}));
  p.push(token(usage(1000,100),usage(1000,100),'2026-11-08T00:00:00Z'));
  p.push(token(usage(1200,100),usage(2200,200),'2026-11-08T01:00:00Z'));
  p.push(record('compacted',{message:'summary'}));
  p.push(token(usage(100,10),usage(2300,210),'2026-11-08T02:00:00Z'));
  const a=p.finish().activity;
  assert.equal(a.some(x=>x.kind==='skill'&&x.name==='catalog'),false);
  const load=a.find(x=>x.kind==='skill');assert.equal(load.name,'example');assert.equal(load.calls,1);assert.equal(load.chars,400);
  const replay=a.find(x=>x.kind==='skill-context');assert.equal(replay.calls,2);assert.equal(replay.estimatedTokens,200);
});
test('model overview keeps unpriced models beyond the first fifty rows',()=>{
  const store=openMacroStore(':memory:');
  try{
    const entry={provider:'p1',sessionId:'s1',workspace:'project',agent:'a',platform:'web'};
    const usage=Array.from({length:51},(_,i)=>({
      day:'2026-11-08',model:`new-model-${i}`,input:51-i,output:1,cached:0,cacheInput:0,cacheKnown:0,requests:1,
    }));
    store.replace(entry,'one',{usage,activity:[]});
    const data=store.overview({period:'7'},Date.parse('2026-11-08T01:00:00Z'));
    assert.equal(data.models.length,51);
    assert.equal(data.models.at(-1).name,'new-model-50');
    assert.equal(data.models.at(-1).input+data.models.at(-1).output,2);
    assert.equal(data.cost.models.find(r=>r.name==='new-model-50').unknownRequests,1);
  }finally{store.close();}
});
test('macro store is idempotent, separates models and workspaces, filters by activity and retains unknown skill size',()=>{
  const store=openMacroStore(':memory:');
  try{
    const entry={provider:'p1',sessionId:'s1',workspace:'project-a',agent:'sample-assistant',platform:'web'};
    const result={usage:[{day:'2026-11-08',model:'alpha',input:1000,output:100,cached:500,cacheInput:1000,cacheKnown:1,requests:1}],activity:[{day:'2026-11-08',model:'alpha',kind:'skill',name:'example',calls:1,chars:0,estimatedTokens:0,known:0}]};
    store.replace(entry,'one',result);store.replace(entry,'two',result);
    const data=store.overview({period:'7'},Date.parse('2026-11-08T01:00:00Z'));
    assert.equal(data.totals.total,1100);assert.equal(data.totals.cacheRate,.5);assert.equal(data.totals.requests,1);
    assert.equal(data.skills[0].measuredLoads,0);assert.equal(data.skills[0].loads,1);
    assert.deepEqual(store.overview({period:'7',skill:'example'},Date.parse('2026-11-08T01:00:00Z')).sessionIds,['s1']);
    assert.equal(store.overview({period:'7',model:'beta'},Date.parse('2026-11-08T01:00:00Z')).totals.total,0);
    store.forget('p1');assert.equal(store.overview({period:'all'}).totals.total,0);
  }finally{store.close();}
});
test('background worker deduplicates provider mappings, ignores secret sessions and re-indexing does not double totals',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-macro-'));
  const registryPath=join(dir,'sessions.json'),codexHome=join(dir,'codex'),folder=join(codexHome,'sessions','2026','11','08'),dbPath=join(dir,'macro.sqlite');mkdirSync(folder,{recursive:true});
  const entry={createdAt:'2026-11-08T00:00:00Z',updatedAt:'2026-11-08T01:00:00Z',agent:{backend:'codex',providerSessionId:providerId},workspacePath:'/project-a'};
  writeFileSync(registryPath,JSON.stringify({sessions:{s1:entry,s2:{...entry,updatedAt:'2026-11-08T02:00:00Z'},secret_session:{...entry,agent:{backend:'codex',providerSessionId:'00000000-0000-7000-8000-000000000002'},secret:true},other:{agent:{backend:'other'}}}}));
  writeFileSync(join(folder,`rollout-test-${providerId}.jsonl`),[record('session_meta',{id:providerId}),record('turn_context',{model:'alpha'}),token(usage(100,10),usage(100,10),'2026-11-08T01:00:00Z')].map(JSON.stringify).join('\n'));
  const store=openMacroStore(dbPath);
  try{
    for(let i=0;i<2;i++){
      const worker=new Worker(new URL('../lib/macro-worker.mjs',import.meta.url),{workerData:{dbPath,registryPath,codexHome,workspace:dir}});const [exit]=await once(worker,'exit');assert.equal(exit,0);
      const data=store.overview({period:'all'});assert.equal(data.totals.total,110);assert.equal(data.status.total,4);assert.equal(data.status.duplicateMappings,1);assert.equal(data.status.unsupported,0);assert.deepEqual(data.sessionIds,['s2']);
    }
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});

test('today combines dedicated Discord and Slack usage across registries and resolves private channel names',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-connection-macro-'));
  const connectionId='00000000-0000-4000-8000-000000000001';
  const slackConnectionId='00000000-0000-4000-8000-000000000002';
  const connectionDir=join(dir,'agent-connections',connectionId);
  const registryPath=join(dir,'sessions.json'),codexHome=join(dir,'codex'),dbPath=join(dir,'macro.sqlite');
  const sessionId='shared-id',channelId='discord-channel',slackChannelId='slack-channel';
  const childId=`connection:${connectionId}:${sessionId}`;
  const parent={platform:'discord',agentBindingKey:channelId,agent:{backend:'local-llm'}};
  const child={platform:'discord',selectedAgentId:'discord-agent',agentBindingKey:channelId,contextKey:'thread-id',agent:{backend:'codex',providerSessionId:providerId},createdAt:'2026-11-08T00:00:00Z'};
  const slack={platform:'slack',selectedAgentId:'slack-agent',contextKey:`${slackChannelId}:123.4`,agent:{backend:'claude-code'}};
  const secret={...child,agent:{backend:'codex',providerSessionId:'00000000-0000-7000-8000-000000000002'}};
  const event=(id,backend,input)=>JSON.stringify({id,role:'assistant',createdAt:'2026-11-08T01:00:00Z',modelExecution:{backend,effectiveModel:'alpha'},usage:{input_tokens:input,output_tokens:10}});
  const requests=[];
  const host=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const scope=[url.searchParams.get('platform'),url.searchParams.get('agentId')];
    requests.push(scope.join(':'));
    const channels={
      'discord:discord-agent':[{id:channelId,name:'#専用開発'}],
      'slack:slack-agent':[{id:slackChannelId,name:'#専用運用'}],
    }[scope.join(':')]??[];
    res.end(JSON.stringify({channels}));
  }).listen(0,'127.0.0.1');
  const store=openMacroStore(dbPath);
  try{
    await once(host,'listening');
    const baseUrl=`http://127.0.0.1:${host.address().port}`;
    for(const [root,sessions,transcripts] of [
      [dir,{[sessionId]:parent},{[sessionId]:event('a','local-llm',30)}],
      [connectionDir,{[sessionId]:child,secret_test:secret},{[sessionId]:event('b','codex',90),secret_test:event('c','codex',1000)}],
      [join(dir,'agent-connections',slackConnectionId),{[sessionId]:slack},{[sessionId]:event('d','claude-code',40)}],
    ]){
      const logs=join(root,'logs','sessions');mkdirSync(logs,{recursive:true});
      writeFileSync(join(root,'sessions.json'),JSON.stringify({sessions}));
      for(const [id,json] of Object.entries(transcripts))writeFileSync(join(logs,`${id}.jsonl`),json);
    }
    async function checkAggregate(){
      const worker=new Worker(new URL('../lib/macro-worker.mjs',import.meta.url),{workerData:{dbPath,registryPath,codexHome,workspace:dir,baseUrl}});
      const [exit]=await once(worker,'exit');assert.equal(exit,0);
      const now=Date.parse('2026-11-08T01:00:00Z'),all=store.overview({period:'1'},now);
      assert.equal(all.status.phase,'ready');
      assert.equal(all.status.connectionRegistries,2);
      assert.equal(all.totals.total,190);
      assert.deepEqual(all.channels.map(r=>[r.label,r.total]),[['Discord / #専用開発',140],['Slack / #専用運用',50]]);
      const filtered=store.overview({period:'1',channel:`discord:${channelId}`},now);
      assert.equal(filtered.totals.total,140);
      assert.deepEqual(filtered.sessionIds.sort(),[childId,sessionId]);
    }
    await checkAggregate();
    const folder=join(codexHome,'sessions','2026','11','08');mkdirSync(folder,{recursive:true});
    writeFileSync(join(folder,`rollout-test-${providerId}.jsonl`),[
      record('session_meta',{id:providerId}),record('turn_context',{model:'alpha'}),
      token(usage(90,10),usage(90,10),'2026-11-08T01:00:00Z'),
    ].map(JSON.stringify).join('\n'));
    await checkAggregate();
    await checkAggregate();
    assert.equal(requests.filter(scope=>scope==='discord:discord-agent').length,3);
    assert.equal(requests.filter(scope=>scope==='slack:slack-agent').length,3);
    const analyze=createAnalysisSource({registryPath,codexHome});
    assert.equal((await analyze(childId)).available,true);
    assert.equal((await analyze(`connection:${connectionId}:secret_test`)).available,false);
  }finally{host.close();store.close();rmSync(dir,{recursive:true,force:true});}
});

test('the running macro service discovers a newly created connection without a restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-connection-auto-'));
  const registryPath=join(dir,'sessions.json');
  writeFileSync(registryPath,JSON.stringify({sessions:{}}));
  const service=createMacroService({workspace:dir,dataDir:dir,registryPath,codexHome:join(dir,'codex'),intervalMs:50});
  async function waitForAggregate(connectionRegistries){
    const deadline=Date.now()+8000;
    while(Date.now()<deadline){
      const data=service.overview({period:'all'});
      if(data.status.phase==='ready'&&data.status.connectionRegistries===connectionRegistries)return data;
      await delay(10);
    }
    assert.fail(`Timed out waiting for ${connectionRegistries} connection registries`);
  }
  try{
    service.start();
    assert.equal((await waitForAggregate(0)).totals.total,0);
    const connectionDir=join(dir,'agent-connections','00000000-0000-4000-8000-000000000001');
    const logs=join(connectionDir,'logs','sessions');mkdirSync(logs,{recursive:true});
    writeFileSync(join(logs,'new-session.jsonl'),JSON.stringify({
      id:'turn',role:'assistant',createdAt:new Date().toISOString(),
      modelExecution:{backend:'local-llm',effectiveModel:'alpha'},usage:{input_tokens:90,output_tokens:10},
    }));
    writeFileSync(join(connectionDir,'sessions.json'),JSON.stringify({sessions:{
      'new-session':{platform:'discord',agentBindingKey:'new-channel',agent:{backend:'local-llm'}},
    }}));
    const data=await waitForAggregate(1);
    assert.equal(data.totals.total,100);
    assert.equal(data.channels[0].name,'discord:new-channel');
  }finally{await service.stop();rmSync(dir,{recursive:true,force:true});}
});
