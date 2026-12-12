import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = path.dirname(fileURLToPath(import.meta.url));
const production = process.argv.includes('--production');
const port = Number(process.env.PORT || 4310);
const upstream = 'https://llm.aigokey.com/v1';
const vite = production ? null : await (await import('vite')).createServer({
  root,
  server: { middlewareMode: true },
  appType: 'spa',
});
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function allowedApiPath(pathname, method) {
  if (method === 'POST') return /^\/api\/images\/(generations|edits)(\/async)?$/.test(pathname);
  return method === 'GET' && (pathname === '/api/models' || /^\/api\/images\/tasks\/[a-zA-Z0-9_-]+$/.test(pathname));
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  if (url.pathname.startsWith('/api/')) {
    response.setHeader('Cache-Control', 'no-store');
    if (!allowedApiPath(url.pathname, request.method)) {
      response.writeHead(404).end(JSON.stringify({ error: { message: '接口不存在' } }));
      return;
    }
    const origin = request.headers.origin;
    if (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) {
      response.writeHead(403).end(JSON.stringify({ error: { message: '请求来源不匹配' } }));
      return;
    }
    if (!/^Bearer \S+$/.test(request.headers.authorization || '')) {
      response.writeHead(401).end(JSON.stringify({ error: { message: '请先设置 API Key' } }));
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30 * 60 * 1000);
    response.on('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 100 * 1024 * 1024) {
          response.writeHead(413).end(JSON.stringify({ error: { message: '单次上传总大小不能超过 100 MB' } }));
          return;
        }
        chunks.push(chunk);
      }
      const result = await fetch(upstream + url.pathname.slice(4), {
        method: request.method,
        headers: {
          Authorization: request.headers.authorization,
          ...(request.headers['content-type'] ? { 'Content-Type': request.headers['content-type'] } : {}),
        },
        body: request.method === 'POST' ? Buffer.concat(chunks) : undefined,
        signal: controller.signal,
        redirect: 'error',
      });
      response.writeHead(result.status, { 'Content-Type': result.headers.get('content-type') || 'application/json' });
      if (result.body) await pipeline(Readable.fromWeb(result.body), response);
      else response.end();
    } catch (error) {
      if (!response.destroyed && !response.headersSent) {
        response.writeHead(502, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: error.name === 'AbortError' ? '等待接口超时，任务可能仍在服务端运行。请检查服务商记录。' : '连接生图服务失败，请检查网络和服务商状态。' } }));
      }
    } finally {
      clearTimeout(timer);
    }
    return;
  }
  if (vite) {
    vite.middlewares(request, response);
    return;
  }
  try {
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const target = path.resolve(root, 'dist', relative);
    if (!target.startsWith(path.join(root, 'dist') + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    const data = await readFile(target);
    response.writeHead(200, { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream' }).end(data);
  } catch {
    response.writeHead(404).end('页面不存在');
  }
});
server.requestTimeout = 0;
server.listen(port, '127.0.0.1', () => console.log(`BatchArt AI running at http://127.0.0.1:${port}`));
