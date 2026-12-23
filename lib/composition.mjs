import {createHash} from 'node:crypto';
export const COMPOSITION={instructions:'システム・実行指示',definitions:'記録されたツール定義',skills:'スキル・注入指示',user:'ユーザー入力',assistant:'応答',tool_calls:'ツール引数',tool_results:'ツール出力',summary:'圧縮サマリー'};
const text=v=>typeof v==='string'?v:Array.isArray(v)?v.map(text).filter(Boolean).join('\n'):v&&typeof v.text==='string'?v.text:'';
const zero=()=>Object.fromEntries(Object.keys(COMPOSITION).map(k=>[k,{chars:0,tokens:0}]));
const initialMessages=()=>({instructions:0,agents:0,skills:0,xangi:0,user:0,
  toolsGuide:0,multiAgent:0,environment:0,permissions:0,otherRules:0,xangiSystem:0,conversation:0,suggestions:0});
const injected=/^\s*(?:# AGENTS\.md instructions\b|#{1,3} Skills\b|<skills_instructions>|<skill>|<INSTRUCTIONS>|<environment_context>)/i;
function allocate(total,bytes,remainder){
  const parts={};
  for(const [key,size] of Object.entries(bytes)){
    parts[key]=Math.min(total,Math.ceil(size/4));
    total-=parts[key];
  }
  parts[remainder]=total;
  return parts;
}
function splitInstructions(body,total){
  // Consume whole blocks so examples inside AGENTS.md cannot count as skills.
  const blocks=/(^[ \t]*# AGENTS\.md instructions\b[^\r\n<]*?(?:\r?\n[ \t]*)*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>)|<(skills_instructions|skill|environment_context)>[\s\S]*?<\/\2>|^[ \t]*#{1,3} Skills\b[\s\S]*?(?=\r?\n[ \t]*(?:# AGENTS\.md instructions|<environment_context>)|(?![\s\S]))/gim;
  const bytes={toolsGuide:0,multiAgent:0,environment:0,permissions:0};
  const rules=/<(tools|multi_agent_role|multi_agent_mode)>[\s\S]*?<\/\1>|<permissions\s+instructions>[\s\S]*?<\/permissions(?:\s+instructions)?>/gi;
  function countRules(chunk){
    for(const [part,tag] of chunk.matchAll(rules)){
      const key=!tag?'permissions':tag.toLowerCase()==='tools'?'toolsGuide':'multiAgent';
      bytes[key]+=Buffer.byteLength(part);
    }
  }
  let agentBytes=0,skillBytes=0,start=0;
  for(const match of body.matchAll(blocks)){
    const [part,agents,tag]=match;
    countRules(body.slice(start,match.index));
    start=match.index+part.length;
    if(agents)agentBytes+=Buffer.byteLength(part);
    else if(tag?.toLowerCase()==='environment_context')bytes.environment+=Buffer.byteLength(part);
    else skillBytes+=Buffer.byteLength(part);
  }
  countRules(body.slice(start));
  // Charge rounding once per message, even for adjacent blocks.
  const agents=Math.ceil(agentBytes/4),skills=Math.min(total-agents,Math.ceil(skillBytes/4));
  const instructions=total-agents-skills;
  return {agents,skills,instructions,...allocate(instructions,bytes,'otherRules')};
}
function accumulate(target,parts){
  for(const [key,count] of Object.entries(parts))target[key]+=count;
}

// Match only the edges of xangi prompts. Quoted metadata inside the request stays user input.
const header=/^(?:\[runtime\][^\n]*|\[(?:システム注記|プラットフォーム|チャンネルID|チャンネル|親チャンネル|スレッド|発言者|現在時刻):[^\n]*\])(?:\r?\n|$)/;
const block=/^<(system-context|agent-instructions|web-project-context|prefetched-history)\b[^>]*>[\s\S]*?<\/\1>/;
const historyNote=/^(?:Do not run a history command again solely for initial context\. Run it only if older or additional messages are needed\.|初期文脈確認だけを目的に history コマンドを再実行しないでください。さらに古い履歴や追加件数が必要な場合だけ実行してください。)/;
const discordQuote=/^---\r?\n(?:🧵 スレッド元|💬 返信元) \([^\n]*\):\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const footer=/(?:\r?\n){2}(?=(?:\[チャンネルルール（必ず従うこと）\]|\[system-context\]|\[USER PROMPT HOOK CONTEXT: [^\n]+\])(?:\r?\n|$))/;
function splitPrompt(body){
  const bytes={xangiSystem:0,suggestions:0};
  for(;;){
    const match=header.exec(body)??block.exec(body)??discordQuote.exec(body);
    if(!match)break;
    if(match[1]==='system-context'||match[1]==='agent-instructions')bytes.xangiSystem+=Buffer.byteLength(match[0]);
    body=body.slice(match[0].length).replace(/^[\r\n]+/,'');
    if(match[1]==='prefetched-history')body=body.replace(historyNote,'').replace(/^[\r\n]+/,'');
  }
  const end=body.search(footer);
  if(end<0)return {request:body,bytes};
  const sections=body.slice(end).split(footer);
  for(const section of sections){
    if(section.startsWith('[system-context]')&&/xangi_reply_suggestions|generate \d+ short replies/i.test(section))
      bytes.suggestions+=Buffer.byteLength(section);
  }
  return {request:body.slice(0,end),bytes};
}

/** Keep sizes and pinned digests only. No item text or private reasoning survives. */
export function createCompositionTracker(){
  let active=zero(),messages=initialMessages();const pins=new Map(),rows=new Map();
  const add=(category,body,pin)=>{
    if(!body){const old=pin&&pins.get(pin);if(old){active[old.category].chars-=old.chars;active[old.category].tokens-=old.tokens;pins.delete(pin);}return;}
    const digest=createHash('sha256').update(body).digest('hex').slice(0,24);
    if(!pin&&[...pins.values()].some(p=>p.digest===digest))return;
    const value={category,chars:[...body].length,tokens:Math.ceil(Buffer.byteLength(body)/4),digest};
    if(pin==='developer'||pin==='user-instructions')value.parts=splitInstructions(body,value.tokens);
    if(pin){const old=pins.get(pin);if(old){active[old.category].chars-=old.chars;active[old.category].tokens-=old.tokens;}pins.set(pin,value);}
    active[category].chars+=value.chars;active[category].tokens+=value.tokens;
    return value;
  };
  function response(p){
    if(p?.type==='message'){
      const body=text(p.content),category=['system','developer'].includes(p.role)?'instructions':p.role==='assistant'?'assistant':/^# AGENTS\.md instructions|<skills_instructions>|<skill>|<INSTRUCTIONS>/m.test(body)?'skills':'user';
      const value=add(category,body);
      if(!value||category==='assistant')return;
      if(category==='instructions'){
        accumulate(messages,splitInstructions(body,value.tokens));
      }else{
        const {request,bytes}=splitPrompt(body);
        // Allocate the rounding remainder to the envelope, keeping the original total.
        const tokens=Math.ceil(Buffer.byteLength(request)/4);
        if(injected.test(request))accumulate(messages,splitInstructions(request,tokens));
        else messages.user+=tokens;
        const xangi=value.tokens-tokens;
        messages.xangi+=xangi;
        accumulate(messages,allocate(xangi,bytes,'conversation'));
      }
    }else if(['function_call','custom_tool_call'].includes(p?.type)){
      const input=typeof p.arguments==='string'?p.arguments:text(p.input);
      add('tool_calls',input);
    }else if(['function_call_output','custom_tool_call_output'].includes(p?.type)){
      add('tool_results',text(p.output));
    }
  }
  return {
    push(e){
      const p=e.payload??{};
      if(e.type==='session_meta'){
        if('base_instructions' in p||'instructions' in p)add('instructions',text(p.base_instructions)||text(p.instructions),'base');
        if(Array.isArray(p.dynamic_tools))add('definitions',p.dynamic_tools.length?JSON.stringify(p.dynamic_tools):'','definitions');
      }else if(e.type==='turn_context'){
        if('developer_instructions' in p)add('instructions',text(p.developer_instructions),'developer');
        if('user_instructions' in p)add('skills',text(p.user_instructions),'user-instructions');
      }else if(e.type==='response_item')response(p);
      else if(e.type==='compacted'){
        active=zero();messages=initialMessages();for(const p of pins.values()){active[p.category].chars+=p.chars;active[p.category].tokens+=p.tokens;}
        if(Array.isArray(p.replacement_history))for(const item of p.replacement_history)response(item);
        else add('summary',text(p.message));
      }
    },
    initialTokens(){
      const result={base:0,definitions:0,...messages};
      for(const [pin,value] of pins){
        if(value.parts)accumulate(result,value.parts);
        else result[pin==='base'?'base':value.category]+=value.tokens;
      }
      return result;
    },
    checkpoint(day,model){
      if(!day)return;
      for(const [category,value] of Object.entries(active)){
        const key=JSON.stringify([day,model,category]),row=rows.get(key)??{day,model,category,chars:0,tokens:0,samples:0};
        row.chars+=value.chars;row.tokens+=value.tokens;row.samples++;rows.set(key,row);
      }

    },
    finish(){return [...rows.values()];},
  };
}
