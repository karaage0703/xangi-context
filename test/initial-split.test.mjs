import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCompositionTracker} from '../lib/composition.mjs';

const tokens=s=>Math.ceil(Buffer.byteLength(s)/4);
const message=(body,role='user')=>({type:'message',role,content:[{text:body}]});
const send=(tracker,...args)=>tracker.push({type:'response_item',payload:message(...args)});

test('initial sources separate pinned base, execution instructions and skills',()=>{
  const t=createCompositionTracker();
  const agents='# AGENTS.md instructions for /example\n<INSTRUCTIONS>private</INSTRUCTIONS>';
  const skills='<skills_instructions>## Skills\nprivate</skills_instructions>';
  t.push({type:'session_meta',payload:{base_instructions:{text:'model'},dynamic_tools:[{}]}});
  t.push({type:'turn_context',payload:{developer_instructions:'rule',user_instructions:agents}});
  send(t,'model','system');
  send(t,agents);
  send(t,skills,'developer');
  send(t,'more','system');
  assert.deepEqual(totals(t),{base:2,instructions:2,definitions:1,agents:tokens(agents),skills:tokens(skills),xangi:0,user:0});
  t.checkpoint('day','model');
  assert.equal(t.finish().find(r=>r.category==='instructions').tokens,4+tokens(skills));
  t.push({type:'session_meta',payload:{instructions:'new'}});
  t.push({type:'compacted',payload:{replacement_history:[message('[runtime] cwd=/tmp\n\ntext')]}});
  assert.deepEqual(totals(t),{base:1,instructions:1,definitions:1,agents:tokens(agents),skills:0,xangi:5,user:1});
  t.push({type:'session_meta',payload:{instructions:''}});
  assert.equal(totals(t).base,0);
});

const body='秘密🔧\n[runtime] example';
for(const [name,prompt] of Object.entries({
  Web:'<system-context>private <skill> example</system-context>\n\n[runtime] cwd=/tmp\n\n[プラットフォーム: Web]\n<web-project-context name="test">private</web-project-context>\n\n'+body+'\n\n[system-context]\nAfter your normal answer, generate 3 short replies the user might send next.\n<xangi_reply_suggestions>[]</xangi_reply_suggestions>\n\n[USER PROMPT HOOK CONTEXT: test]\nprivate\n[END USER PROMPT HOOK CONTEXT: test]',
  Discord:'[現在時刻: today]\n[プラットフォーム: Discord]\n[チャンネル: #test (ID: 1) / thread: test (ID: 2)]\n[発言者: A (ID: 3)]\n<prefetched-history platform="Discord">private</prefetched-history>\nDo not run a history command again solely for initial context. Run it only if older or additional messages are needed.\n\n\n---\n💬 返信元 (A):\nprivate\n---\n'+body+'\n\n[チャンネルルール（必ず従うこと）]\nprivate',
  Slack:'[プラットフォーム: Slack]\n[チャンネル: C]\n[スレッド: T]\n'+body,
  plain:body,
})){
  test(name+' preserves total and counts only body as user',()=>{
    const t=createCompositionTracker();
    send(t,prompt);
    const initial=totals(t);
    const {xangiSystem,conversation,suggestions}=t.initialTokens();
    assert.equal(xangiSystem,name==='Web'?tokens('<system-context>private <skill> example</system-context>'):0);
    assert.equal(suggestions,name==='Web'?tokens(prompt.slice(prompt.indexOf('[system-context]'),prompt.indexOf('\n\n[USER PROMPT'))):0);
    assert.equal(conversation>0,name!=='plain');
    assert.equal(initial.user,tokens(body));
    assert.equal(initial.xangi,tokens(prompt)-tokens(body));
    t.checkpoint('day','model');
    const rows=t.finish();
    assert.equal(rows.find(r=>r.category===(name==='Web'?'skills':'user')).tokens,tokens(prompt));
    assert.doesNotMatch(JSON.stringify([initial,rows]),/秘密|private/);
  });
}

test('agent instructions and hook alone leave no extra user tokens',()=>{
  const t=createCompositionTracker();
  const prompt='<agent-instructions>private</agent-instructions>\n\nask\n\n[USER PROMPT HOOK CONTEXT: id (truncated)]\nprivate\n[END USER PROMPT HOOK CONTEXT: id]';
  send(t,prompt);
  assert.equal(totals(t).user,1);
  assert.equal(totals(t).xangi,tokens(prompt)-1);
});

test('metadata-only messages and unclosed tags preserve totals',()=>{
  const t=createCompositionTracker();
  const metadata='[システム注記: restart]\n\n[プラットフォーム: Web]\n';
  const literal='<system-context>unfinished';
  send(t,metadata);
  send(t,literal);
  assert.equal(totals(t).xangi,tokens(metadata));
  assert.equal(totals(t).user,tokens(literal));
});

test('AGENTS ends before environment and developer skills exclude surrounding rules',()=>{
  const t=createCompositionTracker();
  const agents='# AGENTS.md instructions for /example\n<INSTRUCTIONS>秘密 <skill>example</skill></INSTRUCTIONS>';
  const prompt=agents+'\n<environment_context>private</environment_context>';
  const skills='<skills_instructions>## Skills\nprivate</skills_instructions>';
  const developer='rule\n'+skills+'\nmore';
  send(t,prompt);
  send(t,developer,'developer');
  const instructions=tokens(prompt)-tokens(agents)+tokens(developer)-tokens(skills);
  assert.deepEqual(totals(t),{base:0,definitions:0,agents:tokens(agents),skills:tokens(skills),instructions,xangi:0,user:0});
  t.checkpoint('day','model');
  const rows=t.finish();
  assert.equal(rows.find(r=>r.category==='skills').tokens,tokens(prompt));
  assert.equal(rows.find(r=>r.category==='instructions').tokens,tokens(developer));
  assert.doesNotMatch(JSON.stringify([totals(t),rows]),/秘密|private/);
});

test('mixed pins survive compaction, replacement and removal without duplicate messages',()=>{
  const t=createCompositionTracker();
  const agents='# AGENTS.md instructions\n<INSTRUCTIONS>private</INSTRUCTIONS>';
  const skills='<skill>private</skill>';
  const mixed=agents+'\n'+skills+'\nrule';
  const plain='<INSTRUCTIONS>private</INSTRUCTIONS>';
  t.push({type:'turn_context',payload:{user_instructions:mixed,developer_instructions:'rule'+skills}});
  t.push({type:'compacted',payload:{replacement_history:[message(mixed),message('rule'+skills,'developer')]}});
  const initial=totals(t);
  assert.equal(initial.agents,tokens(agents));
  assert.equal(initial.skills,tokens(skills)*2);
  assert.equal(Object.values(initial).reduce((a,b)=>a+b),tokens(mixed)+tokens('rule'+skills));
  t.push({type:'turn_context',payload:{user_instructions:'unknown',developer_instructions:''}});
  send(t,plain);
  assert.deepEqual(totals(t),{base:0,definitions:0,agents:0,skills:0,instructions:tokens('unknown')+tokens(plain),xangi:0,user:0});
});

test('markdown skills stop at environment metadata',()=>{
  const t=createCompositionTracker();
  const skills='## Skills\nprivate';
  const prompt=skills+'\n<environment_context>private</environment_context>';
  send(t,prompt,'developer');
  assert.equal(totals(t).skills,tokens(skills));
  assert.equal(totals(t).instructions,tokens(prompt)-tokens(skills));
});

function totals(t){
  const {toolsGuide,multiAgent,environment,permissions,otherRules,xangiSystem,conversation,suggestions,...original}=t.initialTokens();
  for(const n of [toolsGuide,multiAgent,environment,permissions,otherRules,xangiSystem,conversation,suggestions])
    assert.ok(Number.isInteger(n)&&n>=0);
  assert.equal(toolsGuide+multiAgent+environment+permissions+otherRules,original.instructions);
  assert.equal(xangiSystem+conversation+suggestions,original.xangi);
  return original;
}

test('rule details survive pinned replay and reset on replacement',()=>{
  const t=createCompositionTracker();
  const tools='<tools>\n# Tools\n秘密\n</tools>';
  const role='<multi_agent_role>role</multi_agent_role>';
  const mode='<multi_agent_mode>mode</multi_agent_mode>';
  const permissions='<permissions instructions>private</permissions instructions>';
  const developer=[tools,role,mode,permissions,'additional rules'].join('\n');
  const agents='# AGENTS.md instructions for /example\n<INSTRUCTIONS>'+tools+'</INSTRUCTIONS>';
  const user=agents+'\n<environment_context>private</environment_context>';
  t.push({type:'turn_context',payload:{developer_instructions:developer,user_instructions:user}});
  const before=t.initialTokens();
  assert.equal(totals(t).instructions,tokens(developer)+tokens(user)-tokens(agents));
  assert.equal(before.toolsGuide,tokens(tools));
  assert.equal(before.multiAgent,tokens(role+mode));
  assert.equal(before.permissions,tokens(permissions));
  assert.equal(before.environment,tokens(user)-tokens(agents));
  assert.ok(before.otherRules>0);
  t.push({type:'compacted',payload:{replacement_history:[message(developer,'developer'),message(user)]}});
  assert.deepEqual(t.initialTokens(),before);
  t.push({type:'turn_context',payload:{developer_instructions:'new',user_instructions:''}});
  assert.equal(totals(t).instructions,1);
  assert.equal(t.initialTokens().otherRules,1);
  send(t,tools,'developer');
  assert.equal(totals(t).definitions,0);
  assert.equal(t.initialTokens().toolsGuide,tokens(tools));
});

test('only edge metadata counts and adjacent blocks cannot overdraw totals',()=>{
  const t=createCompositionTracker();
  const quoted='quote <system-context>example</system-context> <xangi_reply_suggestions>[]</xangi_reply_suggestions>';
  send(t,quoted);
  assert.equal(totals(t).user,tokens(quoted));
  assert.equal(totals(t).xangi,0);
  const rules='<tools>x</tools><multi_agent_mode>x</multi_agent_mode><permissions instructions>x</permissions>';
  send(t,rules,'system');
  assert.equal(totals(t).instructions,tokens(rules));
  assert.ok(t.initialTokens().permissions>0);
  assert.equal(t.initialTokens().otherRules,0);
});
