// Codex's shared server speaks WebSocket JSON-RPC over a private Unix socket.
// Node's WebSocket API cannot select a Unix socket. Never open a TCP connection.
import { createHash, randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const maxFrame = 2 * 1024 * 1024;
const timeout = 4000;
const unavailable = () => new Error('Codex control connection failed. Check the active model before retrying.');

function upgrade(socketPath) {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const req = request({ socketPath, agent: false, headers: {
      Host: 'localhost', Connection: 'Upgrade', Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
    } });
    const timer = setTimeout(() => req.destroy(unavailable()), timeout);
    req.on('error', () => { clearTimeout(timer); reject(unavailable()); });
    req.on('response', () => req.destroy(unavailable()));
    req.on('upgrade', (response, socket, head) => {
      clearTimeout(timer);
      if (response.statusCode !== 101 || response.headers['sec-websocket-accept'] !== accept) {
        socket.destroy();
        return reject(unavailable());
      }
      resolve(connection(socket, head));
    });
    req.end();
  });
}

// All requests are small. Accept only complete, uncompressed server frames.
function frame(payload, opcode = 1) {
  if (payload.length > 65535) throw unavailable();
  const short = payload.length < 126;
  const header = Buffer.from([128 | opcode, 128 | (short ? payload.length : 126)]);
  const length = short ? Buffer.alloc(0) : Buffer.from([payload.length >> 8, payload.length & 255]);
  const mask = randomBytes(4);
  for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  return Buffer.concat([header, length, mask, payload]);
}

function connection(socket, head) {
  let data = head;
  let sequence = 0;
  let pending;
  const close = () => {
    socket.destroy();
    pending?.fail();
  };
  function receive() {
    while (data.length >= 2) {
      const opcode = data[0] & 15;
      const size = data[1];
      if ((data[0] & 240) !== 128 || size > 127 || ![1, 9, 10].includes(opcode)) throw unavailable();
      const start = size === 127 ? 10 : size === 126 ? 4 : 2;
      if (data.length < start) return;
      const length = size === 127 ? Number(data.readBigUInt64BE(2)) : size === 126 ? data.readUInt16BE(2) : size;
      if (length > maxFrame || (opcode !== 1 && length > 125)) throw unavailable();
      if (data.length < start + length) return;
      const body = data.subarray(start, start + length);
      data = data.subarray(start + length);
      if (opcode === 9) socket.write(frame(body, 10));
      if (opcode !== 1) continue;
      const msg = JSON.parse(body.toString());
      if (msg.method || !pending || msg.id !== sequence) continue;
      if (msg.error || !msg.result) pending.fail();
      else pending.done(msg.result);
    }
  }
  socket.on('error', close).on('close', close).on('data', chunk => {
    try {
      data = data.length ? Buffer.concat([data, chunk]) : chunk;
      receive();
    } catch { close(); }
  });
  const send = msg => socket.write(frame(Buffer.from(JSON.stringify(msg))));
  const call = async (method, params) => {
    if (socket.destroyed || pending) throw unavailable();
    const timer = setTimeout(close, timeout);
    try {
      return await new Promise((done, reject) => {
        pending = { done, fail: () => reject(unavailable()) };
        send({ method, params, id: ++sequence });
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  };
  return { call, close, send };
}

export async function openCodex() {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  if (!isAbsolute(home) || !process.getuid) return;
  const socket = join(home, 'app-server-control', 'app-server-control.sock');
  const info = statSync(socket, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isSocket() || info.uid !== process.getuid() || (info.mode & 0o077)) throw unavailable();
  const rpc = await upgrade(socket);
  try {
    const result = await rpc.call('initialize', {
      clientInfo: { name: 'aipilot', version: '1' }, capabilities: { experimentalApi: true },
    });
    if (realpathSync(result.codexHome) !== realpathSync(home)) throw unavailable();
    rpc.send({ method: 'initialized' });
    return rpc;
  } catch {
    rpc.close();
    throw unavailable();
  }
}
