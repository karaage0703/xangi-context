import {dayOf} from '../lib/macro-events.mjs';
export function seedMacro(store,now=Date.now()){
  const today=dayOf(now),yesterday=dayOf(now-86400000);
  store.replace({provider:'fixture-a',sessionId:'session-a',title:'設計メモと実装方針',workspace:'workbench',agent:'00000000-0000-4000-8000-000000000001',agentName:'ボルト',channel:'discord:dev',channelName:'Discord / #開発',platform:'web'},'a',{
    initial:{day:today,model:"gpt-6.1-sol",input:1000,capacity:8000,base:400,instructions:100,definitions:0,agents:60,skills:40,xangi:30,user:20,
      toolsGuide:45,multiAgent:30,environment:10,permissions:8,otherRules:7,xangiSystem:20,conversation:7,suggestions:3},
    usage:[{day:today,model:'gpt-6.1-sol',input:1000,output:100,cached:500,cacheInput:1000,cacheKnown:1,requests:1},{day:yesterday,model:'gpt-6.1-sol',input:500,output:50,cached:200,cacheInput:500,cacheKnown:1,requests:1}],
    composition:[{day:today,model:'gpt-6.1-sol',category:'instructions',chars:2000,tokens:500,samples:2},{day:today,model:'gpt-6.1-sol',category:'tool_results',chars:6000,tokens:1500,samples:2}],
    activity:[{day:today,model:'gpt-6.1-sol',kind:'tool',name:'functions.exec',calls:2,chars:200,estimatedTokens:50,known:1},{day:today,model:'gpt-6.1-sol',kind:'tool-output',name:'functions.exec',calls:0,chars:2000,estimatedTokens:500,known:1},{day:today,model:'gpt-6.1-sol',kind:'skill',name:'xs-dev-workflow',calls:2,chars:600,estimatedTokens:150,known:2},{day:today,model:'gpt-6.1-sol',kind:'skill-context',name:'xs-dev-workflow',calls:3,chars:1800,estimatedTokens:450,known:3},{day:today,model:'gpt-6.1-sol',kind:'command',name:'git',calls:2,chars:0,estimatedTokens:0,known:0}],
  });
  store.replace({provider:'fixture-b',sessionId:'extra-0',title:'調査と記事の検討',workspace:'borot',agent:'borot',agentName:'ボロト',channel:'web:automation',channelName:'Web / 自動実行（feed等）',platform:'discord'},'b',{
    composition:[{day:today,model:'gpt-6-astra',category:'instructions',chars:10000,tokens:2500,samples:3},{day:today,model:'gpt-6-astra',category:'tool_results',chars:30000,tokens:7500,samples:3}],
    usage:[{day:today,model:'gpt-6-astra',input:3000,output:200,cached:1500,cacheInput:3000,cacheKnown:3,requests:3}],
    activity:[{day:today,model:'gpt-6-astra',kind:'tool',name:'web.run',calls:3,chars:100,estimatedTokens:25,known:1},{day:today,model:'gpt-6-astra',kind:'tool-output',name:'web.run',calls:0,chars:10000,estimatedTokens:2500,known:1},{day:today,model:'gpt-6-astra',kind:'skill',name:'xs-context7',calls:1,chars:3000,estimatedTokens:750,known:1},{day:today,model:'gpt-6-astra',kind:'skill-context',name:'xs-context7',calls:2,chars:6000,estimatedTokens:1500,known:2}],
  });
  store.replace({provider:'turn:fixture',sessionId:'extra-1',title:'Mail: Qwen',workspace:'local-lab',agent:'local',agentName:'メール担当Qwen',channel:'web:mail',channelName:'Web / メール',platform:'web',backend:'local-llm'},'local',{usage:[{day:today,model:'qwen-local',input:1000,output:100,cached:500,cacheInput:1000,cacheKnown:1,requests:1}],activity:[]});
  store.replace({provider:'turn:feed',sessionId:'extra-2',workspace:'local-lab',agent:'local',agentName:'メール担当Qwen',channel:'web:automation',channelName:'Web / 自動実行',platform:'web',backend:'local-llm',title:'記事の分類'},'feed',{usage:[{day:today,model:'qwen-local',input:1000,output:100,cached:500,cacheInput:1000,cacheKnown:1,requests:1}],activity:[]});
  for(const [sessionId,backend] of [['session-a','codex'],['extra-0','codex'],['extra-1','local-llm'],['extra-2','local-llm']])store.replace({provider:`file:${sessionId}`,source:'file',sessionId,backend,workspace:'fixture',agent:'fixture',platform:'web'},'file',{usage:[],activity:[]});
  store.setStatus({phase:'ready',scanned:4,total:4,indexed:4,local:{indexed:2,total:2},unsupported:0,missing:0,failed:0,oversized:0,updatedAt:new Date(now).toISOString()});
  return {today,yesterday};
}
