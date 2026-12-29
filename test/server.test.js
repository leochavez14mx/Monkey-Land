import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { createGameServer } from '../server.js';

async function withServer(options, run) {
  const app = createGameServer(options);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsUrl = `ws://127.0.0.1:${address.port}`;
  try {
    await run({ app, baseUrl, wsUrl });
  } finally {
    await app.close();
  }
}

function waitForMessage(socket, predicate, timeout = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('Timed out waiting for a WebSocket message'));
    }, timeout);
    const onMessage = raw => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!predicate(message)) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(message);
    };
    socket.on('message', onMessage);
  });
}

async function join(wsUrl, room, name) {
  const socket = new WebSocket(wsUrl);
  await once(socket, 'open');
  const welcome = waitForMessage(socket, message => message.t === 'welcome');
  const state = waitForMessage(socket, message => message.t === 'state');
  socket.send(JSON.stringify({ t: 'join', room, name }));
  return { socket, welcome: await welcome, initialState: await state };
}

test('serves both games and the health endpoint', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const [game, monster, health, cover] = await Promise.all([
      fetch(baseUrl),
      fetch(`${baseUrl}/monkey-monster`),
      fetch(`${baseUrl}/health`),
      fetch(`${baseUrl}/cover.png`),
    ]);
    assert.equal(game.status, 200);
    const html = await game.text();
    assert.match(html, /<title>Monkey Land<\/title>/);
    assert.ok(html.includes(`content="${new URL('/cover.png', game.url).href}"`));
    assert.equal(monster.status, 200);
    assert.match(await monster.text(), /<title>Monkey Monster<\/title>/);
    assert.deepEqual(await health.json(), { status: 'ok' });
    assert.equal(cover.status, 200);
    assert.equal(cover.headers.get('content-type'), 'image/png');
    assert.deepEqual(
      [...new Uint8Array(await cover.arrayBuffer()).slice(0, 8)],
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
  });
});

test('synchronizes players, game state, collections, and voice signaling in a room', async () => {
  await withServer({}, async ({ app, baseUrl, wsUrl }) => {
    const first = await join(wsUrl, 'LAND1B', 'Mono Uno');
    assert.equal(first.welcome.mode, 'bananas');
    assert.equal(first.initialState.p.length, 1);

    const secondState = waitForMessage(first.socket, message => message.t === 'state'
      && message.p.length === 2);
    const second = await join(wsUrl, 'LAND1B', 'Mono Dos');
    await secondState;
    assert.equal(second.initialState.p.length, 2);

    const updatedState = waitForMessage(second.socket, message => message.t === 'state'
      && message.p.some(player => player.id === first.welcome.id && player.h[0] === 4.25));
    first.socket.send(JSON.stringify({
      t: 'pos',
      h: [4.25, 1.6, 0],
      y: 0,
      l: [3.9, 1, 0],
      r: [4.6, 1, 0],
      g: [0, 1],
    }));
    await updatedState;

    const worldState = waitForMessage(second.socket, message => message.t === 'o'
      && message.rs === 1);
    first.socket.send(JSON.stringify({
      t: 'ev',
      d: { t: 'o', b: [], f: [], bt: [], s: [1, 0], hp: {}, ko: {}, ou: {}, ow: '', rs: 1 },
    }));
    await worldState;

    const banana = waitForMessage(second.socket, message => message.t === 'banana');
    const scoredState = waitForMessage(second.socket, message => message.t === 'state'
      && message.p.some(player => player.id === first.welcome.id && player.s === 1));
    first.socket.send(JSON.stringify({ t: 'collect', i: 7 }));
    assert.equal((await banana).by, first.welcome.id);
    await scoredState;

    const voiceSignal = waitForMessage(second.socket, message => message.t === 'rtc');
    first.socket.send(JSON.stringify({
      t: 'rtc',
      to: second.welcome.id,
      d: { s: { type: 'offer', sdp: 'test-offer' } },
    }));
    assert.equal((await voiceSignal).from, first.welcome.id);

    const rooms = await (await fetch(`${baseUrl}/api/rooms`)).json();
    assert.equal(rooms.rooms.LAND1, 2);
    assert.equal(app.rooms.size, 1);
  });
});

test('notifies a client when a room has reached capacity', async () => {
  await withServer({ maxPlayers: 1 }, async ({ wsUrl }) => {
    const first = await join(wsUrl, 'ROOM1B', 'Mono Uno');
    const second = new WebSocket(wsUrl);
    await once(second, 'open');
    const full = waitForMessage(second, message => message.t === 'full');
    second.send(JSON.stringify({ t: 'join', room: 'ROOM1B', name: 'Mono Dos' }));
    await full;
    first.socket.close();
    second.terminate();
  });
});

test('passes the tag to a player who moves within reach of the current catcher', async () => {
  await withServer({}, async ({ wsUrl }) => {
    const first = await join(wsUrl, 'TAGROOMT', 'Catcher');
    const second = await join(wsUrl, 'TAGROOMT', 'Runner');
    assert.equal(second.welcome.it, first.welcome.id);

    const passed = waitForMessage(first.socket, message => message.t === 'it'
      && message.id === second.welcome.id);
    second.socket.send(JSON.stringify({
      t: 'pos',
      h: [0, 1.6, 0.5],
      y: 0,
      l: [-0.3, 1, 0.5],
      r: [0.3, 1, 0.5],
      g: [0, 0],
    }));
    await passed;
  });
});
