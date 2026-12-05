import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = process.env.PORT || 10000;
const SECRET = process.env.TUNNEL_SECRET;
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN;

if (!SECRET || SECRET.length < 32) {
throw new Error('TUNNEL_SECRET must be at least 32 characters.');
}

if (!FRONTEND_ORIGIN) {
throw new Error('FRONTEND_ORIGIN is required.');
}

let agent = null;
const pending = new Map();

const server = http.createServer(async (req, res) => {
if (req.url === '/healthz') {
return res.writeHead(200, {
'Content-Type': 'application/json'
}).end(JSON.stringify({
status: 'online',
service: 'Waapo Gateway',
agentConnected: !!agent
}));
}

const origin = req.headers.origin;

if (origin && origin !== FRONTEND_ORIGIN) {
return res.writeHead(403).end('Origin not allowed');
}

const cors = {
'Access-Control-Allow-Origin': FRONTEND_ORIGIN,
'Access-Control-Allow-Headers': 'Authorization, Content-Type',
'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
'Vary': 'Origin'
};

if (req.method === 'OPTIONS') {
return res.writeHead(204, cors).end();
}

if (!agent || agent.readyState !== WebSocket.OPEN) {
return res.writeHead(503, {
...cors,
'Content-Type': 'application/json'
}).end(JSON.stringify({
error: 'Waapo backend is temporarily unavailable.'
}));
}

const chunks = [];
let size = 0;

try {
for await (const chunk of req) {
size += chunk.length;

  if (size > 1024 * 1024) {
    return res.writeHead(413, cors).end('Request too large');
  }

  chunks.push(chunk);
}

} catch {
return res.writeHead(400, cors).end();
}

const id = crypto.randomUUID();

const timeout = setTimeout(() => {
pending.delete(id);

if (!res.headersSent) {
  res.writeHead(504, cors).end(JSON.stringify({
    error: 'Backend request timed out.'
  }));
}

}, 25000);

pending.set(id, { res, cors, timeout });

try {
agent.send(JSON.stringify({
type: 'request',
id,
method: req.method,
path: req.url,
headers: {
authorization: req.headers.authorization || '',
'content-type': req.headers['content-type'] || '',
'x-forwarded-for': req.socket.remoteAddress || ''
},
body: Buffer.concat(chunks).toString('base64')
}));
} catch {
clearTimeout(timeout);
pending.delete(id);

if (!res.headersSent) {
  res.writeHead(502, cors).end('Gateway communication failed');
}

}
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
if (req.url !== '/agent') {
socket.destroy();
return;
}

wss.handleUpgrade(req, socket, head, ws => {
wss.emit('connection', ws, req);
});
});

wss.on('connection', (ws, req) => {
const supplied = req.headers['x-tunnel-secret'] || '';

const a = Buffer.from(String(supplied));
const b = Buffer.from(SECRET);

if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
ws.close(1008, 'Unauthorized');
return;
}

if (agent && agent.readyState === WebSocket.OPEN) {
ws.close(1013, 'Another connector is already active');
return;
}

agent = ws;

console.log('Spaceify connector connected');

ws.on('message', raw => {
try {
const msg = JSON.parse(raw.toString());

  if (msg.type !== 'response') return;

  const item = pending.get(msg.id);
  if (!item) return;

  clearTimeout(item.timeout);
  pending.delete(msg.id);

  const status = Number(msg.status);

  if (!Number.isInteger(status) || status < 100 || status > 599) {
    item.res.writeHead(502, item.cors).end();
    return;
  }

  const body = Buffer.from(msg.body || '', 'base64');

  item.res.writeHead(status, {
    ...item.cors,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });

  item.res.end(body);
} catch (err) {
  console.error('Invalid connector response:', err.message);
}

});

ws.on('close', () => {
if (agent === ws) agent = null;

for (const [id, item] of pending) {
  clearTimeout(item.timeout);
  pending.delete(id);

  if (!item.res.headersSent) {
    item.res.writeHead(503, item.cors).end();
  }
}

console.log('Spaceify connector disconnected');

});

ws.on('error', err => {
console.error('Connector error:', err.message);
});
});

server.listen(PORT, '0.0.0.0', () => {
console.log("Waapo Gateway listening on ${PORT}");
});
