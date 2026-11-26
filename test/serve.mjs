/**
 * 不开 DSH，直接把插件路由挂到一个本地端口，用来在浏览器里点真界面。
 * 这是开发/自测用的脚手架，装进 DSH 之后不需要它。
 *
 *   node test/serve.mjs            # 默认 7791
 *   PORT=7800 node test/serve.mjs
 */
import http from 'node:http';
import { apply } from '../src/index.js';

const PORT = Number(process.env.PORT || 7791);

const routes = [];
const webServer = {
  register(route) {
    if (routes.some((r) => r.kind === route.kind && r.path === route.path)) throw new Error('duplicate');
    const entry = route;
    routes.push(entry);
    return () => {
      const i = routes.indexOf(entry);
      if (i >= 0) routes.splice(i, 1);
    };
  },
};

apply(
  { webServer, get: () => undefined, effect() {} },
  { baseURL: process.env.MAGPIE_BASE || 'http://127.0.0.1:3425/v1' },
);

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  const exact = routes.find((r) => r.kind === 'exact' && r.path === url.pathname);
  if (exact) return exact.handler(req, res);
  const pre = routes
    .filter((r) => r.kind === 'prefix' && url.pathname.startsWith(r.path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (pre) return pre.handler(req, res);
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not mounted');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`photo-board 已挂到 http://127.0.0.1:${PORT}/photo-board/`);
});