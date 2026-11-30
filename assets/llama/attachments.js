/* Private chat attachments: render only verified raster images, never active documents. */
(function(){
'use strict';
const bucket='oct-chat-attachments', maxBytes=10*1024*1024;
const raster=new Set(['image/png','image/jpeg','image/gif','image/webp']);
const cache=new Map();
let generation=0;
const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
function matchesMime(bytes,mime){
 const starts=(seq,offset=0)=>seq.every((x,i)=>bytes[offset+i]===x);
 const ascii=(s,offset=0)=>starts(Array.from(s,c=>c.charCodeAt(0)),offset);
 return mime==='image/png'?starts([137,80,78,71,13,10,26,10]):
 mime==='image/jpeg'?starts([255,216,255]):
 mime==='image/gif'?(ascii('GIF87a')||ascii('GIF89a')):
 mime==='image/webp'?(ascii('RIFF')&&ascii('WEBP',8)):false;
}
function trim(){
 if(cache.size<=16)return;
 const visible=new Set(Array.from(document.querySelectorAll('.oct-chat-image-link'),a=>a.href));
 for(const [key,value] of cache){
  if(cache.size<=16)break;
  if(value.url&&!visible.has(value.url)){URL.revokeObjectURL(value.url);cache.delete(key);}
 }
}
function clear(){
 generation++;
 for(const value of cache.values())if(value.url)URL.revokeObjectURL(value.url);
 cache.clear();
}
function preview(client,m){
 const mime=m.attachment_mime, key=m.attachment_path+'|'+mime;
 if(!raster.has(mime))return Promise.reject(Error('unsupported type'));
 if(cache.has(key)){const entry=cache.get(key);cache.delete(key);cache.set(key,entry);return entry.promise;}
 const entry={}, epoch=generation;
 entry.promise=(async()=>{
  const {data,error}=await client.storage.from(bucket).download(m.attachment_path);
  if(error||!data||!data.size||data.size>maxBytes)throw Error('invalid attachment');
  const header=new Uint8Array(await data.slice(0,16).arrayBuffer());
  if(!matchesMime(header,mime)||epoch!==generation)throw Error('invalid image');
  entry.url=URL.createObjectURL(new Blob([data],{type:mime}));
  return entry.url;
 })().catch(err=>{if(cache.get(key)===entry)cache.delete(key);throw err;});
 cache.set(key,entry);
 return entry.promise;
}
function render(client,m,notice){
 const wrap=node('div','oct-chat-attachment');
 const filename=m.attachment_name||'Arquivo';
 if(raster.has(m.attachment_mime)){
  const box=node('div','oct-chat-image-box'),status=node('span','oct-chat-image-status','Carregando imagem…');
  box.append(status);wrap.append(box);
  function failed(){
   status.textContent='Prévia indisponível. ';
   const retry=node('button','oct-chat-image-retry','Tentar novamente');retry.type='button';retry.onclick=load;
   status.append(retry);box.replaceChildren(status);
  }
  function load(){
   status.textContent='Carregando imagem…';box.replaceChildren(status);
   preview(client,m).then(url=>{
    if(!wrap.isConnected)return;
    const link=node('a','oct-chat-image-link');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.title='Abrir imagem em nova aba';link.setAttribute('aria-label','Abrir '+filename+' em nova aba');
    const img=node('img','oct-chat-image-preview');img.alt=filename;img.decoding='async';img.addEventListener('error',failed,{once:true});
    const label=node('span','oct-chat-image-caption','Abrir imagem em nova aba ↗');
    link.append(img,label);box.replaceChildren(link);img.src=url;trim();
   }).catch(()=>{if(wrap.isConnected)failed();});
  }
  load();
 }
 const download=node('button','oct-live-file','📎 '+filename+' · Baixar');download.type='button';
 download.onclick=async()=>{
  download.disabled=true;
  try{
   const {data,error}=await client.storage.from(bucket).createSignedUrl(m.attachment_path,60,{download:filename});
   if(error||!data?.signedUrl)throw Error('download');
   const link=node('a');link.href=data.signedUrl;link.download='';link.rel='noopener noreferrer';document.body.append(link);link.click();link.remove();
  }catch{notice('Não foi possível baixar o anexo.',true);}
  finally{download.disabled=false;}
 };
 wrap.append(download);return wrap;
}
window.OCTChatAttachments={render,clear};
window.addEventListener('pagehide',event=>{if(!event.persisted)clear();});
})();
