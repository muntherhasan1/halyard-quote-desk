// Halyard Freight quote desk: a tiny local web server using only Node.js built-ins.
// It serves the page and its files. There is no database and no API; the queue
// lives in the browser's localStorage.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1'; // this computer only, not the network
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

// Only these files are served; anything else is a 404.
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/parser.js': ['parser.js', 'text/javascript; charset=utf-8'],
  '/store.js': ['store.js', 'text/javascript; charset=utf-8'],
  '/followup.js': ['followup.js', 'text/javascript; charset=utf-8'],
  '/phone.js': ['phone.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

const HEADERS = {
  // connect-src 'none': the page cannot call any server, API or AI model.
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...HEADERS, Allow: 'GET, HEAD', 'Content-Type': 'text/plain' });
    res.end('Method not allowed');
    return;
  }
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch { /* fall through to 404 */ }
  const entry = FILES[pathname];
  if (!entry) {
    res.writeHead(404, { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  try {
    const body = await readFile(path.join(PUBLIC_DIR, entry[0]));
    res.writeHead(200, { ...HEADERS, 'Content-Type': entry[1], 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    console.error(`Could not read ${entry[0]}:`, err.message);
    res.writeHead(500, { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('The quote desk could not load one of its files.');
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. The desk may already be running: open http://localhost:${PORT}`);
    console.error(`Or start it on another port: PORT=3001 npm start`);
  } else {
    console.error('The quote desk could not start:', err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Halyard Freight quote desk is running at http://localhost:${PORT}`);
  console.log('Press Ctrl+C to stop it.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
