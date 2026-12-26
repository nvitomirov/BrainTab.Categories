import { createServer } from 'node:http';

// Test receiver; keep only synthetic alert metadata in a bounded in-memory buffer.
// Nothing is sent outside the Compose project or written to disk.
const received = [];
createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/received') {
    res.writeHead(200, {'Content-Type':'application/json'});
    return res.end(JSON.stringify(received));
  }
  if (req.method !== 'POST' || req.url !== '/alerts') {
    res.writeHead(404); return res.end();
  }
  try {
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (Buffer.byteLength(text) > 65536) { res.writeHead(413); return res.end(); }
    }
    const body = JSON.parse(text);
    if (!Array.isArray(body.alerts) || body.alerts.length > 50) {
      res.writeHead(400); return res.end();
    }
    received.push({ status:body.status, alerts:body.alerts.map(alert=>({
      status:alert.status, name:alert.labels.alertname, environment:alert.labels.environment,
      service:alert.labels.service, incident:alert.labels.incident,
    })) });
    if (received.length > 100) received.shift();
    res.writeHead(200); return res.end();
  } catch { res.writeHead(400); return res.end(); }
}).listen(8080, '0.0.0.0');
