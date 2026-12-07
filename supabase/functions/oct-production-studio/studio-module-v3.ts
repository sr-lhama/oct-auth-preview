export const studioModule = `const E = (() => {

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

// Find only the first few pixel layers of the silhouette, starting at transparent pixels.
function borderDistance(data, width, height, layers, includeFrame) {
  const size = width * height;
  const depth = new Uint8Array(size);
  const limit = layers + 1, outside = includeFrame ? 0 : limit;
  const alphaThreshold = includeFrame ? 0 : 24;
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (data[i * 4 + 3] > alphaThreshold) {
      depth[i] = Math.min(limit, 1 + Math.min(x ? depth[i - 1] : outside, y ? depth[i - width] : outside));
    }
  }
  for (let y = height - 1, i = size - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--, i--) {
    if (depth[i] > 1) {
      depth[i] = Math.min(depth[i], 1 + Math.min(x + 1 < width ? depth[i + 1] : outside,
        y + 1 < height ? depth[i + width] : outside));
    }
  }
  return depth;
}

function clearLightFringe(data, width, height, strength) {
  const radius = clamp(Math.round((strength + 1) * Math.max(width, height) / 1500), strength, 8);
  const reach = radius + 2;
  const depth = borderDistance(data, width, height, reach + 1, false);
  const directions = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  const luminance = i => (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) / 256;
  let removed = 0;
  for (let index = 0; index < depth.length; index++) {
    if (!depth[index] || depth[index] > radius) continue;
    const p = index * 4;
    const bright = luminance(p);
    const high = Math.max(data[p], data[p + 1], data[p + 2]);
    const low = Math.min(data[p], data[p + 1], data[p + 2]);
    // Restrict the cleanup to light, low-chroma residue against darker ink.
    if (bright < 111 - strength * 9 || high - low > high * (.23 + strength * .095)) continue;
    const x = index % width, y = Math.floor(index / width);
    let darkInside = false;
    for (const [dx, dy] of directions) {
      for (let step = 1; step <= reach; step++) {
        const sx = x + dx * step, sy = y + dy * step;
        if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
        const near = sy * width + sx, q = near * 4;
        if (data[q + 3] <= 24) break;
        const nearDepth = depth[near] & 127;
        if (nearDepth > depth[index] && data[q + 3] >= 210 &&
          luminance(q) <= 66 + strength * 9 && bright - luminance(q) >= 32) {
          darkInside = true;
          break;
        }
      }
      if (darkInside) break;
    }
    if (darkInside) {
      // Remove after scanning so every candidate sees the same silhouette.
      depth[index] |= 128;
      removed++;
    }
  }
  if (removed) for (let i = 0; i < depth.length; i++) if (depth[i] & 128) data[i * 4 + 3] = 0;
  return removed;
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
  const fringeRemoved = options.fringe ? clearLightFringe(image.data, w, h, options.fringe) : 0;
  context.putImageData(image, 0, 0);
  applyBrush(context, source, options.strokes);
  const edited = options.strokes.length ? context.getImageData(0, 0, w, h) : image;
  cleanAlpha(edited.data, w, h, options.alphaFloor, options.specks, 0);
  context.putImageData(edited, 0, 0);
  const artwork = alphaBounds(edited.data, w, h);
  return { canvas, crop: options.trim ? artwork : { x: 0, y: 0, w, h }, background, fringeRemoved };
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
  const { target, fabric, strength, match, lpi, angle, protect, minDot } = options;
  const radians = angle * Math.PI / 180;
  const cos = Math.cos(radians) * lpi / DPI, sin = Math.sin(radians) * lpi / DPI;
  const cells = Math.min(.30, Math.PI * (.5 * minDot * lpi / 25.4) ** 2);
  const original = target === "fabric" && protect ? data.slice() : data;
  let before = 0, after = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4, alpha = original[p + 3] / 255;
    if (!alpha) continue;
    before += alpha;
    let ink = alpha;
    if (target === "fabric") {
      const blend = clamp(1 - offsetDistance(original, p, fabric) / match, 0, 1);
      if (!blend) { after += alpha; continue; }
      ink *= 1 - strength * blend * blend * (3 - 2 * blend);
      if (protect && y && x && y < height - 1 && x < width - 1) {
        // Protect contrasting ink boundaries while still allowing similar tones to blend.
        const contrast = i => original[i + 3] < 210 ? 0 :
          Math.max(Math.abs(original[i] - original[p]), Math.abs(original[i + 1] - original[p + 1]), Math.abs(original[i + 2] - original[p + 2]));
        const gradient = Math.max(contrast(p - 4), contrast(p + 4), contrast(p - width * 4), contrast(p + width * 4));
        ink += (alpha - ink) * clamp((gradient - 38) / 100, 0, 1) * protect;
      }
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
  if (options.choke) {
    const depth = borderDistance(image.data, width, height, options.choke, true);
    for (let i = 0; i < depth.length; i++) if (depth[i] && depth[i] <= options.choke) image.data[i * 4 + 3] = 0;
  }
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

return { DPI, MAX_PIXELS, TOUCAN_LENGTHS, makeCanvas, prepare, renderPrint, packSheets, drawPlacement, encodePNG };
})();

const stylesheet = ":host {\\n  display: block;\\n  width: 100%;\\n  container-type: inline-size;\\n  color-scheme: dark;\\n  background: #101923;\\n}\\n.oct-dtf {\\n  --dtf-bg: #101923;\\n  --dtf-card: #15222f;\\n  --dtf-line: #3a4a59;\\n  --dtf-text: #f2f7fb;\\n  --dtf-muted: #b2c2d0;\\n  --dtf-accent: #80e4cc;\\n  --dtf-warn: #ffd495;\\n  color: var(--dtf-text);\\n  overflow: hidden;\\n  background: var(--dtf-bg);\\n  font: 400 .94rem/1.45 system-ui, sans-serif;\\n  padding: clamp(16px, 2.1cqw, 34px);\\n}\\n.oct-dtf * { box-sizing: border-box; }\\n.oct-dtf [hidden] { display: none !important; }\\n.oct-dtf :is(h1,h3,p) { margin: 0; color: inherit; }\\n.oct-dtf :is(p,small) { color: var(--dtf-muted); }\\n.oct-dtf h1 { font-size: clamp(1.6rem, 3vw, 2.4rem); letter-spacing: -.045em; line-height: 1.1; }\\n.oct-dtf h3 { font-size: 1rem; font-weight: 650; }\\n.dtf-intro, .dtf-section-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }\\n.dtf-intro { padding: 2px 2px 20px; }\\n.dtf-intro span { display: block; margin: 0 0 8px; color: var(--dtf-accent); font-size: .75rem; font-weight: 750; letter-spacing: .14em; }\\n.dtf-intro p, .dtf-section-head p { margin-top: 4px; }\\n.dtf-dpi { border: 1px solid var(--dtf-line); border-radius: 10px; padding: 9px 12px; color: var(--dtf-accent); font: 600 .8rem ui-monospace, monospace; white-space: nowrap; }\\n.dtf-source, .dtf-editor, .dtf-sheet { border-top: 1px solid var(--dtf-line); padding-top: 16px; }\\n.dtf-source { display: grid; gap: 7px; padding-bottom: 14px; }\\n.dtf-source small:empty { display: none; }\\n.oct-dtf .dtf-warning { color: var(--dtf-warn); }\\n.dtf-editor { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr) minmax(245px, 300px); }\\n.dtf-image-panel, .dtf-controls { min-width: 0; }\\n.dtf-compare { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; }\\n.dtf-compare h3 { margin: 0 0 7px; }\\n.dtf-view {\\n  --square-one: #405163;\\n  --square-two: #364757;\\n  background-color: var(--square-one);\\n  background-image: repeating-conic-gradient(var(--square-two) 0% 25%, var(--square-one) 0% 50%);\\n  background-size: 24px 24px;\\n  border: 1px solid var(--dtf-line);\\n  border-radius: 10px;\\n  min-height: min(30vw, 270px);\\n  height: clamp(240px, 36cqw, 560px);\\n  display: grid;\\n  place-items: center;\\n  overflow: auto;\\n}\\n.dtf-view.dtf-fabric { background: var(--fabric); }\\n.dtf-view canvas { display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; object-fit: contain; }\\n.dtf-view.dtf-zoom { display: block; }\\n.dtf-view.dtf-zoom canvas { max-width: none; max-height: none; }\\n.dtf-empty { background: #101923; color: #dce8f1; border-radius: 8px; padding: 7px 12px; text-align: center; }\\n.dtf-crosshair { cursor: crosshair; touch-action: none; }\\n.dtf-under-preview { display: grid; gap: 10px; padding: 12px 0; }\\n.dtf-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }\\n.dtf-actions label:has(input[type=\\"checkbox\\"]) { display: flex; align-items: center; gap: 6px; }\\n.dtf-export { background: var(--dtf-card); border: 1px solid var(--dtf-line); border-radius: 10px; padding: 12px; }\\n.dtf-export label:has(input) { display: flex; align-items: center; }\\n.dtf-export input, .dtf-basket input { max-width: 82px; }\\n.dtf-controls { display: grid; align-content: start; gap: 12px; }\\n.oct-dtf fieldset {\\n  display: grid;\\n  gap: 8px;\\n  min-inline-size: 0;\\n  margin: 0;\\n  border: 1px solid var(--dtf-line);\\n  border-radius: 10px;\\n  background: var(--dtf-card);\\n  padding: 10px 12px 13px;\\n}\\n.oct-dtf legend { padding: 0 6px; font-weight: 650; }\\n.oct-dtf label { display: grid; gap: 4px; min-width: 0; color: var(--dtf-text); font-size: .86rem; }\\n.oct-dtf .dtf-check { display: flex; align-items: center; gap: 7px; }\\n.oct-dtf :is(input,select,button) { font: inherit; }\\n.oct-dtf :is(input[type=\\"number\\"],select) {\\n  display: block;\\n  width: 100%;\\n  min-width: 0;\\n  margin: 0;\\n  border: 1px solid var(--dtf-line);\\n  border-radius: 6px;\\n  background: var(--dtf-bg);\\n  color: var(--dtf-text);\\n  color-scheme: dark;\\n  padding: 6px 8px;\\n}\\n.oct-dtf :is(input[type=\\"range\\"],input[type=\\"checkbox\\"]) { accent-color: var(--dtf-accent); margin: 0; }\\n.oct-dtf input[type=\\"range\\"] { width: 100%; min-width: 0; padding: 3px 0; }\\n.oct-dtf input[type=\\"color\\"] { width: 68px; min-height: 34px; margin: 0; background: var(--dtf-bg); border: 1px solid var(--dtf-line); border-radius: 5px; padding: 3px; cursor: pointer; }\\n.dtf-button {\\n  display: inline-flex;\\n  align-items: center;\\n  width: auto;\\n  min-height: 36px;\\n  padding: 7px 11px;\\n  border: 1px solid #597082;\\n  border-radius: 7px;\\n  background: #203142;\\n  color: #eff6fb;\\n  font-size: .87rem;\\n  font-weight: 650;\\n  cursor: pointer;\\n}\\n.oct-dtf .dtf-primary { background: var(--dtf-accent); color: #10271f; border-color: var(--dtf-accent); }\\n.oct-dtf .dtf-button:hover:not(:disabled) { filter: brightness(1.14); }\\n.oct-dtf .dtf-button[aria-pressed=\\"true\\"] { border-color: var(--dtf-accent); color: var(--dtf-accent); }\\n.oct-dtf .dtf-button:disabled { opacity: .52; cursor: default; }\\n.oct-dtf :is(button,input,select,label):focus-visible, .oct-dtf label:has(:focus-visible) { outline: 2px solid #afffe9; outline-offset: 2px; }\\n.oct-dtf .dtf-file { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }\\n.dtf-colors { display: flex; flex-wrap: wrap; gap: 7px; margin: 0 0 2px; }\\n.dtf-colors button { background: var(--swatch); border: 1px solid #91a1af; border-radius: 50%; width: 25px; height: 25px; padding: 0; cursor: pointer; }\\n.dtf-colors button[aria-pressed=\\"true\\"] { outline: 2px solid var(--dtf-accent); outline-offset: 2px; }\\n.dtf-two { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px 12px; align-items: end; }\\n.dtf-sheet { display: grid; gap: 12px; margin-top: 20px; scroll-margin-top: 16px; }\\n.dtf-basket { display: grid; gap: 5px; color: var(--dtf-muted); }\\n.dtf-basket-row { display: grid; grid-template-columns: 72px minmax(0, 1fr) auto auto; align-items: center; gap: 10px; padding: 8px; border: 1px solid var(--dtf-line); background: var(--dtf-card); border-radius: 8px; }\\n.dtf-basket-row strong, .dtf-basket-row small, .dtf-sheet-card small { display: block; overflow-wrap: anywhere; }\\n.dtf-basket-row strong { color: var(--dtf-text); }\\n.dtf-basket-row canvas, .dtf-sheet-card canvas { background: repeating-conic-gradient(#556777 0% 25%, #475768 0% 50%) 0 0/18px 18px; border-radius: 4px; }\\n.dtf-sheet-settings { display: grid; grid-template-columns: repeat(auto-fit, minmax(136px, 1fr)); gap: 10px; align-items: end; }\\n.dtf-sheet-settings .dtf-check { align-self: end; min-height: 33px; }\\n.dtf-layouts { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(200px, 100%),1fr)); gap: 12px; }\\n.dtf-sheet-card { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; align-items: start; justify-items: start; gap: 10px; border: 1px solid var(--dtf-line); border-radius: 10px; background: var(--dtf-card); padding: 12px; min-width: 0; }\\n.dtf-sheet-card canvas { max-width: 100%; max-height: 590px; object-fit: contain; width: auto; height: auto; }\\n@container (max-width: 1070px) {\\n  .dtf-editor { grid-template-columns: 1fr; }\\n  .dtf-controls { grid-template-columns: repeat(auto-fit,minmax(min(200px,100%),1fr)); }\\n}\\n@container (max-width: 570px) {\\n  .dtf-view { min-height: 120px; height: 44cqw; }\\n  .dtf-compare { gap: 6px; }\\n  .dtf-basket-row { grid-template-columns: 54px minmax(0,1fr) auto; }\\n  .dtf-basket-row canvas { width: 54px; height: auto; }\\n  .dtf-basket-row button { grid-column: 2 / -1; justify-self: start; }\\n}\\n.dtf-source.dtf-dragging { background: #1a3436; outline: 2px dashed var(--dtf-accent); outline-offset: -4px; border-radius: 8px; }\\n.dtf-upload-hint { color: var(--dtf-muted); font-size: .87rem; }\\n.oct-dtf .dtf-sheet-link { margin-left: auto; text-decoration: none; }\\n@container (max-width: 560px) {\\n  .oct-dtf .dtf-sheet-link { margin-left: 0; }\\n}\\n\\n@media (max-width: 760px) {\\n  .dtf-sheet { scroll-margin-top: 125px; }\\n}\\n";

const colors = [
  ["Preta", "#151515"], ["Branca", "#ffffff"], ["Cinza", "#9da0a2"], ["Chumbo", "#383c42"],
  ["Marinho", "#182437"], ["Royal", "#1b4a9a"], ["Vermelha", "#b51d32"], ["Verde", "#24533c"], ["Areia", "#ded0b1"]
];
const screenPresets = {
  stable: { lpi: 25, angle: 45, dot: .45 },
  balanced: { lpi: 30, angle: 45, dot: .35 },
  fine: { lpi: 35, angle: 45, dot: .30 },
};
const format = value => Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const hexToRGB = hex => (hex.match(/[\\da-f]{2}/gi) || []).map(v => parseInt(v, 16));
const lengthLabel = px => format(px / E.DPI) + "″";
const nextFrame = () => new Promise(resolve => setTimeout(resolve, 0));
const kebab = value => (value.normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase()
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

async function readImage(url) {
  const image = new Image();
  image.src = url;
  try { await image.decode(); } catch { throw Error("Não foi possível abrir o arquivo. Selecione uma imagem PNG, JPEG ou WebP."); }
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
  root.innerHTML = \`
    <div class="dtf-intro">
      <div><span>ORLANDO CUSTOM TEES</span><h1>Estúdio DTF</h1><p>Prepare a arte, confira na cor da camiseta e monte a folha de impressão.</p></div>
      <div class="dtf-dpi">300 DPI</div>
    </div>
    <div class="dtf-source" data-drop-zone>
      <div class="dtf-actions">
        <label class="dtf-button dtf-primary">Abrir arte <input class="dtf-file" type="file" accept="image/png,image/jpeg,image/webp"></label>
        <span class="dtf-upload-hint">ou arraste uma imagem aqui</span>
        <button class="dtf-button dtf-sheet-link" type="button">Ir para a folha</button>
      </div>
      <p role="status" data-status>Abra um PNG, JPEG ou WebP. As artes são processadas neste navegador.</p>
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
            <label><input type="checkbox" name="printMask"> Máscara de impressão</label>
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
          <label>Remover halo claro <select name="fringe"><option value="0">Desligado</option><option value="1">Leve</option><option value="2">Médio</option><option value="3">Forte</option></select></label>
          <label>Recuo da borda a 300 DPI <select name="choke"><option value="0">Sem recuo</option><option value="1">1 pixel</option><option value="2">2 pixels</option><option value="3">3 pixels</option></select></label>
          <small>Use o halo claro em contornos escuros. Confira os detalhes finos antes de aplicar recuo.</small>
          <small data-edge-summary role="status"></small>
          <div class="dtf-actions">
            <button type="button" class="dtf-button" data-brush="erase" aria-pressed="false">Apagar</button>
            <button type="button" class="dtf-button" data-brush="restore" aria-pressed="false">Restaurar</button>
            <button type="button" class="dtf-button" data-undo>Desfazer</button>
          </div>
          <label data-brush-size hidden>Tamanho do pincel <input name="brush" type="range" min=".5" max="15" step=".5" value="3"></label>
        </fieldset>
        <fieldset>
          <legend>Retícula (halftone)</legend>
          <label class="dtf-check"><input name="halftone" type="checkbox"> Aplicar retícula</label>
          <label>Aplicar em <select name="screenTarget"><option value="fabric">Tons próximos ao tecido</option><option value="alpha">Degradês de transparência</option></select></label>
          <label>Perfil de pontos <select name="screenPreset"><option value="stable">Pontos maiores · 25 LPI</option><option value="balanced" selected>Equilibrado · 30 LPI</option><option value="fine">Pontos finos · 35 LPI</option><option value="custom">Personalizado</option></select></label>
          <div class="dtf-colors" aria-label="Cores da camiseta">\${colors.map(([name, hex]) =>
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
    <section class="dtf-sheet" tabindex="-1" aria-label="Folha de impressão">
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
    </section>\`;

  const find = selector => root.querySelector(selector);
  const field = name => find('[name="' + name + '"]');
  const value = name => field(name).valueAsNumber;
  const status = find("[data-status]"), sheetStatus = find("[data-sheet-status]");
  const input = find(".dtf-file"), original = find("[data-source]"), resultView = find("[data-result-view]");
  const basket = [], basketNode = find("[data-basket]"), layouts = find("[data-layouts]");
  const saveButton = find("[data-save]"), addButton = find("[data-add]");
  const color = field("color"), dropZone = find("[data-drop-zone]");
  let source, prepared, output, artworkName, mode, activeStroke;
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
    resultView.classList.toggle("dtf-mask", field("printMask").checked);
    root.querySelectorAll("[data-color]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.color === color.value)));
  }

  function syncHalftoneControls() {
    const fabricMode = field("screenTarget").value === "fabric";
    for (const name of ["strength", "match", "protect"]) field(name).disabled = !fabricMode;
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

  function setImage(image, name) {
    source = image;
    artworkName = name.replace(/\\.[^.]{1,6}$/i, "");
    prepared = null;
    samples = [];
    strokes = [];
    actions = [];
    activeStroke = null;
    field("background").value = "none";
    field("fringe").value = field("choke").value = "0";
    field("halftone").checked = false;
    previewCss();
    field("width").value = Number(Math.min(12, Math.max(.1, source.width / E.DPI)).toFixed(2));
    field("copies").value = 1;
    tool(null);
    showSource();
    redraw(true);
  }

  async function importImage(file) {
    if (!file) return;
    const pending = ++sourceVersion;
    status.classList.remove("dtf-warning");
    status.textContent = "Abrindo arte…";
    if (!/\\.(png|jpe?g|webp)$/i.test(file.name) && !/^image\\/(png|jpeg|webp)$/.test(file.type)) {
      status.classList.add("dtf-warning");
      status.textContent = "Selecione uma imagem PNG, JPEG ou WebP.";
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const image = await readImage(url);
      if (root.isConnected && sourceVersion === pending) setImage(image, file.name);
    } catch (error) {
      if (sourceVersion === pending) {
        status.classList.add("dtf-warning");
        status.textContent = error.message;
      }
    } finally { URL.revokeObjectURL(url); }
  }

  input.onchange = () => {
    const file = input.files[0];
    input.value = "";
    importImage(file);
  };

  dropZone.ondragover = event => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    dropZone.classList.add("dtf-dragging");
  };
  dropZone.ondragleave = event => {
    if (!event.relatedTarget || !dropZone.contains(event.relatedTarget)) dropZone.classList.remove("dtf-dragging");
  };
  dropZone.ondrop = event => {
    event.preventDefault();
    dropZone.classList.remove("dtf-dragging");
    importImage(event.dataTransfer.files[0]);
  };

  function redraw(nativeChange = false) {
    if (nativeChange) prepared = null;
    if (!source) return;
    const revision = ++editVersion;
    output = null;
    saveButton.disabled = addButton.disabled = true;
    clearTimeout(timer);
    status.textContent = "Processando a arte…";
    timer = setTimeout(() => {
      if (!root.isConnected || revision !== editVersion) return;
      try {
        for (const name of ["width", ...(field("halftone").checked ? ["lpi", "angle", "dot"] : [])]) {
          if (!field(name).checkValidity() || !Number.isFinite(value(name))) throw Error("Confira a medida da arte e os valores da retícula.");
        }
        prepared ??= E.prepare(source, {
          background: field("background").value, samples, strokes, tolerance: value("tolerance"),
          dehalo: value("dehalo"), alphaFloor: value("floor"), specks: Number(field("specks").value),
          fringe: Number(field("fringe").value), trim: field("trim").checked
        });
        output = E.renderPrint(prepared, {
          widthIn: value("width"), alphaFloor: value("floor"), edge: value("edge"),
          specks: Number(field("specks").value), sharpness: Number(field("sharpness").value), choke: Number(field("choke").value),
          halftone: field("halftone").checked ? {
            target: field("screenTarget").value, fabric: hexToRGB(color.value), strength: value("strength") / 100, match: value("match"),
            lpi: value("lpi"), angle: value("angle"), minDot: value("dot"), protect: field("protect").checked ? 1 : 0
          } : null
        });
        const { canvas, ppi, reduction } = output;
        canvas.setAttribute("aria-label", "Prévia da arte tratada");
        resultView.replaceChildren(canvas);
        const real = Math.round(ppi);
        find("[data-edge-summary]").textContent = field("fringe").value !== "0" ?
          (prepared.fringeRemoved ? format(prepared.fringeRemoved) + " pixels de halo removidos na origem." :
            "Nenhum halo claro identificado junto a contornos escuros.") : "";
        find("[data-size]").textContent = lengthLabel(canvas.width) + " × " + lengthLabel(canvas.height) +
          " · PNG " + canvas.width + " × " + canvas.height + " px · origem " + real + " PPI efetivos" +
          (field("halftone").checked ? " · " + format(reduction * 100) + "% menos cobertura estimada" : "");
        const notes = [];
        if (ppi < 299.5) notes.push(ppi < 150 ?
          "Origem de baixa resolução. Peça a arte original para recuperar detalhes." :
          "O arquivo foi ampliado para 300 DPI. Confira os detalhes a 100%.");
        if (field("background").value !== "none" && !prepared.background.matched) notes.push(field("background").value === "pick" && !samples.length ?
          "Clique no fundo dentro da imagem original." : "Fundo não isolado. Ajuste a tolerância, amostre a área ou use o pincel.");
        if (field("halftone").checked && reduction < .01 && field("screenTarget").value === "fabric") notes.push("A retícula removeu pouca cobertura nesta combinação de arte e cor.");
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
        find("[data-edge-summary]").textContent = "";
        status.classList.add("dtf-warning");
        status.textContent = error.message;
      }
    }, 160);
  }

  const nativeFields = new Set(["background", "tolerance", "dehalo", "floor", "specks", "trim", "fringe"]);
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
    if (["fabricPreview", "zoom", "printMask", "color"].includes(name)) previewCss();
    if (["fabricPreview", "zoom", "printMask"].includes(name) || name === "color" && !field("halftone").checked) return;
    if (name === "screenTarget") syncHalftoneControls();
    if (name === "screenPreset") {
      for (const [setting, settingValue] of Object.entries(screenPresets[field(name).value] || {})) field(setting).value = settingValue;
    } else if (["lpi", "angle", "dot"].includes(name)) field("screenPreset").value = "custom";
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
      if (!root.isConnected) return;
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
        if (!root.isConnected) return;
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
      if (!root.isConnected || revision !== planVersion) return;
      const { sheets, totalLength } = E.packSheets(entries, options);
      const artwork = new Map(entries.map(item => [item.id, item.canvas]));
      for (const [index, sheet] of sheets.entries()) layouts.append(showSheet(sheet, index, artwork, revision));
      sheetStatus.textContent = sheets.length + " folha(s) · " + lengthLabel(totalLength) + " de filme ao todo.";
    } catch (error) { sheetStatus.textContent = error.message; }
    finally { layoutBusy = false; find("[data-layout]").disabled = !basket.length; }
  };

  const sheetSection = find(".dtf-sheet");
  find(".dtf-sheet-link").onclick = () => {
    sheetSection.focus({ preventScroll: true });
    sheetSection.scrollIntoView({ block: "start" });
  };
  previewCss();
  syncHalftoneControls();
  showBasket();
  return root;
}

export function mount(host) {
  const style = document.createElement("style");
  style.textContent = stylesheet +
    ".dtf-view.dtf-mask{background:#111820}.dtf-view.dtf-mask canvas{filter:brightness(0) invert(1)}" +
    "[data-edge-summary]:empty{display:none}.dtf-controls fieldset>small{color:var(--dtf-muted);line-height:1.4}";
  const editor = build();
  host.attachShadow({ mode: "open" }).append(style, editor);
}
`;
