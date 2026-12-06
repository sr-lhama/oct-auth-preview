(function (root) {
"use strict";

const DPI = 300;
const MAX_PIXELS = 24000000;
const TOUCAN_LENGTHS = [12, 24, 36, 48, 60, 72, 84, 96, 108, 120, 140, 180, 240];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const offsetDistance = (data, offset, [r, g, b]) =>
  Math.hypot(data[offset] - r, data[offset + 1] - g, data[offset + 2] - b) / Math.sqrt(3);
const neighbors = (index, width, size, visit) => {
  const x = index % width;
  if (x) visit(index - 1);
  if (x + 1 < width) visit(index + 1);
  if (index >= width) visit(index - width);
  if (index + width < size) visit(index + width);
};

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function automaticSamples(data, w, h, tolerance) {
  const corners = [0, w - 1, (h - 1) * w, w * h - 1];
  const edges = [...corners, Math.floor(w / 2), (h - 1) * w + Math.floor(w / 2),
    Math.floor(h / 2) * w, Math.floor(h / 2) * w + w - 1];
  for (const corner of corners) {
    if (data[corner * 4 + 3] < 240) continue;
    const color = Array.from(data.slice(corner * 4, corner * 4 + 3));
    const matching = edges.filter(i => data[i * 4 + 3] >= 240 && offsetDistance(data, i * 4, color) <= tolerance);
    if (matching.length >= 6) return matching;
  }
  return [];
}

function removeBackground(data, w, h, options) {
  const { background, tolerance, samples, dehalo } = options;
  if (background === "none") return { removed: 0, matched: true };
  const seeds = background === "auto" ? automaticSamples(data, w, h, tolerance) :
    samples.map(([x, y]) => clamp(Math.floor(y * h), 0, h - 1) * w + clamp(Math.floor(x * w), 0, w - 1));
  if (!seeds.length) return { removed: 0, matched: false };
  const size = w * h;
  const removed = new Uint8Array(size);
  const queue = new Int32Array(size);
  let count = 0;
  for (const seed of seeds) {
    if (removed[seed] || !data[seed * 4 + 3]) continue;
    const color = Array.from(data.slice(seed * 4, seed * 4 + 3));
    let head = 0, tail = 0;
    const visit = i => {
      if (removed[i] || !data[i * 4 + 3] || offsetDistance(data, i * 4, color) > tolerance) return;
      removed[i] = 1;
      queue[tail++] = i;
    };
    visit(seed);
    while (head < tail) neighbors(queue[head++], w, size, visit);
    count += tail;
    if (dehalo) {
      const band = clamp(Math.ceil(dehalo * Math.max(w, h) / 3000), 1, 10);
      const limit = Math.min(155, tolerance + 23 + dehalo * 15);
      // Decontaminate only near the removed region and only colors close to its matte.
      head = 0;
      for (let depth = 0; depth < band; depth++) {
        const end = tail;
        while (head < end) {
          neighbors(queue[head++], w, size, i => {
            if (removed[i] || !data[i * 4 + 3]) return;
            const off = i * 4, dist = offsetDistance(data, off, color);
            if (dist >= limit) return;
            removed[i] = 2;
            queue[tail++] = i;
            const mixed = [data[off] - color[0], data[off + 1] - color[1], data[off + 2] - color[2]];
            const x = i % w, y = Math.floor(i / w);
            let best = 23, alpha = 1;
            const reach = Math.min(7, band + 2);
            // Recover edge color by comparing the mixed pixel with nearby solid foreground.
            for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
              if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
              const index = i + dx + dy * w, p = index * 4;
              if (removed[index] || data[p + 3] < 238) continue;
              const r = data[p] - color[0], g = data[p + 1] - color[1], b = data[p + 2] - color[2];
              const square = r * r + g * g + b * b;
              if (square < 3 * (dist + 12) ** 2) continue;
              const a = (r * mixed[0] + g * mixed[1] + b * mixed[2]) / square;
              if (a <= .035 || a >= .98) continue;
              const error = Math.hypot(mixed[0] - a * r, mixed[1] - a * g, mixed[2] - a * b) + Math.hypot(dx, dy) * 2;
              if (error < best) { best = error; alpha = a; }
            }
            if (alpha === 1) return;
            for (let channel = 0; channel < 3; channel++) {
              data[off + channel] = (data[off + channel] - color[channel] * (1 - alpha)) / alpha;
            }
            data[off + 3] *= alpha;
          });
        }
      }
    }
    // A later sample can still target its own connected background.
    for (let i = 0; i < tail; i++) {
      const p = queue[i];
      if (removed[p] === 1) data[p * 4 + 3] = 0;
      else removed[p] = 0;
    }
  }
  return { removed: count, matched: count > 0 };
}

function applyBrush(context, source, strokes) {
  if (!strokes.length) return;
  const { width, height } = context.canvas;
  const layer = makeCanvas(width, height), mask = layer.getContext("2d");
  for (const { mode, points, size } of strokes) {
    mask.clearRect(0, 0, width, height);
    mask.globalCompositeOperation = "source-over";
    mask.lineWidth = size * Math.max(width, height);
    mask.lineJoin = mask.lineCap = "round";
    const [x, y] = points[0];
    mask.beginPath();
    mask.moveTo(x * width, y * height);
    for (const [px, py] of points.slice(1)) mask.lineTo(px * width, py * height);
    if (points.length === 1) mask.lineTo(x * width + .01, y * height);
    mask.stroke();
    context.globalCompositeOperation = "destination-out";
    context.drawImage(layer, 0, 0);
    if (mode === "restore") {
      mask.globalCompositeOperation = "source-in";
      mask.drawImage(source, 0, 0);
      context.globalCompositeOperation = "source-over";
      context.drawImage(layer, 0, 0);
    }
  }
  context.globalCompositeOperation = "source-over";
}

function cleanAlpha(data, width, height, alphaFloor, speckLimit, edge) {
  const size = width * height;
  const active = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const a = i * 4 + 3;
    if (data[a] <= alphaFloor) data[a] = 0;
    active[i] = data[a] > 0 ? 1 : 0;
  }
  if (edge) {
    // Shrink only semi-transparent fringes around solid art. Keep opaque white artwork.
    for (let i = 0; i < size; i++) {
      const a = i * 4 + 3;
      if (data[a] === 0 || data[a] === 255) continue;
      let open = i % width === 0 || i % width === width - 1 || i < width || i >= size - width;
      neighbors(i, width, size, j => { if (!active[j]) open = true; });
      if (open) data[a] = Math.max(0, data[a] - edge);
    }
  }
  if (!speckLimit) return;
  for (let i = 0; i < size; i++) active[i] = data[i * 4 + 3] > 0 ? 1 : 0;
  const queue = new Int32Array(size);
  for (let start = 0; start < size; start++) {
    if (!active[start]) continue;
    let head = 0, tail = 0;
    const visit = i => {
      if (!active[i]) return;
      active[i] = 0;
      queue[tail++] = i;
    };
    visit(start);
    while (head < tail) {
      const i = queue[head++], x = i % width;
      neighbors(i, width, size, visit);
      if (i >= width) {
        if (x) visit(i - width - 1);
        if (x + 1 < width) visit(i - width + 1);
      }
      if (i < size - width) {
        if (x) visit(i + width - 1);
        if (x + 1 < width) visit(i + width + 1);
      }
    }
    if (tail <= speckLimit) for (let i = 0; i < tail; i++) data[queue[i] * 4 + 3] = 0;
  }
}

function alphaBounds(data, w, h) {
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!data[(y * w + x) * 4 + 3]) continue;
    left = Math.min(x, left); right = Math.max(x, right);
    top = Math.min(y, top); bottom = Math.max(y, bottom);
  }
  if (right < left) throw Error("A imagem ficou vazia. Reduza a tolerância ou restaure a arte.");
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

function prepare(source, options) {
  const { width: w, height: h } = source;
  const canvas = makeCanvas(w, h), context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(source, 0, 0);
  const image = context.getImageData(0, 0, w, h);
  // With an already transparent border, auto leaves existing artwork intact.
  const alphaBorder = [0, w - 1, (h - 1) * w, w * h - 1].filter(i => image.data[i * 4 + 3] < 32).length;
  const background = options.background === "auto" && alphaBorder >= 2 ? { matched: true, removed: 0 } :
    removeBackground(image.data, w, h, options);
  context.putImageData(image, 0, 0);
  applyBrush(context, source, options.strokes);
  const edited = options.strokes.length ? context.getImageData(0, 0, w, h) : image;
  cleanAlpha(edited.data, w, h, options.alphaFloor, options.specks, 0);
  context.putImageData(edited, 0, 0);
  const artwork = alphaBounds(edited.data, w, h);
  return { canvas, crop: options.trim ? artwork : { x: 0, y: 0, w, h }, background };
}

function sharpen(data, w, h, amount) {
  if (!amount) return;
  const original = data.slice();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = (y * w + x) * 4;
    const adjacent = [p - 4, p + 4, p - w * 4, p + w * 4];
    if (original[p + 3] < 250 || adjacent.some(i => original[i + 3] < 250)) continue;
    for (let c = 0; c < 3; c++) {
      const average = adjacent.reduce((sum, i) => sum + original[i + c], 0) / 4;
      data[p + c] += clamp((original[p + c] - average) * amount, -22, 22);
    }
  }
}

const screenWidth = 64;
const dotRanks = new Float32Array(screenWidth ** 2);
Array.from(dotRanks.keys()).sort((a, b) => {
  const radius = i => (i % screenWidth + .5 - screenWidth / 2) ** 2 + (Math.floor(i / screenWidth) + .5 - screenWidth / 2) ** 2;
  return radius(a) - radius(b);
}).forEach((index, rank) => { dotRanks[index] = (rank + .5) / dotRanks.length; });

function halftone(data, width, height, options) {
  const { fabric, strength, match, lpi, angle, protect, minDot } = options;
  const radians = angle * Math.PI / 180;
  const cos = Math.cos(radians) * lpi / DPI, sin = Math.sin(radians) * lpi / DPI;
  const cells = Math.min(.30, Math.PI * (.5 * minDot * lpi / 25.4) ** 2);
  const original = protect ? data.slice() : data;
  let before = 0, after = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4, alpha = original[p + 3] / 255;
    if (!alpha) continue;
    before += alpha;
    const difference = offsetDistance(original, p, fabric);
    // Keep contrasting colors solid. Only similar tones blend with the fabric.
    const blend = clamp(1 - difference / match, 0, 1);
    let ink = alpha * (1 - strength * (blend * blend));
    if (protect && difference > 7 && y && x && y < height - 1 && x < width - 1) {
      const diff = (a, b) => Math.max(Math.abs(original[a] - original[b]), Math.abs(original[a + 1] - original[b + 1]), Math.abs(original[a + 2] - original[b + 2]), Math.abs(original[a + 3] - original[b + 3]));
      const gradient = Math.max(diff(p - 4, p + 4), diff(p - width * 4, p + width * 4));
      ink += (alpha - ink) * clamp((gradient - 25) / 100, 0, 1) * protect;
    }
    if (ink < .996) {
      const u = (x + .5) * cos + (y + .5) * sin;
      const v = (y + .5) * cos - (x + .5) * sin;
      const i = Math.floor((u - Math.floor(u)) * screenWidth);
      const j = Math.floor((v - Math.floor(v)) * screenWidth);
      if (ink < cells) ink = ink >= cells * .55 ? cells : 0;
      if (1 - ink < cells) ink = 1 - ink >= cells * .55 ? 1 - cells : 1;
      data[p + 3] = dotRanks[j * screenWidth + i] < ink ? 255 : 0;
    } else {
      data[p + 3] = 255;
    }
    after += data[p + 3] / 255;
  }
  return before ? Math.max(0, (before - after) / before) : 0;
}

function renderPrint(prepared, options) {
  const { crop } = prepared;
  const width = Math.round(options.widthIn * DPI), height = Math.max(1, Math.round(width * crop.h / crop.w));
  if (!Number.isInteger(width) || width < 30 || width > 7200 || height > 9000 || width * height > MAX_PIXELS) {
    throw Error("Informe uma largura válida para a arte. Limite por imagem: 24 megapixels a 300 DPI.");
  }
  const canvas = makeCanvas(width, height), context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(prepared.canvas, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  cleanAlpha(image.data, width, height, options.alphaFloor, options.specks, options.edge);
  sharpen(image.data, width, height, options.sharpness);
  const reduction = options.halftone ? halftone(image.data, width, height, options.halftone) : 0;
  alphaBounds(image.data, width, height);
  context.putImageData(image, 0, 0);
  return { canvas, ppi: Math.min(DPI * crop.w / width, DPI * crop.h / height), reduction };
}

const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const contains = (a, b) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;

function splitSpaces(spaces, used) {
  const parts = [];
  for (const f of spaces) {
    if (!overlap(f, used)) { parts.push(f); continue; }
    if (used.x > f.x) parts.push({ ...f, w: used.x - f.x });
    if (used.y > f.y) parts.push({ ...f, h: used.y - f.y });
    const right = used.x + used.w, bottom = used.y + used.h;
    if (right < f.x + f.w) parts.push({ ...f, x: right, w: f.x + f.w - right });
    if (bottom < f.y + f.h) parts.push({ ...f, y: bottom, h: f.y + f.h - bottom });
  }
  return parts.filter((f, i) => !parts.some((g, j) => j !== i && contains(g, f) && (g.w > f.w || g.h > f.h || j < i)));
}

function compareScore(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function fitSheet(items, config, sorting, method, lengthPx) {
  const { width, margin, gap, rotate } = config;
  const height = lengthPx;
  let spaces = [{ x: margin, y: margin, w: width - margin * 2 + gap, h: height - margin * 2 + gap }];
  const placed = [], remaining = [];
  let usedLength = 0;
  for (const item of [...items].sort(sorting)) {
    const orientations = [{ w: item.w, h: item.h, rotated: false }];
    if (rotate && item.w !== item.h) orientations.push({ w: item.h, h: item.w, rotated: true });
    let best;
    for (const f of spaces) for (const { w, h, rotated } of orientations) {
      if (w + gap > f.w || h + gap > f.h) continue;
      const short = Math.min(f.w - w - gap, f.h - h - gap);
      const waste = f.w * f.h - (w + gap) * (h + gap);
      const bottom = Math.max(usedLength, f.y + h + margin);
      const score = method === "bottom" ? [bottom, f.x, short, f.y] :
        method === "area" ? [waste, bottom, short, f.x] : [short, bottom, waste, f.x];
      if (!best || compareScore(score, best.score) < 0) best = { ...item, x: f.x, y: f.y, w, h, rotated, score };
    }
    if (!best) { remaining.push(item); continue; }
    placed.push(best);
    usedLength = Math.max(usedLength, best.y + best.h + margin);
    spaces = splitSpaces(spaces, { ...best, w: best.w + gap, h: best.h + gap });
  }
  return { placed, remaining, usedLength };
}

function packSheets(art, options) {
  const width = Math.round(options.widthIn * DPI), gap = Math.ceil(options.gapIn * DPI), margin = Math.ceil(options.marginIn * DPI);
  const lengths = [...new Set(options.lengths.map(x => Math.round(x * DPI)))].sort((a, b) => a - b);
  const maximum = lengths.at(-1);
  const count = art.reduce((sum, item) => sum + item.qty, 0);
  if (!count || count > 1500 || !maximum || !Number.isInteger(width) || width - 2 * margin < 1 ||
      maximum - 2 * margin < 1 || gap < 0 || margin < 0) throw Error("Revise a folha e as quantidades. Limite: 1.500 cópias por montagem.");
  const config = { width, gap, margin, rotate: options.rotate };
  const items = art.flatMap(({ id, w, h, qty, name }) => Array.from({ length: qty }, () => ({ id, w, h, name })));
  const tooLarge = items.find(({ w, h }) => !(
    (w <= width - 2 * margin && h <= maximum - 2 * margin) ||
    (options.rotate && h <= width - 2 * margin && w <= maximum - 2 * margin)
  ));
  if (tooLarge) throw Error(tooLarge.name + " não cabe nas dimensões da folha e margens escolhidas.");
  const sorting = [
    (a, b) => b.w * b.h - a.w * a.h,
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h),
    (a, b) => b.h - a.h || b.w - a.w,
    (a, b) => b.w - a.w || b.h - a.h
  ];
  const methods = ["bottom", "short", "area"];
  let best;
  for (const order of sorting) for (const method of methods) {
    for (const cap of [...new Set([maximum, lengths[Math.max(0, lengths.length - 3)]])]) {
      let pending = items, totalLength = 0;
      const sheets = [];
      while (pending.length) {
        const largest = pending.some(({ w, h }) => !(h + 2 * margin <= cap || options.rotate && w + 2 * margin <= cap));
        const result = fitSheet(pending, config, order, method, largest ? maximum : cap);
        if (!result.placed.length && cap !== maximum) break;
        if (!result.placed.length) throw Error("Não foi possível posicionar uma das artes.");
        const length = lengths.find(n => n >= result.usedLength);
        const area = result.placed.reduce((total, p) => total + p.w * p.h, 0);
        sheets.push({ width, length, placed: result.placed, utilization: area / (width * length) });
        totalLength += length;
        pending = result.remaining;
        if (best && totalLength > best.totalLength) break;
      }
      if (pending.length) continue;
      const score = [totalLength, sheets.length];
      if (!best || compareScore(score, best.score) < 0) best = { sheets, totalLength, score };
    }
  }
  if (!best) throw Error("Não foi possível montar a folha.");
  return best;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function pngChunk(name, bytes) {
  const chunk = new Uint8Array(12 + bytes.length), view = new DataView(chunk.buffer);
  view.setUint32(0, bytes.length);
  chunk.set(new TextEncoder().encode(name), 4);
  chunk.set(bytes, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < chunk.length - 4; i++) crc = crcTable[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
  view.setUint32(chunk.length - 4, (crc ^ 0xffffffff) >>> 0);
  return chunk;
}

function pngHeader(width, height) {
  const header = new Uint8Array(13), dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, width);
  dimensions.setUint32(4, height);
  header.set([8, 6], 8);
  const physical = new Uint8Array(9), resolution = new DataView(physical.buffer);
  const ppm = Math.round(DPI / .0254);
  resolution.setUint32(0, ppm);
  resolution.setUint32(4, ppm);
  physical[8] = 1;
  return [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), pngChunk("IHDR", header),
    pngChunk("sRGB", Uint8Array.of(0)), pngChunk("pHYs", physical)];
}

function drawPlacement(context, canvas, placement, x = placement.x, y = placement.y) {
  if (!placement.rotated) {
    context.drawImage(canvas, x, y);
    return;
  }
  context.save();
  context.translate(x + placement.w, y);
  context.rotate(Math.PI / 2);
  context.drawImage(canvas, 0, 0);
  context.restore();
}

async function encodePNG(width, height, paint, progress) {
  if (typeof CompressionStream !== "function") throw Error("Use uma versão atual do Chrome, Edge ou Firefox para exportar PNG.");
  const parts = pngHeader(width, height);
  const stripe = Math.min(128, height);
  const canvas = makeCanvas(width, stripe), context = canvas.getContext("2d", { willReadFrequently: true });
  let y = 0;
  const rows = new ReadableStream({
    pull(controller) {
      const count = Math.min(stripe, height - y);
      context.clearRect(0, 0, width, stripe);
      paint(context, y, count);
      const pixels = context.getImageData(0, 0, width, count).data;
      const line = width * 4, filtered = new Uint8Array((line + 1) * count);
      for (let r = 0; r < count; r++) {
        const pos = r * (line + 1), offset = r * line;
        // PNG Sub filter for each 8-bit RGBA scanline.
        filtered[pos] = 1;
        filtered.set(pixels.subarray(offset, offset + 4), pos + 1);
        for (let i = 4; i < line; i++) filtered[pos + 1 + i] = pixels[offset + i] - pixels[offset + i - 4];
      }
      controller.enqueue(filtered);
      y += count;
      progress?.(y / height);
      if (y === height) controller.close();
      else return new Promise(resolve => setTimeout(resolve, 0));
    }
  });
  const reader = rows.pipeThrough(new CompressionStream("deflate")).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(pngChunk("IDAT", value));
  }
  parts.push(pngChunk("IEND", new Uint8Array()));
  return new Blob(parts, { type: "image/png" });
}

const api = { DPI, MAX_PIXELS, TOUCAN_LENGTHS, makeCanvas, prepare, renderPrint, packSheets, drawPlacement, encodePNG };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else root.OCTDTFEngine = api;
})(globalThis);
