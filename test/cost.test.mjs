import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {rateFor,referenceCost,summarizeCosts,validatePricingCatalog} from '../lib/pricing.mjs';
import catalog from '../lib/pricing-catalog.json' with {type:'json'};
import {openMacroStore} from '../lib/macro-store.mjs';

test('pricing catalog rejects duplicate models and invalid yen rates or sources',()=>{
  const [model]=catalog.models;
  assert.deepEqual(summarizeCosts([]).exchangeRate,catalog.exchangeRate);
  assert.throws(()=>validatePricingCatalog({...catalog,models:[model,model]}),/duplicate pricing entry/);
  assert.throws(()=>validatePricingCatalog({...catalog,models:[{...model,source:'http://example.com'}]}),/pricing entry/);
  assert.throws(()=>validatePricingCatalog({...catalog,exchangeRate:{...catalog.exchangeRate,jpyPerUsd:0}}),/reference rate/);
});
const local=(id,model,input,output,createdAt='2026-11-07T16:00:00Z')=>({id,role:'assistant',createdAt,content:'PRIVATE BODY NOT TO BE STORED',modelExecution:{backend:'local-llm',effectiveModel:model},usage:{input_tokens:input,output_tokens:output,cached_input_tokens:input/2}});
test('reference prices discount cached input once; unknown aliases stay unknown; local is zero by backend',()=>{
  const r={model:'gpt-6.1-sol',backend:'codex',input:1000000,output:100000,cached:800000};
  assert.ok(Math.abs(referenceCost(r)-1.48)<1e-12);
  assert.ok(Math.abs(referenceCost({...r,model:'gpt-6.2-sol'})-1.48)<1e-12);
  for(const model of ['gpt-6.3-astra','gpt-6.2-astra']){
    const {input,cached,output}=rateFor(model,'codex');
    assert.deepEqual([input,cached,output],[8,.4,40]);
    assert.equal(referenceCost({...r,model}),5.92);
  }
  assert.equal(referenceCost({...r,model:'qwen'}),null);
  assert.equal(referenceCost({...r,model:'gpt-6.1-sol-unknown'}),null);
  assert.equal(referenceCost({...r,backend:'local-llm'}),0);
  assert.equal(rateFor('qwen','openrouter'),null);
  assert.equal(referenceCost({...r,cached:0}),3);
});
test('cost summaries report unknown coverage and local volume without model switch scenarios',()=>{
  const rows=[{day:'2026-11-08',model:'gpt-6.1-sol',backend:'codex',input:1000000,output:100000,cached:800000,cacheInput:1000000,requests:10},
    {day:'2026-11-08',model:'qwen',backend:'local-llm',input:2000000,output:100000,cached:0,cacheInput:0,requests:2},
    {day:'2026-11-08',model:'unknown',backend:'codex',input:999,output:100,cached:0,cacheInput:0,requests:1}];
  const c=summarizeCosts(rows);assert.equal(c.unknownRequests,1);assert.equal(c.pricedRequests,12);assert.equal(c.localReports,2);assert.equal(c.localInput,2000000);assert.equal(c.unknownCacheInput,0);
  assert.equal(summarizeCosts([{...rows[0],cacheInput:0,cached:0}]).unknownCacheInput,1000000);
  assert.equal('scenarios' in c,false);
  assert.equal(c.models.find(m=>m.name==='unknown').unknownRequests,1);
  assert.equal(c.daily[0].usd,c.usd);assert.equal(summarizeCosts([]).usd,0);
});
test('current macro DB reopens with usage and respects date and model filters',()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-current-')),file=join(dir,'macro.sqlite');
  let store=openMacroStore(file);
  try{
    const r={day:'2026-11-08',model:'gpt-6.1-sol',input:1000000,output:100000,cached:800000,cacheInput:1000000,cacheKnown:10,requests:10};
    store.replace({provider:'p',sessionId:'s',workspace:'w',agent:'a',platform:'web'},'current',{usage:[r],activity:[]});
    store.close();store=openMacroStore(file);
    assert.equal(store.overview({period:'all'}).totals.total,1100000);
    assert.ok(Math.abs(store.overview({period:'all'}).cost.usd-1.48)<1e-12);
    assert.equal(store.overview({period:'all',model:'absent'}).cost.pricedRequests,0);
    assert.equal(store.overview({period:'all',day:'2026-11-07'}).cost.usd,0);
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('worker indexes exact central local records without Codex home, blocks secrets and is idempotent',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-local-')),registryPath=join(dir,'sessions.json'),dbPath=join(dir,'macro.sqlite');mkdirSync(join(dir,'logs','sessions'),{recursive:true});
  writeFileSync(registryPath,JSON.stringify({sessions:{local:{agent:{backend:'local-llm'},workspacePath:dir},secret_local:{agent:{backend:'local-llm'},secret:true},'../escape':{agent:{backend:'local-llm'}}}}));
  writeFileSync(join(dir,'logs','sessions','local.jsonl'),[local('a','gpt-6.1-sol',100,10),local('b','qwen',200,20)].map(JSON.stringify).join('\n'));
  writeFileSync(join(dir,'logs','sessions','secret_local.jsonl'),JSON.stringify(local('secret','qwen',999999,999999)));
  const store=openMacroStore(dbPath);
  try{
    for(let i=0;i<2;i++){
      const w=new Worker(new URL('../lib/macro-worker.mjs',import.meta.url),{workerData:{dbPath,registryPath,codexHome:join(dir,'absent'),workspace:dir}});assert.equal((await once(w,'exit'))[0],0);
      const data=store.overview({period:'all'});assert.equal(data.status.phase,'ready');assert.equal(data.status.local.indexed,1);assert.equal(data.totals.total,330);assert.equal(data.cost.usd,0);assert.equal(data.cost.localReports,2);assert.deepEqual(data.sessionIds,['local']);
    }
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
