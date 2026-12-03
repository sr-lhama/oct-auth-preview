(function(){
"use strict";
const fields={consent_status:"Consentimento",customer_name:"Cliente",company_name:"Empresa",customer_email:"E-mail",customer_phone:"Telefone",email_confirmed:"E-mail confirmado",customer_language:"Idioma",business_segment:"Segmento",call_purpose:"Motivo",product_type:"Produto",garment_brand:"Marca",garment_model:"Modelo",requested_quantity:"Quantidade solicitada",agreed_quantity:"Quantidade acordada",garment_colors:"Cores",garment_sizes:"Tamanhos",printing_locations:"Estampas",artwork_available:"Arte disponível",artwork_received:"Arte recebida",requested_delivery_date:"Data solicitada",rush_order:"Urgência",delivery_method:"Entrega",reference_price_usd:"Preço de referência (não final)",minimum_order_accepted:"Mínimo aceito",estimate_requested:"Estimate solicitado",mockup_requested:"Mockup solicitado",existing_order_reference:"Pedido existente",customer_questions:"Perguntas",customer_objections:"Objeções",information_provided:"Informações fornecidas",lead_status:"Status",call_summary:"Resumo",missing_information:"Informações faltantes",next_actions:"Próximas ações"};
const statuses={awaiting_artwork:"Aguardando arte",ready_for_estimate:"Pronto para estimate",awaiting_information:"Aguardando informações",general_inquiry:"Consulta geral",existing_customer_support:"Suporte",not_interested:"Sem interesse",manual_review_required:"Revisão manual"};
const emailStatuses = {
  accepted: "Aviso aceito pelo serviço de e-mail.",
  email_unconfigured: "Serviço de e-mail indisponível.",
  retry_expired: "A janela de reenvio encerrou. Consulte a caixa de vendas para verificar a entrega.",
  provider_error: "O serviço de e-mail recusou o aviso.",
};
const transcriptStatuses = {
  telnyx_unconfigured: "A consulta à Telnyx ainda precisa de acesso à API.",
  not_found: "Esta conversa ainda não está disponível no histórico da Telnyx.",
  provider_error: "O histórico da Telnyx está indisponível no momento.",
};

function node(tag, text, parent) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  parent.append(element);
  return element;
}

function action(label, parent, handler) {
  const button = node("button", label, parent);
  button.type = "button";
  button.className = "btn secondary";
  button.onclick = async () => {
    button.disabled = true;
    try { await handler(button); } finally { button.disabled = false; }
  };
  return button;
}

async function invoke(client, row, actionName) {
  const { data, error } = await client.functions.invoke("oct-llama-phone", {
    body: { action: actionName, conversation_id: row.conversation_id },
  });
  if (error || !data) throw new Error("phone_action_unavailable");
  return data;
}

function renderCall(list, row, client) {
  const report = row.report || {};
  const authorized = row.consent_status === "granted";
  const detail = node("details", null, list);
  detail.className = "panel";
  detail.style.cssText = "margin:10px 0;padding:14px";
  const summary = node("summary", null, detail);
  summary.style.cursor = "pointer";
  const title = [report.customer_name || "Cliente não identificado", report.company_name].filter(Boolean).join(" · ");
  node("strong", authorized ? title : "Consentimento não confirmado", summary);
  const date = new Date(row.received_at).toLocaleString("pt-BR", { timeZone: "America/New_York" });
  node("p", date + " · " + (statuses[report.lead_status] || report.lead_status || "Revisão manual"), summary);
  const grid = node("dl", null, detail);
  grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;overflow-wrap:anywhere";
  for (const [key, label] of Object.entries(fields)) {
    if (!authorized && !["consent_status", "lead_status"].includes(key)) continue;
    const cell = node("div", null, grid);
    node("dt", label, cell).style.fontWeight = "bold";
    node("dd", report[key] || "Não informado", cell).style.cssText = "margin:4px 0;white-space:pre-wrap";
  }
  if (!authorized) return;

  const actions = node("div", null, detail);
  actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
  const notice = node("p", "", detail);
  notice.setAttribute("role", "status");
  const transcriptSection = node("section", null, detail);
  const emailStatus = node("p", row.notice_accepted_at ? emailStatuses.accepted : "Aviso por e-mail ainda sem confirmação.", detail);

  action("Copiar relatório para estimate", actions, async () => {
    try {
      const text = Object.entries(fields).map(([key, label]) => label + ": " + (report[key] || "Não informado")).join("\n");
      await navigator.clipboard.writeText(text);
      notice.textContent = "Relatório copiado.";
    } catch { notice.textContent = "Não foi possível copiar o relatório."; }
  });

  if (row.estimate_id) {
    node("p", "Estimate interno já criado.", detail);
  } else if (report.estimate_requested?.trim().toLowerCase() === "yes") {
    action("Criar estimate interno", actions, async (button) => {
      if (!window.confirm("Criar um rascunho interno? Confira os custos e a arte antes de enviar ao cliente.")) return;
      try {
        const { error } = await client.rpc("oct_phone_create_estimate", { p_conversation: row.conversation_id });
        if (error) {
          notice.textContent = error.code === "P0001" ? error.message : "Não foi possível criar o estimate.";
          return;
        }
        notice.textContent = "Rascunho criado. Abra Estimates para revisar.";
        button.remove();
      } catch { notice.textContent = "Não foi possível criar o estimate."; }
    });
  }

  if (!row.notice_accepted_at) {
    action("Enviar aviso a vendas", actions, async (button) => {
      try {
        const data = await invoke(client, row, "notify_sales");
        emailStatus.textContent = emailStatuses[data.status] || "Não foi possível enviar o aviso.";
        if (data.status === "accepted" || data.status === "retry_expired") button.remove();
      } catch { emailStatus.textContent = "Não foi possível enviar o aviso."; }
    });
  }

  action("Carregar transcrição e custo", actions, async (button) => {
    transcriptSection.replaceChildren();
    try {
      const data = await invoke(client, row, "transcript");
      if (data.status !== "ok") {
        node("p", transcriptStatuses[data.status] || "Não foi possível consultar a transcrição.", transcriptSection);
        return;
      }
      node("h4", "Transcrição", transcriptSection);
      if (Number.isFinite(data.seconds)) {
        node("p", "Duração do diálogo: " + data.seconds + " s.", transcriptSection);
      }
      if (Number.isFinite(data.aiEstimateUsd)) {
        const amount = new Intl.NumberFormat("en-US", {
          style: "currency", currency: "USD", minimumFractionDigits: 3,
        }).format(data.aiEstimateUsd);
        node("p", "Custo estimado de IA: " + amount + " (telefonia cobrada à parte).", transcriptSection);
      }
      if (!data.lines.length) node("p", "Nenhuma fala recuperada.", transcriptSection);
      const lines = node("ol", null, transcriptSection);
      lines.style.cssText = "max-height:26rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere";
      for (const line of data.lines) {
        const item = node("li", null, lines);
        node("strong", line.role === "user" ? "Cliente: " : "Sr. Lhama: ", item);
        item.append(document.createTextNode(line.text));
      }
      if (data.truncated) node("p", "O início da transcrição está disponível aqui. Consulte a Telnyx para o histórico completo.", transcriptSection);
      button.remove();
    } catch { node("p", "Não foi possível consultar a transcrição.", transcriptSection); }
  });
}

function addIncomingMessages(root, client) {
  const section = node("details", null, root);
  section.className = "panel";
  section.style.cssText = "margin:12px 0;padding:14px";
  node("summary", "Mensagens e artes recebidas", section).style.cursor = "pointer";
  const status = node("p", "", section);
  status.setAttribute("role", "status");
  const list = node("div", null, section);
  const load = async () => {
    list.replaceChildren();
    status.textContent = "Carregando mensagens...";
    try {
      const { data, error } = await client.from("oct_phone_messages")
        .select("received_at,sender,body,kind,attachments,pending_media")
        .order("received_at", { ascending: false }).limit(50);
      if (error) throw error;
      if (!list.isConnected) return;
      status.textContent = data.length ? "Últimas mensagens recebidas." : "Nenhuma mensagem recebida.";
      for (const message of data) {
        const article = node("article", null, list);
        article.style.cssText = "border-top:1px solid #cbd5e1;padding:10px 0;overflow-wrap:anywhere";
        const date = new Date(message.received_at).toLocaleString("pt-BR", { timeZone: "America/New_York" });
        node("strong", message.sender + " · " + message.kind + " · " + date, article);
        if (message.body) node("p", message.body, article).style.whiteSpace = "pre-wrap";
        if (message.pending_media) node("p", "Arquivo ainda indisponível.", article);
        for (const file of message.attachments) {
          if (file.status !== "saved") continue;
          const line = node("div", null, article);
          const feedback = node("span", "", line);
          feedback.setAttribute("role", "status");
          action("Preparar download do anexo", line, async (button) => {
            try {
              const { data: signed, error: signingError } = await client.storage
                .from("oct-phone-artwork").createSignedUrl(file.path, 60, { download: true });
              if (signingError || !signed?.signedUrl) throw signingError;
              const link = node("a", "Baixar arquivo", line);
              link.href = signed.signedUrl;
              link.rel = "noopener noreferrer";
              link.target = "_blank";
              button.remove();
            } catch { feedback.textContent = "Não foi possível preparar o download."; }
          });
        }
      }
    } catch {
      status.textContent = "Não foi possível consultar as mensagens.";
    }
  };
  action("Atualizar mensagens", section, load);
  section.addEventListener("toggle", () => {
    if (section.open) void load();
  }, { passive: true });
}

window.showOCTPhoneAI = async function (root, client) {
  if (!root) return;
  root.replaceChildren();
  root.classList.remove("placeholder");
  const header = node("div", null, root);
  header.className = "kanban-header";
  node("h3", "Relatórios telefônicos", header);
  action("Atualizar", header, () => window.showOCTPhoneAI(root, client));
  addIncomingMessages(root, client);
  const note = node("p", "Carregando relatórios...", root);
  note.setAttribute("role", "status");

  let result;
  try {
    result = await client.from("oct_phone_ai_calls").select(
      "conversation_id,received_at,consent_status,report,notice_accepted_at,estimate_id", { count: "exact" },
    ).order("received_at", { ascending: false }).limit(100);
  } catch {
    result = { error: true };
  }
  if (!note.isConnected) return;
  if (result.error) {
    note.textContent = "Não foi possível carregar os relatórios. Confira sua sessão administrativa.";
    return;
  }
  const rows = result.data || [];
  note.textContent = "Exibindo " + rows.length + " de " + (result.count ?? rows.length) + " relatórios.";
  const stats = node("div", null, root);
  stats.className = "stats";
  for (const [label, value] of [
    ["Relatórios recebidos", result.count ?? rows.length],
    ["Autorizados (lista)", rows.filter((row) => row.consent_status === "granted").length],
    ["Aguardando arte (lista)", rows.filter((row) => row.report?.lead_status === "awaiting_artwork").length],
  ]) {
    const card = node("div", null, stats);
    card.className = "stat";
    node("span", label, card);
    node("strong", String(value), card);
  }
  const search = node("input", null, root);
  search.type = "search";
  search.placeholder = "Buscar cliente, empresa, produto ou status";
  search.setAttribute("aria-label", search.placeholder);
  search.style.cssText = "width:100%;margin:16px 0;padding:10px;border:1px solid #94a3b8;border-radius:8px";
  const list = node("div", null, root);

  function render() {
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const filtered = rows.filter((row) => !query || JSON.stringify(row.report).toLowerCase().includes(query));
    if (!filtered.length) node("p", "Nenhum relatório encontrado.", list);
    for (const row of filtered) renderCall(list, row, client);
  }
  search.addEventListener("input", render);
  render();
};
})();
