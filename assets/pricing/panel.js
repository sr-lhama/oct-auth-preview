(function(){
"use strict";
const sizes=["XS","S","M","L","XL","2XL","3XL","4XL","5XL","6XL"];
const styles=[["64000","Gildan 64000"],["6210","Next Level 6210"],["TT11","Team 365 TT11"],["TT11L","Team 365 TT11L"],["TT21","Team 365 TT21"]];
const cfgFields=[
 ["laborRate","Mão de obra / hora","",.01],["overheadHourly","Despesas operacionais / hora","",.01],
 ["setupMinutes","Preparação por pedido (min)","",.1],["handlingMinutes","Manuseio por peça (min)","",.1],["pressMinutes","Tempo por aplicação DTF (min)","",.1],
 ["artMinutes","Preparação de arte (min)","",.1],["packagingUnit","Embalagem / peça","",.01],["lossPct","Reserva de peças (%)","",.1],
 ["gap","Espaçamento de corte (in)","",.01],["margin","Margem lateral (in)","",.01],
 ["garmentShipping","Frete de compra S&S","",.01],["garmentTaxPct","Imposto compra vestuário (%)","",.01],
 ["dtfShipping","Frete / retirada Toucan","",.01],["dtfTaxPct","Imposto compra DTF (%)","",.01],
 ["rushCost","Sobretaxa interna de urgência","",.01],["feePct","Taxa pagamento (%)","",.01],["feeFixed","Taxa fixa pagamento","",.01],
 ["salesTaxPct","Sales tax (%)","",.01],["customerShippingCost","Custo de envio ao cliente","",.01],["customerShipping","Frete cobrado do cliente","",.01],
 ["targetMarginPct","Margem alvo (%)","",.1],["minMarginPct","Margem mínima (%)","",.1],["rounding","Arredondar preço unitário para múltiplo de","",.01]
];
const permanent=new Set(["laborRate","overheadHourly","setupMinutes","handlingMinutes","pressMinutes","artMinutes","packagingUnit","lossPct","gap","margin","feePct","feeFixed","targetMarginPct","minMarginPct","rounding"]);
const money=v=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(v);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const field=([key,label,initial,step])=>'<label>'+esc(label)+'<input type="number" step="'+step+'" min="0" name="'+key+'" value="'+esc(initial)+'" required></label>';
window.showOCTPricing=async function(target,client){
 let variants=[],layoutPrice=null,lookupAt=null,revision=0;
 target.classList.remove("placeholder");target.style.cssText="display:block;text-align:left";
 target.innerHTML='<div class="oct-pricing"><div class="oct-pricing-banner"><small>ORLANDO CUSTOM TEES · SMART PRICING</small><h2>Simulador interno</h2><p>Valide custos, aproveitamento DTF, margem e descontos antes de criar um estimate. Não altera preços públicos, pedidos nem pagamentos.</p></div><p id="pricingStatus" role="status">Carregando tabela Toucan e parâmetros…</p><form id="pricingForm"><section><h3>1 · Camisetas / S&S Activewear</h3><div class="pricing-grid"><label>Modelo<select name="style">'+styles.map(s=>'<option value="'+s[0]+'">'+s[1]+'</option>').join("")+'</select></label><label>Cor (S&S)<select name="color" disabled><option>Consulta S&S necessária</option></select></label><label>Cor manual (se API indisponível)<input name="manualColor" type="text" maxlength="80" placeholder="Ex.: Black" required></label><div><button type="button" class="btn" id="pricingLookup">Consultar S&S</button><p id="pricingSS" role="status">Ou confirme manualmente os custos atuais por tamanho.</p></div></div><div class="pricing-scroll"><table><thead><tr><th>Tamanho</th><th>Quantidade</th><th>Custo unitário confirmado ($)</th><th>Estoque consultado</th></tr></thead><tbody>'+sizes.map(s=>'<tr><td>'+s+'</td><td><input aria-label="Quantidade '+s+'" name="qty_'+s+'" type="number" min="0" max="500" step="1" value="0"></td><td><input aria-label="Custo '+s+'" name="cost_'+s+'" type="number" min=".01" step=".01" placeholder="Confirmar"></td><td id="stock_'+s+'">—</td></tr>').join("")+'</tbody></table></div><label class="pricing-check"><input type="checkbox" name="costConfirmed" required> Confirmei o custo e a disponibilidade das peças; frete, descontos e estoque serão revalidados antes da venda.</label></section><section><h3>2 · Estampas DTF (polegadas)</h3><div class="pricing-grid">'+[["Front / peito",3.5,3.5,true],["Back / costas",12,12,false],["Sleeve / manga",3.5,3.5,false]].map(([label,w,h,selected],i)=>'<div class="pricing-print"><label class="pricing-check"><input type="checkbox" name="print_'+i+'" '+(selected?'checked':'')+'> '+label+'</label><div class="pricing-grid"><label>Largura<input name="w_'+i+'" type="number" min=".1" step=".1" value="'+w+'"></label><label>Altura<input name="h_'+i+'" type="number" min=".1" step=".1" value="'+h+'"></label></div></div>').join("")+'</div><details><summary>Tabela Toucan registrada</summary><div id="pricingToucan"></div></details><label class="pricing-check"><input type="checkbox" name="dtfConfirmed" required> Confirmei a tabela, espaçamentos, frete e imposto do fornecedor para esta simulação.</label></section><section><h3>3 · Produção, taxas e margem</h3><p>Preencha todos os campos, inclusive valores zero quando realmente não há custo. Os valores pré-preenchidos são referências a confirmar.</p><div class="pricing-grid">'+cfgFields.map(field).join("")+'</div><button type="button" class="btn secondary" id="pricingSave">Salvar parâmetros gerais confirmados</button><p id="pricingSaveStatus" role="status"></p><label class="pricing-check"><input type="checkbox" name="configConfirmed" required> Confirmei tempos, taxas, despesas e margem para este cálculo.</label></section><section><h3>4 · Política comercial</h3><label>Preço unitário negociado (opcional)<input type="number" name="proposed" step=".01" min=".01" placeholder="Usar valor sugerido"></label><button id="pricingCalculate" class="btn" type="submit" disabled>Calcular preço seguro</button></section></form><div id="pricingResult" aria-live="polite"></div></div>';
 const f=target.querySelector("form"),status=target.querySelector("#pricingStatus"),result=target.querySelector("#pricingResult"),ssMsg=target.querySelector("#pricingSS");
 const el=n=>f.elements.namedItem(n);
 const clearResults=()=>{revision++;result.replaceChildren();};
 const resetCosts=()=>{variants=[];lookupAt=null;sizes.forEach(s=>{el("cost_"+s).value="";target.querySelector("#stock_"+s).textContent="—";});el("color").innerHTML="<option>Consulta S&S necessária</option>";el("color").disabled=true;el("manualColor").disabled=false;el("manualColor").required=true;el("costConfirmed").checked=false;clearResults();};
 const populate=()=>{const color=el("color").value;for(const s of sizes){const candidates=variants.filter(v=>v.color===color&&v.size.toUpperCase()===s);const row=candidates.length===1?candidates[0]:null;el("cost_"+s).value=row?Math.max(row.price,row.regularPrice).toFixed(2):"";target.querySelector("#stock_"+s).textContent=row?String(row.stock)+(row.warehouses?.length?" · "+row.warehouses.filter(w=>w.stock>0&&!w.dropship&&!w.fullCaseOnly).map(w=>w.warehouse+": "+w.stock).join(", "):""):"—";}el("costConfirmed").checked=false;clearResults();};
 el("style").onchange=resetCosts;el("color").onchange=populate;
 f.addEventListener("input",e=>{
   clearResults();
   const n=e.target.name||"";
   if(n.startsWith("qty_")||n.startsWith("cost_")||n==="manualColor")el("costConfirmed").checked=false;
   if(/^(print_|w_|h_)/.test(n)||["gap","margin","dtfShipping","dtfTaxPct"].includes(n))el("dtfConfirmed").checked=false;
   if(cfgFields.some(([k])=>k===n))el("configConfirmed").checked=false;
 });f.addEventListener("change",clearResults);
 target.querySelector("#pricingLookup").onclick=async()=>{
  resetCosts();const requested=el("style").value;const b=target.querySelector("#pricingLookup");b.disabled=true;ssMsg.textContent="Consultando fornecedor…";
  try{const {data,error}=await client.functions.invoke("oct-pricing-ss",{body:{style:requested}});
   if(!target.isConnected||requested!==el("style").value)return;
   if(error||!data?.variants?.length){let code;try{code=(await error?.context?.json())?.error;}catch{}ssMsg.textContent=code==="SS_CREDENTIALS_MISSING"?"Credenciais da S&S ainda não configuradas no servidor. Informe custos manualmente.":"S&S indisponível ou não configurada. Informe custos manualmente; não são preenchidos valores antigos.";return;}
   variants=data.variants;lookupAt=data.checkedAt;const colors=[...new Set(variants.map(v=>v.color))].sort();el("color").innerHTML=colors.map(c=>'<option>'+esc(c)+'</option>').join("");el("color").disabled=false;el("manualColor").disabled=true;el("manualColor").required=false;populate();ssMsg.textContent="Consulta concluída. Usamos o maior entre custo da conta e preço unitário regular para não depender de promoções. Confirme frete e estoque por depósito.";
  }catch{ssMsg.textContent="Não foi possível consultar S&S. Use custos confirmados manualmente.";}finally{b.disabled=false;}
 };
 target.querySelector("#pricingSave").onclick=async()=>{
  const out=target.querySelector("#pricingSaveStatus");if(!el("configConfirmed").checked){out.textContent="Confirme os parâmetros antes de salvar.";return;}
  const values={};for(const k of permanent){const v=el(k).value;if(v===""||!el(k).checkValidity()){out.textContent="Preencha valores válidos para todos os parâmetros gerais.";return;}values[k]=Number(v);}
  const {error}=await client.from("oct_pricing_settings").upsert({id:1,settings:values,updated_at:new Date().toISOString()});
  out.textContent=error?"Não foi possível salvar as configurações.":"Parâmetros gerais salvos.";
 };
 try{
  const [supplier,settings,config]=await Promise.all([client.from("dtf_suppliers").select("name,details").eq("id","toucan").eq("active",true).single(),client.from("oct_pricing_settings").select("settings").eq("id",1).maybeSingle(),client.functions.invoke("oct-pricing-calculate",{body:{action:"defaults"}})]);
  if(!target.isConnected)return;
  if(config.error||!config.data?.defaults){status.textContent="Serviço privado de cálculo indisponível. Cálculo bloqueado.";return;}
  for(const [k,v] of Object.entries(config.data.defaults)){if(el(k)&&typeof v==="number")el(k).value=v;}
  if(settings.data?.settings){for(const k of permanent){const v=settings.data.settings[k];if(typeof v==="number"&&Number.isFinite(v))el(k).value=v;}}
  if(supplier.error||!Array.isArray(supplier.data?.details?.sheets)||!supplier.data.details.sheets.length){status.textContent="Tabela Toucan indisponível. Cálculo bloqueado.";return;}
  layoutPrice=supplier.data.details.sheets;
  target.querySelector("#pricingToucan").innerHTML="<table><tbody>"+layoutPrice.map(s=>"<tr><td>22 × "+esc(s.length)+" in</td><td>"+money(s.price)+"</td></tr>").join("")+"</tbody></table><p>Referência registrada: "+esc(supplier.data.details.notes||"")+"</p>";
  status.textContent="Tabela Toucan carregada. Confirme preços e despesas antes de calcular.";target.querySelector("#pricingCalculate").disabled=false;
 }catch{status.textContent="Falha ao carregar os dados. Cálculo bloqueado.";return;}
 f.onsubmit=async e=>{
  e.preventDefault();clearResults();if(!f.reportValidity())return;
  try{
   if(lookupAt && Date.now()-Date.parse(lookupAt)>15*60*1000)throw Error("Consulta S&S expirada. Atualize a consulta ou selecione novamente o modelo e informe custos manuais.");
   const items=sizes.filter(s=>Number(el("qty_"+s).value)>0).map(s=>{const v=variants.find(v=>v.color===el("color").value&&v.size.toUpperCase()===s);const cost=el("cost_"+s).value;if(v&&Number(cost)<Math.max(v.price,v.regularPrice))throw Error("Custo de "+s+" abaixo da referência S&S. Revise o valor.");const stock=v?.warehouses?.length?Math.min(v.stock,v.warehouses.filter(w=>!w.dropship&&!w.fullCaseOnly).reduce((n,w)=>n+w.stock,0)):v?.stock;return{size:s,qty:el("qty_"+s).value,cost,stock};});
   const prints=["Front","Back","Sleeve"].map((label,i)=>({label,w:el("w_"+i).value,h:el("h_"+i).value,enabled:el("print_"+i).checked})).filter(x=>x.enabled);
   const cfg=Object.fromEntries(cfgFields.map(([k])=>[k,el(k).value]));
   const button=target.querySelector("#pricingCalculate");button.disabled=true;result.textContent="Calculando no servidor privado…";
   let response; const submittedRevision=revision;
   try{response=await client.functions.invoke("oct-pricing-calculate",{body:{action:"calculate",source:lookupAt?"ss":"manual",confirmed:{cost:el("costConfirmed").checked,dtf:el("dtfConfirmed").checked,config:el("configConfirmed").checked},order:{style:el("style").value,color:el("color").disabled?el("manualColor").value:el("color").value,items,prints,proposedUnit:el("proposed").value},cfg}});}
   finally{button.disabled=false;}
   if(!target.isConnected||revision!==submittedRevision)return;
   if(response.error||!response.data?.result){let message;try{message=(await response.error?.context?.json())?.error;}catch{}throw Error(message||"Não foi possível calcular. Revise os dados ou tente novamente.");}
   const r=response.data.result;
   const state={OK:"SAUDÁVEL · margem alvo atingida",REVIEW:"ATENÇÃO · aprovação manual obrigatória",BLOCKED:"BLOQUEADO · abaixo da margem mínima"}[r.status];
   const breakdown=[["Camisetas (inclui reserva)",r.garments],["Frete S&S",r.garmentShipping],["Imposto compra S&S",r.garmentTax],["DTF",r.packing.cost],["Retirada/frete Toucan",r.dtfShipping],["Imposto compra DTF",r.dtfTax],["Mão de obra",r.labor],["Custos operacionais",r.overhead],["Arte",r.art],["Embalagem",r.packageCost],["Custo urgente",r.rush]];
   result.innerHTML='<section class="oct-pricing-result '+r.status+'"><h3>'+state+'</h3><p>Simulação interna · '+esc(styles.find(v=>v[0]===el("style").value)?.[1])+' · '+esc(el("color").disabled?el("manualColor").value:el("color").value)+' · '+r.qty+' peças vendidas / '+r.units+' compradas · '+Math.ceil(r.laborMinutes)+' min de produção</p><div class="pricing-grid">'+[["Preço alvo / unidade",money(r.recommended)],["Piso comercial / unidade",money(r.minimum)],["Preço simulado / unidade",money(r.proposed)],["Custo total",money(r.cost)],["Lucro estimado",money(r.profit)],["Margem",r.margin.toFixed(2)+"%"]].map(([k,v])=>'<div class="pricing-stat"><small>'+k+'</small><strong>'+v+'</strong></div>').join("")+'</div><table><tbody>'+breakdown.map(([k,v])=>'<tr><td>'+k+'</td><td>'+money(v)+'</td></tr>').join("")+'<tr><th>Taxa de pagamento estimada</th><td>'+money(r.paymentFee)+'</td></tr><tr><th>Subtotal</th><td>'+money(r.subtotal)+'</td></tr><tr><td>Sales tax estimado</td><td>'+money(r.salesTax)+'</td></tr><tr><td>Frete cliente</td><td>'+money(r.customerShipping)+'</td></tr><tr><th>Total cliente</th><td>'+money(r.total)+'</td></tr></tbody></table><h3>Gang sheets · '+r.packing.sheets.length+' folha(s)</h3><p>Layout estimado conservador; confira arte real antes de enviar à Toucan. '+(lookupAt?'S&S consultada em '+esc(new Date(lookupAt).toLocaleString()):'Custos manuais confirmados.')+'</p><div class="pricing-sheets">'+r.packing.sheets.map(s=>'<div><strong>22 × '+s.length+'″ · '+money(s.price)+'</strong><svg viewBox="0 0 22 '+s.length+'" role="img" aria-label="Preview gang sheet" style="width:100%;max-height:560px;background:#e6eef3;border:1px solid #9faeba">'+s.items.map(p=>'<rect x="'+p.x+'" y="'+p.y+'" width="'+p.w+'" height="'+p.h+'" fill="'+(p.label==="Back"?"#ec4899":p.label==="Front"?"#0891b2":"#d97706")+'" stroke="white" stroke-width=".1"><title>'+esc(p.label)+' '+p.w+' × '+p.h+'</title></rect>').join("")+'</svg></div>').join("")+'</div><p>Não cria nem envia estimate. Revise a arte, o estoque, os preços e impostos antes de confirmar.</p></section>';
  }catch(err){result.innerHTML='<section class="oct-pricing-result BLOCKED" role="alert">'+esc(err.message)+'</section>';}
 };
};
})();
