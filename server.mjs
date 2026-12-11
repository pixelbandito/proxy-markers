// Serves the app on this computer only. It has no dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

// The server sends only these files and folders.
const allowed = [
  /^\/index\.html$/,
  /^\/styles\.css$/,
  /^\/src\/[\w-]+\.js$/,
  /^\/vendor\/pdf-lib\.esm\.min\.js$/,
];

http.createServer((request, response) => {
  let pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/') pathname = '/index.html';
  if (request.method !== 'GET' || !allowed.some((pattern) => pattern.test(pathname))) {
    response.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(path.join(root, pathname), (error, data) => {
    if (error) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': `${types[path.extname(pathname)]}; charset=utf-8`,
      'Cache-Control': 'no-store',
    });
    response.end(data);
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`Open http://localhost:${port}`);
});
