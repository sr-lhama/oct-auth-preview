(function () {
"use strict";

const E = window.OCTDTFEngine;
const colors = [
  ["Preta", "#151515"], ["Branca", "#ffffff"], ["Cinza", "#9da0a2"], ["Chumbo", "#383c42"],
  ["Marinho", "#182437"], ["Royal", "#1b4a9a"], ["Vermelha", "#b51d32"], ["Verde", "#24533c"], ["Areia", "#ded0b1"]
];
const preferredColors = new Map([
  ["black", "#151515"], ["jet black", "#0a0a0a"], ["white", "#ffffff"], ["navy", "#182437"],
  ["team navy", "#182437"], ["royal", "#1b4a9a"], ["team royal", "#1b4a9a"], ["red", "#b51d32"],
  ["team red", "#b51d32"], ["sport grey", "#9da0a2"], ["charcoal", "#383c42"], ["sand", "#ded0b1"]
]);
const format = value => Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const hexToRGB = hex => (hex.match(/[\da-f]{2}/gi) || []).map(v => parseInt(v, 16));
const lengthLabel = px => format(px / E.DPI) + "″";
const nextFrame = () => new Promise(resolve => setTimeout(resolve, 0));
const kebab = value => (value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 85) || "arte");

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function readImage(url, remote) {
  const image = new Image();
  if (remote) image.crossOrigin = "anonymous";
  image.src = url;
  try { await image.decode(); } catch { throw Error("Arquivo não abriu. Use PNG, JPEG ou WebP e confirme se o link do pedido está ativo."); }
  const w = image.naturalWidth, h = image.naturalHeight;
  if (!w || !h || w * h > E.MAX_PIXELS || Math.max(w, h) > 12000) {
    throw Error("A arte excede o limite de 24 megapixels ou 12.000 px de lado. Recorte o excesso de margem e tente de novo.");
  }
  const canvas = E.makeCanvas(w, h);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return canvas;
}

function build() {
  const root = document.createElement("section");
  root.className = "oct-dtf";
  root.innerHTML = `
    <div class="dtf-intro">
      <div><span>ORLANDO CUSTOM TEES</span><h2>Estúdio DTF</h2><p>Prepare artes e monte folhas de impressão.</p></div>
      <div class="dtf-dpi">300 DPI</div>
    </div>
    <div class="dtf-source">
      <div class="dtf-actions">
        <label class="dtf-button dtf-primary">Abrir arte <input class="dtf-file" type="file" accept="image/png,image/jpeg,image/webp"></label>
        <label data-order-select hidden>Original do pedido <select data-order-files aria-label="Original do pedido"></select></label>
        <button class="dtf-button" type="button" data-order-open hidden>Carregar original</button>
      </div>
      <small data-order-note></small>
      <p role="status" data-status>Abra um PNG, JPEG ou WebP.</p>
    </div>
    <div class="dtf-editor">
      <div class="dtf-image-panel">
        <div class="dtf-compare">
          <div><h3>Original</h3><div class="dtf-view" data-source-view><canvas data-source width="540" height="440" aria-label="Arte original. Clique para amostrar o fundo ou use o pincel."></canvas></div></div>
          <div><h3>Arte tratada</h3><div class="dtf-view" data-result-view><div class="dtf-empty">A prévia aparece aqui</div></div></div>
        </div>
        <div class="dtf-under-preview">
          <p data-size>Confira o tamanho físico e a resolução real da origem.</p>
          <div class="dtf-actions">
            <label><input type="checkbox" name="fabricPreview" checked> Ver cor da peça</label>
            <label><input type="checkbox" name="zoom"> Arte tratada a 100%</label>
          </div>
        </div>
        <div class="dtf-export dtf-actions">
          <button class="dtf-button" type="button" data-save disabled>Baixar PNG da arte</button>
          <button class="dtf-button dtf-primary" type="button" data-add disabled>Adicionar à folha</button>
          <label>Cópias <input name="copies" type="number" min="1" max="1500" step="1" value="1"></label>
        </div>
      </div>
      <div class="dtf-controls">
        <fieldset>
          <legend>Tamanho e resolução</legend>
          <label>Largura final (in) <input type="number" name="width" min=".1" max="24" step=".01" value="10"></label>
          <label class="dtf-check"><input name="trim" type="checkbox" checked> Ajustar ao conteúdo visível</label>
          <label>Nitidez <select name="sharpness"><option value="0">Original</option><option value=".35" selected>Suave</option><option value=".65">Média</option></select></label>
        </fieldset>
        <fieldset>
          <legend>Fundo e limpeza</legend>
          <label>Remoção de fundo <select name="background"><option value="none" selected>Manter o fundo</option><option value="auto">Detectar fundo uniforme</option><option value="pick">Selecionar na imagem original</option></select></label>
          <div class="dtf-two">
            <label>Tolerância <input name="tolerance" type="range" min="3" max="95" value="26"></label>
            <label>Remover halo <input name="dehalo" type="range" min="0" max="7" value="2"></label>
            <label>Limpar pixels fracos <input name="floor" type="range" min="0" max="110" value="12"></label>
            <label>Suavizar resíduos da borda <input name="edge" type="range" min="0" max="100" value="12"></label>
          </div>
          <label>Remover pontos soltos <select name="specks"><option value="0">Preservar todos</option><option value="9" selected>Pequenos (até 9 px)</option><option value="25">Até 25 px</option><option value="49">Até 49 px</option></select></label>
          <div class="dtf-actions">
            <button type="button" class="dtf-button" data-brush="erase" aria-pressed="false">Apagar</button>
            <button type="button" class="dtf-button" data-brush="restore" aria-pressed="false">Restaurar</button>
            <button type="button" class="dtf-button" data-undo>Desfazer</button>
          </div>
          <label data-brush-size hidden>Tamanho do pincel <input name="brush" type="range" min=".5" max="15" step=".5" value="3"></label>
        </fieldset>
        <fieldset>
          <legend>Retícula (halftone)</legend>
          <label class="dtf-check"><input name="halftone" type="checkbox"> Aproveitar a cor do tecido</label>
          <div class="dtf-colors" aria-label="Cores da camiseta">${colors.map(([name, hex]) =>
            '<button type="button" style="--swatch:' + hex + '" title="' + name + '" aria-label="' + name + '" aria-pressed="false" data-color="' + hex + '"></button>'
          ).join("")}</div>
          <label>Cor personalizada <input name="color" type="color" value="#151515"></label>
          <div class="dtf-two">
            <label>Intensidade <input name="strength" type="range" min="10" max="100" value="70"></label>
            <label>Faixa de tons parecidos <input name="match" type="range" min="12" max="170" value="75"></label>
            <label>Frequência (LPI) <input name="lpi" type="number" min="15" max="50" value="30"></label>
            <label>Ângulo (°) <input name="angle" type="number" min="0" max="90" value="45"></label>
            <label>Ponto mínimo (mm) <input name="dot" type="number" min=".2" max=".6" step=".05" value=".35"></label>
            <label class="dtf-check"><input name="protect" type="checkbox" checked> Preservar detalhes</label>
          </div>
        </fieldset>
      </div>
    </div>
    <section class="dtf-sheet">
      <div class="dtf-section-head"><div><h3>Folha de impressão</h3><p>Coloque várias artes na mesma folha e ajuste as quantidades.</p></div>
        <button class="dtf-button" type="button" data-clear-sheet disabled>Limpar lista</button>
      </div>
      <div class="dtf-basket" data-basket></div>
      <div class="dtf-sheet-settings">
        <label>Tamanho da folha <select name="sheetMode"><option value="toucan">Toucan · 22″</option><option value="custom">Personalizado</option></select></label>
        <label>Largura (in) <input name="sheetWidth" type="number" min="1" max="36" step=".01" value="22" disabled></label>
        <label data-custom hidden>Comprimento (in) <input name="sheetLength" type="number" min="1" max="240" step=".01" value="24"></label>
        <label>Folga de corte (in) <input name="gap" type="number" min="0" max="2" step=".01" value=".25"></label>
        <label>Margem (in) <input name="margin" type="number" min="0" max="2" step=".01" value=".15"></label>
        <label class="dtf-check"><input name="rotate" type="checkbox" checked> Girar 90° para encaixar</label>
      </div>
      <div class="dtf-actions"><button class="dtf-button dtf-primary" type="button" data-layout disabled>Montar folha</button><p data-sheet-status role="status"></p></div>
      <div class="dtf-layouts" data-layouts></div>
    </section>`;

  const find = selector => root.querySelector(selector);
  const field = name => find('[name="' + name + '"]');
  const value = name => field(name).valueAsNumber;
  const status = find("[data-status]"), sheetStatus = find("[data-sheet-status]");
  const input = find(".dtf-file"), original = find("[data-source]"), resultView = find("[data-result-view]");
  const basket = [], basketNode = find("[data-basket]"), layouts = find("[data-layouts]");
  const saveButton = find("[data-save]"), addButton = find("[data-add]");
  const color = field("color"), orderFiles = find("[data-order-files]");
  let source, prepared, output, artworkName, currentOrder, mode, activeStroke;
  let sourceVersion = 0, editVersion = 0, planVersion = 0;
  let timer, exporting = false, layoutBusy = false, assetsId = 0;
  let samples = [], strokes = [], actions = [];

  function tool(modeToSet) {
    mode = modeToSet;
    original.classList.toggle("dtf-crosshair", Boolean(mode));
    root.querySelectorAll("[data-brush]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.brush === mode)));
    find("[data-brush-size]").hidden = mode !== "erase" && mode !== "restore";
  }

  function previewCss() {
    const shown = field("fabricPreview").checked;
    resultView.classList.toggle("dtf-fabric", shown);
    resultView.style.setProperty("--fabric", color.value);
    find("[data-source-view]").classList.toggle("dtf-fabric", shown);
    find("[data-source-view]").style.setProperty("--fabric", color.value);
    resultView.classList.toggle("dtf-zoom", field("zoom").checked);
    root.querySelectorAll("[data-color]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.color === color.value)));
  }

  function showSource() {
    if (!source) return;
    const scale = Math.min(1, 950 / Math.max(source.width, source.height));
    original.width = Math.max(1, Math.round(source.width * scale));
    original.height = Math.max(1, Math.round(source.height * scale));
    const context = original.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, original.width, original.height);
  }

  function setImage(image, name, item) {
    source = image;
    artworkName = name.replace(/\.[^.]{1,6}$/i, "");
    prepared = null;
    samples = [];
    strokes = [];
    actions = [];
    activeStroke = null;
    field("background").value = "none";
    field("halftone").checked = false;
    if (item?.fabric) color.value = item.fabric;
    previewCss();
    field("width").value = item?.width > 0 ? Math.min(24, item.width) :
      Number(Math.min(12, Math.max(.1, source.width / E.DPI)).toFixed(2));
    if (item?.qty) field("copies").value = Math.min(1500, item.qty);
    else field("copies").value = 1;
    tool(null);
    showSource();
    redraw(true);
  }

  async function openImage(url, name, remote, item, pending) {
    try {
      const image = await readImage(url, remote);
      if (sourceVersion === pending) setImage(image, name, item);
    } catch (error) {
      if (sourceVersion === pending) status.textContent = error.message;
    }
  }

  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    const pending = ++sourceVersion;
    status.textContent = "Abrindo arte…";
    const url = URL.createObjectURL(file);
    try { await openImage(url, file.name, false, undefined, pending); }
    finally { URL.revokeObjectURL(url); }
  };

  async function openOrderFile() {
    const order = currentOrder, item = order?.files?.[Number(orderFiles.value)];
    if (!item) return;
    const pending = ++sourceVersion;
    const name = order.number + " · " + item.label;
    status.textContent = "Buscando o original do pedido…";
    try {
      const url = await item.getUrl();
      if (pending === sourceVersion && currentOrder === order) {
        await openImage(url, name, true, { ...item, fabric: preferredColors.get(order.color?.trim().toLowerCase()) }, pending);
      }
    } catch {
      if (pending === sourceVersion) status.textContent = "O original do pedido está indisponível nesta sessão.";
    }
  }
  find("[data-order-open]").onclick = openOrderFile;

  function redraw(nativeChange = false) {
    if (nativeChange) prepared = null;
    if (!source) return;
    const revision = ++editVersion;
    output = null;
    saveButton.disabled = addButton.disabled = true;
    clearTimeout(timer);
    status.textContent = "Processando a arte…";
    timer = setTimeout(() => {
      if (revision !== editVersion) return;
      try {
        for (const name of ["width", ...(field("halftone").checked ? ["lpi", "angle", "dot"] : [])]) {
          if (!field(name).checkValidity() || !Number.isFinite(value(name))) throw Error("Confira a medida da arte e os valores da retícula.");
        }
        prepared ??= E.prepare(source, {
          background: field("background").value, samples, strokes, tolerance: value("tolerance"),
          dehalo: value("dehalo"), alphaFloor: value("floor"), specks: Number(field("specks").value), trim: field("trim").checked
        });
        output = E.renderPrint(prepared, {
          widthIn: value("width"), alphaFloor: value("floor"), edge: value("edge"),
          specks: Number(field("specks").value), sharpness: Number(field("sharpness").value),
          halftone: field("halftone").checked ? {
            fabric: hexToRGB(color.value), strength: value("strength") / 100, match: value("match"),
            lpi: value("lpi"), angle: value("angle"), minDot: value("dot"), protect: field("protect").checked ? 1 : 0
          } : null
        });
        const { canvas, ppi, reduction } = output;
        canvas.setAttribute("aria-label", "Prévia da arte tratada");
        resultView.replaceChildren(canvas);
        const real = Math.round(ppi);
        find("[data-size]").textContent = lengthLabel(canvas.width) + " × " + lengthLabel(canvas.height) +
          " · PNG " + canvas.width + " × " + canvas.height + " px · origem " + real + " PPI efetivos" +
          (field("halftone").checked ? " · " + format(reduction * 100) + "% menos cobertura estimada" : "");
        const notes = [];
        if (ppi < 299.5) notes.push(ppi < 150 ?
          "Origem de baixa resolução. Peça a arte original para recuperar detalhes." :
          "O arquivo foi ampliado para 300 DPI. Confira os detalhes a 100%.");
        if (field("background").value !== "none" && !prepared.background.matched) notes.push(field("background").value === "pick" && !samples.length ?
          "Clique no fundo dentro da imagem original." : "Fundo não isolado. Ajuste a tolerância, amostre a área ou use o pincel.");
        if (field("halftone").checked && reduction < .01) notes.push("A retícula removeu pouca cobertura nesta combinação de arte e cor.");
        status.textContent = notes.join(" ") || artworkName + " · arte pronta para conferir e exportar.";
        status.classList.toggle("dtf-warning", notes.length > 0);
        saveButton.disabled = exporting;
        addButton.disabled = false;
      } catch (error) {
        const empty = document.createElement("div");
        empty.className = "dtf-empty";
        empty.textContent = "Revise os ajustes da arte";
        resultView.replaceChildren(empty);
        find("[data-size]").textContent = "";
        status.classList.add("dtf-warning");
        status.textContent = error.message;
      }
    }, 160);
  }

  const nativeFields = new Set(["background", "tolerance", "dehalo", "floor", "specks", "trim"]);
  const sheetFields = new Set(["sheetMode", "sheetWidth", "sheetLength", "gap", "margin", "rotate"]);
  root.addEventListener("input", event => {
    const name = event.target.name;
    if (!name || name === "copies" || name === "brush") return;
    if (sheetFields.has(name)) {
      field("sheetWidth").disabled = field("sheetMode").value === "toucan";
      if (field("sheetWidth").disabled) field("sheetWidth").value = 22;
      find("[data-custom]").hidden = field("sheetWidth").disabled;
      invalidateLayout();
      return;
    }
    if (name === "fabricPreview" || name === "zoom" || name === "color") previewCss();
    if (name === "fabricPreview" || name === "zoom" || name === "color" && !field("halftone").checked) return;
    if (name === "background") tool(field("background").value === "pick" ? "pick" : null);
    redraw(nativeFields.has(name));
  });

  root.querySelectorAll("[data-color]").forEach(button => button.onclick = () => {
    color.value = button.dataset.color;
    previewCss();
    if (field("halftone").checked) redraw();
  });

  root.querySelectorAll("[data-brush]").forEach(button => button.onclick = () => {
    tool(mode === button.dataset.brush ? (field("background").value === "pick" ? "pick" : null) : button.dataset.brush);
  });

  find("[data-undo]").onclick = () => {
    const action = actions.pop();
    if (action === "brush") strokes.pop();
    if (action === "sample") samples.pop();
    if (action) redraw(true);
  };

  function point(event) {
    const rect = original.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))];
  }

  function drawBrush(from, to) {
    const ctx = original.getContext("2d");
    const size = activeStroke.size * Math.max(original.width, original.height);
    ctx.strokeStyle = activeStroke.mode === "erase" ? "#f25262a0" : "#4ce0a6b0";
    ctx.lineWidth = size;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(from[0] * original.width, from[1] * original.height);
    ctx.lineTo(to[0] * original.width + .01, to[1] * original.height);
    ctx.stroke();
  }

  original.onpointerdown = event => {
    if (!source || !mode || activeStroke || event.button !== 0) return;
    const p = point(event);
    if (mode === "pick") {
      samples.push(p);
      actions.push("sample");
      redraw(true);
    } else {
      original.setPointerCapture(event.pointerId);
      activeStroke = { mode, points: [p], size: value("brush") / 100 };
      drawBrush(p, p);
    }
  };

  original.onpointermove = event => {
    if (!activeStroke || !original.hasPointerCapture(event.pointerId)) return;
    const p = point(event), from = activeStroke.points.at(-1);
    activeStroke.points.push(p);
    drawBrush(from, p);
  };

  original.onpointerup = original.onpointercancel = () => {
    if (!activeStroke) return;
    strokes.push(activeStroke);
    actions.push("brush");
    activeStroke = null;
    showSource();
    redraw(true);
  };

  function setExporting(busy) {
    exporting = busy;
    saveButton.disabled = busy || !output;
    layouts.querySelectorAll("button").forEach(button => { button.disabled = busy; });
  }

  saveButton.onclick = async () => {
    if (!output || exporting) return;
    const { canvas } = output, name = kebab(artworkName) + "-300dpi.png", revision = editVersion;
    setExporting(true);
    try {
      const blob = await E.encodePNG(canvas.width, canvas.height, (ctx, y) => ctx.drawImage(canvas, 0, -y));
      save(blob, name);
      if (revision === editVersion) status.textContent = "PNG transparente de 300 DPI baixado.";
    } catch (error) {
      if (revision === editVersion) status.textContent = error.message;
    } finally { setExporting(false); }
  };

  function invalidateLayout() {
    planVersion++;
    layouts.replaceChildren();
    sheetStatus.textContent = "";
    find("[data-layout]").disabled = !basket.length || layoutBusy;
  }

  function showBasket() {
    basketNode.replaceChildren();
    for (const item of basket) {
      const row = document.createElement("div");
      row.className = "dtf-basket-row";
      const thumb = E.makeCanvas(72, 58), ctx = thumb.getContext("2d");
      const factor = Math.min(72 / item.w, 58 / item.h);
      ctx.drawImage(item.canvas, (72 - item.w * factor) / 2, (58 - item.h * factor) / 2, item.w * factor, item.h * factor);
      const info = document.createElement("div");
      const label = document.createElement("strong"), dims = document.createElement("small");
      label.textContent = item.name;
      dims.textContent = lengthLabel(item.w) + " × " + lengthLabel(item.h);
      info.append(label, dims);
      const qtyLabel = document.createElement("label"), count = document.createElement("input");
      qtyLabel.textContent = "Cópias";
      count.type = "number"; count.min = "1"; count.max = "1500"; count.step = "1"; count.value = item.qty;
      count.setAttribute("aria-label", "Cópias de " + item.name);
      qtyLabel.append(count);
      count.oninput = () => {
        item.qty = count.checkValidity() && count.value ? count.valueAsNumber : 0;
        invalidateLayout();
      };
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "dtf-button"; remove.textContent = "Remover";
      remove.setAttribute("aria-label", "Remover " + item.name);
      remove.onclick = () => { basket.splice(basket.indexOf(item), 1); showBasket(); };
      row.append(thumb, info, qtyLabel, remove);
      basketNode.append(row);
    }
    if (!basket.length) basketNode.textContent = "Nenhuma arte adicionada.";
    find("[data-clear-sheet]").disabled = !basket.length;
    invalidateLayout();
  }

  find("[data-clear-sheet]").onclick = () => { basket.length = 0; showBasket(); };

  addButton.onclick = () => {
    if (!output) return;
    const count = value("copies");
    if (!field("copies").checkValidity() || !Number.isInteger(count)) {
      field("copies").reportValidity();
      return;
    }
    // Share the immutable print canvas with the sheet. New edits produce a new canvas.
    const canvas = output.canvas;
    const existing = basket.find(item => item.canvas === canvas);
    if (existing) {
      if (existing.qty + count > 1500) { status.textContent = "O máximo é de 1.500 cópias por montagem."; return; }
      existing.qty += count;
    } else {
      basket.push({ id: ++assetsId, name: artworkName, canvas, w: canvas.width, h: canvas.height, qty: count });
    }
    showBasket();
    status.textContent = artworkName + " · " + count + " cópia(s) adicionada(s) à folha.";
  };

  function showSheet(sheet, index, artwork, revision) {
    const card = document.createElement("article"), header = document.createElement("div"), detail = document.createElement("strong");
    card.className = "dtf-sheet-card";
    detail.textContent = "Folha " + (index + 1) + " · " + lengthLabel(sheet.width) + " × " + lengthLabel(sheet.length);
    const summary = document.createElement("small");
    summary.textContent = sheet.placed.length + " estampas · " + format(sheet.utilization * 100) + "% de ocupação";
    header.append(detail, summary);
    const factor = Math.min(460 / sheet.width, 1600 / sheet.length);
    const canvas = E.makeCanvas(Math.round(sheet.width * factor), Math.round(sheet.length * factor));
    canvas.setAttribute("aria-label", "Prévia da folha " + (index + 1));
    const context = canvas.getContext("2d");
    context.scale(factor, factor);
    for (const p of sheet.placed) E.drawPlacement(context, artwork.get(p.id), p);
    const download = document.createElement("button");
    download.type = "button";
    download.className = "dtf-button dtf-primary";
    download.textContent = "Baixar PNG da folha";
    download.disabled = exporting;
    download.onclick = async () => {
      if (exporting || revision !== planVersion) return;
      setExporting(true);
      let displayed = -1;
      try {
        const blob = await E.encodePNG(sheet.width, sheet.length, (ctx, y, rows) => {
          for (const p of sheet.placed) if (p.y < y + rows && p.y + p.h > y) {
            E.drawPlacement(ctx, artwork.get(p.id), p, p.x, p.y - y);
          }
        }, fraction => {
          const percent = Math.floor(fraction * 100);
          if (revision === planVersion && percent !== displayed) {
            displayed = percent;
            sheetStatus.textContent = "Gerando folha " + (index + 1) + " · " + percent + "%";
          }
        });
        save(blob, "oct-dtf-folha-" + (index + 1) + "-" + sheet.width + "x" + sheet.length + "px-300dpi.png");
        if (revision === planVersion) sheetStatus.textContent = "Folha " + (index + 1) + " exportada a 300 DPI.";
      } catch (error) {
        if (revision === planVersion) sheetStatus.textContent = error.message;
      } finally { setExporting(false); }
    };
    card.append(header, canvas, download);
    return card;
  }

  find("[data-layout]").onclick = async () => {
    if (!basket.length || layoutBusy) return;
    invalidateLayout();
    const revision = planVersion;
    const custom = field("sheetMode").value === "custom";
    if (!["gap", "margin", ...(custom ? ["sheetWidth", "sheetLength"] : [])].every(name => field(name).checkValidity() && Number.isFinite(value(name))) ||
        basket.some(item => !Number.isInteger(item.qty) || item.qty < 1)) {
      sheetStatus.textContent = "Confira quantidades, dimensões, margem e folga.";
      return;
    }
    const options = { widthIn: custom ? value("sheetWidth") : 22, gapIn: value("gap"), marginIn: value("margin"),
      rotate: field("rotate").checked, lengths: custom ? [value("sheetLength")] : E.TOUCAN_LENGTHS };
    const entries = basket.map(item => ({ ...item }));
    layoutBusy = true;
    find("[data-layout]").disabled = true;
    sheetStatus.textContent = "Testando encaixes e rotações…";
    await nextFrame();
    try {
      if (revision !== planVersion) return;
      const { sheets, totalLength } = E.packSheets(entries, options);
      const artwork = new Map(entries.map(item => [item.id, item.canvas]));
      for (const [index, sheet] of sheets.entries()) layouts.append(showSheet(sheet, index, artwork, revision));
      sheetStatus.textContent = sheets.length + " folha(s) · " + lengthLabel(totalLength) + " de filme ao todo.";
    } catch (error) { sheetStatus.textContent = error.message; }
    finally { layoutBusy = false; find("[data-layout]").disabled = !basket.length; }
  };

  function useOrder(order, index) {
    if (order !== currentOrder) sourceVersion++;
    currentOrder = order;
    const hasFiles = Boolean(order?.files?.length);
    find("[data-order-select]").hidden = find("[data-order-open]").hidden = !hasFiles;
    orderFiles.replaceChildren(...(order?.files || []).map((file, i) => new Option(file.label, i)));
    find("[data-order-note]").textContent = order ? [
      "Pedido " + order.number, order.color ? "cor: " + order.color : "", order.color && !preferredColors.has(order.color.trim().toLowerCase()) ?
        "ajuste a cor do tecido para este pedido" : ""
    ].filter(Boolean).join(" · ") : "";
    if (!order) return;
    if (Number.isInteger(index) && order.files[index]) {
      orderFiles.value = index;
      openOrderFile();
    }
  }

  previewCss();
  showBasket();
  return { root, useOrder };
}

let session;
window.OCTDTFStudio = {
  mount(target) {
    session ??= build();
    target.replaceChildren(session.root);
    session.useOrder(null);
  },
  open(order, index) {
    session ??= build();
    const previousParent = session.root.parentNode;
    const dialog = document.createElement("dialog");
    dialog.className = "oct-dtf-dialog";
    dialog.innerHTML = '<div class="dtf-dialog-head"><strong>Preparação para produção</strong><button type="button" class="dtf-button">Fechar</button></div>';
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.append(session.root);
    document.body.append(dialog);
    dialog.addEventListener("close", () => {
      if (previousParent?.isConnected) previousParent.append(session.root);
      session.useOrder(null);
      dialog.remove();
    }, { once: true });
    dialog.showModal();
    session.useOrder(order, index);
  }
};
})();
