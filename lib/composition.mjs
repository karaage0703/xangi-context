import {createHash} from 'node:crypto';
export const COMPOSITION={instructions:'システム・実行指示',definitions:'記録されたツール定義',skills:'スキル・注入指示',user:'ユーザー入力',assistant:'応答',tool_calls:'ツール引数',tool_results:'ツール出力',summary:'圧縮サマリー'};
const text=v=>typeof v==='string'?v:Array.isArray(v)?v.map(text).filter(Boolean).join('\n'):v&&typeof v.text==='string'?v.text:'';
const zero=()=>Object.fromEntries(Object.keys(COMPOSITION).map(k=>[k,{chars:0,tokens:0}]));
/** Keep sizes and pinned digests only. No item text or private reasoning survives. */
export function createCompositionTracker(){
  let active=zero();const pins=new Map(),rows=new Map();
  const add=(category,body,pin)=>{
    if(!body){const old=pin&&pins.get(pin);if(old){active[old.category].chars-=old.chars;active[old.category].tokens-=old.tokens;pins.delete(pin);}return;}
    const digest=createHash('sha256').update(body).digest('hex').slice(0,24);
    if(!pin&&[...pins.values()].some(p=>p.digest===digest))return;
    const value={category,chars:[...body].length,tokens:Math.ceil(Buffer.byteLength(body)/4),digest};
    if(pin){const old=pins.get(pin);if(old){active[old.category].chars-=old.chars;active[old.category].tokens-=old.tokens;}pins.set(pin,value);}
    active[category].chars+=value.chars;active[category].tokens+=value.tokens;
    return value;
  };
  function response(p){
    if(p?.type==='message'){
      const body=text(p.content),category=['system','developer'].includes(p.role)?'instructions':p.role==='assistant'?'assistant':/^# AGENTS\.md instructions|<skills_instructions>|<skill>|<INSTRUCTIONS>/m.test(body)?'skills':'user';add(category,body);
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
        active=zero();for(const p of pins.values()){active[p.category].chars+=p.chars;active[p.category].tokens+=p.tokens;}
        if(Array.isArray(p.replacement_history))for(const item of p.replacement_history)response(item);
        else add('summary',text(p.message));
      }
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
