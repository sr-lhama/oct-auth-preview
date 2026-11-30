/* Admin-only bilingual display. Visitor-facing content remains the delivered message. */
(function(){
'use strict';
const labels={en:'Inglês',es:'Espanhol',pt:'Português'};
const fields='translation_pt,translation_language,translation_checked_at';
const pending=new Map(),retryAfter=new Map();
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
function key(m){return [m.translation_pt,m.translation_language,m.translation_checked_at];}
function render(item,m){
 if(m.attachment_name||!['user','staff'].includes(m.role))return;
 if(m.translation_language&&m.translation_language!=='pt'&&m.translation_pt){
  const box=el('div','oct-chat-translation');
  box.append(el('small','oct-chat-translation-label',m.role==='staff'?'Sua mensagem original · Português':'Tradução automática · Português'),el('p','',m.translation_pt));
  item.append(box);
 }else if(m.role==='user'&&!m.translation_language){
  item.append(el('small','oct-chat-translation-status',m.translation_checked_at?'Tradução pendente ou indisponível · original acima':'Traduzindo para português…'));
 }
}
async function hydrate(client,id,messages,refresh){
 if(pending.has(id)||Date.now()<(retryAfter.get(id)||0))return;
 const cutoff=Date.now()-120000;
 const ids=messages.filter(m=>m.role==='user'&&!m.attachment_name&&!m.translation_language&&(!m.translation_checked_at||Date.parse(m.translation_checked_at)<cutoff)).slice(-2).map(m=>String(m.id));
 if(!ids.length)return;
 const run=(async()=>{
  try{const {data,error}=await client.functions.invoke('oct-llama-translate',{body:{type:'incoming',conversation_id:id,ids}});
   if(error||!data?.ok)throw Error('translation');
   if(!data.count)retryAfter.set(id,Date.now()+30000);
  }catch{retryAfter.set(id,Date.now()+30000);}
  finally{pending.delete(id);refresh?.();}
 })();
 pending.set(id,run);
}
async function send(client,id,text,requestId){
 const {data,error}=await client.functions.invoke('oct-llama-translate',{body:{type:'send',conversation_id:id,text,request_id:requestId}});
 if(error||!data?.ok)throw Error('translation_send');
 return data;
}
window.OCTChatTranslation={fields,key,render,hydrate,send,labels};
})();
