// Sert le build avec les en-têtes de frontend/nginx.conf : une erreur de CSP ou de Permissions-Policy se voit
// ici comme en production. Seule l'adresse de l'API est remplacée par l'API locale ; HSTS est retiré.
const http = require('http'), fs = require('fs'), path = require('path');
const [racine, port, api, conf] = process.argv.slice(2);
const entetes = [...fs.readFileSync(conf, 'utf8').matchAll(/^\s*add_header\s+(\S+)\s+"([^"]*)"\s+always;/gm)]
  .filter(([, n]) => n !== 'Strict-Transport-Security')
  .map(([, n, v]) => [n, v.replace(/https:\/\/api\.[a-z0-9.-]+/g, api)]);
if (!entetes.length) { console.error('Aucun en-tête lu dans', conf); process.exit(1); }
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  let f = path.join(racine, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!f.startsWith(racine) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(racine, 'index.html');
  entetes.forEach(([n, v]) => res.setHeader(n, v));
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
}).listen(Number(port), '127.0.0.1');
