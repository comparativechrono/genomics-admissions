/* A local server that plays the whole assessment without Google: it serves the site, and runs google-script/Code.gs at
   /exec with stand-ins for Google's services (test/google.js). The "Drive" is in memory, and goes when the server stops.

     node test/serve.js                          the site on http://localhost:8080, with the practice questions as the paper
     node test/serve.js --paper ../Paper.gs      with a real paper (keep it outside the repository)
     PORT=8090 node test/serve.js

   Sign in with any application number and the password "coral harbour". */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { google } = require('./google');

const SITE = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };

function serve({ port = 0, paper = path.join(SITE, 'practice', 'paper.json'), password = 'coral harbour' } = {}) {
  const g = google({ paper });
  g.G.setup();
  g.password(password);
  g.anyone();
  g.down = false; // (true: "Google" can't be reached)
  g.seen = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (url.pathname === '/exec') {
      if (g.down) return req.socket.destroy();
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        if (g.html) return res.writeHead(200, Object.assign({ 'Content-Type': 'text/html' }, cors)).end('<!doctype html><title>Error</title>Too many simultaneous invocations');
        if (req.method === 'POST') g.seen.push(JSON.parse(body));
        const out = req.method === 'POST' ? g.raw(body) : g.G.doGet({});
        setTimeout(() => res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)).end(out.getContent()), g.slow);
      });
      return;
    }
    const file = path.normalize(path.join(SITE, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end('Not found');
    let out = fs.readFileSync(file);
    // (the site's settings, with the address of this server's script)
    if (file.endsWith('config.js') && !url.searchParams.has('as-it-is')) out = out.toString().replace(/script: '[^']*'/, `script: 'http://localhost:${server.address().port}/exec'`);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(out);
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ g, server, url: `http://localhost:${server.address().port}/` })));
}

module.exports = { serve };
if (require.main === module) {
  const k = process.argv.indexOf('--paper');
  serve({ port: +process.env.PORT || 8080, paper: k > 0 ? path.resolve(process.argv[k + 1]) : undefined }).then(({ url }) => {
    console.log(`The assessment is at ${url}\nSign in with any application number, any name, and the password "coral harbour". Press Ctrl+C to stop.`);
  });
}
