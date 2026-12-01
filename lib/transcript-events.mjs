import {dayOf} from './macro-events.mjs';
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const name=v=>typeof v==='string'&&v.length>0&&v.length<=200?v:null;
const codex=b=>b==='codex'||b==='codex-cli';

/** Consume usage metadata for every backend; unknown usage is never synthesized. */
export function createTranscriptParser({excludeCodex=false}={}){
  const usage=new Map(),seen=new Set();let malformed=0,unmeasured=0;
  function add(day,model,b,input,output,cached){
    const key=JSON.stringify([day,model,b]),r=usage.get(key)??{day,model,backend:b,input:0,output:0,cached:0,cacheInput:0,cacheKnown:0,requests:0};
    r.input+=input;r.output+=output;r.requests++;
    if(cached!==null&&cached<=input){r.cached+=cached;r.cacheInput+=input;r.cacheKnown++;}
    usage.set(key,r);
  }
  return {
    push(line){
      let e;try{e=JSON.parse(line);}catch{malformed++;return;}
      if(!e||e.role!=='assistant')return;
      const b=name(e.modelExecution?.backend);
      if(!b){unmeasured++;return;}
      if(excludeCodex&&codex(b))return;
      const day=dayOf(e.createdAt);if(!day||!name(e.id)||seen.has(e.id))return;seen.add(e.id);
      const n=e.content?.usage,u=e.usage;
      // Native Claude modelUsage assigns its per-invocation totals to each model,
      // including helper models; do not assign the whole result to the last model.
      if(b==='claude-code'&&e.content?.modelUsage&&typeof e.content.modelUsage==='object'){
        const entries=Object.entries(e.content.modelUsage);
        if(entries.length&&entries.every(([m,v])=>name(m)&&v&&['inputTokens','outputTokens','cacheReadInputTokens','cacheCreationInputTokens'].every(k=>count(v[k])!==null))){
          for(const [m,v] of entries)add(day,m,b,v.inputTokens+v.cacheReadInputTokens+v.cacheCreationInputTokens,v.outputTokens,v.cacheReadInputTokens);
          return;
        }
      }
      let input=count(u?.input_tokens)??count(n?.inputTokens)??count(n?.input_tokens),output=count(u?.output_tokens)??count(n?.outputTokens)??count(n?.output_tokens);
      let cached=count(u?.cached_input_tokens)??count(n?.cachedInputTokens)??count(n?.cache_read_input_tokens)??count(n?.cached_input_tokens);
      if(input===null||output===null){unmeasured++;return;}
      // Claude native and OpenCode input counters exclude cache reads. Normalized
      // local-llm/OpenRouter/Codex input already includes cached input.
      if(b==='claude-code'&&count(n?.input_tokens)!==null){input+=count(n.cache_read_input_tokens)??0;input+=count(n.cache_creation_input_tokens)??0;}
      if(b==='opencode')input+=cached??0;
      const model=name(e.modelExecution?.effectiveModel)??name(e.content?.model)??'不明';
      add(day,model,b,input,output,cached);
    },
    finish(){return {usage:[...usage.values()],activity:[],malformed,unmeasured};},
  };
}
