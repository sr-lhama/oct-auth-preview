/* Protected admin chat console. RLS, not the browser, authorizes access. */
window.showOCTLlama=async function(root,client){
 if(!root)return;
 root.classList.add('oct-llama-console');root.replaceChildren();
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const button=(label,cls='btn secondary')=>{const b=el('button',cls,label);b.type='button';return b;};
 const head=el('div','llama-admin-head');const title=el('div');title.append(el('h3','','Conversas do Sr. Lhama'),el('p','','Acompanhe os visitantes, encaminhamentos e consumo da IA.'));const refresh=button('↻ Atualizar');head.append(title,refresh);
 const msg=el('p','llama-admin-notice');msg.setAttribute('role','status');
 const stats=el('div','llama-admin-stats');
 const settings=el('form','llama-admin-settings');const settingTitle=el('h4','','Configuração de IA');const toggle=el('input');toggle.type='checkbox';const label=el('label','llama-admin-toggle');label.append(toggle,el('span','','Habilitar respostas inteligentes pela API OpenAI'));
 const limit=el('input');limit.type='number';limit.min=1;limit.max=100;limit.required=true;limit.value=30;const limitLabel=el('label','llama-admin-limit');limitLabel.append(el('span','','Limite de chamadas por dia (1–100)'),limit);
 const save=el('button','btn','Salvar configurações');save.type='submit';settings.append(settingTitle,label,limitLabel,save,el('p','','Por padrão, o atendimento guiado funciona sem API paga. A IA exige OPENAI_API_KEY nos Secrets das Edge Functions do Supabase. Se a chave estiver ausente, houver falha ou o limite for alcançado, o chat usa o atendimento guiado. O limite conta chamadas reservadas, não dólares.'));
 const layout=el('div','llama-admin-layout'),left=el('div','llama-admin-list'),right=el('div','llama-admin-detail');const filter=el('select');[['all','Todas'],['human','Solicitaram atendimento'],['open','Abertas'],['resolved','Resolvidas']].forEach(([v,t])=>{const o=el('option','',t);o.value=v;filter.append(o)});const list=el('div','llama-admin-rows');left.append(filter,list);layout.append(left,right);
 root.append(head,msg,stats,settings,layout);
 let rows=[],selected=null,version=0;const fmt=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/New_York'});
 const names={open:'Aberta',human:'Atendimento humano',resolved:'Resolvida'};
 function notice(text,error=false){msg.textContent=text;msg.classList.toggle('error',error);}
 function metric(name,num){const box=el('div','llama-admin-stat');box.append(el('small','',name),el('strong','',String(num??'—')));return box;}
 function drawList(){list.replaceChildren();const filtered=rows.filter(r=>filter.value==='all'||r.status===filter.value);if(!filtered.length)list.append(el('p','','Nenhuma conversa nesta categoria.'));for(const row of filtered){const b=button('','llama-admin-row');b.classList.toggle('selected',selected===row.id);b.append(el('strong','','#'+row.id.slice(0,8)+' · '+row.language.toUpperCase()),el('span','llama-admin-status '+row.status,names[row.status]||row.status),el('small','',fmt.format(new Date(row.updated_at))+' · '+row.request_count+' interações'));b.onclick=()=>select(row.id);list.append(b);}}
 async function select(id){
  selected=id;drawList();const v=++version;right.replaceChildren(el('p','','Carregando conversa…'));
  const row=rows.find(r=>r.id===id);if(!row)return;
  const {data,error}=await client.from('oct_llama_messages').select('id,role,content,created_at,action').eq('conversation_id',id).order('id').limit(150);
  if(v!==version||!root.isConnected)return;
  if(error){right.replaceChildren(el('p','','Não foi possível consultar a conversa.'));return;}
  const top=el('div','llama-admin-detail-head');top.append(el('h4','','Conversa #'+id.slice(0,8)));
  const status=el('select');Object.entries(names).forEach(([key,name])=>{const o=el('option','',name);o.value=key;o.selected=key===row.status;status.append(o);});
  status.onchange=async()=>{const result=await client.from('oct_llama_conversations').update({status:status.value}).eq('id',id);if(result.error){notice('Não foi possível alterar o status.',true);status.value=row.status;return;}row.status=status.value;drawList();notice('Status atualizado.');};
  top.append(status);
  const history=el('div','llama-admin-history');for(const m of data||[]){const item=el('div','llama-admin-message '+m.role);item.append(el('small','',(m.role==='user'?'Visitante':m.role==='staff'?'Equipe OCT':'Sr. Lhama')+' · '+fmt.format(new Date(m.created_at))),el('p','',m.content));if(m.action&&m.action!=='none')item.append(el('small','','Ação: '+m.action));history.append(item);}
  const form=el('form','llama-admin-reply'),input=el('textarea');input.placeholder='Digite uma resposta para o visitante';input.maxLength=2500;input.required=true;input.rows=3;const send=el('button','btn','Responder no chat');send.type='submit';form.append(input,send,el('small','','A mensagem será exibida no chat original do visitante. Não envia e-mail nem altera pedidos.'));
  form.onsubmit=async e=>{e.preventDefault();const text=input.value.trim();if(!text)return;send.disabled=true;const {error}=await client.from('oct_llama_messages').insert({conversation_id:id,role:'staff',content:text});if(error){notice('Não foi possível enviar a resposta.',true);send.disabled=false;return;}if(row.status!=='human'){const {error}=await client.from('oct_llama_conversations').update({status:'human'}).eq('id',id);if(!error)row.status='human';}notice('Resposta registrada no chat.');await select(id);};
  right.replaceChildren(top,history,form);history.scrollTop=history.scrollHeight;
 }
 async function load(){
  refresh.disabled=true;notice('Carregando…');const now=new Date();const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const [c,s,d,total,human,open]=await Promise.all([
   client.from('oct_llama_conversations').select('id,language,status,created_at,updated_at,request_count,ai_count').order('updated_at',{ascending:false}).limit(100),
   client.from('oct_llama_settings').select('ai_enabled,daily_ai_limit').eq('id',1).single(),
   client.from('oct_llama_daily').select('requests,ai_calls').eq('day',today).maybeSingle(),
   client.from('oct_llama_conversations').select('id',{count:'exact',head:true}),
   client.from('oct_llama_conversations').select('id',{count:'exact',head:true}).eq('status','human'),
   client.from('oct_llama_conversations').select('id',{count:'exact',head:true}).eq('status','open')
  ]);
  if(!root.isConnected)return;refresh.disabled=false;
  if([c,s,d,total,human,open].some(x=>x.error)||!s.data){notice('Dados não disponíveis. Confirme seu acesso de administrador e a conexão com o Supabase.',true);return;}
  rows=c.data||[];toggle.checked=s.data.ai_enabled;limit.value=s.data.daily_ai_limit;
  stats.replaceChildren(metric('Conversas',total.count),metric('Abertas',open.count),metric('Atendimento humano',human.count),metric('Interações hoje',d.data?.requests||0),metric('IA hoje',String(d.data?.ai_calls||0)+' / '+s.data.daily_ai_limit));
  notice('Mostrando até 100 conversas recentes.');drawList();
  if(selected&&rows.some(r=>r.id===selected))await select(selected);else right.replaceChildren(el('p','','Selecione uma conversa para acompanhar o histórico e responder.'));
 }
 filter.onchange=drawList;refresh.onclick=load;
 settings.onsubmit=async e=>{e.preventDefault();const n=Number(limit.value);if(!Number.isInteger(n)||n<1||n>100)return;if(toggle.checked&&!confirm('Ativar API OpenAI? Chamadas podem gerar cobrança na sua conta OpenAI. O limite diário será aplicado.'))return;save.disabled=true;const result=await client.from('oct_llama_settings').update({ai_enabled:toggle.checked,daily_ai_limit:n}).eq('id',1);save.disabled=false;if(result.error){notice('Não foi possível salvar as configurações.',true);return;}await load();notice('Configurações salvas.');};
 await load();
};
