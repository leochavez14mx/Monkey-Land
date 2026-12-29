import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';

const HTML_PATH = fileURLToPath(new URL('./Monkey-Land.html', import.meta.url));
const MONSTER_HTML_PATH = fileURLToPath(new URL('./Monkey-Monster.html', import.meta.url));
const COVER_PATH = fileURLToPath(new URL('./cover.png', import.meta.url));
const ROOM_CODES = ['LAND1', 'LAND2', 'LAND3', 'LAND4'];
const MODE_BY_SUFFIX = {
  B: 'bananas',
  T: 'tag',
  C: 'ctf',
  D: 'dodge',
  F: 'soccer',
  X: 'box',
};
const COLORS = [0xff8a1f, 0x2f8dff, 0xe8403a, 0x35c25a, 0xb056ff, 0xffd21f];
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_ACTIVE_ROOMS = 100;
const MAX_MESSAGES_PER_SECOND = 60;
const MAX_POSITION = 200;
const HTML = readFileSync(HTML_PATH, 'utf8');
const MONSTER_HTML = readFileSync(MONSTER_HTML_PATH, 'utf8');
const COVER = readFileSync(COVER_PATH);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isVector = value => Array.isArray(value)
  && value.length === 3
  && value.every(number => Number.isFinite(number) && Math.abs(number) < MAX_POSITION);
const copyVector = value => value.map(number => Math.round(number * 100) / 100);

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function hostId(room) {
  return [...room.players.keys()].sort()[0] ?? null;
}

function snapshot(room) {
  return {
    t: 'state',
    p: [...room.players.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, name, color, score, h, y, l, r, g }) => ({
        id, n: name, c: color, s: score, h, y, l, r, g,
      })),
  };
}

function broadcast(room, message) {
  for (const player of room.players.values()) send(player.socket, message);
}

function tagIfTouched(room) {
  if (room.mode !== 'tag' || Date.now() < room.tagCooldownUntil) return;
  const holder = room.players.get(room.it);
  if (!holder) return;

  for (const target of room.players.values()) {
    if (target === holder) continue;
    const holderPoints = [holder.h, holder.l, holder.r];
    if (holderPoints.some(point => Math.hypot(
      point[0] - target.h[0],
      point[1] - target.h[1],
      point[2] - target.h[2],
    ) < 0.7)) {
      room.it = target.id;
      room.tagCooldownUntil = Date.now() + 3000;
      broadcast(room, { t: 'it', id: target.id });
      return;
    }
  }
}

export function createGameServer({ maxPlayers = 12 } = {}) {
  const rooms = new Map();
  let nextPlayerId = 0;
  const capacity = Number.isInteger(maxPlayers) && maxPlayers > 0 ? maxPlayers : 12;

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const methodAllowed = request.method === 'GET' || request.method === 'HEAD';
    const headers = { 'X-Content-Type-Options': 'nosniff' };

    if (!methodAllowed) {
      response.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end();
      return;
    }

    if (url.pathname === '/health') {
      const body = Buffer.from(JSON.stringify({ status: 'ok' }));
      response.writeHead(200, {
        ...headers,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
      });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }

    if (url.pathname === '/api/rooms') {
      const counts = Object.fromEntries(ROOM_CODES.map(code => [code, 0]));
      for (const [key, room] of rooms) {
        const code = key.slice(0, -1);
        if (Object.hasOwn(counts, code)) counts[code] = Math.max(counts[code], room.players.size);
      }
      const body = Buffer.from(JSON.stringify({ rooms: counts, max: capacity }));
      response.writeHead(200, {
        ...headers,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': body.length,
      });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }

    if (url.pathname === '/monkey-monster' || url.pathname === '/monkey-monster/') {
      const body = Buffer.from(MONSTER_HTML);
      response.writeHead(200, {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Length': body.length,
      });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }

    if (url.pathname === '/' || url.pathname === '/Monkey-Land.html') {
      const host = request.headers.host;
      if (typeof host !== 'string' || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(host)) {
        response.writeHead(400, headers).end('Invalid host');
        return;
      }
      const forwardedProtocol = request.headers['x-forwarded-proto'];
      const protocol = typeof forwardedProtocol === 'string'
        && forwardedProtocol.split(',')[0].trim().toLowerCase() === 'https'
        ? 'https'
        : 'http';
      const html = Buffer.from(HTML.replaceAll('__COVER_URL__', `${protocol}://${host}/cover.png`));
      response.writeHead(200, {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Length': html.length,
      });
      response.end(request.method === 'HEAD' ? undefined : html);
      return;
    }

    if (url.pathname === '/cover.png') {
      response.writeHead(200, {
        ...headers,
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=3600',
        'Content-Length': COVER.length,
      });
      response.end(request.method === 'HEAD' ? undefined : COVER);
      return;
    }

    response.writeHead(404, headers).end('Not found');
  });

  const websocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const origin = request.headers.origin;
    let sameOrigin = true;
    if (origin) {
      try {
        sameOrigin = new URL(origin).host.toLowerCase() === request.headers.host?.toLowerCase();
      } catch {
        sameOrigin = false;
      }
    }
    if (url.pathname !== '/' || !sameOrigin) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, client => {
      websocketServer.emit('connection', client, request);
    });
  });

  websocketServer.on('connection', socket => {
    socket.isAlive = true;
    socket.messageWindowStartedAt = Date.now();
    socket.messageCount = 0;
    const joinTimeout = setTimeout(() => {
      if (!socket.player) socket.close(1008, 'Join required');
    }, 5000);
    joinTimeout.unref();

    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('message', (raw, isBinary) => {
      const now = Date.now();
      if (now - socket.messageWindowStartedAt >= 1000) {
        socket.messageWindowStartedAt = now;
        socket.messageCount = 0;
      }
      if (++socket.messageCount > MAX_MESSAGES_PER_SECOND) {
        socket.close(1008, 'Rate limit exceeded');
        return;
      }
      if (isBinary || raw.length > MAX_MESSAGE_BYTES) {
        socket.close(1009, 'Message too large or binary');
        return;
      }

      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        socket.close(1007, 'Invalid JSON');
        return;
      }
      if (!isRecord(message)) {
        socket.close(1007, 'Invalid message');
        return;
      }

      if (!socket.player) {
        if (message.t !== 'join') {
          socket.close(1008, 'Join required');
          return;
        }
        const key = typeof message.room === 'string' ? message.room.toUpperCase() : '';
        const mode = MODE_BY_SUFFIX[key.at(-1)];
        if (!/^[A-Z0-9]{2,9}$/.test(key) || !mode) {
          socket.close(1008, 'Invalid room');
          return;
        }

        let room = rooms.get(key);
        if (room && room.players.size >= capacity) {
          send(socket, { t: 'full' });
          socket.close(4001, 'Room full');
          return;
        }
        if (!room) {
          if (rooms.size >= MAX_ACTIVE_ROOMS) {
            send(socket, { t: 'full' });
            socket.close(4002, 'Server full');
            return;
          }
          room = {
            key,
            mode,
            players: new Map(),
            collected: new Set(),
            it: null,
            colorIndex: 0,
            tagCooldownUntil: 0,
          };
          rooms.set(key, room);
        }

        clearTimeout(joinTimeout);
        const id = `p${String(++nextPlayerId).padStart(8, '0')}`;
        const name = typeof message.name === 'string'
          ? message.name.normalize('NFKC').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16)
          : '';
        const player = {
          id,
          name: name || 'Chango',
          color: COLORS[room.colorIndex++ % COLORS.length],
          score: 0,
          h: [0, 1.6, 0],
          y: 0,
          l: [-0.3, 1, 0],
          r: [0.3, 1, 0],
          g: [0, 0],
          room,
          socket,
        };
        socket.player = player;
        room.players.set(id, player);
        if (room.mode === 'tag' && !room.it) room.it = id;

        send(socket, {
          t: 'welcome',
          id,
          mode,
          it: room.it,
          collected: [...room.collected],
        });
        broadcast(room, snapshot(room));
        return;
      }

      const player = socket.player;
      const room = player.room;
      if (message.t === 'pos') {
        if (!isVector(message.h) || !isVector(message.l) || !isVector(message.r)
          || !Number.isFinite(message.y) || Math.abs(message.y) > 100
          || !Array.isArray(message.g) || message.g.length !== 2) {
          socket.close(1008, 'Invalid position');
          return;
        }
        player.h = copyVector(message.h);
        player.y = Math.round(message.y * 100) / 100;
        player.l = copyVector(message.l);
        player.r = copyVector(message.r);
        player.g = message.g.map(value => value ? 1 : 0);
        tagIfTouched(room);
        broadcast(room, snapshot(room));
        return;
      }

      if (message.t === 'collect') {
        if (!Number.isInteger(message.i) || message.i < 0 || message.i > 10000) {
          socket.close(1008, 'Invalid collection');
          return;
        }
        if (room.collected.has(message.i)) return;
        room.collected.add(message.i);
        player.score += 1;
        broadcast(room, { t: 'banana', i: message.i, by: player.id });
        broadcast(room, snapshot(room));
        return;
      }

      if (message.t === 'rtc') {
        if (typeof message.to !== 'string' || !isRecord(message.d)) {
          socket.close(1008, 'Invalid voice signal');
          return;
        }
        const target = room.players.get(message.to);
        if (target) send(target.socket, { t: 'rtc', from: player.id, d: message.d });
        return;
      }

      if (message.t === 'ev' && isRecord(message.d)) {
        if (message.d.t === 'o' && hostId(room) === player.id) {
          broadcast(room, message.d);
        } else if (message.d.t === 'it' && room.mode === 'tag'
          && hostId(room) === player.id
          && typeof message.d.id === 'string'
          && /^[A-Za-z0-9_-]{1,16}$/.test(message.d.id)) {
          room.it = message.d.id;
          broadcast(room, { t: 'it', id: room.it });
        } else if (message.d.t !== 'o' && message.d.t !== 'it') {
          socket.close(1008, 'Unsupported game event');
        }
        return;
      }
      socket.close(1008, 'Unsupported message');
    });

    socket.on('close', () => {
      clearTimeout(joinTimeout);
      const player = socket.player;
      if (!player) return;
      const { room } = player;
      room.players.delete(player.id);
      socket.player = null;
      if (room.players.size === 0) {
        rooms.delete(room.key);
        return;
      }
      if (room.mode === 'tag' && room.it === player.id) {
        room.it = hostId(room);
        broadcast(room, { t: 'it', id: room.it });
      }
      broadcast(room, snapshot(room));
    });
  });

  const heartbeat = setInterval(() => {
    for (const socket of websocketServer.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30000);
  heartbeat.unref();

  async function close() {
    clearInterval(heartbeat);
    for (const socket of websocketServer.clients) socket.terminate();
    await new Promise(resolve => websocketServer.close(resolve));
    if (server.listening) {
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
    }
  }

  return { server, websocketServer, rooms, close };
}

const mainPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (mainPath === fileURLToPath(import.meta.url)) {
  const requestedCapacity = Number.parseInt(process.env.MAX_PLAYERS ?? '12', 10);
  const app = createGameServer({ maxPlayers: requestedCapacity });
  const port = Number.parseInt(process.env.PORT ?? '3000', 10);
  app.server.listen(port, '0.0.0.0', () => {
    console.log(`Monkey Land listo en el puerto ${port}`);
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
