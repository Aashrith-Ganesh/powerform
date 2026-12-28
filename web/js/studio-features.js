(function (root) {
  'use strict';

  /* ========================================================================
   * Powerform Studio Features
   * One signature feature distilled from each open-source drawing app:
   *   1. Krita      — Live Stroke Stabilizer (EMA + Chaikin smoothing)
   *   2. MyPaint    — Zen / Distraction-Free Focus Mode helpers
   *   3. Drawpile   — Live In-Progress Stroke Streaming helpers
   *   4. PixiEditor — Eyedropper / Color Sampler helpers
   *   5. Rnote      — Hold-to-Snap Shape Recognition (Line, Rect, Circle)
   *   6. Lorien     — Viewport Culling & Zoom LOD decimation
   *   7. Xournal++  — Paper Background Styles (Dots, Grid, Ruled, Isometric, None)
   *   8. Saber      — Multi-touch Undo/Redo & Smart Dark/Light Ink Inversion
   *   9. Graphite   — Smart Alignment & Snap Guides
   *  10. Inkscape   — Clean Vector SVG Exporter
   *  11. Pencil2D   — Presentation Frames / Slide Navigation
   * ======================================================================== */

  // 1. Krita: Live Stroke Stabilizer
  function stabilizePoint(prevPt, rawPt, level) {
    const lvl = Math.max(0, Math.min(10, Number(level) || 0));
    const pProp = typeof rawPt.p === 'number' ? { p: rawPt.p } : null;
    if (!prevPt || lvl <= 0) return Object.assign({ x: rawPt.x, y: rawPt.y }, pProp);
    // Exponential moving average: higher level = smoother lag
    const alpha = Math.max(0.14, 1 - lvl * 0.082);
    return Object.assign({
      x: prevPt.x + (rawPt.x - prevPt.x) * alpha,
      y: prevPt.y + (rawPt.y - prevPt.y) * alpha
    }, pProp);
  }

  function smoothStrokePoints(points, level) {
    const lvl = Math.max(0, Math.min(10, Number(level) || 0));
    if (!Array.isArray(points) || points.length < 3 || lvl < 2) return points;
    const passes = lvl >= 7 ? 2 : 1;
    let pts = points.map(p => (typeof p.p === 'number' ? { x: p.x, y: p.y, p: p.p } : { x: p.x, y: p.y }));
    const interpPt = (a, b, wa, wb) => {
      const pt = { x: wa * a.x + wb * b.x, y: wa * a.y + wb * b.y };
      if (typeof a.p === 'number' && typeof b.p === 'number') {
        pt.p = wa * a.p + wb * b.p;
      }
      return pt;
    };
    for (let pass = 0; pass < passes; pass++) {
      if (pts.length < 3) break;
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (i > 0) {
          next.push(interpPt(a, b, 0.75, 0.25));
        }
        if (i < pts.length - 2) {
          next.push(interpPt(a, b, 0.25, 0.75));
        }
      }
      next.push(pts[pts.length - 1]);
      pts = next;
    }
    return pts;
  }

  // 5. Rnote: Hold-to-Snap Shape Recognition
  function pointToLineDist(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function recognizeDrawnShape(points) {
    if (!Array.isArray(points) || points.length < 6) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let pathLen = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (i > 0) pathLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    }
    const w = maxX - minX;
    const h = maxY - minY;
    const diag = Math.hypot(w, h);
    if (diag < 28 || pathLen < 28) return null;

    const first = points[0];
    const last = points[points.length - 1];
    const chord = Math.hypot(last.x - first.x, last.y - first.y);

    // Check straight line: chord is most of pathLen and max deviation is small
    if (chord > 28 && pathLen / chord < 1.12) {
      let maxDev = 0;
      for (let i = 1; i < points.length - 1; i++) {
        const d = pointToLineDist(points[i], first, last);
        if (d > maxDev) maxDev = d;
      }
      if (maxDev / chord < 0.085) {
        return { kind: 'line', x1: first.x, y1: first.y, x2: last.x, y2: last.y };
      }
    }

    // Closed shape check: endpoints relatively close compared to perimeter/diag,
    // and large enough not to hijack small/medium handwritten digits/letters ("0", "O", "o")
    if (chord < diag * 0.42 && Math.min(w, h) >= 64 && Math.max(w, h) >= 88) {
      const cx = minX + w / 2;
      const cy = minY + h / 2;
      const rx = w / 2;
      const ry = h / 2;

      // Measure ellipse fit error
      let ellipseErrSum = 0;
      // Measure rectangle fit error (distance to nearest bbox edge)
      let rectErrSum = 0;

      for (const p of points) {
        const nx = (p.x - cx) / rx;
        const ny = (p.y - cy) / ry;
        const r = Math.hypot(nx, ny);
        ellipseErrSum += Math.abs(r - 1);

        const dxEdge = Math.min(Math.abs(p.x - minX), Math.abs(maxX - p.x)) / Math.max(1, rx);
        const dyEdge = Math.min(Math.abs(p.y - minY), Math.abs(maxY - p.y)) / Math.max(1, ry);
        rectErrSum += Math.min(dxEdge, dyEdge);
      }

      const meanEllipseErr = ellipseErrSum / points.length;
      const meanRectErr = rectErrSum / points.length;

      if (meanEllipseErr < 0.18 && meanEllipseErr <= meanRectErr * 1.1) {
        const aspect = Math.max(w, h) / Math.min(w, h);
        if (aspect < 1.18) {
          const size = (w + h) / 2;
          return {
            kind: 'circle',
            x: cx - size / 2,
            y: cy - size / 2,
            width: size,
            height: size
          };
        }
        return { kind: 'ellipse', x: minX, y: minY, width: w, height: h };
      }

      if (meanRectErr < 0.16) {
        return { kind: 'rect', x: minX, y: minY, width: w, height: h };
      }
    }

    return null;
  }

  // 6. Lorien: Viewport Culling & Zoom LOD
  function isRectInViewport(bb, panX, panY, zoom, viewW, viewH, margin) {
    if (!bb) return true;
    const m = margin == null ? 64 : margin;
    const sx = bb.x * zoom + panX;
    const sy = bb.y * zoom + panY;
    const sw = (bb.w != null ? bb.w : bb.width || 0) * zoom;
    const sh = (bb.h != null ? bb.h : bb.height || 0) * zoom;
    return !(sx + sw < -m || sy + sh < -m || sx > viewW + m || sy > viewH + m);
  }

  function decimatePointsForZoom(points, zoom) {
    if (!Array.isArray(points) || points.length <= 16 || zoom >= 0.55) return points;
    const step = zoom < 0.28 ? 4 : 2;
    const out = [points[0]];
    for (let i = step; i < points.length - 1; i += step) {
      out.push(points[i]);
    }
    out.push(points[points.length - 1]);
    return out;
  }

  // 7. Xournal++: Paper Background Styles
  const PAPER_STYLES = ['dots', 'grid', 'ruled', 'isometric', 'none'];

  function drawPaperBackground(ctx, style, w, h, panX, panY, zoom, isLight, gridSize) {
    const mode = PAPER_STYLES.includes(style) ? style : 'dots';
    if (mode === 'none') return;
    const base = gridSize || 24;
    const step = base * zoom;
    if (step < 5) return;

    const ink = isLight ? 'rgba(0,0,0,0.13)' : 'rgba(255,255,255,0.13)';
    const subInk = isLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.06)';
    const startX = ((panX % step) + step) % step - step;
    const startY = ((panY % step) + step) % step - step;

    ctx.save();
    if (mode === 'dots') {
      const r = Math.min(1.6, Math.max(0.8, 1.1 * Math.min(zoom, 1.4)));
      ctx.fillStyle = ink;
      for (let y = startY; y < h + step; y += step) {
        for (let x = startX; x < w + step; x += step) {
          ctx.fillRect(x - r, y - r, r * 2, r * 2);
        }
      }
    } else if (mode === 'grid') {
      ctx.strokeStyle = subInk;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = startX; x < w + step; x += step) {
        const px = Math.round(x) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
      }
      for (let y = startY; y < h + step; y += step) {
        const py = Math.round(y) + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(w, py);
      }
      ctx.stroke();
    } else if (mode === 'ruled') {
      const lineStep = step * 1.4;
      const sy0 = ((panY % lineStep) + lineStep) % lineStep - lineStep;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = sy0; y < h + lineStep; y += lineStep) {
        const py = Math.round(y) + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(w, py);
      }
      ctx.stroke();
    } else if (mode === 'isometric') {
      const isoStep = step * 1.5;
      const dx = isoStep;
      const dy = isoStep * Math.tan(Math.PI / 6); // 30 deg
      const r = Math.min(1.5, Math.max(0.8, 1.05 * Math.min(zoom, 1.4)));
      ctx.fillStyle = ink;
      const ox = ((panX % dx) + dx) % dx - dx;
      const oy = ((panY % (dy * 2)) + dy * 2) % (dy * 2) - dy * 2;
      let row = 0;
      for (let y = oy; y < h + dy * 2; y += dy) {
        const shift = (row % 2 === 1) ? dx * 0.5 : 0;
        for (let x = ox - dx; x < w + dx; x += dx) {
          ctx.fillRect(x + shift - r, y - r, r * 2, r * 2);
        }
        row++;
      }
    }
    ctx.restore();
  }

  // 8. Saber: Smart Dark/Light Ink Inversion
  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '').trim();
    if (clean.length === 3) {
      return {
        r: parseInt(clean[0] + clean[0], 16),
        g: parseInt(clean[1] + clean[1], 16),
        b: parseInt(clean[2] + clean[2], 16)
      };
    }
    if (clean.length === 6) {
      return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16)
      };
    }
    return null;
  }

  function rgbToHex(r, g, b) {
    const c = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
  }

  function invertInkForTheme(hex, toLight) {
    const rgb = hexToRgb(hex);
    if (!rgb) return hex;
    const lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
    // Only invert near-white on light background or near-black on dark background
    if (toLight && lum > 0.82) return '#1c1c1e';
    if (!toLight && lum < 0.22) return '#f5f5f7';
    return hex;
  }

  // 9. Graphite: Smart Alignment & Snap Guides
  function computeSnapGuides(movingRect, otherRects, threshold) {
    const th = threshold == null ? 6 : threshold;
    if (!movingRect || !Array.isArray(otherRects) || otherRects.length === 0) {
      return { dx: 0, dy: 0, guides: [] };
    }
    const mLeft = movingRect.x;
    const mCx = movingRect.x + movingRect.w / 2;
    const mRight = movingRect.x + movingRect.w;
    const mTop = movingRect.y;
    const mCy = movingRect.y + movingRect.h / 2;
    const mBottom = movingRect.y + movingRect.h;

    let bestDx = null;
    let bestDy = null;
    let bestXDist = th + 1;
    let bestYDist = th + 1;
    let bestXTarget = null;
    let bestYTarget = null;

    for (const r of otherRects) {
      const oLeft = r.x;
      const oCx = r.x + r.w / 2;
      const oRight = r.x + r.w;
      const oTop = r.y;
      const oCy = r.y + r.h / 2;
      const oBottom = r.y + r.h;

      const xCandidates = [
        [mLeft, oLeft], [mLeft, oRight], [mCx, oCx], [mRight, oLeft], [mRight, oRight]
      ];
      for (const [mVal, oVal] of xCandidates) {
        const d = Math.abs(oVal - mVal);
        if (d <= th && d < bestXDist) {
          bestXDist = d;
          bestDx = oVal - mVal;
          bestXTarget = { pos: oVal, minY: Math.min(mTop, oTop), maxY: Math.max(mBottom, oBottom) };
        }
      }

      const yCandidates = [
        [mTop, oTop], [mTop, oBottom], [mCy, oCy], [mBottom, oTop], [mBottom, oBottom]
      ];
      for (const [mVal, oVal] of yCandidates) {
        const d = Math.abs(oVal - mVal);
        if (d <= th && d < bestYDist) {
          bestYDist = d;
          bestDy = oVal - mVal;
          bestYTarget = { pos: oVal, minX: Math.min(mLeft, oLeft), maxX: Math.max(mRight, oRight) };
        }
      }
    }

    const guides = [];
    if (bestXTarget) {
      guides.push({ axis: 'x', pos: bestXTarget.pos, start: bestXTarget.minY - 16, end: bestXTarget.maxY + 16 });
    }
    if (bestYTarget) {
      guides.push({ axis: 'y', pos: bestYTarget.pos, start: bestYTarget.minX - 16, end: bestYTarget.maxX + 16 });
    }
    return { dx: bestDx || 0, dy: bestDy || 0, guides };
  }

  function drawSnapGuides(ctx, guides, worldToScreen) {
    if (!Array.isArray(guides) || guides.length === 0) return;
    ctx.save();
    ctx.strokeStyle = '#ff375f';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    for (const g of guides) {
      ctx.beginPath();
      if (g.axis === 'x') {
        const p1 = worldToScreen(g.pos, g.start);
        const p2 = worldToScreen(g.pos, g.end);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      } else {
        const p1 = worldToScreen(g.start, g.pos);
        const p2 = worldToScreen(g.end, g.pos);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 10. Inkscape: Clean Vector SVG Export
  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function parseViewBoxStr(vbStr) {
    const parts = String(vbStr || '0 0 100 100').trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite)) return parts;
    return [0, 0, 100, 100];
  }

  function exportBoardToSvg(board, isLight, shapeLookup) {
    const items = (board && Array.isArray(board.items)) ? board.items : [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const it of items) {
      if (it.type === 'stroke' && Array.isArray(it.points)) {
        const pad = (it.width || 4) / 2 + 4;
        for (const p of it.points) {
          if (p.x - pad < minX) minX = p.x - pad;
          if (p.y - pad < minY) minY = p.y - pad;
          if (p.x + pad > maxX) maxX = p.x + pad;
          if (p.y + pad > maxY) maxY = p.y + pad;
        }
      } else {
        const x = Number(it.x) || 0;
        const y = Number(it.y) || 0;
        const w = Number(it.w != null ? it.w : it.width) || 100;
        const h = Number(it.h != null ? it.h : it.height) || 100;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x + w > maxX) maxX = x + w;
        if (y + h > maxY) maxY = y + h;
      }
    }
    if (!Number.isFinite(minX)) {
      minX = 0; minY = 0; maxX = 800; maxY = 600;
    }
    const pad = 32;
    const vx = Math.round(minX - pad);
    const vy = Math.round(minY - pad);
    const vw = Math.max(100, Math.round(maxX - minX + pad * 2));
    const vh = Math.max(100, Math.round(maxY - minY + pad * 2));
    const bg = isLight ? '#f5f5f7' : '#1e1e20';

    const out = [];
    out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">`);
    out.push(`  <title>${escapeXml((board && board.title) || 'Powerform Board')}</title>`);
    out.push(`  <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${bg}"/>`);

    for (const it of items) {
      if (it.type === 'stroke' && Array.isArray(it.points) && it.points.length > 0) {
        const d = it.points.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const op = it.opacity != null ? it.opacity : 1;
        out.push(`  <path d="${d}" fill="none" stroke="${escapeXml(it.color || '#5ac8f5')}" stroke-width="${Number(it.width || 4)}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`);
        continue;
      }

      const x = Number(it.x) || 0;
      const y = Number(it.y) || 0;
      const w = Number(it.w != null ? it.w : it.width) || 120;
      const h = Number(it.h != null ? it.h : it.height) || 120;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const rotDeg = it.rotation ? (it.rotation * 180 / Math.PI) : 0;
      const rotAttr = rotDeg ? ` transform="rotate(${rotDeg.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"` : '';

      if (it.type === 'sticky') {
        const fill = it.color || '#fef08a';
        out.push(`  <g${rotAttr}>`);
        out.push(`    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${escapeXml(fill)}"/>`);
        if (it.text) {
          const lines = String(it.text).split('\n');
          lines.forEach((line, idx) => {
            out.push(`    <text x="${x + 12}" y="${y + 26 + idx * 19}" fill="#1f2937" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="15">${escapeXml(line)}</text>`);
          });
        }
        out.push(`  </g>`);
      } else if (it.type === 'text') {
        const fill = it.color || (isLight ? '#1c1c1e' : '#f5f5f7');
        const fs = Number(it.fontSize) || 18;
        out.push(`  <g${rotAttr}>`);
        const lines = String(it.text || '').split('\n');
        lines.forEach((line, idx) => {
          out.push(`    <text x="${x + 6}" y="${y + fs + idx * (fs * 1.25)}" fill="${escapeXml(fill)}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${fs}">${escapeXml(line)}</text>`);
        });
        out.push(`  </g>`);
      } else if (it.type === 'shape') {
        const shapeDef = typeof shapeLookup === 'function' ? shapeLookup(it) : null;
        const pathD = it.path || (shapeDef && shapeDef.path) || '';
        const vb = parseViewBoxStr(it.viewBox || (shapeDef && shapeDef.viewBox) || '0 0 100 100');
        const baseColor = it.color || it.stroke || '#5ac8f5';
        const rgb = hexToRgb(baseColor);
        const defaultFill = rgb ? `rgba(${rgb.r},${rgb.g},${rgb.b},0.22)` : 'rgba(90,200,245,0.22)';
        const fill = (it.fill && (!it.color || !it.stroke || it.color === it.stroke)) ? it.fill : defaultFill;
        const stroke = baseColor;
        if (pathD) {
          const sx = w / Math.max(1, vb[2]);
          const sy = h / Math.max(1, vb[3]);
          const scale = Math.min(sx, sy);
          const scx = vb[0] + vb[2] / 2;
          const scy = vb[1] + vb[3] / 2;
          const sw = 2 / Math.max(0.05, scale);
          out.push(`  <g${rotAttr}>`);
          out.push(`    <g transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(${scale.toFixed(4)}) translate(${(-scx).toFixed(2)} ${(-scy).toFixed(2)})">`);
          out.push(`      <path d="${escapeXml(pathD)}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${sw.toFixed(2)}"/>`);
          out.push(`    </g>`);
          out.push(`  </g>`);
        } else {
          out.push(`  <rect${rotAttr} x="${x}" y="${y}" width="${w}" height="${h}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="2"/>`);
        }
      } else if (it.type === 'molecule' && it.svg) {
        out.push(`  <g${rotAttr} transform-origin="${cx} ${cy}">`);
        out.push(`    <svg x="${x}" y="${y}" width="${w}" height="${h}">${it.svg.replace(/^<\?xml[^>]*\?>\s*/i, '')}</svg>`);
        out.push(`  </g>`);
      }
    }

    out.push('</svg>');
    return out.join('\n');
  }

  // 4. PixiEditor: Canvas Pixel Eyedropper Helper
  function sampleCanvasHex(ctx, clientX, clientY, canvasEl, emptyBgHex) {
    if (!ctx || !canvasEl) return null;
    const rect = canvasEl.getBoundingClientRect();
    const dpr = canvasEl.width / Math.max(1, rect.width);
    const px = Math.max(0, Math.min(canvasEl.width - 1, Math.round((clientX - rect.left) * dpr)));
    const py = Math.max(0, Math.min(canvasEl.height - 1, Math.round((clientY - rect.top) * dpr)));
    try {
      const data = ctx.getImageData(px, py, 1, 1).data;
      if (data[3] < 10) return emptyBgHex || null;
      return rgbToHex(data[0], data[1], data[2]);
    } catch {
      return null;
    }
  }

  const api = {
    PAPER_STYLES,
    stabilizePoint,
    smoothStrokePoints,
    recognizeDrawnShape,
    isRectInViewport,
    decimatePointsForZoom,
    drawPaperBackground,
    invertInkForTheme,
    computeSnapGuides,
    drawSnapGuides,
    exportBoardToSvg,
    sampleCanvasHex,
    hexToRgb,
    rgbToHex
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.PowerformStudio = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
