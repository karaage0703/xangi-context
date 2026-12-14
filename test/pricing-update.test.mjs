import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createPricingResearch} from '../lib/pricing-research.mjs';
import {createPricingUpdater} from '../lib/pricing-update.mjs';
import {rateFor,setPricingCatalog,summarizeCosts} from '../lib/pricing.mjs';
import {createContextServer} from '../server.mjs';

const date='2026-11-23';
const model='gpt-example-new';
const source='https://developers.openai.com/api/docs/pricing';
const modelRate={model,input:2,cached:.1,output:10,source};
const exchangeRate={jpyPerUsd:160,date,source:'https://www.boj.or.jp/statistics/market/forex/fxdaily/fxlist/fx261123.pdf'};

test('authenticated pricing review applies only the approved proposal and survives reload',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-pricing-test-'));
  const file=join(dir,'prices.json');
  let calls=0,resolveResearch;
  const updater=createPricingUpdater({
    file,clock:()=>Date.parse(date),observedModels:()=>[model,'private-deployment'],
    research:async({models})=>{
      calls++;
      assert.ok(models.some(row=>row.model===model));
      assert.ok(!models.some(row=>row.model==='private-deployment'));
      return new Promise(resolve=>{resolveResearch=resolve;});
    },
  });
  const server=createContextServer({collector:{status:{}},token:'token',pricingUpdater:updater});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url=`http://127.0.0.1:${server.address().port}/api/pricing-update`;
  const auth={Authorization:'Bearer token','Content-Type':'application/json'};
  const post=(action,body={},headers=auth)=>fetch(`${url}/${action}`,{method:'POST',headers,body:JSON.stringify(body)});
  try{
    assert.equal((await post('start',{},{})).status,401);
    assert.equal((await post('start',{},{...auth,Origin:'https://example.com'})).status,403);
    assert.equal((await post('start',{},{Authorization:'Bearer token'})).status,415);
    assert.equal((await post('start')).status,202);
    assert.equal((await post('start')).status,202);
    assert.equal(calls,1);
    assert.equal((await post('apply',{id:'unreviewed'})).status,409);
    resolveResearch({models:[modelRate],exchangeRate});
    await delay(0);
    const review=await(await fetch(url,{headers:auth})).json();
    assert.equal(review.status,'review');
    assert.deepEqual(review.models,[{before:null,after:{...modelRate,provider:'openai',checkedAt:date}}]);
    assert.equal(rateFor(model,'codex'),null);
    assert.equal(existsSync(file),false);
    assert.equal((await post('apply',{id:review.id,models:[{...modelRate,input:999}]})).status,200);
    assert.equal((await post('apply',{id:review.id})).status,200);
    assert.equal(rateFor(model,'codex').input,2);
    assert.deepEqual(summarizeCosts([]).exchangeRate,exchangeRate);
    setPricingCatalog();
    assert.equal(rateFor(model,'codex'),null);
    createPricingUpdater({file});
    assert.equal(rateFor(model,'codex').input,2);
    assert.deepEqual(summarizeCosts([]).exchangeRate,exchangeRate);
  }finally{
    updater.stop();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    setPricingCatalog();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('pricing review rejects unsupported sources and leaves the table unchanged',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'context-pricing-invalid-'));
  const file=join(dir,'prices.json');
  const updater=createPricingUpdater({
    file,clock:()=>Date.parse(date),observedModels:()=>[model],
    research:async()=>({models:[{...modelRate,source:'https://example.org/prices'}],exchangeRate:null}),
  });
  try{
    updater.start();
    await delay(0);
    assert.equal(updater.status().status,'error');
    assert.equal(rateFor(model,'codex'),null);
    assert.equal(existsSync(file),false);
  }finally{
    updater.stop();
    setPricingCatalog();
    rmSync(dir,{recursive:true,force:true});
  }
});

const origin='http://parent.test';
const input={models:[{model}],exchangeRate,day:date};
const proposal={models:[modelRate],exchangeRate:null};

test('pricing research uses the parent default agent and closes its own session',async()=>{
  const requests=[];
  const result=await createPricingResearch({
    origin,token:'parent-token',
    request:async(url,options)=>{
      const path=new URL(url).pathname;
      const body=JSON.parse(options.body);
      requests.push(path);
      assert.equal(options.headers.Authorization,'Bearer parent-token');
      assert.equal(options.headers.Origin,origin);
      assert.equal(options.redirect,'error');
      if(path==='/api/sessions'){
        assert.deepEqual(body,{projectId:null});
        return Response.json({sessionId:'pricing/session'});
      }
      if(path==='/api/chat'){
        assert.equal(body.appSessionId,'pricing/session');
        assert.match(body.message,/Make no file, configuration, or external account changes/);
        assert.deepEqual(JSON.parse(body.message.split('\n').at(-1)),input);
        const done=JSON.stringify({response:'```json\n'+JSON.stringify(proposal)+'\n```'});
        const encoder=new TextEncoder();
        return new Response(new ReadableStream({
          start(controller){
            for(const chunk of ['event: text\r\ndata: {}\r\n\r\nevent: do','ne\r\ndata: '+done,'\r\n\r\n']){
              controller.enqueue(encoder.encode(chunk));
            }
            controller.close();
          },
        }));
      }
      assert.equal(path,'/api/sessions/pricing%2Fsession/close');
      assert.deepEqual(body,{force:true});
      return Response.json({});
    },
  })(input);
  assert.deepEqual(result,proposal);
  assert.deepEqual(requests,['/api/sessions','/api/chat','/api/sessions/pricing%2Fsession/close']);
});

test('pricing research cancels and closes the parent session once',async()=>{
  const abort=new AbortController();
  const requests=[];
  const task=createPricingResearch({
    origin,
    request:async(url,{signal})=>{
      assert.equal(signal.aborted,false);
      const path=new URL(url).pathname;
      requests.push(path);
      if(path==='/api/sessions')return Response.json({sessionId:'pricing-session'});
      if(path==='/api/chat'){
        const error=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
        abort.abort();
        return error;
      }
      return Response.json({});
    },
  })(input,abort.signal);
  await assert.rejects(task,{name:'AbortError'});
  assert.deepEqual(requests,['/api/sessions','/api/chat','/api/sessions/pricing-session/close']);
});

test('pricing research rejects invalid JSON and still closes the parent session',async()=>{
  const requests=[];
  const task=createPricingResearch({
    origin,
    request:async(url)=>{
      const path=new URL(url).pathname;
      requests.push(path);
      if(path==='/api/sessions')return Response.json({sessionId:'pricing-session'});
      if(path==='/api/chat')return new Response('event: done\ndata: {"response":"bad JSON"}\n\n');
      return Response.json({});
    },
  })(input);
  await assert.rejects(task,SyntaxError);
  assert.deepEqual(requests,['/api/sessions','/api/chat','/api/sessions/pricing-session/close']);
});

test('research rotates missing IDs and reports unresolved gaps even without changes',async()=>{
  const missing=Array.from({length:51},(_,i)=>'gpt-unlisted-'+i);
  const dir=mkdtempSync(join(tmpdir(),'context-pricing-gaps-'));
  const updater=createPricingUpdater({
    file:join(dir,'prices.json'),
    observedModels:()=>['private-deployment','gpt-6.3-astra',...missing],
    research:async({models})=>({
      models:models.some(row=>row.model===missing[50])?[{...modelRate,model:missing[50]}]:[],
      exchangeRate:null,
    }),
  });
  try{
    for(const offset of [0,25]){
      updater.start();
      await delay(0);
      assert.deepEqual(updater.status(),{status:'unchanged',unresolved:missing.slice(offset,offset+25),deferred:26});
    }
    updater.start();
    await delay(0);
    assert.equal(updater.status().status,'review');
    assert.deepEqual(updater.status().unresolved,missing.slice(0,24));
    assert.equal(updater.status().models[0].after.model,missing[50]);
  }finally{
    await updater.stop();
    setPricingCatalog();
    rmSync(dir,{recursive:true,force:true});
  }
});
