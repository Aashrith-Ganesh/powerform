'use strict';
/* ============ Freeform Replica — Web UI logic ============ */
(function () {

// ---------- Constants ----------
const STORAGE_KEY = 'freeform-replica:boards:v1';
const GRID = 24;
const MIN_ZOOM = 0.2, MAX_ZOOM = 3.5;
const STICKY_COLORS = [
  ['Yellow', '#fef08a'], ['Orange', '#fed7aa'], ['Pink', '#fbcfe8'], ['Purple', '#ddd6fe'],
  ['Blue', '#bae6fd'], ['Green', '#bbf7d0'], ['Gray', '#e5e7eb']
];
const BRUSHES = [
  ['basic', 'Basic'], ['basicRounded', 'Basic Rounded'], ['basicSquare', 'Basic Square'],
  ['pen', 'Pen'], ['featheredBrush', 'Feathered Brush'], ['pencil', 'Pencil'],
  ['crayon', 'Crayon'], ['chalk2', 'Chalk2'], ['dryBrush', 'Dry Brush']
];
const SOLID_BRUSHES = new Set(['basic', 'basicRounded', 'basicSquare']);

const QUICK_SWATCHES = ['#5ac8f5', '#ff375f', '#ff9f0a', '#32d74b', '#ffffff', '#1c1c1e'];

const SCRIBBLE_CONFIG_KEY = 'freeform-replica:scribble-config';
const SCRIBBLE_DEFAULTS = {
  minPoints: 6,
  minSegmentLength: 5,
  minReversals: 4,
  minDensity: 2.6,
  minSelfCrossings: 3,
  minPathLength: 60,
  overlapPadding: 8
};

function loadScribbleConfig() {
  try {
    const raw = localStorage.getItem(SCRIBBLE_CONFIG_KEY);
    if (!raw) return Object.assign({}, SCRIBBLE_DEFAULTS);
    const parsed = JSON.parse(raw);
    return Object.assign({}, SCRIBBLE_DEFAULTS, parsed && typeof parsed === 'object' ? parsed : {});
  } catch (e) {
    return Object.assign({}, SCRIBBLE_DEFAULTS);
  }
}
function saveScribbleConfig(cfg) {
  const merged = Object.assign({}, SCRIBBLE_DEFAULTS, cfg);
  S.scribbleConfig = merged;
  try { localStorage.setItem(SCRIBBLE_CONFIG_KEY, JSON.stringify(merged)); } catch (e) {}
  return merged;
}

// ---------- State ----------
const S = {
  boards: [],
  view: 'gallery',          // 'gallery' | 'board'
  boardId: null,
  section: 'all',
  sort: 'recent',
  galleryMode: 'icons',     // 'icons' | 'list'
  zoom: 1, panX: 0, panY: 0,
  selected: null,           // primary selected item id
  selectedIds: [],          // array of selected item ids
  drawing: false,
  tool: 'pen',              // pen | highlighter | eraser | lasso
  brush: 'basic',
  width: 4,
  color: '#5ac8f5',
  hlColor: '#fff176',
  opacity: 1,
  colorMode: 'grid',        // 'grid' | 'ring'
  hsv: { h: 197, s: 0.63, v: 0.96 },
  undo: [], redo: [],
  spaceDown: false,
  editing: null,            // item id being text-edited
  libraryCategory: null,
  librarySearch: '',
  scribbleConfig: Object.assign({}, SCRIBBLE_DEFAULTS),
  stabilizer: 3,
  autoShape: true,
  eyedropper: false,
  zenFocus: false,
  frameIndex: -1,
  snapGuides: [],
  remoteLiveStroke: null,
};

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
const uid = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isLight = () => document.body.classList.contains('light-canvas');

function hexToRgba(hex, alpha) {
  const clean = String(hex || '').replace('#', '').trim();
  let r = 90, g = 200, b = 245;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    r = 90; g = 200; b = 245;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha == null ? 1 : alpha})`;
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
let lastStorageWarnTs = 0;
function showStorageWarning(msg) {
  const now = Date.now();
  if (now - lastStorageWarnTs < 6000) return;
  lastStorageWarnTs = now;
  let el = document.getElementById('storageWarnToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'storageWarnToast';
    el.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:9999;background:rgba(255,55,95,0.94);color:#fff;padding:8px 14px;border-radius:999px;font-size:12.5px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.4);pointer-events:none;';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, 4500);
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(S.boards));
  } catch (e) {
    console.warn('[Powerform] localStorage save failed:', e);
    showStorageWarning('Storage full — export your board (JSON/SVG) to avoid losing changes');
  }
}
const saveBoards = save;
function board() { return S.boards.find(b => b.id === S.boardId) || null; }
function clearSelection() { S.selected = null; S.selectedIds = []; }
function setSelection(ids) {
  S.selectedIds = Array.isArray(ids) ? ids.slice() : [];
  S.selected = S.selectedIds.length ? S.selectedIds[0] : null;
}
function getSelectedIds() {
  if (S.selectedIds && S.selectedIds.length > 0) return S.selectedIds;
  return S.selected ? [S.selected] : [];
}
function touch(b) { if (b) b.updatedAt = Date.now(); save(); }
function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ---------- Brush rasterization ----------
const brushCache = {}; // key: brushId|color -> pattern source canvas
function brushCanvas(brushId, color) {
  if (SOLID_BRUSHES.has(brushId)) return null;
  const key = brushId + '|' + color;
  if (brushCache[key]) return brushCache[key];
  const svg = (window.REPLICA_BRUSHES || {})[brushId];
  if (!svg) return null;
  try {
    let svgSrc = svg;
    let hasBounds = false;
    try {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const svgEl = doc.documentElement;
      const bEl = doc.querySelector('#middle_section_bounds, #middle_1_section_bounds');
      const bx = bEl ? parseFloat(bEl.getAttribute('x')) : NaN;
      const by = bEl ? parseFloat(bEl.getAttribute('y')) : NaN;
      const bw = bEl ? parseFloat(bEl.getAttribute('width')) : NaN;
      const bh = bEl ? parseFloat(bEl.getAttribute('height')) : NaN;
      doc.querySelectorAll('[id$="_bounds"], [id$="_wrap"]').forEach(el => el.remove());
      if (Number.isFinite(bx) && Number.isFinite(by) && bw > 0 && bh > 0) {
        svgEl.setAttribute('viewBox', `${bx} ${by} ${bw} ${bh}`);
        svgEl.setAttribute('width', '128');
        svgEl.setAttribute('height', '24');
        svgEl.setAttribute('preserveAspectRatio', 'none');
        hasBounds = true;
      }
      svgSrc = new XMLSerializer().serializeToString(svgEl);
    } catch (e) {
      svgSrc = svg.replace(/<rect[^>]*stroke=["']#?[Ff]+0+["'][^>]*\/?>/g, '');
    }

    const img = new Image();
    img.onload = () => {
      const cw = 128, ch = 24;
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const g = c.getContext('2d');

      if (hasBounds) {
        g.drawImage(img, 0, 0, cw, ch);
      } else {
        const tmp = document.createElement('canvas');
        const tw = 480;
        const th = Math.max(48, Math.round(tw * (img.height || 1) / (img.width || 1)));
        tmp.width = tw; tmp.height = th;
        const tg = tmp.getContext('2d');
        tg.drawImage(img, 0, 0, tw, th);

        let sx = 0, sy = 0, sw = tw, sh = th;
        try {
          const data = tg.getImageData(0, 0, tw, th).data;
          const rowSum = new Float64Array(th);
          for (let y = 0; y < th; y++) {
            let s = 0;
            for (let x = 0; x < tw; x++) s += data[(y * tw + x) * 4 + 3];
            rowSum[y] = s;
          }
          let bestY = 0, bestBand = -1;
          const bandH = 24;
          for (let y = 0; y <= th - bandH; y++) {
            let s = 0;
            for (let k = 0; k < bandH; k++) s += rowSum[y + k];
            if (s > bestBand) { bestBand = s; bestY = y; }
          }
          let minX = tw, maxX = -1, minY = bestY + bandH, maxY = bestY - 1;
          for (let y = bestY; y < Math.min(th, bestY + bandH); y++) {
            for (let x = 0; x < tw; x++) {
              if (data[(y * tw + x) * 4 + 3] > 8) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          if (maxX >= minX && maxY >= minY) {
            sx = minX; sy = minY;
            sw = Math.max(16, maxX - minX + 1);
            sh = Math.max(8, maxY - minY + 1);
          }
        } catch (e) {}
        g.drawImage(tmp, sx, sy, sw, sh, 0, 0, cw, ch);
      }

      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, cw, ch);
      brushCache[key] = c;
      needsRender = true;
      if (brushId === S.brush && color === activeColor()) updateBrushChip();
      const bp = $('brushPopover');
      if (bp && !bp.classList.contains('hidden')) renderBrushList();
    };
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgSrc)));
    return null; // first call: not ready yet, will re-render on load
  } catch (e) { return null; }
}
function strokeStyleFor(ctx, brushId, color, zoom) {
  if (SOLID_BRUSHES.has(brushId)) return color;
  let c = brushCache[brushId + '|' + color];
  if (!c) { brushCanvas(brushId, color); c = brushCache[brushId + '|' + color]; }
  if (c) {
    try {
      const pat = ctx.createPattern(c, 'repeat');
      if (pat) {
        if (pat.setTransform && typeof DOMMatrix !== 'undefined') {
          pat.setTransform(new DOMMatrix().scale(Math.max(0.3, zoom)));
        }
        return pat;
      }
    } catch (e) {}
  }
  return color; // fallback: solid color
}

// ---------- Canvas & rendering ----------
let canvas, ctx, wrap;
let needsRender = true;
let liveStroke = null;      // in-progress stroke {points, brush, width, color, opacity}
let liveLasso = null;       // in-progress lasso polygon [{x, y}, ...]

function worldToScreen(x, y) { return { x: x * S.zoom + S.panX, y: y * S.zoom + S.panY }; }
function screenToWorld(x, y) { return { x: (x - S.panX) / S.zoom, y: (y - S.panY) / S.zoom }; }

function requestRender() { needsRender = true; }

function draw() {
  if (!needsRender || !canvas) return;
  needsRender = false;
  const dpr = window.devicePixelRatio || 1;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr; canvas.height = h * dpr;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Paper background (Xournal++ styles: dots, grid, ruled, isometric, none)
  const b = board();
  const paperStyle = b ? (b.paperStyle || (b.showGrid === false ? 'none' : 'dots')) : 'dots';
  if (b && paperStyle !== 'none') {
    if (window.PowerformStudio) {
      window.PowerformStudio.drawPaperBackground(ctx, paperStyle, w, h, S.panX, S.panY, S.zoom, isLight(), GRID);
    } else {
      drawGrid(w, h);
    }
  }

  // Items (Lorien viewport culling)
  ctx.save();
  ctx.translate(S.panX, S.panY);
  ctx.scale(S.zoom, S.zoom);
  if (b) {
    const cull = window.PowerformStudio && window.PowerformStudio.isRectInViewport;
    for (const item of b.items) {
      if (cull && !cull(itemBounds(item), S.panX, S.panY, S.zoom, w, h, 96)) continue;
      drawItem(item);
    }
    if (liveStroke) drawStrokeItem(Object.assign({}, liveStroke, { id: '_live' }));
    if (S.remoteLiveStroke) drawStrokeItem(Object.assign({}, S.remoteLiveStroke, { id: '_remote_live' }));
    if (liveLasso && liveLasso.length > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(liveLasso[0].x, liveLasso[0].y);
      for (let i = 1; i < liveLasso.length; i++) ctx.lineTo(liveLasso[i].x, liveLasso[i].y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(90, 200, 245, 0.12)';
      ctx.fill();
      ctx.strokeStyle = '#5ac8f5';
      ctx.lineWidth = 1.8 / S.zoom;
      ctx.setLineDash([6 / S.zoom, 4 / S.zoom]);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();

  // Graphite smart alignment snap guides
  if (S.snapGuides && S.snapGuides.length > 0 && window.PowerformStudio) {
    window.PowerformStudio.drawSnapGuides(ctx, S.snapGuides, worldToScreen);
  }

  // Selection ring & handles (screen space, on top)
  drawSelection(b);
  updatePalette();
}

function drawSelection(b) {
  if (!b) return;
  if (document.body && document.body.classList.contains('exporting-pdf')) return;
  const selIds = getSelectedIds();
  if (selIds.length === 0) return;
  const selItems = selIds.map(id => b.items.find(i => i.id === id)).filter(Boolean);
  if (selItems.length === 0) return;

  if (selItems.length === 1 && selItems[0].type !== 'stroke') {
    const item = selItems[0];
    const bb = itemBounds(item);
    const rot = item.rotation || 0;
    const c = worldToScreen(bb.x + bb.w / 2, bb.y + bb.h / 2);
    const sw = bb.w * S.zoom;
    const sh = bb.h * S.zoom;
    const x0 = -sw / 2 - 3, y0 = -sh / 2 - 3;
    const rw = sw + 6, rh = sh + 6;

    ctx.save();
    ctx.translate(c.x, c.y);
    if (rot) ctx.rotate(rot);

    // Selection outline
    ctx.strokeStyle = '#5ac8f5';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, rw, rh);

    // Rotation stem + handle (24px above top-center)
    const rotY = -sh / 2 - 24;
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(0, rotY);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#5ac8f5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, rotY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 8 resize handles (corners + edge midpoints)
    const handles = [
      [x0, y0], [0, y0], [x0 + rw, y0],
      [x0, 0],           [x0 + rw, 0],
      [x0, y0 + rh], [0, y0 + rh], [x0 + rw, y0 + rh]
    ];
    for (const [hx, hy] of handles) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#5ac8f5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    if (item.type === 'molecule' && item.smiles) {
      const p = worldToScreen(bb.x, bb.y);
      ctx.save();
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      const label = item.smiles;
      const tw = ctx.measureText(label).width;
      const pw = tw + 14;
      const ph = 20;
      const px = p.x;
      const py = p.y + bb.h * S.zoom + 8;
      ctx.fillStyle = 'rgba(28, 28, 30, 0.92)';
      ctx.strokeStyle = 'rgba(90, 200, 245, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, 999);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e5e7eb';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + 7, py + ph / 2);
      ctx.restore();
    }
    return;
  }

  // Multi-selection or single stroke selection
  for (const item of selItems) {
    const bb = itemBounds(item);
    const rot = (item.type !== 'stroke' && item.rotation) ? item.rotation : 0;
    const c = worldToScreen(bb.x + bb.w / 2, bb.y + bb.h / 2);
    const sw = bb.w * S.zoom;
    const sh = bb.h * S.zoom;
    ctx.save();
    ctx.translate(c.x, c.y);
    if (rot) ctx.rotate(rot);
    ctx.strokeStyle = '#5ac8f5';
    ctx.lineWidth = 2;
    ctx.strokeRect(-sw / 2 - 3, -sh / 2 - 3, sw + 6, sh + 6);
    ctx.restore();
  }
}

function drawGrid(w, h) {
  const step = GRID * S.zoom;
  if (step < 5) return; // too dense to draw
  const dot = isLight() ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.14)';
  const r = clamp(1.1 * Math.min(S.zoom, 1.4), 0.8, 1.6);
  ctx.fillStyle = dot;
  const startX = ((S.panX % step) + step) % step - step;
  const startY = ((S.panY % step) + step) % step - step;
  for (let y = startY; y < h + step; y += step) {
    for (let x = startX; x < w + step; x += step) {
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
}

function itemBounds(item) {
  if (item.type === 'stroke') {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of item.points) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    const pad = (item.width || 4) / 2 + 2;
    return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
  }
  return { x: item.x, y: item.y, w: item.w != null ? item.w : item.width, h: item.h != null ? item.h : item.height };
}

function drawItem(item) {
  const rot = (item.type !== 'stroke' && item.rotation) ? item.rotation : 0;
  if (rot) {
    const bb = itemBounds(item);
    const cx = bb.x + bb.w / 2;
    const cy = bb.y + bb.h / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.translate(-cx, -cy);
  }
  if (item.type === 'sticky') drawSticky(item);
  else if (item.type === 'text') drawText(item);
  else if (item.type === 'shape') drawShape(item);
  else if (item.type === 'stroke') drawStrokeItem(item);
  else if (item.type === 'molecule') drawMolecule(item);
  if (rot) ctx.restore();
}

function wrapText(text, maxW, font) {
  ctx.font = font;
  const paragraphs = String(text || '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/[ \t]+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; }
      else line = test;
      while (ctx.measureText(line).width > maxW && line.length > 1) {
        // break long words
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
        lines.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function resolveStickyColor(val) {
  if (!val) return '#fef08a';
  const byName = STICKY_COLORS.find(c => c[0].toLowerCase() === String(val).toLowerCase());
  return byName ? byName[1] : val;
}

function drawSticky(item) {
  const r = 4;
  ctx.fillStyle = resolveStickyColor(item.color);
  ctx.beginPath();
  ctx.moveTo(item.x + r, item.y);
  ctx.arcTo(item.x + item.width, item.y, item.x + item.width, item.y + item.height, r);
  ctx.arcTo(item.x + item.width, item.y + item.height, item.x, item.y + item.height, r);
  ctx.arcTo(item.x, item.y + item.height, item.x, item.y, r);
  ctx.arcTo(item.x, item.y, item.x + item.width, item.y, r);
  ctx.closePath();
  ctx.fill();
  if (item.text) {
    ctx.fillStyle = '#1f2937';
    const font = '15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    const lines = wrapText(item.text, item.width - 24, font);
    ctx.font = font;
    ctx.textBaseline = 'top';
    const lh = 19;
    const startY = item.y + 12;
    for (let i = 0; i < lines.length; i++) {
      const y = startY + i * lh;
      if (y > item.y + item.height - 16) break;
      ctx.fillText(lines[i], item.x + 12, y);
    }
  }
}

function drawText(item) {
  const font = (item.fontSize || 18) + 'px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  ctx.font = font;
  ctx.textBaseline = 'top';
  if (!item.text) {
    if (S.editing === item.id) return;
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = isLight() ? '#1f2937' : '#ffffff';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(item.x, item.y, item.width, item.height);
    ctx.setLineDash([]);
    ctx.fillStyle = isLight() ? '#1f2937' : '#ffffff';
    ctx.fillText('Text', item.x + 6, item.y + 6);
    ctx.restore();
    return;
  }
  ctx.fillStyle = isLight() ? '#1f2937' : 'rgba(255,255,255,0.92)';
  const lines = wrapText(item.text, item.width, font);
  const lh = (item.fontSize || 18) * 1.3;
  for (let i = 0; i < lines.length; i++) {
    const y = item.y + i * lh;
    if (y > item.y + item.height - lh / 2) break;
    ctx.fillText(lines[i], item.x, y);
  }
}

const BUILTIN_SHAPES = {
  'rectangle': { id: 'builtin-rectangle', name: 'Rectangle', viewBox: '0 0 100 100', path: 'M 8 16 H 92 V 84 H 8 Z' },
  'rounded rectangle': { id: 'builtin-rounded-rectangle', name: 'Rounded Rectangle', viewBox: '0 0 100 100', path: 'M 20 16 H 80 Q 92 16 92 28 V 72 Q 92 84 80 84 H 20 Q 8 84 8 72 V 28 Q 8 16 20 16 Z' },
  'oval': { id: 'builtin-oval', name: 'Oval', viewBox: '0 0 100 100', path: 'M 50 12 A 42 38 0 1 1 49.99 12 Z' },
  'polygon': { id: 'builtin-polygon', name: 'Polygon', viewBox: '0 0 100 100', path: 'M 50 8 L 90 37 L 75 84 L 25 84 L 10 37 Z' },
  'triangle': { id: 'builtin-triangle', name: 'Triangle', viewBox: '0 0 100 100', path: 'M 50 12 L 90 84 L 10 84 Z' },
  'right triangle': { id: 'builtin-right-triangle', name: 'Right Triangle', viewBox: '0 0 100 100', path: 'M 14 14 L 14 86 L 86 86 Z' },
  'diamond': { id: 'builtin-diamond', name: 'Diamond', viewBox: '0 0 100 100', path: 'M 50 8 L 92 50 L 50 92 L 8 50 Z' },
  'arrow': { id: 'builtin-arrow', name: 'Arrow', viewBox: '0 0 100 100', path: 'M 10 36 H 58 V 18 L 92 50 L 58 82 V 64 H 10 Z' },
  'double arrow': { id: 'builtin-double-arrow', name: 'Double Arrow', viewBox: '0 0 100 100', path: 'M 8 50 L 34 22 V 38 H 66 V 22 L 92 50 L 66 78 V 62 H 34 V 78 Z' },
  'line': { id: 'builtin-line', name: 'Line', viewBox: '0 0 100 100', path: 'M 10 86 L 86 10 L 90 14 L 14 90 Z' },
  'line with arrowhead': { id: 'builtin-line-arrow', name: 'Line with Arrowhead', viewBox: '0 0 100 100', path: 'M 12 84 L 74 22 L 62 10 L 90 10 L 90 38 L 78 26 L 16 88 Z' },
  'callout': { id: 'builtin-callout', name: 'Callout', viewBox: '0 0 100 100', path: 'M 18 14 H 82 Q 92 14 92 24 V 62 Q 92 72 82 72 H 44 L 24 88 L 28 72 H 18 Q 8 72 8 62 V 24 Q 8 14 18 14 Z' },
  'quote bubble': { id: 'builtin-quote-bubble', name: 'Quote Bubble', viewBox: '0 0 100 100', path: 'M 50 14 C 75 14 92 28 92 45 C 92 62 75 76 50 76 C 44 76 38 75 33 73 L 16 86 L 22 68 C 13 62 8 54 8 45 C 8 28 25 14 50 14 Z' },
  'star': { id: 'builtin-star', name: 'Star', viewBox: '0 0 100 100', path: 'M 50 8 L 62 35 L 92 38 L 69 58 L 76 88 L 50 72 L 24 88 L 31 58 L 8 38 L 38 35 Z' },
  'connection line': { id: 'builtin-connection-line', name: 'Connection Line', viewBox: '0 0 100 100', path: 'M 12 78 H 48 V 22 H 88 V 28 H 54 V 84 H 12 Z' }
};

const shapePathCache = {};
function shapeItem(item) {
  // Resolve shape from library by name; cache Path2D + transform
  const lib = window.REPLICA_SHAPES;
  let shape = null, cat = null;
  if (lib) {
    for (const c of lib.categories) {
      const s = c.shapes.find(s => s.id === item.shapeId || s.name === item.shapeName);
      if (s) { shape = s; cat = c; break; }
    }
  }
  if (!shape) {
    const key = String(item.shapeName || '').toLowerCase();
    shape = BUILTIN_SHAPES[key] || Object.values(BUILTIN_SHAPES).find(s => s.id === item.shapeId) || null;
  }
  if (!shape) return null;
  const key = shape.id + '|' + (cat ? cat.id : '');
  if (!shapePathCache[key]) {
    const vb = (shape.viewBox || '0 0 100 100').split(/[\s,]+/).map(Number);
    const vbw = vb[2] || 100, vbh = vb[3] || 100;
    const scale = 100 / Math.max(vbw, vbh);
    const m = new DOMMatrix()
      .translateSelf((100 - vbw * scale) / 2, (100 - vbh * scale) / 2)
      .scaleSelf(scale)
      .translateSelf(-vb[0], -vb[1]);
    shapePathCache[key] = { path: new Path2D(shape.path), matrix: m, scale };
  }
  return shapePathCache[key];
}

function drawShape(item) {
  const info = shapeItem(item);
  if (!info) return;
  const col = item.color || '#5ac8f5';
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.scale(item.width / 100, item.height / 100);
  ctx.transform(info.matrix.a, info.matrix.b, info.matrix.c, info.matrix.d, info.matrix.e, info.matrix.f);
  ctx.fillStyle = col;
  ctx.globalAlpha = 0.22;
  ctx.fill(info.path);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = col;
  ctx.lineWidth = 2 / Math.max(0.01, Math.min(item.width / 100, item.height / 100) * (info.scale || 1));
  ctx.lineJoin = 'round';
  ctx.stroke(info.path);
  ctx.restore();
}

function drawStrokeItem(item) {
  if (!item.points || item.points.length === 0) return;
  ctx.strokeStyle = strokeStyleFor(ctx, item.brush || 'basic', item.color || '#5ac8f5', S.zoom);
  ctx.globalAlpha = item.opacity != null ? item.opacity : 1;
  const baseWidth = item.width || 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const pts = (item.id !== '_live' && window.PowerformStudio)
    ? window.PowerformStudio.decimatePointsForZoom(item.points, S.zoom)
    : item.points;
  const hasPressure = pts.some(p => p && typeof p.p === 'number');
  if (hasPressure) {
    const widthFor = (p) => baseWidth * (0.35 + 1.15 * clamp(typeof p === 'number' ? p : 0.5, 0.05, 1));
    if (pts.length === 1) {
      ctx.lineWidth = widthFor(pts[0].p);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
      ctx.stroke();
    } else {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const p0 = typeof a.p === 'number' ? a.p : 0.5;
        const p1 = typeof b.p === 'number' ? b.p : 0.5;
        ctx.lineWidth = widthFor((p0 + p1) * 0.5);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  } else {
    ctx.lineWidth = baseWidth;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) ctx.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
    else for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ---------- Hit testing ----------
function unrotatePoint(wx, wy, cx, cy, rot) {
  if (!rot) return { x: wx, y: wy };
  const cos = Math.cos(-rot), sin = Math.sin(-rot);
  const dx = wx - cx, dy = wy - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
      (pt.x < (xj - xi) * (pt.y - yi) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function hitTestHandle(wx, wy) {
  const b = board();
  if (!b) return null;
  const selIds = getSelectedIds();
  if (selIds.length !== 1) return null;
  const item = b.items.find(i => i.id === selIds[0]);
  if (!item || item.type === 'stroke') return null;

  const bb = itemBounds(item);
  const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  const rot = item.rotation || 0;
  const pt = unrotatePoint(wx, wy, cx, cy, rot);
  const tol = 10 / S.zoom;
  const pad = 3 / S.zoom;

  // Rotation handle (24px above top-center in screen space)
  const rotY = bb.y - 24 / S.zoom;
  if (Math.hypot(pt.x - cx, pt.y - rotY) <= tol) {
    return { type: 'rotate', item, cx, cy };
  }

  // 8 resize handles
  const x0 = bb.x - pad, x1 = bb.x + bb.w + pad;
  const y0 = bb.y - pad, y1 = bb.y + bb.h + pad;
  const handles = [
    ['nw', x0, y0], ['n', cx, y0], ['ne', x1, y0],
    ['w', x0, cy],                 ['e', x1, cy],
    ['sw', x0, y1], ['s', cx, y1], ['se', x1, y1]
  ];
  for (const [name, hx, hy] of handles) {
    if (Math.hypot(pt.x - hx, pt.y - hy) <= tol) {
      return { type: 'resize', handle: name, item };
    }
  }
  return null;
}

function hitTest(wx, wy) {
  const b = board();
  if (!b) return null;
  for (let i = b.items.length - 1; i >= 0; i--) {
    const it = b.items[i];
    if (it.type === 'stroke') {
      const tol = Math.max(6, (it.width || 4)) / 2 + 4;
      for (const p of it.points) {
        const dx = p.x - wx, dy = p.y - wy;
        if (dx * dx + dy * dy <= tol * tol) return it;
      }
    } else {
      const bb = itemBounds(it);
      const rot = it.rotation || 0;
      const pt = rot ? unrotatePoint(wx, wy, bb.x + bb.w / 2, bb.y + bb.h / 2, rot) : { x: wx, y: wy };
      if (pt.x >= bb.x && pt.x <= bb.x + bb.w && pt.y >= bb.y && pt.y <= bb.y + bb.h) return it;
    }
  }
  return null;
}

// ---------- History (item-level) ----------
function pushHistory() {
  const b = board();
  if (!b) return;
  S.undo.push(JSON.stringify(b.items));
  if (S.undo.length > 60) S.undo.shift();
  S.redo.length = 0;
}
function undo() {
  const b = board();
  if (!b || S.undo.length === 0) return;
  S.redo.push(JSON.stringify(b.items));
  b.items = JSON.parse(S.undo.pop());
  clearSelection();
  touch(b); requestRender(); renderSidebar(); renderGallery();
}
function redo() {
  const b = board();
  if (!b || S.redo.length === 0) return;
  S.undo.push(JSON.stringify(b.items));
  b.items = JSON.parse(S.redo.pop());
  clearSelection();
  touch(b); requestRender(); renderSidebar(); renderGallery();
}

// ---------- Item creation ----------
function viewportCenterWorld() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  return screenToWorld(w / 2, h / 2);
}

function addSticky(color) {
  const b = board(); if (!b) return;
  const c = viewportCenterWorld();
  pushHistory();
  const item = {
    id: uid(), type: 'sticky',
    x: c.x - 100, y: c.y - 95, width: 200, height: 190,
    color: resolveStickyColor(color), text: ''
  };
  b.items.push(item);
  setSelection([item.id]);
  touch(b); requestRender(); renderSidebar();
}
function stickyColorName(hex) {
  const found = STICKY_COLORS.find(c => c[1] === hex);
  return found ? found[0] : 'Yellow';
}
function addTextBox() {
  const b = board(); if (!b) return;
  const c = viewportCenterWorld();
  pushHistory();
  const item = {
    id: uid(), type: 'text',
    x: c.x - 110, y: c.y - 30, width: 220, height: 60,
    text: '', fontSize: 18
  };
  b.items.push(item);
  setSelection([item.id]);
  touch(b); requestRender(); renderSidebar();
}
function insertShape(shape, catName) {
  const b = board(); if (!b) return;
  const c = viewportCenterWorld();
  pushHistory();
  const item = {
    id: uid(), type: 'shape',
    x: c.x - 60, y: c.y - 60, width: 120, height: 120,
    shapeId: shape.id, shapeName: shape.name, category: catName || null,
    color: activeColor()
  };
  b.items.push(item);
  setSelection([item.id]);
  touch(b); requestRender(); renderSidebar();
}
function deleteSelected() {
  const b = board();
  const selIds = getSelectedIds();
  if (!b || selIds.length === 0) return;
  const selSet = new Set(selIds);
  const before = b.items.length;
  const remaining = b.items.filter(i => !selSet.has(i.id));
  if (remaining.length === before) return;
  pushHistory();
  b.items = remaining;
  clearSelection();
  hideEditor();
  touch(b); requestRender(); renderSidebar();
}
function rotateSelected(deltaRad) {
  const b = board();
  const selIds = getSelectedIds();
  if (!b || selIds.length === 0) return;
  const selSet = new Set(selIds);
  const targets = b.items.filter(i => selSet.has(i.id));
  if (targets.length === 0) return;
  pushHistory();
  const cos = Math.cos(deltaRad), sin = Math.sin(deltaRad);
  for (const it of targets) {
    if (it.type === 'stroke') {
      const bb = itemBounds(it);
      const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
      it.points = it.points.map(p => {
        const dx = p.x - cx, dy = p.y - cy;
        return Object.assign({}, p, { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos });
      });
    } else {
      it.rotation = (it.rotation || 0) + deltaRad;
    }
  }
  touch(b); requestRender(); renderSidebar();
}
function duplicateSelected() {
  const b = board();
  const selIds = getSelectedIds();
  if (!b || selIds.length === 0) return;
  const selSet = new Set(selIds);
  const originals = b.items.filter(i => selSet.has(i.id));
  if (originals.length === 0) return;
  pushHistory();
  const newIds = [];
  for (const orig of originals) {
    const copy = JSON.parse(JSON.stringify(orig));
    copy.id = uid();
    if (copy.type === 'stroke') {
      copy.points = copy.points.map(p => Object.assign({}, p, { x: p.x + 20, y: p.y + 20 }));
    } else {
      copy.x = (copy.x || 0) + 20;
      copy.y = (copy.y || 0) + 20;
    }
    b.items.push(copy);
    newIds.push(copy.id);
  }
  setSelection(newIds);
  touch(b); requestRender(); renderSidebar();
}

// ---------- Text editing ----------
function startEdit(itemId) {
  const b = board(); if (!b) return;
  const item = b.items.find(i => i.id === itemId);
  if (!item || (item.type !== 'sticky' && item.type !== 'text')) return;
  S.editing = itemId;
  hideEditor();
  const ta = document.createElement('textarea');
  ta.className = 'item-editor';
  ta.id = 'itemEditor';
  const bb = itemBounds(item);
  const p = worldToScreen(bb.x, bb.y);
  ta.style.left = p.x + 'px';
  ta.style.top = p.y + 'px';
  ta.style.width = (bb.w * S.zoom) + 'px';
  ta.style.height = (bb.h * S.zoom) + 'px';
  ta.style.fontSize = (item.type === 'sticky' ? 15 : (item.fontSize || 18)) * S.zoom + 'px';
  ta.style.color = item.type === 'sticky' ? '#1f2937' : (isLight() ? '#1f2937' : 'rgba(255,255,255,0.92)');
  if (item.type === 'sticky') ta.style.background = 'transparent';
  ta.value = item.text || '';
  wrap.appendChild(ta);
  ta.focus();
  ta.select();
  ta.addEventListener('input', () => {
    const b2 = board(); if (!b2) return;
    const it = b2.items.find(i => i.id === itemId);
    if (it) { it.text = ta.value; requestRender(); }
  });
  ta.addEventListener('blur', commitEdit);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); ta.blur(); }
  });
}
function commitEdit() {
  if (!S.editing) return;
  const b = board();
  const ta = $('itemEditor');
  if (b && ta) {
    const it = b.items.find(i => i.id === S.editing);
    if (it) { it.text = ta.value; touch(b); }
  }
  S.editing = null;
  hideEditor();
  requestRender();
}
function hideEditor() {
  const ta = $('itemEditor');
  if (ta) ta.remove();
}

// ---------- Floating Selection Action Bar ----------
const SHAPE_SWATCHES = ['#5ac8f5', '#ff375f', '#ff9f0a', '#32d74b', '#bf5af2', '#ffffff', '#1c1c1e'];

function updatePalette() {
  const pal = $('stickyPalette');
  const bar = $('itemActionBar') || pal;
  const b = board();
  const selIds = getSelectedIds();
  if (!b || selIds.length === 0) { pal.classList.add('hidden'); return; }
  const selItems = selIds.map(id => b.items.find(i => i.id === id)).filter(Boolean);
  if (selItems.length === 0) { pal.classList.add('hidden'); return; }

  const isSingleSticky = selItems.length === 1 && selItems[0].type === 'sticky';
  const shapeItems = selItems.filter(i => i.type === 'shape');
  const hasShapes = shapeItems.length > 0;
  const rotatableItems = selItems.filter(i => i.type !== 'stroke');
  const hasRotatable = rotatableItems.length > 0;

  if (bar.childElementCount === 0) {
    const swatchWrap = document.createElement('div');
    swatchWrap.id = 'stickySwatches';
    swatchWrap.style.display = 'flex';
    swatchWrap.style.alignItems = 'center';
    swatchWrap.style.gap = '6px';
    for (const [name, hex] of STICKY_COLORS) {
      const sw = document.createElement('button');
      sw.className = 'sticky-swatch';
      sw.style.background = hex;
      sw.title = name;
      sw.setAttribute('aria-label', name);
      sw.addEventListener('click', () => {
        const curBoard = board();
        const curIds = getSelectedIds();
        if (!curBoard || curIds.length !== 1) return;
        const curItem = curBoard.items.find(i => i.id === curIds[0]);
        if (!curItem || curItem.type !== 'sticky') return;
        pushHistory();
        curItem.color = hex;
        touch(curBoard); requestRender();
      });
      swatchWrap.appendChild(sw);
    }
    const sep = document.createElement('div');
    sep.className = 'action-bar-sep';
    sep.id = 'stickyBarSep';
    swatchWrap.appendChild(sep);
    bar.appendChild(swatchWrap);

    const setShapeColor = (it, hex) => {
      it.color = hex;
      it.stroke = hex;
      it.fill = hexToRgba(hex, 0.22);
    };
    const shapeWrap = document.createElement('div');
    shapeWrap.id = 'shapeSwatches';
    shapeWrap.className = 'shape-swatches-row';
    for (const hex of SHAPE_SWATCHES) {
      const sw = document.createElement('button');
      sw.className = 'sticky-swatch shape-swatch';
      sw.style.background = hex;
      sw.dataset.color = hex;
      sw.title = hex;
      sw.setAttribute('aria-label', 'Shape color ' + hex);
      sw.addEventListener('click', () => {
        const curBoard = board();
        const curIds = new Set(getSelectedIds());
        if (!curBoard || curIds.size === 0) return;
        const targets = curBoard.items.filter(i => curIds.has(i.id) && i.type === 'shape');
        if (targets.length === 0) return;
        pushHistory();
        for (const it of targets) setShapeColor(it, hex);
        touch(curBoard); requestRender();
      });
      shapeWrap.appendChild(sw);
    }
    const shapePicker = document.createElement('input');
    shapePicker.type = 'color';
    shapePicker.id = 'shapeColorPicker';
    shapePicker.className = 'shape-color-picker';
    shapePicker.title = 'Custom shape color';
    shapePicker.setAttribute('aria-label', 'Custom shape color');
    let shapePickerHistoryPushed = false;
    shapePicker.addEventListener('focus', () => { shapePickerHistoryPushed = false; });
    shapePicker.addEventListener('input', (e) => {
      const curBoard = board();
      const curIds = new Set(getSelectedIds());
      if (!curBoard || curIds.size === 0) return;
      const targets = curBoard.items.filter(i => curIds.has(i.id) && i.type === 'shape');
      if (targets.length === 0) return;
      if (!shapePickerHistoryPushed) {
        pushHistory();
        shapePickerHistoryPushed = true;
      }
      const hex = e.target.value;
      for (const it of targets) setShapeColor(it, hex);
      touch(curBoard); requestRender();
    });
    shapePicker.addEventListener('change', (e) => {
      const curBoard = board();
      const curIds = new Set(getSelectedIds());
      if (!curBoard || curIds.size === 0) return;
      const targets = curBoard.items.filter(i => curIds.has(i.id) && i.type === 'shape');
      if (targets.length === 0) return;
      if (!shapePickerHistoryPushed) {
        pushHistory();
        shapePickerHistoryPushed = true;
      }
      const hex = e.target.value;
      for (const it of targets) setShapeColor(it, hex);
      shapePickerHistoryPushed = false;
      touch(curBoard); requestRender();
    });
    shapeWrap.appendChild(shapePicker);
    const shapeSep = document.createElement('div');
    shapeSep.className = 'action-bar-sep';
    shapeWrap.appendChild(shapeSep);
    bar.appendChild(shapeWrap);

    const rotControl = document.createElement('div');
    rotControl.id = 'actionRotControl';
    rotControl.className = 'action-rot-control';

    const rotSlider = document.createElement('input');
    rotSlider.type = 'range';
    rotSlider.id = 'actionRotSlider';
    rotSlider.className = 'action-rot-slider';
    rotSlider.min = '0';
    rotSlider.max = '359';
    rotSlider.step = '1';
    rotSlider.title = 'Rotation angle (0°–359°)';
    rotSlider.setAttribute('aria-label', 'Rotation angle slider');

    const rotNum = document.createElement('input');
    rotNum.type = 'number';
    rotNum.id = 'actionRotInput';
    rotNum.className = 'action-rot-input';
    rotNum.min = '0';
    rotNum.max = '359';
    rotNum.step = '1';
    rotNum.title = 'Rotation degrees (0°–359°)';
    rotNum.setAttribute('aria-label', 'Rotation degrees');

    const rotDegLabel = document.createElement('span');
    rotDegLabel.className = 'action-rot-deg';
    rotDegLabel.textContent = '°';

    let rotHistoryPushed = false;
    function applyExactRotationDeg(rawDeg, finalize) {
      let deg = Math.round(Number(rawDeg));
      if (!Number.isFinite(deg)) return;
      deg = ((deg % 360) + 360) % 360;
      const curBoard = board();
      const curIds = new Set(getSelectedIds());
      if (!curBoard || curIds.size === 0) return;
      const targets = curBoard.items.filter(i => curIds.has(i.id) && i.type !== 'stroke');
      if (targets.length === 0) return;
      if (!rotHistoryPushed) {
        pushHistory();
        rotHistoryPushed = true;
      }
      const rad = (deg * Math.PI) / 180;
      for (const it of targets) it.rotation = rad;
      if (finalize) rotHistoryPushed = false;
      touch(curBoard); requestRender();
    }

    rotSlider.addEventListener('pointerdown', () => { rotHistoryPushed = false; });
    rotSlider.addEventListener('input', (e) => applyExactRotationDeg(e.target.value, false));
    rotSlider.addEventListener('change', (e) => applyExactRotationDeg(e.target.value, true));
    rotNum.addEventListener('focus', () => { rotHistoryPushed = false; });
    rotNum.addEventListener('input', (e) => {
      if (e.target.value === '') return;
      applyExactRotationDeg(e.target.value, false);
    });
    rotNum.addEventListener('change', (e) => {
      applyExactRotationDeg(e.target.value === '' ? 0 : e.target.value, true);
    });

    rotControl.appendChild(rotSlider);
    rotControl.appendChild(rotNum);
    rotControl.appendChild(rotDegLabel);
    bar.appendChild(rotControl);

    const rotBtn = document.createElement('button');
    rotBtn.className = 'action-bar-btn';
    rotBtn.id = 'btnActionRotate';
    rotBtn.title = 'Rotate +45°';
    rotBtn.setAttribute('aria-label', 'Rotate +45°');
    rotBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.5 2.5v3h-3"/></svg><span>45°</span>';
    rotBtn.addEventListener('click', () => rotateSelected(Math.PI / 4));
    bar.appendChild(rotBtn);

    const dupBtn = document.createElement('button');
    dupBtn.className = 'action-bar-btn';
    dupBtn.id = 'btnActionDuplicate';
    dupBtn.title = 'Duplicate';
    dupBtn.setAttribute('aria-label', 'Duplicate');
    dupBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M3 10.5V3.5A1.5 1.5 0 0 1 4.5 2h7"/></svg><span>Duplicate</span>';
    dupBtn.addEventListener('click', duplicateSelected);
    bar.appendChild(dupBtn);

    const del = document.createElement('button');
    del.className = 'action-bar-btn danger';
    del.id = 'btnActionDelete';
    del.title = 'Delete';
    del.setAttribute('aria-label', 'Delete');
    del.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.7 8.5h4.6l.7-8.5"/></svg>';
    del.addEventListener('click', deleteSelected);
    bar.appendChild(del);
  }

  const swatchWrap = $('stickySwatches');
  if (swatchWrap) {
    swatchWrap.style.display = isSingleSticky ? 'flex' : 'none';
    if (isSingleSticky) {
      const itemHex = resolveStickyColor(selItems[0].color);
      const swatches = swatchWrap.querySelectorAll('.sticky-swatch');
      swatches.forEach((sw, i) => {
        if (i < STICKY_COLORS.length) sw.classList.toggle('selected', STICKY_COLORS[i][1] === itemHex);
      });
    }
  }

  const shapeWrap = $('shapeSwatches');
  if (shapeWrap) {
    shapeWrap.style.display = hasShapes ? 'flex' : 'none';
    if (hasShapes) {
      const firstCol = normalizeHex(shapeItems[0].color || '#5ac8f5').toLowerCase();
      const allSame = shapeItems.every(it => normalizeHex(it.color || '#5ac8f5').toLowerCase() === firstCol);
      const swatches = shapeWrap.querySelectorAll('.shape-swatch');
      swatches.forEach((sw) => {
        sw.classList.toggle('selected', allSame && sw.dataset.color.toLowerCase() === firstCol);
      });
      const picker = $('shapeColorPicker');
      if (picker && document.activeElement !== picker) {
        picker.value = firstCol;
      }
    }
  }

  const rotControl = $('actionRotControl');
  if (rotControl) {
    rotControl.style.display = hasRotatable ? 'flex' : 'none';
    if (hasRotatable) {
      const rot = rotatableItems[0].rotation || 0;
      let deg = Math.round(((rot * 180 / Math.PI) % 360 + 360) % 360);
      if (deg === 360) deg = 0;
      const rotSlider = $('actionRotSlider');
      const rotNum = $('actionRotInput');
      if (rotSlider && document.activeElement !== rotSlider) rotSlider.value = String(deg);
      if (rotNum && document.activeElement !== rotNum) rotNum.value = String(deg);
    }
  }

  // Compute combined bounding box of selected items
  let minX = Infinity, minY = Infinity, maxX = -Infinity;
  for (const it of selItems) {
    const bb = itemBounds(it);
    if (bb.x < minX) minX = bb.x;
    if (bb.y < minY) minY = bb.y;
    if (bb.x + bb.w > maxX) maxX = bb.x + bb.w;
  }
  const p = worldToScreen((minX + maxX) / 2, minY);
  const offsetTop = (selItems.length === 1 && selItems[0].type !== 'stroke') ? 64 : 44;
  pal.classList.remove('hidden');
  const pw = pal.offsetWidth || 200;
  pal.style.left = clamp(p.x - pw / 2, 8, wrap.clientWidth - pw - 8) + 'px';
  pal.style.top = Math.max(8, p.y - offsetTop) + 'px';
}

// ---------- Pointer interactions on canvas ----------
let drag = null; // {mode:'move'|'pan'|'draw'|'erase'|'lasso'|'resize'|'rotate', ...}

let holdShapeTimer = null;
let snappedShapeCandidate = null;
let lastPreviewSentAt = 0;

function emitStrokePreview(strokeObj) {
  window.dispatchEvent(new CustomEvent('powerform-stroke-preview', {
    detail: { boardId: S.boardId, stroke: strokeObj }
  }));
}

function findShapeByTitle(name) {
  const lib = window.REPLICA_SHAPES;
  if (!lib || !Array.isArray(lib.categories)) return null;
  const target = String(name || '').toLowerCase();
  for (const cat of lib.categories) {
    for (const sh of (cat.shapes || [])) {
      if ((sh.name || '').toLowerCase() === target) return sh;
    }
  }
  return null;
}

function applyRecognizedShape(b, candidate, strokeObj) {
  if (!b || !candidate) return false;
  if (candidate.kind === 'line') {
    pushHistory();
    b.items.push({
      id: uid(),
      type: 'stroke',
      points: [{ x: candidate.x1, y: candidate.y1 }, { x: candidate.x2, y: candidate.y2 }],
      brush: strokeObj.brush || 'basic',
      width: strokeObj.width || 4,
      color: strokeObj.color || '#5ac8f5',
      opacity: strokeObj.opacity != null ? strokeObj.opacity : 1
    });
    touch(b); renderSidebar();
    return true;
  }
  const shapeName = candidate.kind === 'rect' ? 'Rectangle' : 'Circle';
  if (Math.min(candidate.width || 0, candidate.height || 0) < 64 || Math.max(candidate.width || 0, candidate.height || 0) < 88) return false;
  const def = findShapeByTitle(shapeName);
  const c = strokeObj.color || '#5ac8f5';
  pushHistory();
  const it = {
    id: uid(),
    type: 'shape',
    x: candidate.x,
    y: candidate.y,
    w: Math.max(24, candidate.width),
    h: Math.max(24, candidate.height),
    width: Math.max(24, candidate.width),
    height: Math.max(24, candidate.height),
    shapeId: def ? def.id : shapeName.toLowerCase(),
    name: def ? def.name : shapeName,
    path: def ? def.path : (candidate.kind === 'rect' ? 'M0,0 H100 V100 H0 Z' : 'M50,0 A50,50 0 1,1 49.9,0 Z'),
    viewBox: def ? def.viewBox : '0 0 100 100',
    color: c,
    fill: hexToRgba(c, 0.22),
    stroke: c
  };
  b.items.push(it);
  setSelection([it.id]);
  touch(b); renderSidebar();
  return true;
}

function getPointerPressure(e) {
  if (!e || e.pointerType !== 'pen') return undefined;
  const p = typeof e.pressure === 'number' && Number.isFinite(e.pressure) ? e.pressure : 0.5;
  return clamp(p > 0 ? p : 0.5, 0.05, 1);
}

function onPointerDown(e) {
  // True palm rejection: ignore touch events while an active pen stroke/erase/lasso is in progress
  if (e.pointerType === 'touch' &&
      ((drag && (drag.mode === 'draw' || drag.mode === 'erase' || drag.mode === 'lasso') && drag.pointerType === 'pen') ||
       liveStroke)) {
    return;
  }
  if (S.editing) commitEdit();
  closePopovers(e.target);
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const wpt = screenToWorld(sx, sy);
  const middle = e.button === 1;

  // PixiEditor Eyedropper mode
  if (S.eyedropper) {
    const emptyBg = isLight() ? '#f5f5f7' : '#1e1e20';
    const sampled = window.PowerformStudio ? window.PowerformStudio.sampleCanvasHex(ctx, e.clientX, e.clientY, canvas, emptyBg) : null;
    S.eyedropper = false;
    const eyeBtn = $('btnEyedropper');
    if (eyeBtn) eyeBtn.classList.remove('active');
    canvas.style.cursor = '';
    if (sampled) setActiveColor(sampled);
    return;
  }

  if (S.drawing && !middle) {
    // Tablet touch palm-rejection: pan with finger in drawing mode (only when no pen stroke is active)
    if (e.pointerType === 'touch') {
      drag = { mode: 'pan', pointerId: e.pointerId, pointerType: e.pointerType, sx, sy, panX: S.panX, panY: S.panY };
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (S.tool === 'lasso') {
      liveLasso = [{ x: wpt.x, y: wpt.y }];
      drag = { mode: 'lasso', pointerId: e.pointerId, pointerType: e.pointerType };
      canvas.setPointerCapture(e.pointerId);
      requestRender();
      return;
    }
    if (S.tool === 'eraser') {
      const b = board();
      const snap = b ? JSON.stringify(b.items) : null;
      const hit = eraseAlong(wpt, wpt);
      drag = { mode: 'erase', pointerId: e.pointerId, pointerType: e.pointerType, last: wpt, snap, erased: hit };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    const isHl = S.tool === 'highlighter';
    const baseOp = isHl ? 0.4 : (S.brush === 'pencil' ? 0.85 : S.brush === 'featheredBrush' ? 0.75 : 1);
    const penP = getPointerPressure(e);
    const initPt = penP != null ? { x: wpt.x, y: wpt.y, p: penP } : { x: wpt.x, y: wpt.y };
    liveStroke = {
      type: 'stroke',
      points: [initPt],
      brush: S.brush,
      width: isHl ? S.width * 3 : S.width,
      color: isHl ? S.hlColor : S.color,
      opacity: clamp(baseOp * S.opacity, 0.05, 1)
    };
    drag = { mode: 'draw', pointerId: e.pointerId, pointerType: e.pointerType, lastRawWpt: initPt };
    canvas.setPointerCapture(e.pointerId);
    requestRender();
    return;
  }

  if (!S.spaceDown && !middle) {
    const handleHit = hitTestHandle(wpt.x, wpt.y);
    if (handleHit) {
      if (handleHit.type === 'rotate') {
        drag = { mode: 'rotate', pointerId: e.pointerId, item: handleHit.item, cx: handleHit.cx, cy: handleHit.cy, moved: false };
      } else {
        const bb = itemBounds(handleHit.item);
        drag = {
          mode: 'resize',
          pointerId: e.pointerId,
          item: handleHit.item,
          handle: handleHit.handle,
          origX: bb.x,
          origY: bb.y,
          origW: bb.w,
          origH: bb.h,
          rot: handleHit.item.rotation || 0,
          startWpt: wpt,
          moved: false
        };
      }
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    const hit = hitTest(wpt.x, wpt.y);
    if (hit) {
      const b = board();
      const curIds = getSelectedIds();
      if (curIds.includes(hit.id)) {
        S.selected = hit.id;
      } else {
        setSelection([hit.id]);
      }
      const moveIds = new Set(getSelectedIds());
      const entries = (b ? b.items : [hit])
        .filter(i => moveIds.has(i.id))
        .map(it => it.type === 'stroke'
          ? { item: it, points: it.points.map(p => Object.assign({}, p)) }
          : { item: it, x: it.x, y: it.y });
      drag = { mode: 'move', pointerId: e.pointerId, startWpt: wpt, entries, moved: false };
      canvas.setPointerCapture(e.pointerId);
      requestRender();
      return;
    }

    // Clicked empty canvas: clear selection before panning
    if (getSelectedIds().length > 0) {
      clearSelection();
      requestRender();
    }
  }
  // pan (empty canvas, space, or middle button)
  drag = { mode: 'pan', pointerId: e.pointerId, pointerType: e.pointerType, sx, sy, panX: S.panX, panY: S.panY };
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = 'grabbing';
}

function onPointerMove(e) {
  if (!drag) return;
  if (drag.pointerId != null && e.pointerId !== drag.pointerId) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const wpt = screenToWorld(sx, sy);

  if (drag.mode === 'pan') {
    S.panX = drag.panX + (sx - drag.sx);
    S.panY = drag.panY + (sy - drag.sy);
    requestRender();
  } else if (S.drawing && e.pointerType === 'touch') {
    return;
  } else if (drag.mode === 'move') {
    if (!drag.moved) {
      pushHistory();
      drag.moved = true;
    }
    let dx = wpt.x - drag.startWpt.x;
    let dy = wpt.y - drag.startWpt.y;
    S.snapGuides = [];
    // Graphite smart alignment snap guides (when moving non-stroke items)
    if (window.PowerformStudio && drag.entries.length === 1 && drag.entries[0].item.type !== 'stroke') {
      const moving = drag.entries[0];
      const bb = itemBounds(moving.item);
      const proposed = { x: moving.x + dx, y: moving.y + dy, w: bb.w, h: bb.h };
      const b = board();
      const others = b ? b.items.filter(i => i.id !== moving.item.id && i.type !== 'stroke').map(itemBounds) : [];
      const snap = window.PowerformStudio.computeSnapGuides(proposed, others, 6 / S.zoom);
      dx += snap.dx;
      dy += snap.dy;
      S.snapGuides = snap.guides;
    }
    for (const entry of drag.entries) {
      if (entry.item.type === 'stroke') {
        for (let k = 0; k < entry.points.length; k++) {
          entry.item.points[k].x = entry.points[k].x + dx;
          entry.item.points[k].y = entry.points[k].y + dy;
        }
      } else {
        entry.item.x = entry.x + dx;
        entry.item.y = entry.y + dy;
      }
    }
    requestRender();
  } else if (drag.mode === 'resize') {
    if (!drag.moved) {
      pushHistory();
      drag.moved = true;
    }
    const rawDx = wpt.x - drag.startWpt.x;
    const rawDy = wpt.y - drag.startWpt.y;
    const cos = Math.cos(-drag.rot), sin = Math.sin(-drag.rot);
    const dlx = drag.rot ? (rawDx * cos - rawDy * sin) : rawDx;
    const dly = drag.rot ? (rawDx * sin + rawDy * cos) : rawDy;

    let nx = drag.origX, ny = drag.origY, nw = drag.origW, nh = drag.origH;
    const h = drag.handle;
    if (h.includes('e')) nw = Math.max(24, drag.origW + dlx);
    if (h.includes('s')) nh = Math.max(24, drag.origH + dly);
    if (h.includes('w')) {
      nw = Math.max(24, drag.origW - dlx);
      nx = drag.origX + (drag.origW - nw);
    }
    if (h.includes('n')) {
      nh = Math.max(24, drag.origH - dly);
      ny = drag.origY + (drag.origH - nh);
    }
    drag.item.x = nx;
    drag.item.y = ny;
    if (drag.item.w != null) drag.item.w = nw; else drag.item.width = nw;
    if (drag.item.h != null) drag.item.h = nh; else drag.item.height = nh;
    requestRender();
  } else if (drag.mode === 'rotate') {
    if (!drag.moved) {
      pushHistory();
      drag.moved = true;
    }
    let angle = Math.atan2(wpt.y - drag.cy, wpt.x - drag.cx) + Math.PI / 2;
    if (e.shiftKey) {
      const step = Math.PI / 12; // 15° increments
      angle = Math.round(angle / step) * step;
    }
    drag.item.rotation = angle;
    requestRender();
  } else if (drag.mode === 'lasso' && liveLasso) {
    const last = liveLasso[liveLasso.length - 1];
    const dx = wpt.x - last.x, dy = wpt.y - last.y;
    if (dx * dx + dy * dy > 4) liveLasso.push({ x: wpt.x, y: wpt.y });
    requestRender();
  } else if (drag.mode === 'draw' && liveStroke) {
    const penP = getPointerPressure(e);
    const rawPt = penP != null ? { x: wpt.x, y: wpt.y, p: penP } : wpt;
    drag.lastRawWpt = rawPt;
    const last = liveStroke.points[liveStroke.points.length - 1];
    const nextPt = (S.tool === 'pen' && S.stabilizer > 0 && window.PowerformStudio)
      ? window.PowerformStudio.stabilizePoint(last, rawPt, S.stabilizer)
      : rawPt;
    const dx = nextPt.x - last.x, dy = nextPt.y - last.y;
    if (dx * dx + dy * dy > 1) {
      liveStroke.points.push(penP != null ? { x: nextPt.x, y: nextPt.y, p: penP } : { x: nextPt.x, y: nextPt.y });
      snappedShapeCandidate = null;
      if (holdShapeTimer) clearTimeout(holdShapeTimer);
      if (S.tool === 'pen' && S.autoShape && window.PowerformStudio) {
        holdShapeTimer = setTimeout(() => {
          if (drag && drag.mode === 'draw' && liveStroke && liveStroke.points.length >= 6) {
            const rec = window.PowerformStudio.recognizeDrawnShape(liveStroke.points);
            if (rec && (rec.kind === 'line' || (Math.min(rec.width || 0, rec.height || 0) >= 64 && Math.max(rec.width || 0, rec.height || 0) >= 88))) {
              snappedShapeCandidate = rec;
              if (rec.kind === 'line') {
                liveStroke.points = [{ x: rec.x1, y: rec.y1 }, { x: rec.x2, y: rec.y2 }];
                requestRender();
              }
            }
          }
        }, 420);
      }
      const now = Date.now();
      if (now - lastPreviewSentAt > 36) {
        lastPreviewSentAt = now;
        emitStrokePreview(liveStroke);
      }
    }
    requestRender();
  } else if (drag.mode === 'erase') {
    if (eraseAlong(drag.last, wpt)) drag.erased = true;
    drag.last = wpt;
    requestRender();
  }
}

function onPointerUp(e) {
  if (!drag) return;
  if (drag.pointerId != null && e && e.pointerId !== drag.pointerId) return;
  const mode = drag.mode;
  if (mode === 'lasso' && liveLasso) {
    const b = board();
    const matched = [];
    if (b && liveLasso.length >= 3) {
      for (const it of b.items) {
        if (it.type === 'stroke') {
          if (it.points && it.points.some(p => pointInPolygon(p, liveLasso))) matched.push(it.id);
        } else {
          const bb = itemBounds(it);
          const center = { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 };
          if (pointInPolygon(center, liveLasso)) matched.push(it.id);
        }
      }
    }
    liveLasso = null;
    if (matched.length > 0) {
      setSelection(matched);
      setDrawingMode(false);
    } else {
      clearSelection();
      requestRender();
    }
  } else if (mode === 'draw' && liveStroke) {
    if (holdShapeTimer) { clearTimeout(holdShapeTimer); holdShapeTimer = null; }
    emitStrokePreview(null);
    const b = board();
    if (b && snappedShapeCandidate && S.tool === 'pen') {
      const cand = snappedShapeCandidate;
      snappedShapeCandidate = null;
      applyRecognizedShape(b, cand, liveStroke);
      liveStroke = null;
      canvas.style.cursor = '';
      drag = null;
      requestRender();
      return;
    }
    snappedShapeCandidate = null;
    // Flush final raw pointer coordinate so stabilizer lag doesn't shorten fast strokes
    if (liveStroke.points.length > 0) {
      let endPt = drag.lastRawWpt || null;
      if (e && e.type !== 'pointercancel' && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        const rect = canvas.getBoundingClientRect();
        const wEnd = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        const lastPt = liveStroke.points[liveStroke.points.length - 1];
        const endP = e.pointerType === 'pen'
          ? (typeof e.pressure === 'number' && e.pressure > 0 ? clamp(e.pressure, 0.05, 1) : (typeof lastPt.p === 'number' ? lastPt.p : 0.5))
          : undefined;
        endPt = endP != null ? { x: wEnd.x, y: wEnd.y, p: endP } : { x: wEnd.x, y: wEnd.y };
      }
      if (endPt) {
        const lastPt = liveStroke.points[liveStroke.points.length - 1];
        const dx = endPt.x - lastPt.x, dy = endPt.y - lastPt.y;
        if (dx * dx + dy * dy > 1) {
          liveStroke.points.push(endPt);
        }
      }
    }
    if (b && liveStroke.points.length > 0 && S.tool === 'pen') {
      const res = detectScribbleErase(liveStroke.points, b.items, S.scribbleConfig);
      if (res.isScribble) {
        pushHistory();
        const hitSet = new Set(res.hitIds);
        b.items = b.items.filter(it => !hitSet.has(it.id));
        const remainingSel = getSelectedIds().filter(id => !hitSet.has(id));
        setSelection(remainingSel);
        liveStroke = null;
        touch(b); saveBoards(); renderSidebar(); requestRender();
        canvas.style.cursor = '';
        drag = null;
        return;
      }
    }
    if (b && liveStroke.points.length > 0) {
      if (S.tool === 'pen' && S.stabilizer >= 2 && window.PowerformStudio) {
        liveStroke.points = window.PowerformStudio.smoothStrokePoints(liveStroke.points, S.stabilizer);
      }
      pushHistory();
      b.items.push(Object.assign({ id: uid(), type: 'stroke' }, liveStroke));
      touch(b); renderSidebar();
    }
    liveStroke = null;
    requestRender();
  } else if (mode === 'move' || mode === 'resize' || mode === 'rotate') {
    S.snapGuides = [];
    if (drag.moved) {
      touch(board());
      renderSidebar();
    }
  } else if (mode === 'erase') {
    if (drag.erased && drag.snap) {
      S.undo.push(drag.snap);
      if (S.undo.length > 60) S.undo.shift();
      S.redo = [];
      touch(board()); renderSidebar();
    }
  }
  canvas.style.cursor = '';
  drag = null;
  requestRender();
}

function computeStrokeMetrics(points, minSegLen = SCRIBBLE_DEFAULTS.minSegmentLength) {
  if (!points || points.length < 2) {
    return { pointCount: points ? points.length : 0, pathLength: 0, diagonal: 0, density: 0, reversals: 0, selfCrossings: 0 };
  }
  let pathLength = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (i > 0) pathLength += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY);
  const density = diagonal > 1 ? pathLength / diagonal : 0;

  // Resample by minSegLen to avoid micro-jitter inflating reversals & crossings
  const sampled = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = sampled[sampled.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= minSegLen) {
      sampled.push(points[i]);
    }
  }
  if (sampled.length > 1) {
    const lastOrig = points[points.length - 1];
    const lastSamp = sampled[sampled.length - 1];
    if (lastOrig !== lastSamp && Math.hypot(lastOrig.x - lastSamp.x, lastOrig.y - lastSamp.y) > 0.5) {
      sampled.push(lastOrig);
    }
  }

  let reversals = 0;
  let totalAbsAngle = 0;
  let sumAbsDx = 0;
  let sumAbsDy = 0;
  for (let i = 1; i < sampled.length; i++) {
    sumAbsDx += Math.abs(sampled[i].x - sampled[i - 1].x);
    sumAbsDy += Math.abs(sampled[i].y - sampled[i - 1].y);
  }
  for (let i = 2; i < sampled.length; i++) {
    const dx1 = sampled[i - 1].x - sampled[i - 2].x;
    const dy1 = sampled[i - 1].y - sampled[i - 2].y;
    const dx2 = sampled[i].x - sampled[i - 1].x;
    const dy2 = sampled[i].y - sampled[i - 1].y;
    const dot = dx1 * dx2 + dy1 * dy2;
    if (dot < 0) reversals++;
    const cross = dx1 * dy2 - dy1 * dx2;
    totalAbsAngle += Math.abs(Math.atan2(cross, dot));
  }
  const first = sampled[0], last = sampled[sampled.length - 1];
  const xProgression = sumAbsDx > 1 ? Math.abs(last.x - first.x) / sumAbsDx : 0;
  const yProgression = sumAbsDy > 1 ? Math.abs(last.y - first.y) / sumAbsDy : 0;
  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  const netSpanX = bboxW > 1 ? Math.abs(last.x - first.x) / bboxW : 0;

  // Measure largest monotonic leftward/rightward backtrack relative to bboxW
  let maxBacktrackX = 0;
  let runDx = 0;
  const mainSign = (last.x - first.x) >= 0 ? 1 : -1;
  for (let i = 1; i < sampled.length; i++) {
    const dx = (sampled[i].x - sampled[i - 1].x) * mainSign;
    if (dx < 0) {
      runDx += -dx;
      if (runDx > maxBacktrackX) maxBacktrackX = runDx;
    } else {
      runDx = 0;
    }
  }
  const maxBacktrackRatio = bboxW > 1 ? maxBacktrackX / bboxW : 0;

  let selfCrossings = 0;
  const segCount = sampled.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = sampled[i], b = sampled[i + 1];
    const aMinX = Math.min(a.x, b.x), aMaxX = Math.max(a.x, b.x);
    const aMinY = Math.min(a.y, b.y), aMaxY = Math.max(a.y, b.y);
    for (let j = i + 3; j < segCount; j++) {
      const c = sampled[j], d = sampled[j + 1];
      if (Math.max(c.x, d.x) < aMinX || Math.min(c.x, d.x) > aMaxX ||
          Math.max(c.y, d.y) < aMinY || Math.min(c.y, d.y) > aMaxY) {
        continue;
      }
      if (segmentsIntersect(a, b, c, d)) selfCrossings++;
    }
  }

  return {
    pointCount: points.length,
    pathLength,
    diagonal,
    density,
    reversals,
    selfCrossings,
    xProgression,
    yProgression,
    netSpanX,
    maxBacktrackRatio,
    totalAbsAngle,
    bboxW,
    bboxH
  };
}

function segmentsIntersect(a, b, c, d) {
  const ccw = (p1, p2, p3) => (p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x);
  const d1 = ccw(c, d, a), d2 = ccw(c, d, b);
  const d3 = ccw(a, b, c), d4 = ccw(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
         ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function pointToSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function segIntersectsBox(a, b, rx, ry, rw, rh) {
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  if (maxX < rx || minX > rx + rw || maxY < ry || minY > ry + rh) return false;
  if ((a.x >= rx && a.x <= rx + rw && a.y >= ry && a.y <= ry + rh) ||
      (b.x >= rx && b.x <= rx + rw && b.y >= ry && b.y <= ry + rh)) return true;
  const corners = [
    { x: rx, y: ry }, { x: rx + rw, y: ry },
    { x: rx + rw, y: ry + rh }, { x: rx, y: ry + rh }
  ];
  return segmentsIntersect(a, b, corners[0], corners[1]) ||
         segmentsIntersect(a, b, corners[1], corners[2]) ||
         segmentsIntersect(a, b, corners[2], corners[3]) ||
         segmentsIntersect(a, b, corners[3], corners[0]);
}

function findOverlappedItems(strokePoints, items, padding = SCRIBBLE_DEFAULTS.overlapPadding) {
  if (!strokePoints || strokePoints.length === 0 || !items || items.length === 0) return [];
  let sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
  for (const p of strokePoints) {
    if (p.x < sMinX) sMinX = p.x; if (p.x > sMaxX) sMaxX = p.x;
    if (p.y < sMinY) sMinY = p.y; if (p.y > sMaxY) sMaxY = p.y;
  }
  sMinX -= padding; sMinY -= padding; sMaxX += padding; sMaxY += padding;

  const hitIds = [];
  for (const it of items) {
    const bb = itemBounds(it);
    if (bb.x + bb.w < sMinX || bb.x > sMaxX || bb.y + bb.h < sMinY || bb.y > sMaxY) continue;

    if (it.type === 'stroke') {
      const pts = it.points || [];
      const tol = padding + (it.width || 4) / 2;
      let hit = false;
      for (let i = 0; i < pts.length && !hit; i++) {
        const tp = pts[i];
        for (let j = 0; j < strokePoints.length; j++) {
          const sp = strokePoints[j];
          if (j + 1 < strokePoints.length) {
            if (pointToSegDist(tp.x, tp.y, sp.x, sp.y, strokePoints[j + 1].x, strokePoints[j + 1].y) <= tol) {
              hit = true; break;
            }
          } else if (Math.hypot(tp.x - sp.x, tp.y - sp.y) <= tol) {
            hit = true; break;
          }
          if (i + 1 < pts.length && j + 1 < strokePoints.length &&
              segmentsIntersect(tp, pts[i + 1], sp, strokePoints[j + 1])) {
            hit = true; break;
          }
        }
      }
      if (hit) hitIds.push(it.id);
    } else {
      const rx = bb.x - padding, ry = bb.y - padding;
      const rw = bb.w + padding * 2, rh = bb.h + padding * 2;
      let hit = false;
      for (let j = 0; j < strokePoints.length; j++) {
        const a = strokePoints[j];
        const b = j + 1 < strokePoints.length ? strokePoints[j + 1] : a;
        if (segIntersectsBox(a, b, rx, ry, rw, rh)) { hit = true; break; }
      }
      if (hit) hitIds.push(it.id);
    }
  }
  return hitIds;
}

function detectScribbleErase(strokePoints, items, config) {
  const cfg = Object.assign({}, SCRIBBLE_DEFAULTS, config);
  if (!strokePoints || strokePoints.length < cfg.minPoints) {
    return { isScribble: false, metrics: null, hitIds: [] };
  }
  const metrics = computeStrokeMetrics(strokePoints, cfg.minSegmentLength);
  if (metrics.pathLength < cfg.minPathLength) {
    return { isScribble: false, metrics, hitIds: [] };
  }
  // Cursive writing ("llll", words) advances across X with small loop-backs (< 0.38 * bboxW)
  // rather than sweeping back and forth across the full width of the target.
  const isCursive = (metrics.xProgression >= 0.42 && (metrics.selfCrossings >= 2 || metrics.reversals < 4)) ||
                    (metrics.xProgression >= 0.20 && metrics.netSpanX >= 0.50 && metrics.maxBacktrackRatio < 0.38 && metrics.selfCrossings >= 2);
  const isBackAndForth = metrics.reversals >= cfg.minReversals &&
                         metrics.density >= cfg.minDensity;
  const isCircularScribble = metrics.xProgression < 0.40 &&
                             metrics.density >= 3.2 &&
                             (metrics.totalAbsAngle >= 10.5 || metrics.selfCrossings >= cfg.minSelfCrossings);
  const isGesture = !isCursive && (isBackAndForth || isCircularScribble);
  if (!isGesture) {
    return { isScribble: false, metrics, hitIds: [] };
  }
  const hitIds = findOverlappedItems(strokePoints, items || [], cfg.overlapPadding);
  return { isScribble: hitIds.length > 0, metrics, hitIds };
}

function calibrateScribbleConfig(normalStrokes, scribbleStrokes, baseConfig) {
  const base = Object.assign({}, SCRIBBLE_DEFAULTS, baseConfig);
  const nMetrics = (normalStrokes || []).map(pts => computeStrokeMetrics(pts, base.minSegmentLength));
  const sMetrics = (scribbleStrokes || []).map(pts => computeStrokeMetrics(pts, base.minSegmentLength));

  const pickThreshold = (key, fallback, floor, ceiling, isFloat) => {
    const nMax = nMetrics.length ? Math.max(...nMetrics.map(m => m[key])) : 0;
    const sMin = sMetrics.length ? Math.min(...sMetrics.map(m => m[key])) : fallback;
    const blended = nMetrics.length && sMetrics.length
      ? nMax + 0.75 * (sMin - nMax)
      : (sMetrics.length ? sMin : fallback);
    const val = isFloat ? Number(blended.toFixed(2)) : Math.round(blended);
    return Math.min(ceiling, Math.max(floor, val));
  };

  return Object.assign({}, base, {
    minReversals: pickThreshold('reversals', base.minReversals, 4, 10, false),
    minDensity: pickThreshold('density', base.minDensity, 2.6, 4.5, true),
    minSelfCrossings: pickThreshold('selfCrossings', base.minSelfCrossings, 3, 8, false),
    minPathLength: pickThreshold('pathLength', base.minPathLength, 40, 140, false),
  });
}

function eraseAlong(a, c) {
  const b = board(); if (!b) return false;
  const radius = Math.max(8, S.width * 2) / S.zoom;
  let modified = false;
  for (let i = b.items.length - 1; i >= 0; i--) {
    const it = b.items[i];
    if (it.type !== 'stroke' || !Array.isArray(it.points) || it.points.length === 0) continue;
    const pts = it.points;
    const segments = [];
    let current = [];
    let anyErased = false;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const hitPt = pointToSegDist(p.x, p.y, a.x, a.y, c.x, c.y) < radius;
      if (hitPt) {
        anyErased = true;
        if (current.length > 0) {
          segments.push(current);
          current = [];
        }
        continue;
      }
      if (current.length > 0 && k > 0) {
        const prev = pts[k - 1];
        const midX = (prev.x + p.x) * 0.5, midY = (prev.y + p.y) * 0.5;
        if (segmentsIntersect(prev, p, a, c) || pointToSegDist(midX, midY, a.x, a.y, c.x, c.y) < radius) {
          anyErased = true;
          segments.push(current);
          current = [];
        }
      }
      current.push(p);
    }
    if (current.length > 0) segments.push(current);
    if (!anyErased) continue;

    const minPts = pts.length === 1 ? 1 : 2;
    let surviving = segments.filter(seg => seg.length >= minPts);
    // Preserve partial trim on a 2-point straight stroke when one endpoint or middle is erased
    if (pts.length === 2 && surviving.length === 0) {
      if (segments.length === 1 && segments[0].length === 1) {
        const keepPt = segments[0][0];
        const dropPt = keepPt === pts[0] ? pts[1] : pts[0];
        const vx = dropPt.x - keepPt.x, vy = dropPt.y - keepPt.y;
        const segLen = Math.hypot(vx, vy);
        if (segLen > 2) {
          const ux = vx / segLen, uy = vy / segLen;
          const dx = keepPt.x - c.x, dy = keepPt.y - c.y;
          const bCoef = 2 * (dx * ux + dy * uy);
          const cCoef = dx * dx + dy * dy - radius * radius;
          const disc = bCoef * bCoef - 4 * cCoef;
          let trimDist = segLen * 0.5;
          if (disc >= 0) {
            const t1 = (-bCoef - Math.sqrt(disc)) * 0.5;
            const t2 = (-bCoef + Math.sqrt(disc)) * 0.5;
            const valid = [t1, t2].filter(t => t > 2 && t < segLen);
            if (valid.length > 0) trimDist = Math.min(...valid);
          }
          trimDist = Math.max(2, Math.min(segLen - 2, trimDist));
          const trimmedEnd = { x: keepPt.x + ux * trimDist, y: keepPt.y + uy * trimDist };
          if (keepPt.p !== undefined) trimmedEnd.p = dropPt.p !== undefined ? dropPt.p : keepPt.p;
          surviving = [keepPt === pts[0] ? [keepPt, trimmedEnd] : [trimmedEnd, keepPt]];
        }
      } else if (segments.length === 2 && segments[0].length === 1 && segments[1].length === 1) {
        const p0 = pts[0], p1 = pts[1];
        const vx = p1.x - p0.x, vy = p1.y - p0.y;
        const segLen = Math.hypot(vx, vy);
        if (segLen > 4) {
          const ux = vx / segLen, uy = vy / segLen;
          const proj = Math.max(0, Math.min(segLen, (c.x - p0.x) * ux + (c.y - p0.y) * uy));
          const leftDist = proj - radius;
          const rightDist = proj + radius;
          const out = [];
          if (leftDist >= 2) {
            const tEnd = { x: p0.x + ux * leftDist, y: p0.y + uy * leftDist };
            if (p0.p !== undefined) tEnd.p = p0.p;
            out.push([p0, tEnd]);
          }
          if (segLen - rightDist >= 2) {
            const tStart = { x: p0.x + ux * rightDist, y: p0.y + uy * rightDist };
            if (p1.p !== undefined) tStart.p = p1.p;
            out.push([tStart, p1]);
          }
          surviving = out;
        }
      }
    }
    modified = true;
    if (surviving.length === 0) {
      b.items.splice(i, 1);
      setSelection(getSelectedIds().filter(id => id !== it.id));
    } else if (surviving.length === 1) {
      it.points = surviving[0];
    } else {
      const replacements = surviving.map((segPts, idx) =>
        Object.assign({}, it, { id: idx === 0 ? it.id : uid(), points: segPts })
      );
      b.items.splice(i, 1, ...replacements);
    }
  }
  if (modified) requestRender();
  return modified;
}

function onWheel(e) {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  const newZoom = clamp(S.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  if (newZoom === S.zoom) return;
  S.panX = sx - (sx - S.panX) * (newZoom / S.zoom);
  S.panY = sy - (sy - S.panY) * (newZoom / S.zoom);
  S.zoom = newZoom;
  updateZoomLabel();
  requestRender();
}

function onDoubleClick(e) {
  const rect = canvas.getBoundingClientRect();
  const wpt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  const hit = hitTest(wpt.x, wpt.y);
  if (hit) {
    setSelection([hit.id]);
    if (hit.type === 'molecule') {
      openMoleculeModal(hit);
    } else {
      startEdit(hit.id);
    }
    requestRender();
  }
}

function setZoom(z, anchorScreen) {
  const old = S.zoom;
  const newZoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
  if (anchorScreen) {
    S.panX = anchorScreen.x - (anchorScreen.x - S.panX) * (newZoom / old);
    S.panY = anchorScreen.y - (anchorScreen.y - S.panY) * (newZoom / old);
  }
  S.zoom = newZoom;
  updateZoomLabel();
  requestRender();
}
function zoomFit() {
  const b = board();
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (!b || b.items.length === 0) { setZoom(1, { x: w / 2, y: h / 2 }); S.panX = 0; S.panY = 0; requestRender(); return; }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of b.items) {
    const bb = itemBounds(it);
    minX = Math.min(minX, bb.x); minY = Math.min(minY, bb.y);
    maxX = Math.max(maxX, bb.x + bb.w); maxY = Math.max(maxY, bb.y + bb.h);
  }
  const pad = 60;
  const zw = (w - pad * 2) / Math.max(1, maxX - minX);
  const zh = (h - pad * 2) / Math.max(1, maxY - minY);
  const z = clamp(Math.min(zw, zh), MIN_ZOOM, MAX_ZOOM);
  S.zoom = z;
  S.panX = (w - (maxX - minX) * z) / 2 - minX * z;
  S.panY = (h - (maxY - minY) * z) / 2 - minY * z;
  updateZoomLabel();
  requestRender();
}
function updateZoomLabel() {
  $('zoomLabel').textContent = Math.round(S.zoom * 100) + '%';
}

// ---------- Popovers ----------
function closePopovers(except) {
  const lib = $('shapeLibrary'), brushPop = $('brushPopover');
  const penPop = $('penPopover'), colorPop = $('colorPopover');
  const el = (n) => except && except.closest ? except.closest(n) : null;
  if (lib && !lib.contains(except) && !el('#toolShape')) {
    lib.classList.add('hidden');
    $('toolShape').setAttribute('aria-expanded', 'false');
    $('toolShape').classList.remove('active');
  }
  if (brushPop && !brushPop.contains(except) && !el('#brushButton')) brushPop.classList.add('hidden');
  if (penPop && !penPop.contains(except) && !el('#toolPen') && !el('#toolHighlighter')) penPop.classList.add('hidden');
  if (colorPop && !colorPop.contains(except) && !el('#colorWheelBtn')) {
    colorPop.classList.add('hidden');
    const wb = $('colorWheelBtn');
    if (wb) { wb.classList.remove('active'); wb.setAttribute('aria-expanded', 'false'); }
  }
}
function toggleShapeLibrary(force) {
  const lib = $('shapeLibrary');
  const show = force != null ? force : lib.classList.contains('hidden');
  if (show) { toggleBrushPopover(false); togglePenPopover(false); toggleColorPopover(false); }
  lib.classList.toggle('hidden', !show);
  $('toolShape').setAttribute('aria-expanded', String(show));
  $('toolShape').classList.toggle('active', show);
  if (show) { renderShapeLibrary(); $('shapeSearch').focus(); }
}
function toggleBrushPopover(force) {
  const pop = $('brushPopover');
  const show = force != null ? force : pop.classList.contains('hidden');
  if (show) { toggleShapeLibrary(false); togglePenPopover(false); toggleColorPopover(false); }
  pop.classList.toggle('hidden', !show);
  if (show) renderBrushList();
}
function togglePenPopover(force) {
  const pop = $('penPopover');
  if (!pop) return;
  const show = force != null ? force : pop.classList.contains('hidden');
  if (show) {
    toggleShapeLibrary(false);
    toggleBrushPopover(false);
    toggleColorPopover(false);
    syncPenPopover();
  }
  pop.classList.toggle('hidden', !show);
}
function toggleColorPopover(force) {
  const pop = $('colorPopover');
  if (!pop) return;
  const show = force != null ? force : pop.classList.contains('hidden');
  if (show) {
    toggleShapeLibrary(false);
    toggleBrushPopover(false);
    togglePenPopover(false);
    syncColorPopover();
  }
  pop.classList.toggle('hidden', !show);
  const wb = $('colorWheelBtn');
  if (wb) {
    wb.classList.toggle('active', show);
    wb.setAttribute('aria-expanded', String(show));
  }
}

function updateBrushChip() {
  const chip = $('brushChip');
  if (chip) drawBrushPreview(chip, S.brush);
}

// ---------- Shape library UI ----------
function renderShapeLibrary() {
  const lib = window.REPLICA_SHAPES;
  const catsEl = $('shapeCategories'), gridEl = $('shapeGrid');
  if (!lib) { gridEl.innerHTML = '<div style="padding:12px;color:rgba(255,255,255,0.5);font-size:12px">Shape library unavailable</div>'; return; }
  const q = S.librarySearch.trim().toLowerCase();
  let cats = lib.categories;
  if (!q && S.libraryCategory) cats = cats.filter(c => c.id === S.libraryCategory);
  if (q) cats = lib.categories.map(c => ({
    id: c.id, name: c.name,
    shapes: c.shapes.filter(s => s.name.toLowerCase().includes(q))
  })).filter(c => c.shapes.length > 0);

  catsEl.innerHTML = '';
  for (const c of lib.categories) {
    const row = document.createElement('button');
    row.className = 'category-row' + (c.id === S.libraryCategory && !q ? ' active' : '');
    row.innerHTML = '<span>' + c.name + '</span><span class="category-count">' + c.shapes.length + '</span>';
    row.addEventListener('click', () => {
      S.libraryCategory = c.id; S.librarySearch = ''; $('shapeSearch').value = '';
      renderShapeLibrary();
    });
    catsEl.appendChild(row);
  }

  gridEl.innerHTML = '';
  let total = 0;
  for (const c of cats) {
    for (const s of c.shapes) {
      total++;
      const cell = document.createElement('button');
      cell.className = 'shape-cell';
      cell.title = s.name;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', s.viewBox || '0 0 100 100');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', s.path);
      svg.appendChild(path);
      cell.appendChild(svg);
      const label = document.createElement('span');
      label.className = 'shape-cell-name';
      label.textContent = s.name;
      cell.appendChild(label);
      cell.addEventListener('click', () => {
        insertShape(s, c.name);
        toggleShapeLibrary(false);
      });
      gridEl.appendChild(cell);
    }
  }
  if (total === 0) gridEl.innerHTML = '<div style="padding:12px;color:rgba(255,255,255,0.5);font-size:12px">No shapes match your search</div>';
}

// ---------- Brush list UI ----------
function renderBrushList() {
  const list = $('brushList');
  list.innerHTML = '';
  for (const [id, name] of BRUSHES) {
    const item = document.createElement('button');
    item.className = 'brush-item' + (S.brush === id ? ' active' : '');
    const label = document.createElement('span');
    label.className = 'brush-item-name';
    label.textContent = name;
    const cv = document.createElement('canvas');
    cv.width = 200; cv.height = 22;
    item.appendChild(label);
    item.appendChild(cv);
    item.addEventListener('click', () => {
      S.brush = id;
      updateBrushChip();
      renderBrushList();
      drawBrushPreview(cv, id);
      toggleBrushPopover(false);
    });
    list.appendChild(item);
    drawBrushPreview(cv, id);
  }
}
function drawBrushPreview(cv, brushId) {
  const g = cv.getContext('2d');
  if (!g) return;
  const col = activeColor();
  g.clearRect(0, 0, cv.width, cv.height);
  let style = col;
  if (!SOLID_BRUSHES.has(brushId)) {
    let c = brushCache[brushId + '|' + col];
    if (!c) { brushCanvas(brushId, col); c = brushCache[brushId + '|' + col]; }
    if (c) {
      try {
        const pat = g.createPattern(c, 'repeat');
        if (pat) { if (pat.setTransform) pat.setTransform(new DOMMatrix().scale(0.6)); style = pat; }
      } catch (e) {}
    }
  }
  g.strokeStyle = style;
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(8, 14);
  g.bezierCurveTo(50, 2, 90, 22, 130, 10);
  g.bezierCurveTo(150, 5, 170, 12, 192, 9);
  g.stroke();
}

// ---------- Drawing mode ----------
function setDrawingMode(on) {
  S.drawing = on;
  $('toolDrawing').classList.toggle('active', on);
  $('toolDrawing').setAttribute('aria-pressed', String(on));
  $('drawingRibbon').classList.toggle('hidden', !on);
  if (on) {
    if (S.editing) commitEdit();
    clearSelection();
    updatePalette();
    requestRender();
  } else {
    toggleBrushPopover(false);
    togglePenPopover(false);
    toggleColorPopover(false);
    liveStroke = null;
    liveLasso = null;
    requestRender();
  }
}

// ---------- Sidebar / gallery rendering ----------
function sectionBoards(section) {
  const all = S.boards.slice();
  if (section === 'favorites') return all.filter(b => b.favorite);
  if (section === 'shared') return all.filter(b => b.shared);
  if (section === 'recents') {
    const week = Date.now() - 7 * 24 * 3600 * 1000;
    return all.filter(b => b.updatedAt >= week);
  }
  return all;
}
function sortedBoards(section) {
  const list = sectionBoards(section);
  if (S.sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title));
  else list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return list;
}

function renderSidebar() {
  $('countAll').textContent = S.boards.length;
  $('countRecents').textContent = sectionBoards('recents').length;
  $('countShared').textContent = sectionBoards('shared').length;
  $('countFavorites').textContent = sectionBoards('favorites').length;
  document.querySelectorAll('.section-row').forEach(r =>
    r.classList.toggle('active', r.dataset.section === S.section));
  $('sidebarSectionTitle').textContent =
    { all: 'All Boards', recents: 'Recents', shared: 'Shared', favorites: 'Favorites' }[S.section] || 'All Boards';

  const list = $('boardList');
  list.innerHTML = '';
  for (const b of sortedBoards(S.section)) {
    const row = document.createElement('div');
    row.className = 'board-row' + (b.id === S.boardId && S.view === 'board' ? ' active' : '');
    row.dataset.boardId = b.id;
    const info = document.createElement('div');
    info.className = 'board-row-info';
    info.innerHTML = '<div class="board-row-title"></div><div class="board-row-sub"></div>';
    info.querySelector('.board-row-title').textContent = b.title || 'Untitled Board';
    info.querySelector('.board-row-sub').textContent =
      (b.items.length + (b.items.length === 1 ? ' item' : ' items')) + ' · ' + fmtDate(b.updatedAt);
    row.appendChild(info);
    const star = document.createElement('button');
    star.className = 'board-row-star' + (b.favorite ? ' on' : '');
    star.title = b.favorite ? 'Remove from Favorites' : 'Add to Favorites';
    star.innerHTML = '<svg viewBox="0 0 16 16" fill="' + (b.favorite ? 'currentColor' : 'none') +
      '" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.5l-3.8 2 .7-4.3-3.1-3 4.3-.6z"/></svg>';
    star.addEventListener('click', (e) => {
      e.stopPropagation();
      b.favorite = !b.favorite;
      save(); renderSidebar(); renderGallery();
    });
    row.appendChild(star);
    row.addEventListener('click', () => openBoard(b.id));
    list.appendChild(row);
  }
}

function renderGallery() {
  $('galleryTitle').textContent =
    { all: 'All Boards', recents: 'Recents', shared: 'Shared', favorites: 'Favorites' }[S.section] || 'All Boards';
  const list = sortedBoards(S.section);
  $('gallerySubtitle').textContent = list.length + (list.length === 1 ? ' board' : ' boards');
  $('galleryEmpty').classList.toggle('hidden', list.length > 0);
  const grid = $('galleryGrid');
  grid.classList.toggle('list-mode', S.galleryMode === 'list');
  grid.innerHTML = '';
  for (const b of list) {
    const card = document.createElement('div');
    card.className = 'board-card';
    const thumb = document.createElement('div');
    thumb.className = 'board-card-thumb';
    // Mini preview of items
    for (const it of b.items.slice(0, 12)) {
      const el = document.createElement('div');
      el.className = 'thumb-item';
      if (it.type === 'sticky') {
        el.classList.add('thumb-sticky');
        el.style.background = resolveStickyColor(it.color);
      } else if (it.type === 'shape') {
        el.classList.add('thumb-shape');
        el.style.background = 'rgba(90,200,245,0.35)';
        el.style.border = '1px solid #5ac8f5';
      } else if (it.type === 'stroke') {
        el.style.background = it.color || '#5ac8f5';
        el.style.height = '3px';
        el.style.opacity = String(it.opacity != null ? it.opacity : 1);
      } else {
        el.style.background = isLight() ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.5)';
        el.style.height = '4px';
      }
      const bb = itemBounds(it);
      const allBB = b.items.reduce((acc, i2) => { const x = itemBounds(i2);
        return { x: Math.min(acc.x, x.x), y: Math.min(acc.y, x.y),
                 w: Math.max(acc.w, x.x + x.w), h: Math.max(acc.h, x.y + x.h) }; },
        { x: Infinity, y: Infinity, w: -Infinity, h: -Infinity });
      const spanW = Math.max(1, allBB.w - allBB.x), spanH = Math.max(1, allBB.h - allBB.y);
      el.style.left = (10 + (bb.x - allBB.x) / spanW * 72) + '%';
      el.style.top = (12 + (bb.y - allBB.y) / spanH * 66) + '%';
      el.style.width = Math.max(6, bb.w / spanW * 72) + '%';
      el.style.height = (it.type === 'stroke' || it.type === 'text') ? '4px' :
        Math.max(6, bb.h / spanH * 66) + '%';
      thumb.appendChild(el);
    }
    const meta = document.createElement('div');
    meta.className = 'board-card-meta';
    const t = document.createElement('div');
    t.className = 'board-card-title';
    t.textContent = b.title || 'Untitled Board';
    const sub = document.createElement('div');
    sub.className = 'board-card-sub';
    sub.textContent = b.items.length + (b.items.length === 1 ? ' item' : ' items') + ' · ' + fmtDate(b.updatedAt);
    meta.appendChild(t); meta.appendChild(sub);
    card.appendChild(thumb); card.appendChild(meta);
    card.addEventListener('click', () => openBoard(b.id));
    grid.appendChild(card);
  }
}

// ---------- Board lifecycle ----------
function createBoard(title) {
  const b = {
    id: uid(), title: title || 'Untitled Board',
    createdAt: Date.now(), updatedAt: Date.now(),
    favorite: false, shared: false, showGrid: true, lightBackground: false,
    items: []
  };
  S.boards.push(b);
  save();
  return b;
}
function openBoard(id) {
  const b = S.boards.find(x => x.id === id);
  if (!b) return;
  S.boardId = id;
  S.view = 'board';
  clearSelection();
  S.undo = []; S.redo = [];
  S.lightBackground = !!b.lightBackground;
  document.body.classList.toggle('light-canvas', !!b.lightBackground);
  document.body.classList.toggle('dark-canvas', !b.lightBackground);
  $('galleryView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  // center view
  S.zoom = 1; S.panX = 0; S.panY = 0;
  S.frameIndex = -1;
  updateZoomLabel();
  updatePaperLabel();
  updateFramesLabel();
  renderBoardTitle();
  renderSidebar();
  requestRender();
}
function closeBoard() {
  const b = board();
  if (b) { b.updatedAt = Date.now(); save(); }
  S.boardId = null;
  S.view = 'gallery';
  clearSelection();
  S.undo = []; S.redo = [];
  setDrawingMode(false);
  toggleShapeLibrary(false);
  $('appView').classList.add('hidden');
  $('galleryView').classList.remove('hidden');
  renderGallery(); renderSidebar();
}
function duplicateBoard() {
  const b = board();
  if (!b) { return createBoard(); }
  const copy = JSON.parse(JSON.stringify(b));
  copy.id = uid();
  copy.title = b.title + ' copy';
  copy.createdAt = Date.now();
  copy.updatedAt = Date.now();
  S.boards.push(copy);
  save();
  openBoard(copy.id);
  renderSidebar();
}
function renderBoardTitle() {
  const b = board();
  $('boardTitle').textContent = b ? (b.title || 'Untitled Board') : 'Untitled Board';
}
function startRename() {
  const b = board(); if (!b) return;
  const h = $('boardTitle');
  const input = document.createElement('input');
  input.className = 'board-title-input';
  input.value = b.title || '';
  h.replaceWith(input);
  input.focus(); input.select();
  const finish = () => {
    b.title = input.value.trim() || 'Untitled Board';
    touch(b);
    input.replaceWith(h);
    renderBoardTitle(); renderSidebar(); renderGallery();
  };
  input.addEventListener('blur', finish);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { input.value = b.title; input.blur(); }
  });
}

// ---------- Light/dark ----------
function toggleLightBackground() {
  const light = !isLight();
  document.body.classList.toggle('light-canvas', light);
  document.body.classList.toggle('dark-canvas', !light);
  const b = board();
  if (b) {
    b.lightBackground = light;
    if (window.PowerformStudio && Array.isArray(b.items)) {
      for (const it of b.items) {
        if ((it.type === 'stroke' || it.type === 'text') && it.color) {
          it.color = window.PowerformStudio.invertInkForTheme(it.color, light);
        }
      }
    }
    save();
  }
  $('toolLight').title = light ? 'Show with Dark Background' : 'Show with Light Background';
  $('toolLight').classList.toggle('active', light);
  requestRender();
}

function updatePaperLabel() {
  const b = board();
  const style = b ? (b.paperStyle || (b.showGrid === false ? 'none' : 'dots')) : 'dots';
  const names = { dots: 'Dots', grid: 'Grid', ruled: 'Ruled', isometric: 'Iso', none: 'None' };
  const lbl = $('paperStyleLabel');
  if (lbl) lbl.textContent = names[style] || 'Dots';
  const btn = $('gridToggle');
  if (btn) {
    btn.classList.toggle('active', style !== 'none');
    btn.setAttribute('aria-pressed', String(style !== 'none'));
  }
}

function cyclePaperStyle() {
  const b = board();
  if (!b) return;
  const styles = (window.PowerformStudio && window.PowerformStudio.PAPER_STYLES) || ['dots', 'grid', 'ruled', 'isometric', 'none'];
  const cur = b.paperStyle || (b.showGrid === false ? 'none' : 'dots');
  const next = styles[(styles.indexOf(cur) + 1) % styles.length];
  b.paperStyle = next;
  b.showGrid = next !== 'none';
  save();
  updatePaperLabel();
  requestRender();
}

function toggleZenFocus(force) {
  S.zenFocus = typeof force === 'boolean' ? force : !S.zenFocus;
  document.body.classList.toggle('zen-focus', S.zenFocus);
  const pill = $('zenExitPill');
  if (pill) pill.classList.toggle('hidden', !S.zenFocus);
  const btn = $('toolFocus');
  if (btn) {
    btn.classList.toggle('active', S.zenFocus);
    btn.setAttribute('aria-pressed', String(S.zenFocus));
  }
  requestRender();
}

function updateFramesLabel() {
  const b = board();
  const frames = (b && Array.isArray(b.frames)) ? b.frames : [];
  const lbl = $('frameLabel');
  if (!lbl) return;
  if (frames.length === 0) {
    lbl.textContent = 'Frames';
  } else {
    const idx = S.frameIndex >= 0 && S.frameIndex < frames.length ? S.frameIndex + 1 : 1;
    lbl.textContent = `${idx}/${frames.length}`;
  }
}

function addFrameFromView() {
  const b = board();
  if (!b) return;
  if (!Array.isArray(b.frames)) b.frames = [];
  b.frames.push({ id: uid(), panX: S.panX, panY: S.panY, zoom: S.zoom });
  S.frameIndex = b.frames.length - 1;
  touch(b);
  updateFramesLabel();
}

function stepFrame(delta) {
  const b = board();
  const frames = (b && Array.isArray(b.frames)) ? b.frames : [];
  if (frames.length === 0) return;
  let next = S.frameIndex < 0 ? 0 : S.frameIndex + delta;
  if (next < 0) next = frames.length - 1;
  if (next >= frames.length) next = 0;
  S.frameIndex = next;
  const f = frames[next];
  S.panX = f.panX;
  S.panY = f.panY;
  S.zoom = clamp(f.zoom || 1, MIN_ZOOM, MAX_ZOOM);
  updateZoomLabel();
  updateFramesLabel();
  requestRender();
}

// ---------- Native bridge ----------
window.ReplicaApp = {
  run(action, payload) {
    switch (action) {
      case 'newBoard': {
        const b = createBoard(typeof payload === 'string' && payload ? payload : undefined);
        openBoard(b.id);
        break;
      }
      case 'duplicateBoard': duplicateBoard(); break;
      case 'renameBoard': if (S.view === 'board') startRename(); break;
      case 'closeBoard': closeBoard(); break;
      case 'render': draw(); break;
      case 'deleteSelected': deleteSelected(); break;
      case 'duplicateSelected': duplicateSelected(); break;
      case 'selectAll': {
        const b = board();
        if (b && b.items.length > 0) {
          setSelection(b.items.map(i => i.id));
          requestRender();
        }
        break;
      }
      case 'deselectAll': clearSelection(); requestRender(); break;
      case 'addStickyNote': addSticky(); break;
      case 'addTextBox': addTextBox(); break;
      case 'openShapeLibrary': if (S.view !== 'board') { openBoard(S.boards.length ? S.boards[0].id : createBoard().id); } toggleShapeLibrary(true); break;
      case 'closeShapeLibrary': toggleShapeLibrary(false); break;
      case 'toggleDrawing': setDrawingMode(!S.drawing); break;
      case 'toggleGrid': {
        cyclePaperStyle();
        break;
      }
      case 'toggleFocus': toggleZenFocus(); break;
      case 'addFrame': addFrameFromView(); break;
      case 'prevFrame': stepFrame(-1); break;
      case 'nextFrame': stepFrame(1); break;
      case 'setRemoteLiveStroke': {
        S.remoteLiveStroke = (payload && payload.boardId === S.boardId) ? payload.stroke : null;
        requestRender();
        break;
      }
      case 'toggleSidebar': {
        const collapsed = document.body.classList.toggle('sidebar-collapsed');
        $('btnShowSidebar').classList.toggle('hidden', !collapsed);
        requestRender();
        break;
      }
      case 'toggleLightBackground': toggleLightBackground(); break;
      case 'zoomIn': setZoom(S.zoom * 1.2, { x: wrap.clientWidth / 2, y: wrap.clientHeight / 2 }); break;
      case 'zoomOut': setZoom(S.zoom / 1.2, { x: wrap.clientWidth / 2, y: wrap.clientHeight / 2 }); break;
      case 'zoomActual': setZoom(1, { x: wrap.clientWidth / 2, y: wrap.clientHeight / 2 }); break;
      case 'zoomFit': zoomFit(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'openCalibration': openCalibration(); break;
      case 'insertMolecule': {
        if (S.view !== 'board') openBoard(S.boards.length ? S.boards[0].id : createBoard().id);
        openMoleculeModal(null);
        break;
      }
      case 'exportJson': exportBoardJson(); break;
      case 'exportMarkdown': exportBoardMarkdown(); break;
      case 'exportSvg': exportBoardSvg(); break;
      case 'exportPng': exportBoardPng(); break;
      case 'syncFromStorage': {
        S.boards = load();
        if (S.view === 'board') {
          const cur = board();
          if (!cur && payload) S.boardId = payload;
          requestRender();
        } else {
          renderGallery();
        }
        renderSidebar();
        break;
      }
      case 'getState': {
        return {
          view: S.view,
          boardId: S.boardId,
          panX: S.panX,
          panY: S.panY,
          zoom: S.zoom,
          width: wrap ? wrap.clientWidth : 1280,
          height: wrap ? wrap.clientHeight : 800,
        };
      }
      case 'panBy': {
        if (payload && typeof payload === 'object') {
          S.panX += Number(payload.dx) || 0;
          S.panY += Number(payload.dy) || 0;
          requestRender();
        }
        break;
      }
      case 'insertShapeByName': {
        const name = String(payload || '').trim().toLowerCase();
        if (!name) break;
        const lib = window.REPLICA_SHAPES;
        let matched = null, matchedCat = null;
        if (lib) {
          for (const c of lib.categories) {
            const s = c.shapes.find(s => s.name.toLowerCase() === name);
            if (s) { matched = s; matchedCat = c.name; break; }
          }
        }
        if (!matched && BUILTIN_SHAPES[name]) {
          matched = BUILTIN_SHAPES[name];
          matchedCat = 'Basic';
        }
        if (!matched && lib) {
          for (const c of lib.categories) {
            const s = c.shapes.find(s => s.name.toLowerCase().includes(name));
            if (s) { matched = s; matchedCat = c.name; break; }
          }
        }
        if (matched) insertShape(matched, matchedCat);
        break;
      }
      case 'exportPdf': window.print(); break;
      default: break;
    }
  },
  getState() {
    return {
      view: S.view,
      boardId: S.boardId,
      panX: S.panX,
      panY: S.panY,
      zoom: S.zoom,
      width: wrap ? wrap.clientWidth : 1280,
      height: wrap ? wrap.clientHeight : 800,
    };
  },
  panBy(dx, dy) {
    if (dx && typeof dx === 'object') {
      S.panX += Number(dx.dx) || 0;
      S.panY += Number(dx.dy) || 0;
    } else {
      S.panX += Number(dx) || 0;
      S.panY += Number(dy) || 0;
    }
    requestRender();
  },
};

// ---------- Wire up UI ----------
function init() {
  canvas = $('boardCanvas');
  ctx = canvas.getContext('2d');
  wrap = $('canvasWrap');
  S.boards = load();
  S.scribbleConfig = loadScribbleConfig();
  updateBrushChip();

  // Sidebar
  $('btnNewBoard').addEventListener('click', () => { const b = createBoard(); openBoard(b.id); });
  $('btnCollapseSidebar').addEventListener('click', () => window.ReplicaApp.run('toggleSidebar'));
  $('btnShowSidebar').addEventListener('click', () => window.ReplicaApp.run('toggleSidebar'));
  document.querySelectorAll('.section-row').forEach(r => {
    r.addEventListener('click', () => { S.section = r.dataset.section; renderSidebar(); renderGallery(); });
  });

  // Top toolbar
  $('btnAllBoards').addEventListener('click', closeBoard);
  $('boardTitle').addEventListener('click', startRename);
  $('toolSticky').addEventListener('click', () => window.ReplicaApp.run('addStickyNote'));
  $('toolText').addEventListener('click', () => window.ReplicaApp.run('addTextBox'));
  $('toolShape').addEventListener('click', () => toggleShapeLibrary());
  $('toolMolecule').addEventListener('click', () => window.ReplicaApp.run('insertMolecule'));
  $('toolDrawing').addEventListener('click', () => window.ReplicaApp.run('toggleDrawing'));
  $('toolLight').addEventListener('click', () => window.ReplicaApp.run('toggleLightBackground'));
  if ($('toolFocus')) $('toolFocus').addEventListener('click', () => window.ReplicaApp.run('toggleFocus'));
  if ($('zenExitPill')) $('zenExitPill').addEventListener('click', () => toggleZenFocus(false));
  if ($('framePrev')) $('framePrev').addEventListener('click', () => window.ReplicaApp.run('prevFrame'));
  if ($('frameNext')) $('frameNext').addEventListener('click', () => window.ReplicaApp.run('nextFrame'));
  if ($('frameAdd')) $('frameAdd').addEventListener('click', () => window.ReplicaApp.run('addFrame'));
  if ($('frameLabel')) $('frameLabel').addEventListener('click', () => window.ReplicaApp.run('nextFrame'));
  if ($('btnEyedropper')) {
    $('btnEyedropper').addEventListener('click', () => {
      S.eyedropper = !S.eyedropper;
      $('btnEyedropper').classList.toggle('active', S.eyedropper);
      canvas.style.cursor = S.eyedropper ? 'crosshair' : '';
    });
  }
  initExportMenu();

  // Gallery
  $('btnNewBoardGallery').addEventListener('click', () => window.ReplicaApp.run('newBoard'));
  $('sortRecent').classList.add('active');
  $('sortRecent').addEventListener('click', () => { S.sort = 'recent'; $('sortRecent').classList.add('active'); $('sortTitle').classList.remove('active'); renderSidebar(); renderGallery(); });
  $('sortTitle').addEventListener('click', () => { S.sort = 'title'; $('sortTitle').classList.add('active'); $('sortRecent').classList.remove('active'); renderSidebar(); renderGallery(); });
  $('viewIcons').addEventListener('click', () => { S.galleryMode = 'icons'; $('viewIcons').classList.add('active'); $('viewList').classList.remove('active'); renderGallery(); });
  $('viewList').addEventListener('click', () => { S.galleryMode = 'list'; $('viewList').classList.add('active'); $('viewIcons').classList.remove('active'); renderGallery(); });

  // Zoom pill
  $('zoomOut').addEventListener('click', () => window.ReplicaApp.run('zoomOut'));
  $('zoomIn').addEventListener('click', () => window.ReplicaApp.run('zoomIn'));
  $('zoomLabel').addEventListener('click', () => window.ReplicaApp.run('zoomActual'));
  $('zoomFit').addEventListener('click', () => window.ReplicaApp.run('zoomFit'));

  // Grid pill
  $('gridToggle').addEventListener('click', () => window.ReplicaApp.run('toggleGrid'));

  // Drawing ribbon
  $('toolPen').addEventListener('click', () => setDrawTool('pen'));
  $('toolHighlighter').addEventListener('click', () => setDrawTool('highlighter'));
  $('toolEraser').addEventListener('click', () => setDrawTool('eraser'));
  $('toolLasso').addEventListener('click', () => setDrawTool('lasso'));
  $('brushButton').addEventListener('click', () => toggleBrushPopover());
  $('widthGroup').querySelectorAll('.width-btn').forEach(btn => {
    btn.addEventListener('click', () => setStrokeWidth(Number(btn.dataset.width)));
  });
  $('colorGroup').querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', () => setActiveColor(sw.dataset.color));
  });
  $('colorWheelBtn').addEventListener('click', () => toggleColorPopover());
  initPenPopover();
  initColorPopover();
  initCalibrationModal();
  initMoleculeModal();
  updateColorIndicators();
  $('ribbonUndo').addEventListener('click', () => window.ReplicaApp.run('undo'));
  $('ribbonRedo').addEventListener('click', () => window.ReplicaApp.run('redo'));

  // Shape library search
  $('shapeSearch').addEventListener('input', (e) => { S.librarySearch = e.target.value; renderShapeLibrary(); });

  // Canvas events
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDoubleClick);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // Saber multi-touch 2-finger tap Undo / 3-finger tap Redo
  let touchTap = null;
  canvas.addEventListener('touchstart', (e) => {
    const count = e.touches.length;
    if (count >= 2 && count <= 3) {
      touchTap = {
        count,
        t: Date.now(),
        pts: Array.from(e.touches).map(t => ({ x: t.clientX, y: t.clientY }))
      };
    } else if (count > 3) {
      touchTap = null;
    }
  }, { passive: true });
  canvas.addEventListener('touchend', (e) => {
    if (!touchTap || e.touches.length !== 0) return;
    const dt = Date.now() - touchTap.t;
    if (dt < 280) {
      if (touchTap.count === 2) window.ReplicaApp.run('undo');
      else if (touchTap.count === 3) window.ReplicaApp.run('redo');
    }
    touchTap = null;
  }, { passive: true });

  // Keyboard
  document.addEventListener('keydown', (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || (document.activeElement && document.activeElement.isContentEditable);
    if (e.key === 'Escape') {
      const calibModal = $('calibrationModal');
      if (calibModal && !calibModal.classList.contains('hidden')) {
        e.preventDefault();
        closeCalibration();
        return;
      }
      const molModal = $('moleculeModal');
      if (molModal && !molModal.classList.contains('hidden')) {
        e.preventDefault();
        closeMoleculeModal();
        return;
      }
      const expDrop = $('exportDropdown');
      if (expDrop && !expDrop.classList.contains('hidden')) {
        expDrop.classList.add('hidden');
        $('btnExportMenu').setAttribute('aria-expanded', 'false');
        return;
      }
      if (!$('shapeLibrary').classList.contains('hidden')) {
        e.preventDefault();
        if (document.activeElement === $('shapeSearch')) $('shapeSearch').blur();
        toggleShapeLibrary(false);
        return;
      }
      if (!typing) {
        if (!$('brushPopover').classList.contains('hidden')) { toggleBrushPopover(false); return; }
        if (!$('penPopover').classList.contains('hidden')) { togglePenPopover(false); return; }
        if (!$('colorPopover').classList.contains('hidden')) { toggleColorPopover(false); return; }
        if (S.editing) { commitEdit(); return; }
        clearSelection(); requestRender();
      }
      return;
    }
    if (e.key === ' ' && !typing) { S.spaceDown = true; if (!drag) canvas.style.cursor = 'grab'; e.preventDefault(); }
    if (typing) return;
    if (e.key === 'Tab' && S.view === 'board') { e.preventDefault(); toggleZenFocus(); return; }
    if (e.key.toLowerCase() === 'i' && S.view === 'board' && !e.metaKey && !e.ctrlKey) {
      S.eyedropper = !S.eyedropper;
      if ($('btnEyedropper')) $('btnEyedropper').classList.toggle('active', S.eyedropper);
      canvas.style.cursor = S.eyedropper ? 'crosshair' : '';
      return;
    }
    if (e.key === '[' && S.view === 'board') { e.preventDefault(); stepFrame(-1); return; }
    if (e.key === ']' && S.view === 'board') { e.preventDefault(); stepFrame(1); return; }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) window.ReplicaApp.run('redo'); else window.ReplicaApp.run('undo');
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); window.ReplicaApp.run('redo'); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && getSelectedIds().length > 0) { e.preventDefault(); deleteSelected(); return; }
    if (e.key === 'Enter' && S.selected) {
      const b = board();
      const it = b && b.items.find(i => i.id === S.selected);
      if (it && (it.type === 'sticky' || it.type === 'text')) { e.preventDefault(); startEdit(it.id); }
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === ' ') { S.spaceDown = false; if (!drag) canvas.style.cursor = ''; }
  });

  // Click-away closes popovers
  document.addEventListener('pointerdown', (e) => {
    closePopovers(e.target);
  }, true);

  // Resize observer
  if (window.ResizeObserver) {
    new ResizeObserver(() => requestRender()).observe(wrap);
  } else {
    window.addEventListener('resize', requestRender);
  }

  // Render loop for canvas (cheap; only when dirty)
  (function loop() {
    if (needsRender) draw();
    requestAnimationFrame(loop);
  })();

  // Initial view: gallery
  if (/Android/i.test(navigator.userAgent) || location.protocol.startsWith('http')) {
    const gt = $('btnGalleryTrackpad');
    const bt = $('btnSwitchTrackpad');
    if (gt) gt.classList.remove('hidden');
    if (bt) bt.classList.remove('hidden');
  }
  renderSidebar();
  renderGallery();
  // Pre-rasterize brushes so first strokes use patterns
  for (const [id] of BRUSHES) brushCanvas(id, S.color);
}

function rerasterizeBrushes() {
  const col = activeColor();
  for (const [id] of BRUSHES) brushCanvas(id, col);
}

function setDrawTool(tool) {
  if (S.tool === tool && (tool === 'pen' || tool === 'highlighter')) {
    togglePenPopover();
    return;
  }
  S.tool = tool;
  $('toolPen').classList.toggle('active', tool === 'pen');
  $('toolHighlighter').classList.toggle('active', tool === 'highlighter');
  $('toolEraser').classList.toggle('active', tool === 'eraser');
  if ($('toolLasso')) $('toolLasso').classList.toggle('active', tool === 'lasso');
  const isPenOrHl = tool === 'pen' || tool === 'highlighter';
  $('eraserBadge').classList.toggle('hidden', tool !== 'eraser');
  $('brushButton').classList.toggle('hidden', !isPenOrHl);
  $('widthGroup').classList.toggle('hidden', !isPenOrHl);
  $('colorGroup').classList.toggle('hidden', !isPenOrHl);
  $('ribbonSepBrush').classList.toggle('hidden', !isPenOrHl && tool !== 'eraser');
  $('ribbonSepColor').classList.toggle('hidden', !isPenOrHl);
  togglePenPopover(false);
  if (!isPenOrHl) {
    toggleBrushPopover(false);
    toggleColorPopover(false);
  } else {
    S.hsv = hexToHsv(activeColor());
    updateColorIndicators();
    if (!$('colorPopover').classList.contains('hidden')) syncColorPopover();
  }
}

// ---------- Color, Width, Opacity & Popover Helpers ----------
function activeColor() {
  return S.tool === 'highlighter' ? S.hlColor : S.color;
}

function setActiveColor(hex, fromRing) {
  const norm = normalizeHex(hex);
  if (S.tool === 'highlighter') S.hlColor = norm;
  else S.color = norm;
  if (!fromRing) S.hsv = hexToHsv(norm);
  updateColorIndicators();
  rerasterizeBrushes();
  updateBrushChip();
  if (!$('brushPopover').classList.contains('hidden')) renderBrushList();
  if (!$('penPopover').classList.contains('hidden')) syncPenPopover();
  if (!$('colorPopover').classList.contains('hidden')) syncColorPopover(fromRing);
}

function setStrokeWidth(w) {
  S.width = clamp(Math.round(w), 1, 12);
  $('widthGroup').querySelectorAll('.width-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.width) === S.width);
  });
  if (!$('penPopover').classList.contains('hidden')) syncPenPopover();
}

function setStrokeOpacity(op) {
  S.opacity = clamp(Number(op), 0.1, 1);
  if (!$('penPopover').classList.contains('hidden')) syncPenPopover();
  if (!$('colorPopover').classList.contains('hidden')) syncColorPopover(true);
}

function updateColorIndicators() {
  const penDot = $('penColorDot'), hlDot = $('hlColorDot');
  if (penDot) penDot.style.background = S.color;
  if (hlDot) hlDot.style.background = S.hlColor;
  const col = activeColor().toLowerCase();
  $('colorGroup').querySelectorAll('.color-swatch').forEach(x => {
    x.classList.toggle('selected', x.dataset.color.toLowerCase() === col);
  });
}

function buildQuickSwatches(containerId) {
  const el = $(containerId);
  if (!el) return;
  el.innerHTML = '';
  for (const hex of QUICK_SWATCHES) {
    const btn = document.createElement('button');
    btn.className = 'popover-swatch';
    btn.dataset.color = hex;
    btn.style.background = hex;
    btn.title = hex;
    btn.addEventListener('click', () => setActiveColor(hex));
    el.appendChild(btn);
  }
}

function syncQuickSwatches(containerId) {
  const el = $(containerId);
  if (!el) return;
  const col = activeColor().toLowerCase();
  el.querySelectorAll('.popover-swatch').forEach(sw => {
    sw.classList.toggle('selected', sw.dataset.color.toLowerCase() === col);
  });
}

function initPenPopover() {
  const dots = $('penWidthDots');
  if (dots) {
    dots.innerHTML = '';
    for (let i = 1; i <= 12; i++) {
      const d = document.createElement('span');
      d.className = 'width-dot';
      const sz = 3 + Math.round((i - 1) * 0.72);
      d.style.width = sz + 'px';
      d.style.height = sz + 'px';
      dots.appendChild(d);
    }
  }
  buildQuickSwatches('penQuickSwatches');
  $('penWidthRange').addEventListener('input', (e) => setStrokeWidth(Number(e.target.value)));
  $('penOpacityRange').addEventListener('input', (e) => setStrokeOpacity(Number(e.target.value)));
  const stabRange = $('penStabilizerRange');
  const stabVal = $('penStabilizerVal');
  if (stabRange) {
    stabRange.value = String(S.stabilizer);
    if (stabVal) stabVal.textContent = S.stabilizer > 0 ? String(S.stabilizer) : 'Off';
    stabRange.addEventListener('input', (e) => {
      S.stabilizer = Number(e.target.value) || 0;
      if (stabVal) stabVal.textContent = S.stabilizer > 0 ? String(S.stabilizer) : 'Off';
    });
  }
  const autoShape = $('penAutoShapeToggle');
  if (autoShape) {
    autoShape.checked = !!S.autoShape;
    autoShape.addEventListener('change', (e) => { S.autoShape = !!e.target.checked; });
  }
}

function syncPenPopover() {
  const col = activeColor();
  const path = $('penPreviewPath');
  if (path) {
    path.setAttribute('stroke', col);
    path.setAttribute('stroke-width', String(S.width));
    path.setAttribute('stroke-opacity', String(S.tool === 'highlighter' ? clamp(0.4 * S.opacity, 0.05, 1) : S.opacity));
  }
  $('penWidthRange').value = String(S.width);
  $('penWidthVal').textContent = S.width + ' pt';
  const dots = $('penWidthDots');
  if (dots) {
    dots.querySelectorAll('.width-dot').forEach((d, idx) => {
      d.classList.toggle('active', idx + 1 <= S.width);
    });
  }
  $('penOpacityRange').value = String(S.opacity);
  $('penOpacityVal').textContent = Math.round(S.opacity * 100) + '%';
  $('penOpacityTrack').style.background = 'linear-gradient(90deg, transparent, ' + col + ')';
  syncQuickSwatches('penQuickSwatches');
}

function initColorPopover() {
  buildColorMatrix();
  buildQuickSwatches('colorQuickSwatches');
  $('colorModeGrid').addEventListener('click', () => setColorPopoverMode('grid'));
  $('colorModeRing').addEventListener('click', () => setColorPopoverMode('ring'));
  $('colorOpacityRange').addEventListener('input', (e) => setStrokeOpacity(Number(e.target.value)));
  initColorRingEvents();
}

function setColorPopoverMode(mode) {
  S.colorMode = mode;
  $('colorModeGrid').classList.toggle('active', mode === 'grid');
  $('colorModeGrid').setAttribute('aria-selected', String(mode === 'grid'));
  $('colorModeRing').classList.toggle('active', mode === 'ring');
  $('colorModeRing').setAttribute('aria-selected', String(mode === 'ring'));
  $('colorGridView').classList.toggle('hidden', mode !== 'grid');
  $('colorRingView').classList.toggle('hidden', mode !== 'ring');
  if (mode === 'ring') drawColorRing();
}

function syncColorPopover(skipRingRedraw) {
  const col = activeColor();
  $('colorPreviewFill').style.background = col;
  $('colorPreviewFill').style.opacity = String(S.opacity);
  $('colorPreviewHex').textContent = col.toUpperCase();
  $('colorOpacityRange').value = String(S.opacity);
  $('colorOpacityVal').textContent = Math.round(S.opacity * 100) + '%';
  $('colorOpacityTrack').style.background = 'linear-gradient(90deg, transparent, ' + col + ')';
  syncQuickSwatches('colorQuickSwatches');
  const norm = col.toLowerCase();
  $('colorMatrix').querySelectorAll('.color-matrix-cell').forEach(c => {
    c.classList.toggle('selected', c.dataset.color === norm);
  });
  if (S.colorMode === 'ring' && !skipRingRedraw) drawColorRing();
  else if (S.colorMode === 'ring' && skipRingRedraw) drawColorRing();
}

function buildColorMatrix() {
  const matrix = $('colorMatrix');
  if (!matrix) return;
  matrix.innerHTML = '';
  // Row 0: 12 grayscale steps from white to black
  for (let col = 0; col < 12; col++) {
    const v = Math.round(255 * (1 - col / 11));
    const hex = rgbToHex(v, v, v);
    appendMatrixCell(matrix, hex);
  }
  // Rows 1..7: 12 hues across 7 lightness levels
  const hues = [195, 215, 245, 275, 305, 338, 4, 24, 44, 62, 102, 152];
  const lights = [84, 72, 60, 48, 36, 26, 17];
  for (const l of lights) {
    for (const h of hues) {
      const hex = hslToHex(h, 86, l);
      appendMatrixCell(matrix, hex);
    }
  }
}

function appendMatrixCell(matrix, hex) {
  const cell = document.createElement('button');
  cell.className = 'color-matrix-cell';
  cell.dataset.color = hex.toLowerCase();
  cell.style.background = hex;
  cell.title = hex.toUpperCase();
  cell.addEventListener('click', () => setActiveColor(hex));
  matrix.appendChild(cell);
}

function drawColorRing() {
  const cv = $('colorRingCanvas');
  if (!cv) return;
  const g = cv.getContext('2d');
  const w = cv.width, h = cv.height;
  const cx = w / 2, cy = h / 2;
  const rOuter = 98, rInner = 76;
  const sqSize = 96;
  const sqLeft = cx - sqSize / 2, sqTop = cy - sqSize / 2;

  g.clearRect(0, 0, w, h);

  // Hue ring (360 slices)
  for (let deg = 0; deg < 360; deg++) {
    const a0 = (deg - 0.8) * Math.PI / 180;
    const a1 = (deg + 1.2) * Math.PI / 180;
    g.beginPath();
    g.arc(cx, cy, rOuter, a0, a1);
    g.arc(cx, cy, rInner, a1, a0, true);
    g.closePath();
    g.fillStyle = 'hsl(' + deg + ', 100%, 50%)';
    g.fill();
  }

  // SV square
  const hueHex = hsvToHex(S.hsv.h, 1, 1);
  g.fillStyle = hueHex;
  g.fillRect(sqLeft, sqTop, sqSize, sqSize);
  const satGrad = g.createLinearGradient(sqLeft, 0, sqLeft + sqSize, 0);
  satGrad.addColorStop(0, 'rgba(255,255,255,1)');
  satGrad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = satGrad;
  g.fillRect(sqLeft, sqTop, sqSize, sqSize);
  const valGrad = g.createLinearGradient(0, sqTop, 0, sqTop + sqSize);
  valGrad.addColorStop(0, 'rgba(0,0,0,0)');
  valGrad.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = valGrad;
  g.fillRect(sqLeft, sqTop, sqSize, sqSize);

  // Ring indicator
  const rad = S.hsv.h * Math.PI / 180;
  const rMid = (rOuter + rInner) / 2;
  const rx = cx + Math.cos(rad) * rMid, ry = cy + Math.sin(rad) * rMid;
  g.beginPath();
  g.arc(rx, ry, 7, 0, Math.PI * 2);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2.5;
  g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.lineWidth = 1;
  g.stroke();

  // SV indicator
  const sx = sqLeft + S.hsv.s * sqSize;
  const sy = sqTop + (1 - S.hsv.v) * sqSize;
  g.beginPath();
  g.arc(sx, sy, 6, 0, Math.PI * 2);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2.2;
  g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = 1;
  g.stroke();
}

function initColorRingEvents() {
  const cv = $('colorRingCanvas');
  if (!cv) return;
  let mode = null; // 'ring' | 'sv'
  const cx = cv.width / 2, cy = cv.height / 2;
  const rOuter = 98, rInner = 76, sqSize = 96;
  const sqLeft = cx - sqSize / 2, sqTop = cy - sqSize / 2;

  const updateFromEvent = (e) => {
    const rect = cv.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (cv.width / rect.width);
    const y = (e.clientY - rect.top) * (cv.height / rect.height);
    if (mode === 'ring') {
      let deg = Math.atan2(y - cy, x - cx) * 180 / Math.PI;
      if (deg < 0) deg += 360;
      S.hsv.h = deg;
    } else if (mode === 'sv') {
      S.hsv.s = clamp((x - sqLeft) / sqSize, 0, 1);
      S.hsv.v = clamp(1 - (y - sqTop) / sqSize, 0, 1);
    }
    setActiveColor(hsvToHex(S.hsv.h, S.hsv.s, S.hsv.v), true);
  };

  cv.addEventListener('pointerdown', (e) => {
    const rect = cv.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (cv.width / rect.width);
    const y = (e.clientY - rect.top) * (cv.height / rect.height);
    const dist = Math.hypot(x - cx, y - cy);
    if (dist >= rInner - 6 && dist <= rOuter + 6) mode = 'ring';
    else if (x >= sqLeft - 4 && x <= sqLeft + sqSize + 4 && y >= sqTop - 4 && y <= sqTop + sqSize + 4) mode = 'sv';
    else return;
    cv.setPointerCapture(e.pointerId);
    updateFromEvent(e);
  });
  cv.addEventListener('pointermove', (e) => { if (mode) updateFromEvent(e); });
  cv.addEventListener('pointerup', () => { mode = null; });
  cv.addEventListener('pointercancel', () => { mode = null; });
}

function normalizeHex(hex) {
  if (!hex || typeof hex !== 'string') return '#5ac8f5';
  let h = hex.trim().toLowerCase();
  if (!h.startsWith('#')) h = '#' + h;
  if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
  return h.length === 7 ? h : '#5ac8f5';
}
function rgbToHex(r, g, b) {
  const to = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
function hsvToHex(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}
function hexToHsv(hex) {
  const h = normalizeHex(hex);
  const r = parseInt(h.slice(1, 3), 16) / 255;
  const g = parseInt(h.slice(3, 5), 16) / 255;
  const b = parseInt(h.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hue = 0;
  if (d !== 0) {
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) hue = ((b - r) / d + 2) * 60;
    else hue = ((r - g) / d + 4) * 60;
  }
  return { h: hue, s: max === 0 ? 0 : d / max, v: max };
}

// ---------- Scribble Calibration Modal ----------
const calibState = {
  step: 1, // 1: normal writing, 2: scribble, 3: summary
  normalStrokes: [],
  scribbleStrokes: [],
  livePoints: null,
  candidate: null
};

function renderCalibCanvas() {
  const cv = $('calibCanvas');
  if (!cv) return;
  const rect = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, rect.width, rect.height);

  const strokes = calibState.step === 1 ? calibState.normalStrokes : calibState.scribbleStrokes;
  const color = calibState.step === 1 ? '#5ac8f5' : '#ff453a';
  const drawPts = (pts, strokeColor) => {
    if (!pts || pts.length < 2) return;
    c.beginPath();
    c.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
    c.strokeStyle = strokeColor;
    c.lineWidth = 3;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.stroke();
  };
  for (const s of strokes) drawPts(s, color);
  if (calibState.livePoints) drawPts(calibState.livePoints, color);
}

function updateCalibUI() {
  const stepLabel = $('calibStepLabel');
  const desc = $('calibInstruction');
  const canvasWrap = $('calibCanvasWrap');
  const summary = $('calibSummary');
  const badge = $('calibCountBadge');
  const clearBtn = $('calibClearBtn');
  const nextBtn = $('calibNextBtn');
  const saveBtn = $('calibSaveBtn');

  if (calibState.step === 1) {
    stepLabel.textContent = 'Step 1 of 3 — Normal / Cursive Writing';
    desc.textContent = 'Write 2 or more normal words or cursive strokes below so the detector learns your handwriting.';
    canvasWrap.classList.remove('hidden');
    summary.classList.add('hidden');
    clearBtn.classList.remove('hidden');
    nextBtn.classList.remove('hidden');
    saveBtn.classList.add('hidden');
    const n = calibState.normalStrokes.length;
    badge.textContent = n === 1 ? '1 stroke' : `${n} strokes`;
    nextBtn.textContent = 'Next Step';
    nextBtn.disabled = n < 2;
  } else if (calibState.step === 2) {
    stepLabel.textContent = 'Step 2 of 3 — Aggressive Scribble';
    desc.textContent = 'Draw 2 or more back-and-forth scribble gestures you would use to erase an item.';
    canvasWrap.classList.remove('hidden');
    summary.classList.add('hidden');
    clearBtn.classList.remove('hidden');
    nextBtn.classList.remove('hidden');
    saveBtn.classList.add('hidden');
    const n = calibState.scribbleStrokes.length;
    badge.textContent = n === 1 ? '1 stroke' : `${n} strokes`;
    nextBtn.textContent = 'Analyze';
    nextBtn.disabled = n < 2;
  } else {
    stepLabel.textContent = 'Step 3 of 3 — Calibration Summary';
    desc.textContent = 'Review your calibrated scribble thresholds below and click Save & Apply.';
    canvasWrap.classList.add('hidden');
    summary.classList.remove('hidden');
    clearBtn.classList.add('hidden');
    nextBtn.classList.add('hidden');
    saveBtn.classList.remove('hidden');
    const cfg = calibState.candidate || S.scribbleConfig;
    summary.innerHTML = [
      ['Min Reversals', cfg.minReversals],
      ['Min Density', cfg.minDensity],
      ['Min Self-Crossings', cfg.minSelfCrossings],
      ['Min Path Length', `${cfg.minPathLength} px`]
    ].map(([k, v]) => `<div class="calib-stat"><span class="calib-stat-label">${k}</span><span class="calib-stat-val">${v}</span></div>`).join('');
  }
  renderCalibCanvas();
}

function openCalibration() {
  togglePenPopover(false);
  toggleBrushPopover(false);
  toggleColorPopover(false);
  toggleShapeLibrary(false);
  calibState.step = 1;
  calibState.normalStrokes = [];
  calibState.scribbleStrokes = [];
  calibState.livePoints = null;
  calibState.candidate = null;
  const modal = $('calibrationModal');
  if (modal) modal.classList.remove('hidden');
  updateCalibUI();
}

function closeCalibration() {
  const modal = $('calibrationModal');
  if (modal) modal.classList.add('hidden');
  calibState.livePoints = null;
}

function initCalibrationModal() {
  const btn = $('btnCalibrateScribble');
  if (btn) btn.addEventListener('click', () => window.ReplicaApp.run('openCalibration'));
  const ribbonBtn = $('btnRibbonCalibrate');
  if (ribbonBtn) ribbonBtn.addEventListener('click', () => window.ReplicaApp.run('openCalibration'));
  const modal = $('calibrationModal');
  if (!modal) return;

  $('calibCloseBtn').addEventListener('click', closeCalibration);
  modal.addEventListener('pointerdown', (e) => {
    if (e.target === modal) closeCalibration();
  });

  const cv = $('calibCanvas');
  cv.addEventListener('pointerdown', (e) => {
    if (calibState.step === 3) return;
    const rect = cv.getBoundingClientRect();
    calibState.livePoints = [{ x: e.clientX - rect.left, y: e.clientY - rect.top }];
    cv.setPointerCapture(e.pointerId);
    renderCalibCanvas();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!calibState.livePoints) return;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const last = calibState.livePoints[calibState.livePoints.length - 1];
    if (Math.hypot(x - last.x, y - last.y) > 1.5) {
      calibState.livePoints.push({ x, y });
      renderCalibCanvas();
    }
  });
  const finishCalibStroke = () => {
    if (!calibState.livePoints) return;
    if (calibState.livePoints.length >= 2) {
      if (calibState.step === 1) calibState.normalStrokes.push(calibState.livePoints);
      else if (calibState.step === 2) calibState.scribbleStrokes.push(calibState.livePoints);
    }
    calibState.livePoints = null;
    updateCalibUI();
  };
  cv.addEventListener('pointerup', finishCalibStroke);
  cv.addEventListener('pointercancel', finishCalibStroke);

  $('calibClearBtn').addEventListener('click', () => {
    if (calibState.step === 1) calibState.normalStrokes = [];
    else if (calibState.step === 2) calibState.scribbleStrokes = [];
    updateCalibUI();
  });

  $('calibNextBtn').addEventListener('click', () => {
    if (calibState.step === 1) {
      calibState.step = 2;
      updateCalibUI();
    } else if (calibState.step === 2) {
      calibState.candidate = calibrateScribbleConfig(calibState.normalStrokes, calibState.scribbleStrokes, S.scribbleConfig);
      calibState.step = 3;
      updateCalibUI();
    }
  });

  $('calibSaveBtn').addEventListener('click', () => {
    if (calibState.candidate) saveScribbleConfig(calibState.candidate);
    closeCalibration();
  });

  $('calibResetBtn').addEventListener('click', () => {
    const def = saveScribbleConfig(SCRIBBLE_DEFAULTS);
    calibState.candidate = def;
    if (calibState.step === 3) updateCalibUI();
    else closeCalibration();
  });
}

// ---------- Molecule Rendering & Editor ----------
const molImageCache = new Map();

function drawMolecule(item) {
  const w = item.w != null ? item.w : (item.width || 160);
  const h = item.h != null ? item.h : (item.height || 120);
  if (!item.svg) return;
  let img = molImageCache.get(item.svg);
  if (!img) {
    img = new Image();
    img.onload = () => requestRender();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(item.svg);
    molImageCache.set(item.svg, img);
  }
  if (img.complete && img.naturalWidth > 0) {
    ctx.drawImage(img, item.x, item.y, w, h);
  } else {
    ctx.save();
    ctx.fillStyle = 'rgba(26, 27, 31, 0.72)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(item.x, item.y, w, h, 10);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

const MOL_BOND_LEN = 44;
const MOL_EL_COLORS = {
  C: '#f5f5f7',
  N: '#5ac8f5',
  O: '#ff453a',
  S: '#ffd60a',
  P: '#ff9f0a',
  F: '#32d74b',
  Cl: '#32d74b',
  Br: '#bf5af2'
};

const molState = {
  atoms: [],
  bonds: [],
  tool: 'atom',
  atomEl: 'C',
  bondOrder: 1,
  ringType: 'benzene',
  editingItemId: null,
  hoverAtomId: null,
  hoverBondIdx: -1,
  dragStartAtomId: null,
  dragFromNew: null,
  dragPt: null,
  nextId: 1
};

function molNewId() {
  return 'a' + (molState.nextId++);
}

function molCloneGraph(atoms, bonds) {
  return {
    atoms: atoms.map(a => ({ id: a.id, el: a.el, x: a.x, y: a.y })),
    bonds: bonds.map(b => ({ a: b.a, b: b.b, order: b.order }))
  };
}

function molToKet(mol) {
  const idxMap = new Map();
  const atoms = mol.atoms.map((a, i) => {
    idxMap.set(a.id, i);
    return { label: a.el, location: [Math.round(a.x * 100) / 100, Math.round(a.y * 100) / 100, 0] };
  });
  const bonds = [];
  for (const b of mol.bonds) {
    const ia = idxMap.get(b.a);
    const ib = idxMap.get(b.b);
    if (ia != null && ib != null) {
      bonds.push({ type: b.order || 1, atoms: [ia, ib] });
    }
  }
  return {
    root: { nodes: [{ $ref: 'mol0' }] },
    mol0: { type: 'molecule', atoms, bonds }
  };
}

function ketToMol(ket) {
  const parsed = typeof ket === 'string' ? JSON.parse(ket) : ket;
  const m = parsed && (parsed.mol0 || (parsed.root && parsed.root.nodes && parsed[parsed.root.nodes[0].$ref]));
  if (!m || !Array.isArray(m.atoms)) return { atoms: [], bonds: [] };
  const atoms = m.atoms.map((a, idx) => ({
    id: 'a' + (idx + 1),
    el: a.label || 'C',
    x: a.location ? Number(a.location[0]) : 300,
    y: a.location ? Number(a.location[1]) : 150
  }));
  const bonds = (m.bonds || []).map(b => ({
    a: atoms[b.atoms[0]] ? atoms[b.atoms[0]].id : null,
    b: atoms[b.atoms[1]] ? atoms[b.atoms[1]].id : null,
    order: b.type || 1
  })).filter(b => b.a && b.b);
  molState.nextId = atoms.length + 1;
  return { atoms, bonds };
}

function molToSmiles(mol) {
  if (!mol.atoms || mol.atoms.length === 0) return '';
  const atomMap = new Map(mol.atoms.map(a => [a.id, a]));
  const adj = new Map(mol.atoms.map(a => [a.id, []]));
  for (const b of mol.bonds) {
    if (!atomMap.has(b.a) || !atomMap.has(b.b) || b.a === b.b) continue;
    adj.get(b.a).push({ to: b.b, order: b.order || 1 });
    adj.get(b.b).push({ to: b.a, order: b.order || 1 });
  }

  const ORGANIC = new Set(['B', 'C', 'N', 'O', 'P', 'S', 'F', 'Cl', 'Br', 'I']);
  const bondSym = (o) => (o === 2 ? '=' : o === 3 ? '#' : '');
  const atomSym = (el) => (ORGANIC.has(el) ? el : '[' + el + ']');

  const visited = new Set();
  const dfsIndex = new Map();
  const parent = new Map();
  const treeChildren = new Map();
  const closures = new Map();
  let tick = 0;
  let ringNum = 1;

  function addClosure(id, token) {
    if (!closures.has(id)) closures.set(id, []);
    closures.get(id).push(token);
  }

  function dfs(u) {
    visited.add(u);
    dfsIndex.set(u, tick++);
    treeChildren.set(u, []);
    for (const edge of adj.get(u)) {
      const v = edge.to;
      if (!visited.has(v)) {
        parent.set(v, u);
        treeChildren.get(u).push({ to: v, order: edge.order });
        dfs(v);
      } else if (parent.get(u) !== v && dfsIndex.get(u) > dfsIndex.get(v)) {
        const r = ringNum++;
        const rStr = r >= 10 ? '%' + r : String(r);
        addClosure(v, rStr);
        addClosure(u, bondSym(edge.order) + rStr);
      }
    }
  }

  function emit(u) {
    const a = atomMap.get(u);
    let out = atomSym(a.el);
    const cls = closures.get(u);
    if (cls && cls.length) out += cls.join('');
    const children = treeChildren.get(u) || [];
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      const sub = bondSym(ch.order) + emit(ch.to);
      if (i < children.length - 1) out += '(' + sub + ')';
      else out += sub;
    }
    return out;
  }

  const parts = [];
  for (const a of mol.atoms) {
    if (!visited.has(a.id)) {
      dfs(a.id);
      parts.push(emit(a.id));
    }
  }
  return parts.join('.');
}

function molToSvg(mol) {
  if (!mol.atoms || mol.atoms.length === 0) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="100" viewBox="0 0 140 100"></svg>';
    return { svg, w: 140, h: 100 };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const a of mol.atoms) {
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
  }
  const pad = 28;
  const rawW = (maxX - minX) + pad * 2;
  const rawH = (maxY - minY) + pad * 2;
  const w = Math.max(120, Math.round(rawW));
  const h = Math.max(90, Math.round(rawH));
  const ox = (w - (maxX - minX)) / 2 - minX;
  const oy = (h - (maxY - minY)) / 2 - minY;

  const atomMap = new Map(mol.atoms.map(a => [a.id, a]));
  const deg = new Map(mol.atoms.map(a => [a.id, 0]));
  for (const b of mol.bonds) {
    if (deg.has(b.a)) deg.set(b.a, deg.get(b.a) + 1);
    if (deg.has(b.b)) deg.set(b.b, deg.get(b.b) + 1);
  }

  const lines = [];
  for (const b of mol.bonds) {
    const a1 = atomMap.get(b.a), a2 = atomMap.get(b.b);
    if (!a1 || !a2) continue;
    const x1 = a1.x + ox, y1 = a1.y + oy;
    const x2 = a2.x + ox, y2 = a2.y + oy;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const order = b.order || 1;
    if (order === 1) {
      lines.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#e5e7eb" stroke-width="2" stroke-linecap="round"/>`);
    } else if (order === 2) {
      const off = 2.6;
      lines.push(`<line x1="${(x1 + nx * off).toFixed(1)}" y1="${(y1 + ny * off).toFixed(1)}" x2="${(x2 + nx * off).toFixed(1)}" y2="${(y2 + ny * off).toFixed(1)}" stroke="#e5e7eb" stroke-width="1.8" stroke-linecap="round"/>`);
      lines.push(`<line x1="${(x1 - nx * off).toFixed(1)}" y1="${(y1 - ny * off).toFixed(1)}" x2="${(x2 - nx * off).toFixed(1)}" y2="${(y2 - ny * off).toFixed(1)}" stroke="#e5e7eb" stroke-width="1.8" stroke-linecap="round"/>`);
    } else {
      const off = 3.6;
      lines.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#e5e7eb" stroke-width="1.6" stroke-linecap="round"/>`);
      lines.push(`<line x1="${(x1 + nx * off).toFixed(1)}" y1="${(y1 + ny * off).toFixed(1)}" x2="${(x2 + nx * off).toFixed(1)}" y2="${(y2 + ny * off).toFixed(1)}" stroke="#e5e7eb" stroke-width="1.6" stroke-linecap="round"/>`);
      lines.push(`<line x1="${(x1 - nx * off).toFixed(1)}" y1="${(y1 - ny * off).toFixed(1)}" x2="${(x2 - nx * off).toFixed(1)}" y2="${(y2 - ny * off).toFixed(1)}" stroke="#e5e7eb" stroke-width="1.6" stroke-linecap="round"/>`);
    }
  }

  const labels = [];
  for (const a of mol.atoms) {
    const showC = a.el === 'C' && (deg.get(a.id) || 0) === 0;
    if (a.el === 'C' && !showC) continue;
    const x = a.x + ox, y = a.y + oy;
    const col = MOL_EL_COLORS[a.el] || '#f5f5f7';
    labels.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="#1a1b1f"/>`);
    labels.push(`<text x="${x.toFixed(1)}" y="${(y + 0.5).toFixed(1)}" fill="${col}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="13" font-weight="700" text-anchor="middle" dominant-baseline="central">${a.el}</text>`);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="12" fill="rgba(26,27,31,0.88)" stroke="rgba(255,255,255,0.14)"/>` +
    lines.join('') + labels.join('') + `</svg>`;
  return { svg, w, h };
}

function molLoadPreset(name) {
  molState.nextId = 1;
  const cx = 300, cy = 150, L = MOL_BOND_LEN;
  if (name === 'ethanol') {
    const a1 = { id: molNewId(), el: 'C', x: cx - L, y: cy + 10 };
    const a2 = { id: molNewId(), el: 'C', x: cx, y: cy - 16 };
    const a3 = { id: molNewId(), el: 'O', x: cx + L, y: cy + 10 };
    molState.atoms = [a1, a2, a3];
    molState.bonds = [{ a: a1.id, b: a2.id, order: 1 }, { a: a2.id, b: a3.id, order: 1 }];
  } else if (name === 'benzene') {
    const r = L;
    const atoms = [];
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 3;
      atoms.push({ id: molNewId(), el: 'C', x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) });
    }
    const bonds = [];
    for (let i = 0; i < 6; i++) {
      bonds.push({ a: atoms[i].id, b: atoms[(i + 1) % 6].id, order: i % 2 === 0 ? 2 : 1 });
    }
    molState.atoms = atoms;
    molState.bonds = bonds;
  } else if (name === 'aspirin') {
    const r = 42, bx = cx - 40, by = cy + 12;
    const ring = [];
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 3;
      ring.push({ id: molNewId(), el: 'C', x: bx + r * Math.cos(ang), y: by + r * Math.sin(ang) });
    }
    const cAcid = { id: molNewId(), el: 'C', x: ring[0].x, y: ring[0].y - r };
    const oAcid1 = { id: molNewId(), el: 'O', x: cAcid.x - r * 0.86, y: cAcid.y - r * 0.5 };
    const oAcid2 = { id: molNewId(), el: 'O', x: cAcid.x + r * 0.86, y: cAcid.y - r * 0.5 };
    const oEst = { id: molNewId(), el: 'O', x: ring[1].x + r * 0.86, y: ring[1].y - r * 0.5 };
    const cEst = { id: molNewId(), el: 'C', x: oEst.x + r * 0.86, y: oEst.y + r * 0.5 };
    const oEstCarb = { id: molNewId(), el: 'O', x: cEst.x, y: cEst.y - r };
    const cMe = { id: molNewId(), el: 'C', x: cEst.x + r * 0.86, y: cEst.y + r * 0.5 };
    molState.atoms = [...ring, cAcid, oAcid1, oAcid2, oEst, cEst, oEstCarb, cMe];
    molState.bonds = [
      { a: ring[0].id, b: ring[1].id, order: 2 },
      { a: ring[1].id, b: ring[2].id, order: 1 },
      { a: ring[2].id, b: ring[3].id, order: 2 },
      { a: ring[3].id, b: ring[4].id, order: 1 },
      { a: ring[4].id, b: ring[5].id, order: 2 },
      { a: ring[5].id, b: ring[0].id, order: 1 },
      { a: ring[0].id, b: cAcid.id, order: 1 },
      { a: cAcid.id, b: oAcid1.id, order: 2 },
      { a: cAcid.id, b: oAcid2.id, order: 1 },
      { a: ring[1].id, b: oEst.id, order: 1 },
      { a: oEst.id, b: cEst.id, order: 1 },
      { a: cEst.id, b: oEstCarb.id, order: 2 },
      { a: cEst.id, b: cMe.id, order: 1 }
    ];
  } else if (name === 'caffeine') {
    const r = 40;
    const x0 = cx - 34, y0 = cy + 6;
    const n1 = { id: molNewId(), el: 'N', x: x0 - r * 0.86, y: y0 - r * 0.5 };
    const c2 = { id: molNewId(), el: 'C', x: x0 - r * 0.86, y: y0 + r * 0.5 };
    const n3 = { id: molNewId(), el: 'N', x: x0, y: y0 + r };
    const c4 = { id: molNewId(), el: 'C', x: x0 + r * 0.86, y: y0 + r * 0.5 };
    const c5 = { id: molNewId(), el: 'C', x: x0 + r * 0.86, y: y0 - r * 0.5 };
    const c6 = { id: molNewId(), el: 'C', x: x0, y: y0 - r };
    const n7 = { id: molNewId(), el: 'N', x: c5.x + r * 0.95, y: c5.y - r * 0.3 };
    const c8 = { id: molNewId(), el: 'C', x: c5.x + r * 1.54, y: y0 };
    const n9 = { id: molNewId(), el: 'N', x: c4.x + r * 0.95, y: c4.y + r * 0.3 };
    const me1 = { id: molNewId(), el: 'C', x: n1.x - r * 0.86, y: n1.y - r * 0.5 };
    const o2 = { id: molNewId(), el: 'O', x: c2.x - r * 0.86, y: c2.y + r * 0.5 };
    const me3 = { id: molNewId(), el: 'C', x: n3.x, y: n3.y + r };
    const o6 = { id: molNewId(), el: 'O', x: c6.x, y: c6.y - r };
    const me7 = { id: molNewId(), el: 'C', x: n7.x + r * 0.45, y: n7.y - r * 0.9 };
    molState.atoms = [n1, c2, n3, c4, c5, c6, n7, c8, n9, me1, o2, me3, o6, me7];
    molState.bonds = [
      { a: n1.id, b: c2.id, order: 1 },
      { a: c2.id, b: n3.id, order: 1 },
      { a: n3.id, b: c4.id, order: 1 },
      { a: c4.id, b: c5.id, order: 2 },
      { a: c5.id, b: c6.id, order: 1 },
      { a: c6.id, b: n1.id, order: 1 },
      { a: c5.id, b: n7.id, order: 1 },
      { a: n7.id, b: c8.id, order: 1 },
      { a: c8.id, b: n9.id, order: 2 },
      { a: n9.id, b: c4.id, order: 1 },
      { a: n1.id, b: me1.id, order: 1 },
      { a: c2.id, b: o2.id, order: 2 },
      { a: n3.id, b: me3.id, order: 1 },
      { a: c6.id, b: o6.id, order: 2 },
      { a: n7.id, b: me7.id, order: 1 }
    ];
  }
  renderMolCanvas();
}

function molHitAtom(x, y, radius = 14) {
  let best = null, bestD = radius;
  for (const a of molState.atoms) {
    const d = Math.hypot(a.x - x, a.y - y);
    if (d <= bestD) { bestD = d; best = a; }
  }
  return best;
}

function molDistToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function molHitBond(x, y, tol = 9) {
  const atomMap = new Map(molState.atoms.map(a => [a.id, a]));
  let bestIdx = -1, bestD = tol;
  molState.bonds.forEach((b, idx) => {
    const a1 = atomMap.get(b.a), a2 = atomMap.get(b.b);
    if (!a1 || !a2) return;
    const d = molDistToSegment(x, y, a1.x, a1.y, a2.x, a2.y);
    if (d <= bestD) { bestD = d; bestIdx = idx; }
  });
  return bestIdx;
}

function molAddBond(aId, bId, order) {
  if (aId === bId) return;
  const existing = molState.bonds.find(b => (b.a === aId && b.b === bId) || (b.a === bId && b.b === aId));
  if (existing) {
    existing.order = order;
  } else {
    molState.bonds.push({ a: aId, b: bId, order });
  }
}

function molPlaceRing(cx, cy, ringType, anchorAtom) {
  const sides = ringType === 'cyclopentane' ? 5 : 6;
  const aromatic = ringType === 'benzene';
  const r = MOL_BOND_LEN;
  let centerX = cx, centerY = cy;
  let startAngle = -Math.PI / 2;
  if (anchorAtom) {
    centerX = anchorAtom.x + r;
    centerY = anchorAtom.y;
    startAngle = Math.PI;
  }
  const ringAtoms = [];
  for (let i = 0; i < sides; i++) {
    if (i === 0 && anchorAtom) {
      ringAtoms.push(anchorAtom);
      continue;
    }
    const ang = startAngle + (i * 2 * Math.PI) / sides;
    const px = centerX + r * Math.cos(ang);
    const py = centerY + r * Math.sin(ang);
    const near = molHitAtom(px, py, 14);
    if (near) {
      ringAtoms.push(near);
    } else {
      const na = { id: molNewId(), el: 'C', x: px, y: py };
      molState.atoms.push(na);
      ringAtoms.push(na);
    }
  }
  for (let i = 0; i < sides; i++) {
    const a = ringAtoms[i];
    const b = ringAtoms[(i + 1) % sides];
    const order = aromatic ? (i % 2 === 0 ? 2 : 1) : 1;
    molAddBond(a.id, b.id, order);
  }
}

function renderMolCanvas() {
  const cv = $('molCanvas');
  if (!cv) return;
  const c = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 600;
  const h = cv.clientHeight || 300;
  if (cv.width !== w * dpr || cv.height !== h * dpr) {
    cv.width = w * dpr;
    cv.height = h * dpr;
  }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);

  // Subtle grid
  c.fillStyle = 'rgba(255, 255, 255, 0.08)';
  for (let gy = 16; gy < h; gy += 24) {
    for (let gx = 16; gx < w; gx += 24) {
      c.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  const atomMap = new Map(molState.atoms.map(a => [a.id, a]));
  const deg = new Map(molState.atoms.map(a => [a.id, 0]));
  for (const b of molState.bonds) {
    if (deg.has(b.a)) deg.set(b.a, deg.get(b.a) + 1);
    if (deg.has(b.b)) deg.set(b.b, deg.get(b.b) + 1);
  }

  // Bonds
  molState.bonds.forEach((b, idx) => {
    const a1 = atomMap.get(b.a), a2 = atomMap.get(b.b);
    if (!a1 || !a2) return;
    const isHover = idx === molState.hoverBondIdx;
    const strokeCol = isHover ? '#5ac8f5' : '#e5e7eb';
    const dx = a2.x - a1.x, dy = a2.y - a1.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const order = b.order || 1;
    c.strokeStyle = strokeCol;
    c.lineCap = 'round';
    const drawSeg = (ox, oy, lw) => {
      c.lineWidth = lw;
      c.beginPath();
      c.moveTo(a1.x + ox, a1.y + oy);
      c.lineTo(a2.x + ox, a2.y + oy);
      c.stroke();
    };
    if (order === 1) drawSeg(0, 0, isHover ? 3 : 2);
    else if (order === 2) {
      drawSeg(nx * 2.8, ny * 2.8, isHover ? 2.6 : 1.8);
      drawSeg(-nx * 2.8, -ny * 2.8, isHover ? 2.6 : 1.8);
    } else {
      drawSeg(0, 0, isHover ? 2.4 : 1.7);
      drawSeg(nx * 3.8, ny * 3.8, isHover ? 2.4 : 1.7);
      drawSeg(-nx * 3.8, -ny * 3.8, isHover ? 2.4 : 1.7);
    }
  });

  // Live drag bond preview
  if (molState.dragPt && (molState.dragStartAtomId || molState.dragFromNew)) {
    const p1 = molState.dragStartAtomId ? atomMap.get(molState.dragStartAtomId) : molState.dragFromNew;
    if (p1) {
      c.save();
      c.strokeStyle = 'rgba(90, 200, 245, 0.8)';
      c.lineWidth = 2;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(p1.x, p1.y);
      c.lineTo(molState.dragPt.x, molState.dragPt.y);
      c.stroke();
      c.restore();
    }
  }

  // Atoms
  for (const a of molState.atoms) {
    const isHover = a.id === molState.hoverAtomId;
    if (isHover) {
      c.fillStyle = 'rgba(90, 200, 245, 0.24)';
      c.beginPath();
      c.arc(a.x, a.y, 13, 0, Math.PI * 2);
      c.fill();
    }
    const showC = a.el === 'C' && (deg.get(a.id) || 0) === 0;
    if (a.el !== 'C' || showC) {
      c.fillStyle = '#1a1a1c';
      c.beginPath();
      c.arc(a.x, a.y, 10, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = MOL_EL_COLORS[a.el] || '#f5f5f7';
      c.font = 'bold 13px -apple-system, BlinkMacSystemFont, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(a.el, a.x, a.y + 0.5);
    } else if (isHover) {
      c.fillStyle = '#5ac8f5';
      c.beginPath();
      c.arc(a.x, a.y, 4, 0, Math.PI * 2);
      c.fill();
    }
  }

  const smiles = molToSmiles(molState);
  const readout = $('molSmilesReadout');
  if (readout) readout.textContent = 'SMILES: ' + (smiles || '—');
  const badge = $('molCountBadge');
  if (badge) {
    const na = molState.atoms.length, nb = molState.bonds.length;
    badge.textContent = `${na} ${na === 1 ? 'atom' : 'atoms'} · ${nb} ${nb === 1 ? 'bond' : 'bonds'}`;
  }
  const saveBtn = $('molSaveBtn');
  if (saveBtn) saveBtn.disabled = molState.atoms.length === 0;
}

function openMoleculeModal(existingItem) {
  togglePenPopover(false);
  toggleBrushPopover(false);
  toggleColorPopover(false);
  toggleShapeLibrary(false);
  molState.hoverAtomId = null;
  molState.hoverBondIdx = -1;
  molState.dragStartAtomId = null;
  molState.dragFromNew = null;
  molState.dragPt = null;
  if (existingItem && existingItem.ket) {
    molState.editingItemId = existingItem.id;
    const loaded = ketToMol(existingItem.ket);
    molState.atoms = loaded.atoms;
    molState.bonds = loaded.bonds;
  } else {
    molState.editingItemId = null;
    molState.atoms = [];
    molState.bonds = [];
    molState.nextId = 1;
  }
  const modal = $('moleculeModal');
  if (modal) modal.classList.remove('hidden');
  renderMolCanvas();
}

function closeMoleculeModal() {
  const modal = $('moleculeModal');
  if (modal) modal.classList.add('hidden');
  molState.dragStartAtomId = null;
  molState.dragFromNew = null;
  molState.dragPt = null;
}

function initMoleculeModal() {
  const modal = $('moleculeModal');
  if (!modal) return;
  $('molCloseBtn').addEventListener('click', closeMoleculeModal);
  $('molCancelBtn').addEventListener('click', closeMoleculeModal);
  modal.addEventListener('pointerdown', (e) => {
    if (e.target === modal) closeMoleculeModal();
  });

  modal.querySelectorAll('[data-mol-tool]').forEach(btn => {
    btn.addEventListener('click', () => {
      modal.querySelectorAll('[data-mol-tool]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      molState.tool = btn.dataset.molTool;
      if (molState.tool === 'atom') molState.atomEl = btn.dataset.molVal || 'C';
      else if (molState.tool === 'bond') molState.bondOrder = Number(btn.dataset.molVal || 1);
      else if (molState.tool === 'ring') molState.ringType = btn.dataset.molVal || 'benzene';
    });
  });

  modal.querySelectorAll('[data-mol-preset]').forEach(btn => {
    btn.addEventListener('click', () => molLoadPreset(btn.dataset.molPreset));
  });

  $('molClearBtn').addEventListener('click', () => {
    molState.atoms = [];
    molState.bonds = [];
    molState.nextId = 1;
    renderMolCanvas();
  });

  $('molSaveBtn').addEventListener('click', () => {
    const b = board();
    if (!b || molState.atoms.length === 0) return;
    const ket = molToKet(molState);
    const smiles = molToSmiles(molState);
    const { svg, w, h } = molToSvg(molState);
    pushHistory();
    if (molState.editingItemId) {
      const target = b.items.find(i => i.id === molState.editingItemId);
      if (target) {
        target.ket = ket;
        target.smiles = smiles;
        target.svg = svg;
        target.w = w;
        target.h = h;
        setSelection([target.id]);
      }
    } else {
      const c = viewportCenterWorld();
      const item = {
        id: uid(),
        type: 'molecule',
        x: c.x - w / 2,
        y: c.y - h / 2,
        w,
        h,
        ket,
        smiles,
        svg
      };
      b.items.push(item);
      setSelection([item.id]);
    }
    touch(b);
    renderSidebar();
    requestRender();
    closeMoleculeModal();
  });

  const cv = $('molCanvas');
  const getPt = (e) => {
    const r = cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  cv.addEventListener('pointerdown', (e) => {
    const pt = getPt(e);
    const hitA = molHitAtom(pt.x, pt.y);
    const hitB = hitA ? -1 : molHitBond(pt.x, pt.y);

    if (molState.tool === 'eraser') {
      if (hitA) {
        molState.atoms = molState.atoms.filter(a => a.id !== hitA.id);
        molState.bonds = molState.bonds.filter(b => b.a !== hitA.id && b.b !== hitA.id);
        renderMolCanvas();
      } else if (hitB !== -1) {
        molState.bonds.splice(hitB, 1);
        renderMolCanvas();
      }
      return;
    }

    if (molState.tool === 'ring') {
      molPlaceRing(pt.x, pt.y, molState.ringType, hitA || null);
      renderMolCanvas();
      return;
    }

    if (molState.tool === 'bond' && hitB !== -1) {
      molState.bonds[hitB].order = molState.bondOrder;
      renderMolCanvas();
      return;
    }

    if (hitA) {
      if (molState.tool === 'atom') {
        molState.dragStartAtomId = hitA.id;
        molState.dragPt = pt;
      } else if (molState.tool === 'bond') {
        molState.dragStartAtomId = hitA.id;
        molState.dragPt = pt;
      }
    } else {
      const el = molState.tool === 'atom' ? molState.atomEl : 'C';
      const na = { id: molNewId(), el, x: pt.x, y: pt.y };
      molState.atoms.push(na);
      molState.dragStartAtomId = na.id;
      molState.dragPt = pt;
    }
    cv.setPointerCapture(e.pointerId);
    renderMolCanvas();
  });

  cv.addEventListener('pointermove', (e) => {
    const pt = getPt(e);
    const hitA = molHitAtom(pt.x, pt.y);
    molState.hoverAtomId = hitA ? hitA.id : null;
    molState.hoverBondIdx = hitA ? -1 : molHitBond(pt.x, pt.y);
    if (molState.dragStartAtomId) {
      molState.dragPt = pt;
    }
    renderMolCanvas();
  });

  const finishMolDrag = (e) => {
    if (!molState.dragStartAtomId) return;
    const pt = getPt(e);
    const startAtom = molState.atoms.find(a => a.id === molState.dragStartAtomId);
    const dist = startAtom ? Math.hypot(pt.x - startAtom.x, pt.y - startAtom.y) : 0;
    if (startAtom && dist < 12) {
      if (molState.tool === 'atom' && startAtom.el !== molState.atomEl) {
        startAtom.el = molState.atomEl;
      }
    } else if (startAtom) {
      const target = molHitAtom(pt.x, pt.y, 16);
      const order = molState.tool === 'bond' ? molState.bondOrder : 1;
      if (target && target.id !== startAtom.id) {
        molAddBond(startAtom.id, target.id, order);
      } else {
        const el = molState.tool === 'atom' ? molState.atomEl : 'C';
        const na = { id: molNewId(), el, x: pt.x, y: pt.y };
        molState.atoms.push(na);
        molAddBond(startAtom.id, na.id, order);
      }
    }
    molState.dragStartAtomId = null;
    molState.dragPt = null;
    renderMolCanvas();
  };
  cv.addEventListener('pointerup', finishMolDrag);
  cv.addEventListener('pointercancel', finishMolDrag);
}

// ---------- Structured Export (JSON, Markdown, PNG) ----------
function buildStructuredExport(b) {
  const items = [];
  const molecules = [];
  const unreadable = [];
  const connections = Array.isArray(b.connections) ? JSON.parse(JSON.stringify(b.connections)) : [];
  const groups = Array.isArray(b.groups) ? JSON.parse(JSON.stringify(b.groups)) : [];

  for (const it of (b.items || [])) {
    if (it.type === 'molecule') {
      molecules.push({
        id: it.id,
        x: Math.round(it.x || 0),
        y: Math.round(it.y || 0),
        w: Math.round(it.w != null ? it.w : (it.width || 0)),
        h: Math.round(it.h != null ? it.h : (it.height || 0)),
        smiles: it.smiles || '',
        ket: it.ket || null
      });
    } else if (it.type === 'stroke') {
      const bb = itemBounds(it);
      unreadable.push({
        id: it.id,
        type: 'stroke',
        reason: 'freehand-stroke',
        brush: it.brush || 'basic',
        color: it.color || '#5ac8f5',
        pointCount: (it.points || []).length,
        bounds: { x: Math.round(bb.x), y: Math.round(bb.y), w: Math.round(bb.w), h: Math.round(bb.h) }
      });
    } else {
      const entry = {
        id: it.id,
        type: it.type,
        x: Math.round(it.x || 0),
        y: Math.round(it.y || 0),
        width: Math.round(it.width != null ? it.width : (it.w || 0)),
        height: Math.round(it.height != null ? it.height : (it.h || 0))
      };
      if (it.text != null) entry.text = it.text;
      if (it.color != null) entry.color = it.color;
      if (it.shapeName != null) entry.shapeName = it.shapeName;
      if (it.shapeId != null) entry.shapeId = it.shapeId;
      items.push(entry);
    }
  }

  return {
    version: 1,
    boardId: b.id,
    title: b.title || 'Untitled Board',
    exportedAt: new Date().toISOString(),
    items,
    connections,
    groups,
    molecules,
    unreadable
  };
}

function renderExportMarkdown(data) {
  const lines = [];
  lines.push(`# ${data.title || 'Untitled Board'}`);
  lines.push('');
  lines.push(`- **Board ID:** \`${data.boardId}\``);
  lines.push(`- **Exported At:** ${data.exportedAt}`);
  lines.push('');

  lines.push(`## Items (${data.items.length})`);
  if (data.items.length === 0) {
    lines.push('_No text, sticky, or shape items._');
  } else {
    for (const it of data.items) {
      if (it.type === 'sticky') {
        lines.push(`- **[Sticky]** (${it.x}, ${it.y}) — ${it.text ? it.text.replace(/\n/g, ' ') : '_empty_'}`);
      } else if (it.type === 'text') {
        lines.push(`- **[Text]** (${it.x}, ${it.y}) — ${it.text ? it.text.replace(/\n/g, ' ') : '_empty_'}`);
      } else if (it.type === 'shape') {
        lines.push(`- **[Shape: ${it.shapeName || it.shapeId || 'Shape'}]** (${it.x}, ${it.y}, ${it.width}x${it.height})`);
      } else {
        lines.push(`- **[${it.type}]** (${it.x}, ${it.y})`);
      }
    }
  }
  lines.push('');

  lines.push(`## Molecules (${data.molecules.length})`);
  if (data.molecules.length === 0) {
    lines.push('_No molecules._');
  } else {
    for (const m of data.molecules) {
      lines.push(`- \`${m.smiles || '—'}\` at (${m.x}, ${m.y}, ${m.w}x${m.h})`);
    }
  }
  lines.push('');

  if (data.connections.length > 0) {
    lines.push(`## Connections (${data.connections.length})`);
    for (const c of data.connections) {
      lines.push(`- ${JSON.stringify(c)}`);
    }
    lines.push('');
  }

  if (data.groups.length > 0) {
    lines.push(`## Groups (${data.groups.length})`);
    for (const g of data.groups) {
      lines.push(`- ${JSON.stringify(g)}`);
    }
    lines.push('');
  }

  lines.push(`## Unreadable / Freehand Strokes (${data.unreadable.length})`);
  if (data.unreadable.length === 0) {
    lines.push('_None._');
  } else {
    lines.push(`- ${data.unreadable.length} freehand stroke(s) not representable as structured text.`);
  }
  lines.push('');
  return lines.join('\n');
}

function saveExportFile(filename, content, isBase64) {
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.saveFile) {
    window.webkit.messageHandlers.saveFile.postMessage({
      filename,
      content,
      isBase64: !!isBase64
    });
    return;
  }
  const a = document.createElement('a');
  if (isBase64) {
    a.href = content.startsWith('data:') ? content : 'data:application/octet-stream;base64,' + content;
  } else {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    a.href = URL.createObjectURL(blob);
  }
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function sanitizeExportName(title) {
  return String(title || 'Powerform Board').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-|-$/g, '') || 'Powerform-Board';
}

function exportBoardJson() {
  const b = board();
  if (!b) return;
  const data = buildStructuredExport(b);
  saveExportFile(sanitizeExportName(b.title) + '.json', JSON.stringify(data, null, 2), false);
}

function exportBoardMarkdown() {
  const b = board();
  if (!b) return;
  const md = renderExportMarkdown(buildStructuredExport(b));
  saveExportFile(sanitizeExportName(b.title) + '.md', md, false);
}

function exportBoardSvg() {
  const b = board();
  if (!b || !window.PowerformStudio) return;
  const svg = window.PowerformStudio.exportBoardToSvg(b, isLight(), (it) => findShapeByTitle(it.shapeName || it.name));
  saveExportFile(sanitizeExportName(b.title) + '.svg', svg, false);
}

function exportBoardPng() {
  const b = board();
  if (!b || !canvas) return;
  const dataUrl = canvas.toDataURL('image/png');
  saveExportFile(sanitizeExportName(b.title) + '.png', dataUrl, true);
}

function initExportMenu() {
  const btn = $('btnExportMenu');
  const drop = $('exportDropdown');
  if (!btn || !drop) return;
  const closeDrop = () => {
    drop.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = drop.classList.toggle('hidden');
    btn.setAttribute('aria-expanded', String(!open));
  });
  $('btnExportJson').addEventListener('click', () => { closeDrop(); exportBoardJson(); });
  $('btnExportMarkdown').addEventListener('click', () => { closeDrop(); exportBoardMarkdown(); });
  if ($('btnExportSvg')) $('btnExportSvg').addEventListener('click', () => { closeDrop(); exportBoardSvg(); });
  $('btnExportPng').addEventListener('click', () => { closeDrop(); exportBoardPng(); });
  document.addEventListener('pointerdown', (e) => {
    if (!drop.classList.contains('hidden') && !e.target.closest('.export-menu-wrap')) {
      closeDrop();
    }
  });
}

document.addEventListener('DOMContentLoaded', init);

})();
