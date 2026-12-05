import http from 'node:http';

const PORT = process.env.PORT || 10000;

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, {
      'Content-Type': 'application/json'
    });

    return res.end(JSON.stringify({
      status: 'online',
      service: 'Waapo Gateway'
    }));
  }

  res.writeHead(503, {
    'Content-Type': 'application/json'
  });

  res.end(JSON.stringify({
    error: 'Gateway forwarding is not configured yet.'
  }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Waapo Gateway running on port ${PORT}`);
});
