import {createCompositionTracker} from './composition.mjs';
import {basename} from 'node:path';

const dayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'});
export const dayOf=value=>{if(value===null||value===undefined||value==='')return null;const date=new Date(value);return Number.isFinite(date.getTime())?dayFormatter.format(date):null;};
const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const text=value=>typeof value==='string'?value:Array.isArray(value)?value.map(text).filter(Boolean).join('\n'):value&&typeof value.text==='string'?value.text:'';
const size=value=>[...value].length;
function skillPaths(input){return [...new Set([...input.matchAll(/(?:skills\/(?:\.system\/)?|\/)([\w.-]+)\/SKILL\.md/g)].map(match=>match[1]))];}
function commandStrings(input){
  try{const obj=JSON.parse(input);if(typeof obj.cmd==='string')return [obj.cmd];if(typeof obj.command==='string')return [obj.command];if(typeof obj.code==='string')input=obj.code;}catch{ /* custom tool input */ }
  const matches=[...input.matchAll(/(?:cmd|command)\s*:\s*"((?:\\.|[^"\\])*)"/g)];
  return matches.map(match=>{try{return JSON.parse(`"${match[1]}"`);}catch{return '';}}).filter(Boolean);
}
const programs=new Set(['git','rg','cat','head','tail','sed','awk','ls','find','node','npm','npx','uv','python','python3','curl','wget','bash','sh','make','cmake','cargo','go','pytest','ruff','tsc','docker','xangi','gh','cp','mv','mkdir','chmod','unzip','zip','tar','sqlite3']);
function commandsOf(values){
  const out=[];
  for(const cmd of values)for(const line of cmd.split(/\n|&&|;/)){
    const match=line.trim().match(/^(?:(?:[A-Za-z_][\w]*=(?:[^\s]+)\s+)*)([\w./~-]+)/);
    const name=match?basename(match[1]):'';
    if(programs.has(name))out.push(name);
  }
  return out;
}
function namedBlocks(body){
  const out=[];
  for(const match of body.matchAll(/<skill(?:\s[^>]*)?>[\s\S]*?<\/skill>/g)){
    const name=match[0].match(/<name>\s*([^<]+)<\/name>|\bname=["']([^"']+)["']|^name:\s*([^\n]+)/m);
    const value=(name?.[1]??name?.[2]??name?.[3])?.trim();
    if(value&&value.length<=120)out.push({name:value,body:match[0]});
  }
  return out;
}

/** Aggregate reported usage by its event timestamp; never attach lifetime totals to updatedAt. */
export function createMacroParser(providerId){
  let initial=null,firstInput=null;
  const composition=createCompositionTracker();
  const usage=new Map(),activity=new Map(),calls=new Map(),activeSkills=new Map();
  let linked=false,model='不明',previousTotals=null,lastFallback='',serial=0,malformed=0,usageEvents=0;
  const add=(kind,name,time,{calls=0,chars=null,estimatedTokens=null}={})=>{
    const day=dayOf(time);if(!day||!name)return;
    const key=JSON.stringify([day,model,kind,name]);
    const row=activity.get(key)??{day,model,kind,name,calls:0,chars:0,estimatedTokens:0,known:0};
    row.calls+=calls;
    if(chars!==null){row.chars+=chars;row.estimatedTokens+=estimatedTokens??0;row.known++;}
    activity.set(key,row);
  };
  const load=(name,body,time)=>{
    const known=typeof body==='string',chars=known?size(body):null,tokens=known?Math.ceil(Buffer.byteLength(body)/4):null;
    add('skill',name,time,{calls:1,chars,estimatedTokens:tokens});
    if(known){const previous=activeSkills.get(name)??{chars:0,tokens:0};activeSkills.set(name,{chars:previous.chars+chars,tokens:previous.tokens+tokens});}
  };
  return {
    push(line){
      let e;try{e=typeof line==='string'?JSON.parse(line):line;}catch{malformed++;return;}
      if(!e||typeof e!=='object')return;
      const p=e.payload??{},time=e.timestamp;
      if(e.type==='session_meta'){
        if((p.id??p.session_id)!==providerId)throw new Error('identity-mismatch');
        linked=true;composition.push(e);return;
      }
      if(!linked)return;
      // Output can arrive before the first usage report.
      if(!initial&&!firstInput&&(e.type==='compacted'||(e.type==='response_item'&&
        (p.role==='assistant'||['function_call','custom_tool_call','reasoning'].includes(p.type))))){
        firstInput=composition.initialTokens();
      }
      composition.push(e);
      if(e.type==='turn_context'){
        if(typeof p.model==='string'&&p.model.length<=120)model=p.model;
      }else if(e.type==='response_item'){
        serial++;
        if(['function_call','custom_tool_call'].includes(p.type)){
          const name=typeof p.name==='string'?p.name.slice(0,120):'不明なツール';
          const input=typeof p.arguments==='string'?p.arguments:text(p.input);
          const cmds=commandStrings(input),readTool=/read.*file|read_file|open_file/i.test(name),readCommands=cmds.filter(cmd=>/(?:^|[\n;&|])\s*(?:cat|sed|head|tail)\s/.test(cmd));
          let skills=readTool?skillPaths(input):[...new Set(readCommands.flatMap(skillPaths))],explicitSkill=false;
          if(/(?:^|[._])(?:load_?skill|skill)$/.test(name)){try{const args=JSON.parse(input),skill=args.name??args.skill;if(typeof skill==='string'&&/^[\w.-]{1,120}$/.test(skill)){skills=[skill];explicitSkill=true;}}catch{}}
          if(typeof p.call_id==='string'&&p.call_id)calls.set(p.call_id,{name,skills,singleRead:skills.length===1&&(readTool||explicitSkill||(cmds.length===1&&/^\s*cat\s+[^\n;|&]+SKILL\.md\s*$/.test(cmds[0])))});
          add('tool',name,time,{calls:1,chars:size(input),estimatedTokens:Math.ceil(Buffer.byteLength(input)/4)});
          for(const command of commandsOf(cmds))add('command',command,time,{calls:1});
        }else if(['function_call_output','custom_tool_call_output'].includes(p.type)){
          const call=calls.get(p.call_id),body=typeof p.output==='string'?p.output:text(p.output);
          add('tool-output',call?.name??'不明なツール',time,{chars:size(body),estimatedTokens:Math.ceil(Buffer.byteLength(body)/4)});
          if(call&&!/No such file|ENOENT|Permission denied|FileNotFoundError/.test(body))for(const skill of call.skills)load(skill,call.singleRead?body:null,time);
        }else if(p.type==='message'&&p.role!=='assistant'){
          // Available-skill catalogs are not skill loads. Require explicit named <skill> blocks.
          for(const block of namedBlocks(text(p.content)))load(block.name,block.body,time);
        }
      }else if(e.type==='compacted'){
        activeSkills.clear();
        for(const item of Array.isArray(p.replacement_history)?p.replacement_history:[])if(item.type==='message')for(const block of namedBlocks(text(item.content)))activeSkills.set(block.name,{chars:size(block.body),tokens:Math.ceil(Buffer.byteLength(block.body)/4)});
      }else if(e.type==='event_msg'&&p.type==='token_count'){
        const last=p.info?.last_token_usage,total=p.info?.total_token_usage;
        if(!last||count(last.input_tokens)===null||count(last.output_tokens)===null||!dayOf(time))return;
        let input=last.input_tokens,output=last.output_tokens,cached=count(last.cached_input_tokens);
        if(total&&count(total.input_tokens)!==null&&count(total.output_tokens)!==null){
          if(previousTotals&&total.input_tokens>=previousTotals.input&&total.output_tokens>=previousTotals.output){
            input=total.input_tokens-previousTotals.input;output=total.output_tokens-previousTotals.output;
            cached=count(total.cached_input_tokens)!==null&&previousTotals.cached!==null&&total.cached_input_tokens>=previousTotals.cached?total.cached_input_tokens-previousTotals.cached:null;
          }
          previousTotals={input:total.input_tokens,output:total.output_tokens,cached:count(total.cached_input_tokens)};
          if(input===0&&output===0)return;
        }else{
          const fingerprint=JSON.stringify([serial,last]);if(fingerprint===lastFallback)return;lastFallback=fingerprint;
        }
        const day=dayOf(time),key=JSON.stringify([day,model]);
        if(!initial&&last.input_tokens>0){
          initial={day,model,input:last.input_tokens,capacity:count(p.info.model_context_window)||null,
            ...(firstInput??composition.initialTokens())};
        }
        const row=usage.get(key)??{day,model,input:0,output:0,cached:0,cacheInput:0,cacheKnown:0,requests:0};
        row.input+=input;row.output+=output;row.requests++;usageEvents++;
        if(cached!==null){row.cached+=cached;row.cacheInput+=input;row.cacheKnown++;}
        usage.set(key,row);
        composition.checkpoint(day,model);
        for(const [name,value] of activeSkills)add('skill-context',name,time,{calls:1,chars:value.chars,estimatedTokens:value.tokens});
      }
    },
    finish(){if(!linked)throw new Error('identity-mismatch');return {initial,usage:[...usage.values()],activity:[...activity.values()],malformed,usageEvents,composition:composition.finish()};},
  };
}
