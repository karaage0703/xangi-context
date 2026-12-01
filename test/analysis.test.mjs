import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseRollout,analyzeRollout} from '../lib/analysis.mjs';
import {createAnalysisSource} from '../lib/analysis-source.mjs';
import {rolloutFixture,providerId,record,message} from './analysis-fixtures.mjs';

test('ranks actual tool outputs, links reduction advice to evidence and filters the complete selected history',()=>{
  const parsed=parseRollout(rolloutFixture(),{providerSessionId:providerId,cwd:'/workspace'});
  const result=analyzeRollout(parsed);
  assert.equal(result.items[0].category,'tool_results');
  assert.match(result.items[0].label,/exec_command \/ npm run build/);
  assert.equal(result.tools[0].name,'exec_command');assert.equal(result.tools[0].calls,2);
  assert.ok(result.recommendations.some(r=>r.key==='duplicates'&&r.chars>0));
  assert.ok(result.recommendations.some(r=>r.key==='tool_results'&&r.itemIds.includes(result.items[0].id)));
  const evidence=analyzeRollout(parsed,{itemId:result.items[0].id});assert.match(evidence.text,/Build log/);
  const filtered=analyzeRollout(parsed,{category:'user',query:'dashboard'});assert.equal(filtered.matchedItems,1);
  assert.equal(analyzeRollout(parsed,{step:result.steps[0].id}).tools[0].calls,1);
  assert.equal(result.categories.reduce((sum,c)=>sum+c.chars,0),result.totalChars);
  assert.equal(result.steps.at(-1).usage.inputTokens,22000);
  assert.ok(result.unknown.includes('ツール定義の全体'));
});

test('compaction replacement excludes old tool output and supports viewing the pre-compaction step',()=>{
  const lines=rolloutFixture();
  lines.push(record('compacted',{message:'compact state',replacement_history:[message('assistant','Current state after compaction.')]},2));
  const parsed=parseRollout(lines,{providerSessionId:providerId});
  const latest=analyzeRollout(parsed);
  assert.equal(latest.tools.length,0);assert.equal(latest.items.some(i=>i.category==='tool_results'),false);
  assert.equal(latest.incompleteCompaction,false);assert.match(latest.scope,/圧縮以降/);
  assert.equal(analyzeRollout(parsed,{step:latest.steps[0].id}).scope,'セッションの実行記録');
  assert.equal(latest.events[0].retainedHistoryKnown,true);
});

test('unknown replacement, encrypted reasoning and images stay explicitly unknown; malformed tails are counted',()=>{
  const lines=rolloutFixture();
  lines.push(record('compacted',{message:'short summary'},2));
  lines.push(record('response_item',{type:'reasoning',encrypted_content:'PRIVATE_ENCRYPTED_TEXT'},2));
  lines.push(record('response_item',{type:'function_call_output',output:[{type:'input_image',image_url:'data:image/png;base64,PRIVATE_IMAGE'}]},2));
  lines.push('{"unfinished":');
  const result=analyzeRollout(parseRollout(lines,{providerSessionId:providerId}));
  assert.equal(result.incompleteCompaction,true);assert.equal(result.malformedLines,1);assert.equal(result.hiddenItems,2);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_ENCRYPTED|PRIVATE_IMAGE/);
  assert.equal(result.items.some(i=>i.category==='tool_results'),false);
});

test('refuses unrelated sessions rather than guessing their context',()=>{
  assert.throws(()=>parseRollout(rolloutFixture(),{providerSessionId:'unrelated'}),/mismatch/);
  assert.throws(()=>parseRollout(rolloutFixture(),{providerSessionId:providerId,cwd:'/another-workspace'}),/mismatch/);
  assert.throws(()=>analyzeRollout(parseRollout(rolloutFixture(),{providerSessionId:providerId}),{step:'step-999'}),/not-found/);
});

test('source finds only the selected identity, refuses secret/unmapped/backend sessions and uses no instruction files',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-analysis-'));
  const registryPath=join(dir,'sessions.json'),home=join(dir,'codex'),day=join(home,'sessions','2026','11','08');mkdirSync(day,{recursive:true});
  const file=join(day,`rollout-test-${providerId}.jsonl`);
  writeFileSync(file,rolloutFixture().map(JSON.stringify).join('\n'));
  const entry={createdAt:'2026-11-08T01:00:00Z',workspacePath:'/workspace',agent:{backend:'codex',providerSessionId:providerId}};
  writeFileSync(registryPath,JSON.stringify({sessions:{selected:entry,hidden:{...entry,secret:true},other:{agent:{backend:'other'}}}}));
  const source=createAnalysisSource({workspace:dir,registryPath,codexHome:home});
  try{
    const result=await source('selected');assert.equal(result.available,true);assert.ok(result.recordedAt);
    assert.equal((await source('hidden')).available,false);assert.equal((await source('secret_selected')).available,false);
    assert.equal((await source('../selected')).available,false);assert.equal((await source('missing')).available,false);
    assert.equal((await source('other')).available,false);
    const duplicate=join(day,`rollout-second-${providerId}.jsonl`);writeFileSync(duplicate,rolloutFixture().map(JSON.stringify).join('\n'));
    assert.equal((await source('selected')).available,false);
    rmSync(duplicate);rmSync(file);symlinkSync(registryPath,file);
    assert.equal((await source('selected')).available,false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('large real-world session registries above 32MiB still resolve the selected record',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-large-registry-'));
  const registryPath=join(dir,'sessions.json'),home=join(dir,'codex'),day=join(home,'sessions','2026','11','08');mkdirSync(day,{recursive:true});
  writeFileSync(join(day,`rollout-test-${providerId}.jsonl`),rolloutFixture().map(JSON.stringify).join('\n'));
  writeFileSync(registryPath,JSON.stringify({sessions:{selected:{createdAt:'2026-11-08T01:00:00Z',agent:{backend:'codex',providerSessionId:providerId}}},unusedMetadata:'x'.repeat(33*1024*1024)}));
  try{
    const source=createAnalysisSource({workspace:dir,registryPath,codexHome:home});
    assert.equal((await source('selected')).available,true);
    assert.equal((await source('selected',{category:'tool_results'})).matchedItems,2);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
