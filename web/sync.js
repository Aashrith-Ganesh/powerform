'use strict';
/* ============ Powerform LAN Live Sync & Pad Cursor Overlay ============ */
(function () {
  const STORAGE_KEY = 'freeform-replica:boards:v1';
  const DEVICES_KEY = 'powerform-pad:devices';
  const ACTIVE_DEVICE_KEY = 'powerform-pad:activeDeviceId';
  const RECONNECT_MS = 3000;

  let ws = null;
  let currentWsUrl = '';
  let connected = false;
  let reconnectTimer = null;
  let suppressStorageHook = false;
  let lastBoardsJson = '';
  let lastViewportJson = '';
  let padCursor = null;
  let overlayCanvas = null;
  let overlayCtx = null;

  function normalizeWsUrl(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (/^https:\/\//i.test(s)) {
      s = 'wss://' + s.slice(8);
    } else if (/^http:\/\//i.test(s)) {
      s = 'ws://' + s.slice(7);
    } else if (!/^wss?:\/\//i.test(s)) {
      const hostPort = s.split('/')[0];
      s = hostPort.includes(':') ? 'ws://' + s : 'ws://' + s + ':3456';
    }
    return s;
  }

  function resolveSyncWsUrl() {
    // Prefer an explicitly paired device first (critical for file:// WebViews on iOS/macOS).
    try {
      const activeId = localStorage.getItem(ACTIVE_DEVICE_KEY) || '';
      const rawDevices = localStorage.getItem(DEVICES_KEY);
      const devices = rawDevices ? JSON.parse(rawDevices) : [];
      if (activeId && Array.isArray(devices)) {
        const dev = devices.find(d => d && d.id === activeId);
        if (dev && (dev.host || dev.url)) {
          const normalized = normalizeWsUrl(dev.host || dev.url);
          if (normalized) return normalized;
        }
      }
    } catch {
      // ignore storage/parse errors
    }

    if (location.protocol && location.protocol.startsWith('http') && location.hostname) {
      return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.hostname + ':3456';
    }

    return 'ws://127.0.0.1:3456';
  }

  const viewport = {
    panX: 0,
    panY: 0,
    zoom: 1,
    width: 1200,
    height: 800,
  };

  function readLocalBoards() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalBoards(boards) {
    suppressStorageHook = true;
    try {
      const json = JSON.stringify(boards);
      lastBoardsJson = json;
      localStorage.setItem(STORAGE_KEY, json);
    } catch {
      // ignore storage quota errors
    } finally {
      suppressStorageHook = false;
    }
  }

  function activeBoardIdFromDOM() {
    if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') {
      try {
        const st = window.ReplicaApp.run('getState');
        if (st && st.boardId) return st.boardId;
      } catch {}
    }
    const activeRow = document.querySelector('.board-row.active[data-board-id], [data-board-id].active');
    if (activeRow && activeRow.dataset && activeRow.dataset.boardId) {
      return activeRow.dataset.boardId;
    }
    const boards = readLocalBoards();
    if (boards.length === 0) return null;
    // Most recently updated board is typically active
    let best = boards[0];
    for (const b of boards) {
      if ((b.updatedAt || 0) > (best.updatedAt || 0)) best = b;
    }
    return best ? best.id : null;
  }

  function syncViewportFromApp() {
    if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') {
      try {
        const st = window.ReplicaApp.run('getState');
        if (st && typeof st === 'object') {
          if (typeof st.panX === 'number') viewport.panX = st.panX;
          if (typeof st.panY === 'number') viewport.panY = st.panY;
          if (typeof st.zoom === 'number') viewport.zoom = st.zoom;
          if (typeof st.width === 'number' && st.width > 0) viewport.width = st.width;
          if (typeof st.height === 'number' && st.height > 0) viewport.height = st.height;
          return st;
        }
      } catch (err) {
        console.warn('[powerform-sync] getState failed:', err);
      }
    }
    const wrap = document.getElementById('canvasWrap');
    if (wrap) {
      viewport.width = wrap.clientWidth || viewport.width;
      viewport.height = wrap.clientHeight || viewport.height;
    }
    return null;
  }

  function sendWs(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // ignore send errors while closing
      }
    }
  }

  function broadcastViewport() {
    syncViewportFromApp();
    const payload = {
      panX: viewport.panX,
      panY: viewport.panY,
      zoom: viewport.zoom,
      width: viewport.width,
      height: viewport.height,
    };
    const boardId = activeBoardIdFromDOM();
    const key = JSON.stringify({ payload, boardId });
    if (key === lastViewportJson) return;
    lastViewportJson = key;
    sendWs({
      type: 'awareness',
      role: 'board',
      viewport: payload,
      activeBoardId: boardId,
    });
  }

  // ---------- Remote padCursor Overlay ----------
  function ensureOverlay() {
    const wrap = document.getElementById('canvasWrap');
    if (!wrap) return null;
    if (!overlayCanvas) {
      overlayCanvas = document.createElement('canvas');
      overlayCanvas.id = 'padCursorOverlay';
      overlayCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:20;';
      wrap.appendChild(overlayCanvas);
      overlayCtx = overlayCanvas.getContext('2d');
    }
    return overlayCanvas;
  }

  function renderOverlay() {
    const cv = ensureOverlay();
    const wrap = document.getElementById('canvasWrap');
    if (!cv || !overlayCtx || !wrap) return;
    syncViewportFromApp();

    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) {
      cv.width = Math.floor(w * dpr);
      cv.height = Math.floor(h * dpr);
    }

    overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    overlayCtx.clearRect(0, 0, w, h);

    if (!padCursor) return;
    const sx = padCursor.x * viewport.zoom + viewport.panX;
    const sy = padCursor.y * viewport.zoom + viewport.panY;
    const color = padCursor.color || '#5ac8f5';
    const radius = padCursor.drawing ? 9 : 12;

    overlayCtx.save();
    overlayCtx.shadowColor = color;
    overlayCtx.shadowBlur = padCursor.drawing ? 14 : 10;

    // Outer glowing pen ring
    overlayCtx.beginPath();
    overlayCtx.arc(sx, sy, radius, 0, Math.PI * 2);
    overlayCtx.strokeStyle = color;
    overlayCtx.lineWidth = padCursor.drawing ? 2.5 : 1.75;
    overlayCtx.stroke();

    // Inner dot
    overlayCtx.beginPath();
    overlayCtx.arc(sx, sy, padCursor.drawing ? 3.5 : 2.5, 0, Math.PI * 2);
    overlayCtx.fillStyle = '#ffffff';
    overlayCtx.fill();
    overlayCtx.restore();
  }

  // ---------- Apply remote viewportCmd pan delta ----------
  function applyRemoteViewportCmd(cmd) {
    if (!cmd || (typeof cmd.dx !== 'number' && typeof cmd.dy !== 'number')) return;
    const dx = cmd.dx || 0;
    const dy = cmd.dy || 0;
    if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') {
      try {
        window.ReplicaApp.run('panBy', { dx, dy });
        broadcastViewport();
        renderOverlay();
      } catch (err) {
        console.warn('[powerform-sync] panBy failed:', err);
      }
    }
  }

  window.addEventListener('powerform-stroke-preview', (ev) => {
    const d = ev && ev.detail;
    if (!d) return;
    sendWs({ type: 'stroke-preview', boardId: d.boardId, stroke: d.stroke || null });
  });

  // ---------- Storage Hook for Outbound Board Updates ----------
  function installStorageHook() {
    const origSetItem = Storage.prototype.setItem;
    lastBoardsJson = localStorage.getItem(STORAGE_KEY) || '';

    Storage.prototype.setItem = function (key, value) {
      origSetItem.apply(this, arguments);
      if (this !== localStorage || key !== STORAGE_KEY || suppressStorageHook) return;
      if (value === lastBoardsJson) return;

      let prevBoards = [];
      try { prevBoards = lastBoardsJson ? JSON.parse(lastBoardsJson) : []; } catch {}
      lastBoardsJson = value;

      let nextBoards = [];
      try { nextBoards = JSON.parse(value); } catch { return; }
      if (!Array.isArray(nextBoards)) return;

      // Find changed board or broadcast full sync-state if structure changed
      const prevMap = new Map((Array.isArray(prevBoards) ? prevBoards : []).map(b => [b.id, JSON.stringify(b)]));
      const changed = nextBoards.filter(b => prevMap.get(b.id) !== JSON.stringify(b));

      if (changed.length === 1 && nextBoards.length === prevBoards.length) {
        sendWs({
          type: 'board-update',
          boardId: changed[0].id,
          activeBoardId: changed[0].id,
          board: changed[0],
        });
      } else {
        sendWs({
          type: 'sync-state',
          boards: nextBoards,
          activeBoardId: activeBoardIdFromDOM(),
        });
      }
    };
  }

  function applyRemoteBoards(boards, targetBoardId) {
    if (!Array.isArray(boards)) return;
    const localBoards = readLocalBoards();
    const mergedMap = new Map();
    let needsPush = false;

    for (const remote of boards) {
      if (!remote || !remote.id) continue;
      mergedMap.set(remote.id, remote);
    }

    for (const local of localBoards) {
      if (!local || !local.id) continue;
      const remote = mergedMap.get(local.id);
      if (!remote || (local.updatedAt || 0) > (remote.updatedAt || 0)) {
        mergedMap.set(local.id, local);
        needsPush = true;
      }
    }

    const mergedBoards = Array.from(mergedMap.values());
    writeLocalBoards(mergedBoards);
    if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') {
      try {
        window.ReplicaApp.run('syncFromStorage', targetBoardId);
      } catch (err) {
        console.warn('[powerform-sync] syncFromStorage failed:', err);
      }
    }
    window.dispatchEvent(new CustomEvent('powerform:board-update', {
      detail: { boards: mergedBoards, boardId: targetBoardId || activeBoardIdFromDOM() },
    }));

    if (needsPush) {
      sendWs({
        type: 'sync-state',
        boards: mergedBoards,
        activeBoardId: activeBoardIdFromDOM(),
      });
    }
  }

  // ---------- WebSocket Connection ----------
  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RECONNECT_MS);
  }

  function connect() {
    const targetUrl = resolveSyncWsUrl();
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      if (currentWsUrl === targetUrl) return;
      try { ws.close(); } catch {}
      ws = null;
    }
    currentWsUrl = targetUrl;
    let sock;
    try {
      sock = new WebSocket(targetUrl);
      ws = sock;
    } catch {
      connected = false;
      scheduleReconnect();
      return;
    }

    sock.addEventListener('open', () => {
      if (ws !== sock) return;
      connected = true;
      // Always pull authoritative server state first so stale local storage never overwrites live boards
      sendWs({ type: 'sync-request' });
      lastViewportJson = '';
      broadcastViewport();
    });

    sock.addEventListener('message', (ev) => {
      if (ws !== sock) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'sync-state' && Array.isArray(msg.boards)) {
        if (msg.boards.length > 0) {
          applyRemoteBoards(msg.boards, msg.activeBoardId);
        } else {
          const localBoards = readLocalBoards();
          if (localBoards.length > 0) {
            sendWs({
              type: 'sync-state',
              boards: localBoards,
              activeBoardId: activeBoardIdFromDOM(),
            });
          }
        }
      } else if (msg.type === 'board-update' && msg.board) {
        const boards = readLocalBoards();
        const targetId = msg.boardId || msg.board.id;
        const idx = boards.findIndex(b => b.id === targetId);
        if (idx >= 0) boards[idx] = msg.board;
        else boards.push(msg.board);
        applyRemoteBoards(boards, targetId);
      } else if (msg.type === 'stroke-preview') {
        if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') {
          try {
            window.ReplicaApp.run('setRemoteLiveStroke', { boardId: msg.boardId, stroke: msg.stroke || null });
          } catch {}
        }
      } else if (msg.type === 'awareness' && msg.role === 'pad') {
        if ('cursor' in msg) {
          padCursor = msg.cursor;
          renderOverlay();
        }
        if (msg.viewportCmd) {
          applyRemoteViewportCmd(msg.viewportCmd);
        }
      }
    });

    sock.addEventListener('close', () => {
      if (ws !== sock) return;
      ws = null;
      connected = false;
      padCursor = null;
      renderOverlay();
      scheduleReconnect();
    });

    sock.addEventListener('error', () => {
      if (ws !== sock) return;
      connected = false;
    });
  }

  function checkPairedDeviceAndReconnect() {
    const nextUrl = resolveSyncWsUrl();
    if (nextUrl !== currentWsUrl || !ws || ws.readyState === WebSocket.CLOSED) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connect();
    }
  }

  function init() {
    installStorageHook();
    ensureOverlay();
    window.addEventListener('resize', () => {
      broadcastViewport();
      renderOverlay();
    });
    window.addEventListener('storage', (ev) => {
      if (!ev || ev.key === ACTIVE_DEVICE_KEY || ev.key === DEVICES_KEY || ev.key === null) {
        checkPairedDeviceAndReconnect();
      }
    });
    window.addEventListener('focus', checkPairedDeviceAndReconnect);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkPairedDeviceAndReconnect();
    });
    setInterval(() => {
      broadcastViewport();
      if (padCursor) renderOverlay();
    }, 50);
    connect();
  }

  window.PowerformSync = {
    isConnected: () => connected,
    getViewport: () => Object.assign({}, viewport),
    getPadCursor: () => padCursor,
    broadcastViewport,
    broadcastBoardUpdate: (b) => {
      if (b) sendWs({ type: 'board-update', boardId: b.id, activeBoardId: b.id, board: b });
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
