export const providerId='019a62fe-0000-7000-8000-000000000001';
export const record=(type,payload,minute=0)=>({type,payload,timestamp:`2026-11-08T01:${String(minute).padStart(2,'0')}:00.000Z`});
export const message=(role,text)=>({type:'message',role,content:[{type:role==='assistant'?'output_text':'input_text',text}]});
export function rolloutFixture(){
  const output='Build log: repeated diagnostic evidence.\n'.repeat(400);
  return [
    record('session_meta',{id:providerId,cwd:'/workspace',base_instructions:{text:'Follow the project instructions. '.repeat(20)}}),
    record('turn_context',{turn_id:'turn-a',cwd:'/workspace'}),
    record('response_item',message('user','Implement a compact context dashboard.')),
    record('response_item',message('user','<skill>\nA detailed injected guide.\n'.repeat(30))),
    record('response_item',{type:'function_call',call_id:'call-a',name:'exec_command',arguments:'{"cmd":"npm run build"}'}),
    record('response_item',{type:'function_call_output',call_id:'call-a',output}),
    record('event_msg',{type:'token_count',info:{last_token_usage:{input_tokens:12000,output_tokens:100,cached_input_tokens:1000,total_tokens:12100}}}),
    record('turn_context',{turn_id:'turn-b',cwd:'/workspace'},1),
    record('response_item',{type:'function_call',call_id:'call-b',name:'exec_command',arguments:'{"cmd":"npm run build"}'},1),
    record('response_item',{type:'function_call_output',call_id:'call-b',output},1),
    record('response_item',message('assistant','The build succeeded.'),1),
    record('event_msg',{type:'token_count',info:{last_token_usage:{input_tokens:22000,output_tokens:150,cached_input_tokens:8000,total_tokens:22150}}},1),
  ];
}
