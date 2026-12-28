#!/usr/bin/env node
/**
 * Zero-dependency LAN Live Sync Server for Powerform (Freeform Replica).
 * Pure Node.js (http, fs, path, crypto, os) — no external npm packages.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT_DIR, 'web');
const ASSETS_DIR = path.join(WEB_DIR, 'assets');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const BOARDS_FILE = path.join(DATA_DIR, 'powerform-boards.json');

const PORT = Number(process.env.POWERFORM_PORT || 3456);
const HOST = '0.0.0.0';
const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 32 * 1024 * 1024; // 32 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// ---------- In-memory state + debounced atomic persistence ----------
let boardsState = [];
let activeBoardId = null;
let boardViewport = null;
let persistTimer = null;

function loadBoardsFromDisk() {
  try {
    if (!fs.existsSync(BOARDS_FILE)) return;
    const raw = fs.readFileSync(BOARDS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      boardsState = parsed;
    } else if (parsed && Array.isArray(parsed.boards)) {
      boardsState = parsed.boards;
      if (parsed.activeBoardId) activeBoardId = parsed.activeBoardId;
    }
  } catch (err) {
    console.error('[powerform-sync] Failed to load boards from disk:', err.message);
  }
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmpFile = `${BOARDS_FILE}.${process.pid}.tmp`;
      const payload = JSON.stringify({
        updatedAt: Date.now(),
        activeBoardId,
        boards: boardsState,
      }, null, 2);
      fs.writeFileSync(tmpFile, payload, 'utf8');
      fs.renameSync(tmpFile, BOARDS_FILE);
    } catch (err) {
      console.error('[powerform-sync] Failed to persist boards:', err.message);
    }
  }, 250);
}

loadBoardsFromDisk();

// ---------- Network helpers ----------
function getLocalIPv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

// ---------- RFC 6455 WebSocket Frame Codec ----------
const clients = new Set();

function encodeWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWsText(client, objOrStr) {
  if (!client || client.closed || client.socket.destroyed) return;
  const text = typeof objOrStr === 'string' ? objOrStr : JSON.stringify(objOrStr);
  try {
    client.socket.write(encodeWsFrame(0x1, Buffer.from(text, 'utf8')));
  } catch (err) {
    cleanupClient(client);
  }
}

function broadcast(obj, excludeClient = null) {
  const text = JSON.stringify(obj);
  for (const c of clients) {
    if (c !== excludeClient && !c.closed) {
      sendWsText(c, text);
    }
  }
}

function cleanupClient(client) {
  if (!client || client.closed) return;
  client.closed = true;
  clients.delete(client);
  try { client.socket.destroy(); } catch {}
}

function handleWsData(client, chunk) {
  client.buffer = Buffer.concat([client.buffer, chunk]);

  while (client.buffer.length >= 2) {
    const b0 = client.buffer[0];
    const b1 = client.buffer[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (client.buffer.length < offset + 2) return;
      payloadLen = client.buffer.readUInt16BE(offset);
      offset += 2;
    } else if (payloadLen === 127) {
      if (client.buffer.length < offset + 8) return;
      const bigLen = client.buffer.readBigUInt64BE(offset);
      if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
        cleanupClient(client);
        return;
      }
      payloadLen = Number(bigLen);
      offset += 8;
    }

    if (payloadLen > MAX_PAYLOAD_BYTES) {
      cleanupClient(client);
      return;
    }

    const maskLen = masked ? 4 : 0;
    if (client.buffer.length < offset + maskLen + payloadLen) return;

    let maskKey = null;
    if (masked) {
      maskKey = client.buffer.subarray(offset, offset + 4);
      offset += 4;
    }

    const payload = Buffer.from(client.buffer.subarray(offset, offset + payloadLen));
    client.buffer = client.buffer.subarray(offset + payloadLen);

    if (masked && maskKey) {
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= maskKey[i & 3];
      }
    }

    // Control frames
    if (opcode === 0x8) {
      // Close
      try {
        client.socket.write(encodeWsFrame(0x8, payload.subarray(0, Math.min(2, payload.length))));
      } catch {}
      cleanupClient(client);
      return;
    }
    if (opcode === 0x9) {
      // Ping -> Pong
      try {
        client.socket.write(encodeWsFrame(0xA, payload));
      } catch {}
      continue;
    }
    if (opcode === 0xA) {
      // Pong
      continue;
    }

    // Data frames (0x1 text, 0x2 binary, 0x0 continuation)
    if (opcode === 0x1 || opcode === 0x2) {
      client.fragOpcode = opcode;
      client.fragChunks = [payload];
    } else if (opcode === 0x0) {
      if (!client.fragChunks) continue;
      client.fragChunks.push(payload);
    } else {
      continue;
    }

    if (fin && client.fragChunks) {
      const full = Buffer.concat(client.fragChunks);
      const op = client.fragOpcode;
      client.fragChunks = null;
      client.fragOpcode = 0;
      if (op === 0x1) {
        handleWsMessage(client, full.toString('utf8'));
      }
    }
  }
}

function handleWsMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'sync-request': {
      sendWsText(client, {
        type: 'sync-state',
        boards: boardsState,
        activeBoardId,
        boardViewport,
      });
      break;
    }

    case 'sync-state': {
      if (Array.isArray(msg.boards)) {
        if (boardsState.length === 0) {
          boardsState = msg.boards;
          if (msg.activeBoardId) activeBoardId = msg.activeBoardId;
        } else {
          // Merge by id, keeping the newer updatedAt so stale clients cannot overwrite live boards
          const map = new Map(boardsState.map(b => [b.id, b]));
          let changed = false;
          for (const incoming of msg.boards) {
            if (!incoming || !incoming.id) continue;
            const existing = map.get(incoming.id);
            if (!existing || (incoming.updatedAt || 0) > (existing.updatedAt || 0)) {
              map.set(incoming.id, incoming);
              changed = true;
            }
          }
          if (changed) {
            boardsState = Array.from(map.values());
          } else {
            // Send authoritative server state back to the stale client
            sendWsText(client, {
              type: 'sync-state',
              boards: boardsState,
              activeBoardId,
              boardViewport,
            });
            break;
          }
        }
        schedulePersist();
        broadcast({
          type: 'sync-state',
          boards: boardsState,
          activeBoardId,
          boardViewport,
        }, client);
      }
      break;
    }

    case 'board-update': {
      const targetId = msg.boardId || (msg.board && msg.board.id);
      if (msg.activeBoardId) activeBoardId = msg.activeBoardId;
      if (targetId) {
        const idx = boardsState.findIndex(b => b.id === targetId);
        if (msg.board && typeof msg.board === 'object') {
          if (idx >= 0) {
            const curTs = boardsState[idx].updatedAt || 0;
            const incTs = msg.board.updatedAt || 0;
            if (incTs >= curTs) {
              boardsState[idx] = msg.board;
            } else {
              sendWsText(client, { type: 'board-update', boardId: targetId, board: boardsState[idx] });
              break;
            }
          } else {
            boardsState.push(msg.board);
          }
        } else if (idx >= 0) {
          if (Array.isArray(msg.items)) boardsState[idx].items = msg.items;
          if (typeof msg.title === 'string') boardsState[idx].title = msg.title;
          boardsState[idx].updatedAt = msg.updatedAt || Date.now();
        }
        schedulePersist();
      }
      broadcast(msg, client);
      break;
    }

    case 'awareness': {
      if (msg.role === 'board') {
        if (msg.viewport) boardViewport = msg.viewport;
        if (msg.activeBoardId) activeBoardId = msg.activeBoardId;
      }
      broadcast(msg, client);
      break;
    }

    case 'stroke-preview': {
      broadcast(msg, client);
      break;
    }

    default:
      break;
  }
}

// ---------- HTTP Server ----------
function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.code === 'ENOENT' ? 'Not found' : 'Internal server error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/health') {
    const body = JSON.stringify({
      ok: true,
      hostname: os.hostname(),
      ips: getLocalIPv4Addresses(),
      port: PORT,
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && (urlPath === '/' || urlPath === '/pad' || urlPath === '/pad.html')) {
    sendFile(res, path.join(WEB_DIR, 'pad.html'));
    return;
  }

  if (req.method === 'GET' && (urlPath === '/board' || urlPath === '/index.html')) {
    sendFile(res, path.join(WEB_DIR, 'index.html'));
    return;
  }

  if (req.method === 'GET' && (urlPath === '/app.css' || urlPath === '/app.js' || urlPath === '/sync.js')) {
    sendFile(res, path.join(WEB_DIR, urlPath.slice(1)));
    return;
  }

  if (req.method === 'GET' && urlPath.startsWith('/js/')) {
    const jsDir = path.join(WEB_DIR, 'js');
    const rel = decodeURIComponent(urlPath.slice('/js/'.length));
    const resolved = path.resolve(jsDir, rel);
    if (!resolved.startsWith(jsDir + path.sep) && resolved !== jsDir) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    sendFile(res, resolved);
    return;
  }

  if (req.method === 'GET' && urlPath.startsWith('/assets/')) {
    const rel = decodeURIComponent(urlPath.slice('/assets/'.length));
    const resolved = path.resolve(ASSETS_DIR, rel);
    if (!resolved.startsWith(ASSETS_DIR + path.sep) && resolved !== ASSETS_DIR) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    sendFile(res, resolved);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true; // native WKWebView / Android WebView / file://
  if (origin.startsWith('file://') || origin.startsWith('capacitor://')) return true;
  try {
    const u = new URL(origin);
    const h = (u.hostname || '').toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    return false;
  } catch {
    return false;
  }
}

server.on('upgrade', (req, socket) => {
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  const upgrade = (req.headers.upgrade || '').toLowerCase();
  const key = req.headers['sec-websocket-key'];
  if (upgrade !== 'websocket' || !key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WS_MAGIC_GUID)
    .digest('base64');

  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ];
  socket.write(headers.join('\r\n'));
  socket.setNoDelay(true);

  const client = {
    socket,
    buffer: Buffer.alloc(0),
    fragChunks: null,
    fragOpcode: 0,
    closed: false,
  };
  clients.add(client);

  socket.on('data', (chunk) => handleWsData(client, chunk));
  socket.on('close', () => cleanupClient(client));
  socket.on('error', () => cleanupClient(client));
});

server.listen(PORT, HOST, () => {
  const ips = getLocalIPv4Addresses();
  console.log(`[powerform-sync] Listening on http://0.0.0.0:${PORT}`);
  for (const ip of ips) {
    console.log(`[powerform-sync] Tablet Pad URL: http://${ip}:${PORT}/pad`);
    console.log(`[powerform-sync] Full Board URL: http://${ip}:${PORT}/board`);
  }
});
