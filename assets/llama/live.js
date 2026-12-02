/* OCT Live Agent — authenticated admin-only conversation queue, Realtime + polling fallback. */
(function(){
'use strict';
const e=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
const button=(text,cls)=>{const b=e('button',cls,text);b.type='button';return b;};
const fmt=new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/New_York'});
const dateLabel=s=>{try{return fmt.format(new Date(s))}catch{return ''}};
const fields='id,language,status,updated_at,request_count,agent_read_count,visitor_name,visitor_email,visitor_phone,rating,agent_accepted_at,ended_at,transcript_status,channel,whatsapp_last_inbound_at';
const isWhatsApp = row => row?.channel === 'whatsapp';
const inReplyWindow = row => Date.now() - Date.parse(row.whatsapp_last_inbound_at) < 24 * 60 * 60 * 1000;
const canReply = row => row?.status === 'human' && row.agent_accepted_at && (!isWhatsApp(row) || inReplyWindow(row));
const sendLabels = { sending: 'Enviando…', accepted: 'Aceita pelo WhatsApp', delivered: 'Entregue', read: 'Lida', failed: 'Falha no envio', uncertain: 'Envio ainda sem confirmação' };
const sendErrors = { not_configured: 'A conexão de teste com o WhatsApp ainda precisa ser ativada.', window: 'A janela de 24 horas terminou. Aguarde uma nova mensagem do cliente.', closed: 'Abra o atendimento antes de responder.' };

async function sendWhatsApp(client, conversationId, text, requestId) {
 const { data, error } = await client.functions.invoke('oct-llama-whatsapp', {
  body: { conversation_id: conversationId, text, request_id: requestId },
 });
 if (error || !data?.ok) {
  const body = await error?.context?.json?.().catch(() => null);
  throw Error(sendErrors[body?.error] || 'Não foi possível confirmar o envio. Sua mensagem foi preservada.');
 }
 return data.status;
}

function animateLauncher(root, launcher, panel) {
 const base='https://orlandocustomtees.com/assets/images/sr-lhama-';
 const scenes={entrance:base+'entrance-v1.webp',idle:base+'idle-v1.webp',seated:base+'seated-v1.webp'};
 const seenKey='oct-admin-llama-entrance-v1';
 const pausedKey='oct-admin-llama-animation-paused';
 const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 const image=e('img','oct-live-mascot');
 image.alt='';
 image.decoding='async';
 image.draggable=false;
 const label=e('span','oct-live-mascot-label','Atendimento ao vivo');
 const toggle=button('Ⅱ','oct-live-mascot-toggle');
 toggle.hidden=true;
 launcher.prepend(image,label);
 root.insertBefore(toggle,panel);

 let scene='',transition=null,seen=false,paused=false,unavailable=false;
 const reduceMotion=()=>reduced?.matches||navigator.connection?.saveData===true;
 try{
  seen=sessionStorage.getItem(seenKey)==='1';
  paused=sessionStorage.getItem(pausedKey)==='1';
 }catch{}

 function clearScene(){
  clearTimeout(transition);
  scene='';
  image.onload=image.onerror=null;
  image.removeAttribute('src');
  delete launcher.dataset.mascot;
  toggle.hidden=true;
 }
 function update(){
  if(!panel.hidden||document.hidden||unavailable){clearScene();return;}
  const quiet=Boolean(reduceMotion());
  const next=paused||quiet?'seated':seen?'idle':'entrance';
  if(quiet||launcher.dataset.mascot===next)toggle.hidden=quiet;
  if(next===scene)return;
  clearTimeout(transition);
  scene=next;
  image.onload=()=>{
   launcher.dataset.mascot=next;
   toggle.hidden=Boolean(reduceMotion());
   if(next!=='entrance')return;
   seen=true;
   try{sessionStorage.setItem(seenKey,'1');}catch{}
   transition=setTimeout(update,10000);
  };
  image.onerror=()=>{
   if(next==='seated')unavailable=true;
   else paused=true;
   clearScene();
   update();
  };
  const action=paused?'Retomar a animação do Sr. Lhama':'Pausar a animação do Sr. Lhama';
  toggle.textContent=paused?'▶':'Ⅱ';
  toggle.title=action;
  toggle.setAttribute('aria-label',action);
  image.src=scenes[next];
 }
 toggle.onclick=()=>{
  paused=!paused;
  try{sessionStorage.setItem(pausedKey,paused?'1':'0');}catch{}
  update();
 };
 document.addEventListener('visibilitychange',update);
 reduced?.addEventListener?.('change',update);
 update();
 return {update,stop(){clearScene();document.removeEventListener('visibilitychange',update);reduced?.removeEventListener?.('change',update);}};
}
let api=null;
function start({client,playSound,soundEnabled,enableSound}){
 if(api)return api;
 const root=e('div','oct-live-agent');root.id='oct-live-agent';
 const launcher=button('','oct-live-launcher');launcher.setAttribute('aria-label','Abrir atendimento ao vivo');launcher.setAttribute('aria-expanded','false');
 const icon=e('img','oct-live-symbol');icon.src='assets/llama/avatar.webp';icon.alt='';const launchLabel=e('span','oct-live-launch-label','Atendimento ao vivo'),count=e('span','oct-live-count','0');count.hidden=true;launcher.append(icon,launchLabel,count);
 const panel=e('section','oct-live-panel');panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','OCT Atendimento ao vivo');
 const head=e('header','oct-live-head'),branding=e('div');const portrait=e('img','oct-live-avatar');portrait.src='assets/llama/avatar.webp';portrait.alt='';branding.append(e('small','','ORLANDO CUSTOM TEES'),e('strong','','Atendimento ao vivo'));const close=button('×','oct-live-close');close.setAttribute('aria-label','Minimizar atendimento');head.append(portrait,branding,close);
 const bar=e('div','oct-live-bar'),connection=e('span','oct-live-connection','Conectando…'),sound=button('♫ Ativar som','oct-live-sound');bar.append(connection,sound);
 const banner=e('p','oct-live-banner');banner.setAttribute('role','status');banner.hidden=true;
 const nav=e('div','oct-live-nav'),queueTab=button('Solicitações','oct-live-tab'),chatTab=button('Conversa','oct-live-tab');nav.append(queueTab,chatTab);
 const queue=e('div','oct-live-queue'),queueIntro=e('p','oct-live-intro','Atenda conversas do site e do WhatsApp.'),rows=e('div','oct-live-rows');queue.append(queueIntro,rows);
 const thread=e('div','oct-live-thread');thread.hidden=true;
 const threadHead=e('div','oct-live-thread-head'),threadTitle=e('div'),title=e('strong','','Selecione uma conversa'),subtitle=e('small','',''),resolve=button('Encerrar','oct-live-resolve');threadTitle.append(title,subtitle);threadHead.append(threadTitle,resolve);
 const content=e('div','oct-live-content');content.setAttribute('role','log');content.setAttribute('aria-live','polite');
 const form=e('form','oct-live-form'),input=e('textarea','oct-live-input');input.placeholder='Responda em português…';input.maxLength=2500;input.rows=2;input.setAttribute('aria-label','Resposta ao cliente');const send=e('button','oct-live-send','Enviar');send.type='submit';form.append(input,send);
 const foot=e('small','oct-live-foot','Sua resposta é traduzida para o idioma do cliente antes do envio.');thread.append(threadHead,content,form,foot);panel.append(head,bar,banner,nav,queue,thread);root.append(launcher,panel);document.body.append(root);
 const mascot=animateLauncher(root,launcher,panel);
 let list=[],selected=null,selectedRow=null,view='queue',notified=new Map(),polling=false,pendingRefresh=false,threadReading=false,threadDirty=false,lastMessageKey='',pendingSound=false,channel=null,pollTimer=null,refreshTimer=null,sending=false,stopped=false,drafts=new Map(),sendRequests=new Map(),requestEpoch=0,playingSound=false;
 function notice(text,error=false){banner.textContent=text;banner.hidden=!text;banner.classList.toggle('error',error);}
 function pendingTotal(){return list.filter(x=>x.status==='human'&&(!x.agent_accepted_at||x.request_count>x.agent_read_count)).length}
 function humanName(row){return row?(row.visitor_name || (isWhatsApp(row) && row.visitor_phone) || ('Visitante #'+row.id.slice(0,8).toUpperCase())):'Visitante';}
 function syncSoundButton(){sound.textContent=soundEnabled()?(pendingSound?'♫ Liberar áudio':'♫ Som do chat ativo'):'♫ Ativar som';sound.classList.toggle('pending',pendingSound||!soundEnabled());}
 async function alertSound(){if(playingSound)return;if(!soundEnabled()){syncSoundButton();return;}playingSound=true;try{await playSound();pendingSound=false;}catch{pendingSound=true;notice('Nova mensagem. Clique em “Liberar áudio” para ouvir o aviso.');}finally{playingSound=false;}syncSoundButton();}
 sound.onclick=async()=>{try{await enableSound();if(pendingSound)await alertSound();syncSoundButton();if(!pendingSound&&banner.textContent.includes('Liberar áudio'))notice('Áudio liberado.');}catch{notice('O navegador ainda bloqueia o áudio. Clique novamente em “Ativar som”.',true);}};
 function drawQueue(){
  const total=pendingTotal();count.hidden=!total;count.textContent=String(total);queueTab.textContent='Solicitações'+(total?' ('+total+')':'');
  rows.replaceChildren();
  if(!list.length){rows.append(e('p','oct-live-empty','Nenhum atendimento humano pendente.'));return;}
  for(const row of list){
   const unread=Math.max(0,row.request_count-row.agent_read_count),b=button('','oct-live-row');
   b.classList.toggle('unread',unread>0||!row.agent_accepted_at);b.classList.toggle('selected',selected===row.id);
   const avatar=e('span','oct-live-row-avatar','✦'),copy=e('span','oct-live-row-copy');copy.append(e('strong','',humanName(row)),e('small','',(isWhatsApp(row) ? 'WhatsApp' : row.language.toUpperCase())+' · '+dateLabel(row.updated_at)+' · '+(!row.agent_accepted_at?(isWhatsApp(row) ? 'Novo atendimento' : 'Nova chamada'):unread?'Nova mensagem':'Em atendimento')));
   const indicator=e('span','oct-live-row-indicator',!row.agent_accepted_at?'!':unread?String(unread):'›');b.append(avatar,copy,indicator);b.onclick=()=>openThread(row.id);rows.append(b);
  }
 }
 function setView(next){view=next;queue.hidden=next!=='queue';thread.hidden=next!=='thread';queueTab.setAttribute('aria-pressed',String(next==='queue'));chatTab.setAttribute('aria-pressed',String(next==='thread'));if(next==='thread'&&selected)refreshThread();}
 function openPanel(next='queue'){panel.hidden=false;launcher.setAttribute('aria-expanded','true');mascot.update();setView(next);syncSoundButton();}
 function minimize(){panel.hidden=true;launcher.setAttribute('aria-expanded','false');mascot.update();launcher.focus({preventScroll:true});}
 launcher.onclick=()=>panel.hidden?openPanel(selected?'thread':'queue'):minimize();close.onclick=minimize;queueTab.onclick=()=>setView('queue');chatTab.onclick=()=>{if(selected)setView('thread');else if(list.length)openThread(list[0].id);else setView('queue');};
 panel.addEventListener('keydown',ev=>{if(ev.key==='Escape')minimize()});
 function updateThreadHeader(row){
  selectedRow=row;
  const whatsapp = isWhatsApp(row);
  title.textContent = humanName(row);
  const status = row.status==='human' ? (row.agent_accepted_at ? 'Atendimento aceito' : 'Aguardando aceitação') : row.status==='resolved' ? 'Conversa encerrada' : 'Conversa guiada';
  const contact = whatsapp ? row.visitor_phone : row.visitor_email;
  subtitle.textContent = [whatsapp ? 'WhatsApp' : row.language.toUpperCase(), status, contact].filter(Boolean).join(' · ');
  input.placeholder = whatsapp ? 'Escreva sua resposta…' : 'Responda em português…';
  foot.textContent = whatsapp
   ? (inReplyWindow(row) ? 'A mensagem será enviada ao WhatsApp no idioma em que você escrever.' : 'A janela de 24 horas terminou. Aguarde uma nova mensagem do cliente.')
   : 'Sua resposta é traduzida para o idioma do cliente antes do envio.';
  resolve.textContent=row.status==='resolved'?'Encerrado':row.status==='human'&&row.agent_accepted_at?'Encerrar':'Aceitar atendimento';
  resolve.disabled=row.status==='resolved';input.disabled=!canReply(row);send.disabled=sending||input.disabled;
 }
 async function openThread(id){
  if(stopped)return;
  if(selected&&selected!==id)drafts.set(selected,input.value);
  selected=id;requestEpoch++;lastMessageKey='';selectedRow=list.find(x=>x.id===id)||null;input.value=drafts.get(id)||'';content.replaceChildren(e('p','oct-live-empty','Carregando conversa…'));title.textContent='Visitante #'+id.slice(0,8).toUpperCase();subtitle.textContent='';foot.textContent='';resolve.disabled=true;input.disabled=true;send.disabled=true;
  openPanel('thread');drawQueue();await refreshThread();
 }
 function renderMessages(messages){
  const next=JSON.stringify(messages.map(x=>[x.id,x.role,x.content,x.attachment_name,x.attachment_path,x.attachment_mime,x.attachment_size,x.whatsapp_status,...window.OCTChatTranslation.key(x)]));if(next===lastMessageKey)return;
  const nearBottom=content.scrollHeight-content.scrollTop-content.clientHeight<90;const first=!lastMessageKey;lastMessageKey=next;
  content.replaceChildren();
  for(const m of messages){const item=e('div','oct-live-message '+(m.role==='staff'?'agent':m.role==='user'?'customer':'bot'));item.append(e('small','',(m.role==='staff'?'Equipe OCT':m.role==='user'?'Cliente':'Sr. Lhama')+' · '+dateLabel(m.created_at)),e('p','',m.content));if(isWhatsApp(selectedRow)){if(sendLabels[m.whatsapp_status])item.append(e('small','',sendLabels[m.whatsapp_status]));}else window.OCTChatTranslation.render(item,m);if(m.attachment_path)item.append(window.OCTChatAttachments.render(client,m,notice));content.append(item);}
  if(!messages.length)content.append(e('p','oct-live-empty','Ainda não há mensagens.'));
  if(first||nearBottom)content.scrollTop=content.scrollHeight;
 }
 async function acknowledge(row,messages){
  if(panel.hidden||view!=='thread'||document.hidden||selected!==row.id||!row.agent_accepted_at)return;
  const lastInbound = Date.parse(row.whatsapp_last_inbound_at);
  const caughtUp = isWhatsApp(row) && messages.some(message => message.role==='user' && Date.parse(message.created_at)>=lastInbound);
  const n = caughtUp ? row.request_count : Math.min(row.request_count,messages.filter(message=>message.role==='user').length);
  if(n<=row.agent_read_count)return;
  const {error}=await client.from('oct_llama_conversations').update({agent_read_count:n}).eq('id',row.id).lt('agent_read_count',n);
  if(!error){row.agent_read_count=n;const q=list.find(x=>x.id===row.id);if(q)q.agent_read_count=Math.max(q.agent_read_count,n);drawQueue();}
 }
 async function refreshThread(){
  if(stopped||!selected||panel.hidden||view!=='thread')return;
  if(threadReading){threadDirty=true;return;}threadReading=true;const id=selected,epoch=requestEpoch;
  try{
   const [r,m]=await Promise.all([client.from('oct_llama_conversations').select(fields).eq('id',id).maybeSingle(),client.from('oct_llama_messages').select('id,role,content,created_at,attachment_name,attachment_path,attachment_size,attachment_mime,whatsapp_status,'+window.OCTChatTranslation.fields).eq('conversation_id',id).order('id',{ascending:false}).limit(160)]);
   if(stopped||id!==selected||epoch!==requestEpoch)return;
   if(r.error||m.error||!r.data){notice('Não foi possível sincronizar a conversa. Tentaremos novamente.',true);return;}
   const messages = (m.data || []).reverse();
   updateThreadHeader(r.data);renderMessages(messages);
   if (!isWhatsApp(r.data)) window.OCTChatTranslation.hydrate(client,id,messages,()=>{if(selected===id&&!stopped)refreshThread();});
   await acknowledge(r.data,messages);
  }catch{if(!stopped)notice('Conexão temporariamente indisponível. Tentaremos novamente.',true);}
  finally{threadReading=false;if(threadDirty){threadDirty=false;refreshThread();}}
 }
 async function refreshQueue(){
  if(stopped)return;if(polling){pendingRefresh=true;return;}polling=true;
  try{
   const {data,error}=await client.from('oct_llama_conversations').select(fields).eq('status','human').order('updated_at',{ascending:false}).limit(100);
   if(stopped)return;if(error)throw error;
   list=data||[];if(connection.textContent==='Reconectando…')connection.textContent='Sincronização automática';
   const fresh=list.filter(r=>(!r.agent_accepted_at||r.request_count>r.agent_read_count)&&r.request_count>(notified.get(r.id)??-1));for(const r of fresh)notified.set(r.id,r.request_count);
   // Don't steal another open conversation or lose the operator's draft.
   if(fresh.length){const newest=fresh[0];if(panel.hidden||view==='queue'||!selected||selectedRow?.status==='resolved'){openThread(newest.id);if(!newest.agent_accepted_at)notice('Cliente solicitou atendimento. Clique em Aceitar atendimento para começar.');}else if(selected!==newest.id){notice('Nova mensagem de outro cliente. Abra Solicitações para atender.');}else if(banner.hidden){notice('Nova mensagem recebida.');}alertSound();}
   drawQueue();if(selected&&!panel.hidden&&view==='thread')refreshThread();
  }catch{if(!stopped)connection.textContent='Reconectando…';}
  finally{polling=false;if(pendingRefresh){pendingRefresh=false;refreshQueue();}}
 }
 function schedule(){if(stopped||refreshTimer)return;refreshTimer=setTimeout(()=>{refreshTimer=null;refreshQueue()},120);}
 function wake(){if(!document.hidden){refreshQueue();syncSoundButton();}}
 function realtime(){try{channel=client.channel('oct-llama-live-agent').on('postgres_changes',{event:'*',schema:'public',table:'oct_llama_conversations'},schedule).on('postgres_changes',{event:'INSERT',schema:'public',table:'oct_llama_messages'},schedule).on('postgres_changes',{event:'UPDATE',schema:'public',table:'oct_llama_messages'},schedule).subscribe(status=>{connection.textContent=status==='SUBSCRIBED'?'Conectado · ao vivo':'Sincronização automática';if(status==='SUBSCRIBED')schedule();});}catch{connection.textContent='Sincronização automática';}}
 async function changeStatus(next,id){
  const patch=next==='human'?{status:'human',agent_accepted_at:new Date().toISOString()}:{status:'resolved',ended_at:new Date().toISOString()};const {error}=await client.from('oct_llama_conversations').update(patch).eq('id',id);if(error)throw error;
 }
 resolve.onclick=async()=>{if(!selected||!selectedRow)return;const id=selected;resolve.disabled=true;try{if(selectedRow.status==='resolved')return;const next=selectedRow.status==='human'&&selectedRow.agent_accepted_at?'resolved':'human';await changeStatus(next,id);notice(next==='resolved' ? (isWhatsApp(selectedRow) ? 'Atendimento pelo WhatsApp encerrado.' : 'Atendimento encerrado. O cliente poderá avaliar e solicitar uma cópia.') : 'Atendimento aceito. Você já pode responder.');await refreshQueue();await refreshThread();}catch{notice('Não foi possível alterar o atendimento.',true);}finally{resolve.disabled=selectedRow?.status==='resolved';}};
 form.onsubmit=async ev=>{
  ev.preventDefault();
  const text=input.value.trim(), id=selected, whatsapp=isWhatsApp(selectedRow);
  if(!text||!id||sending||!canReply(selectedRow))return;
  sending=true;send.disabled=true;
  try{
   let request=sendRequests.get(id);
   if(!request||request.text!==text){request={text,id:crypto.randomUUID()};sendRequests.set(id,request);}
   notice(whatsapp ? 'Enviando pelo WhatsApp…' : 'Traduzindo e enviando…');
   let result;
   if(whatsapp) result=await sendWhatsApp(client,id,text,request.id);
   else await window.OCTChatTranslation.send(client,id,text,request.id);
   if(result!=='sending')sendRequests.delete(id);
   if(result==='failed'){
    if(selected===id)notice('O WhatsApp recusou esta resposta. O rascunho está disponível para tentar de novo.',true);
   }else{
    if(drafts.get(id)?.trim()===text||!drafts.has(id))drafts.delete(id);
    if(selected===id){
     if(input.value.trim()===text)input.value='';
     notice(whatsapp
      ? (['uncertain','sending'].includes(result) ? 'Confira o histórico para acompanhar a confirmação do envio.' : 'Resposta aceita pelo WhatsApp.')
      : 'Mensagem enviada ao cliente no idioma dele.');
    }
   }
   await refreshThread();refreshQueue();
  }catch(error){
   if(selected===id)notice(whatsapp ? error.message : 'Não foi possível traduzir ou enviar. Sua mensagem foi preservada; tente novamente.',true);
  }finally{sending=false;send.disabled=!canReply(selectedRow);}
 };
 input.addEventListener('input',()=>{if(selected)drafts.set(selected,input.value);});
 input.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.shiftKey&&!ev.isComposing){ev.preventDefault();form.requestSubmit();}});
 document.addEventListener('visibilitychange',wake);window.addEventListener('online',wake);
 window.addEventListener('pagehide',()=>{if(channel)client.removeChannel(channel)}, {once:true});
 realtime();refreshQueue();pollTimer=setInterval(refreshQueue,3000);setView('queue');syncSoundButton();
 api={open:openThread,show:()=>openPanel('queue'),refresh:refreshQueue,onAudioReady:()=>{syncSoundButton();if(pendingSound&&soundEnabled())alertSound();},stop:()=>{stopped=true;clearInterval(pollTimer);clearTimeout(refreshTimer);if(channel)client.removeChannel(channel);document.removeEventListener('visibilitychange',wake);window.removeEventListener('online',wake);mascot.stop();root.remove();api=null;}};
 return api;
}
window.OCTLiveChat={start,open:id=>api?.open(id),show:()=>api?.show(),refresh:()=>api?.refresh(),onAudioReady:()=>api?.onAudioReady(),stop:()=>api?.stop()};
})();
