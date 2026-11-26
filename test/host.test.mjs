/**
 * 插件 Host 半边的真实路径测试台。
 *
 * 不用 DSH 宿主，而是给插件造一个「只实现 webServer.register 的 ctx」，
 * 把路由真的挂到一个真 node:http 服务器上，然后用真 HTTP 请求打它。
 * 这样测的是插件自己的代码 + 真网关 + 真图片 + 真落盘，只有 DSH 的注入层是替身。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output');

const PORT = 7791;
const BASE = String(process.env.MAGPIE_BASE || 'http://127.0.0.1:3425/v1');

/* ── 假的 webServer：只实现 register，语义照宿主（kind/prefix/exact、重复抛错） ── */
function makeWebServer() {
  const routes = [];
  return {
    register(route) {
      if (!route || !route.path || typeof route.handler !== 'function') throw new Error('bad route');
      if (routes.some((r) => r.kind === route.kind && r.path === route.path)) {
        throw new Error(`duplicate route ${route.kind} ${route.path}`);
      }
      const entry = { ...route, off: false };
      routes.push(entry);
      return () => {
        entry.off = true;
        const i = routes.indexOf(entry);
        if (i >= 0) routes.splice(i, 1);
      };
    },
    dispatch(req, res) {
      const url = new URL(req.url || '/', 'http://x');
      const exact = routes.find((r) => !r.off && r.kind === 'exact' && r.path === url.pathname);
      if (exact) return exact.handler(req, res);
      const pre = routes
        .filter((r) => !r.off && r.kind === 'prefix' && url.pathname.startsWith(r.path))
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (pre) return pre.handler(req, res);
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('unmounted');
    },
    count: () => routes.length,
  };
}

function makeCtx(webServer) {
  const effects = [];
  return {
    webServer,
    get: () => undefined, // 没有 llm / attachments：强制走 HTTP 直连模式
    effect(fn) {
      effects.push(fn);
    },
    effects,
  };
}

/* ── 断言小工具 ── */
let pass = 0;
let fail = 0;
function ok(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}${extra ? '  ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${extra ? '  ' + extra : ''}`);
  }
}

async function main() {
  const webServer = makeWebServer();
  const ctx = makeCtx(webServer);
  apply(ctx, { baseURL: BASE, timeoutMs: 180000 });

  const server = http.createServer((req, res) => webServer.dispatch(req, res));
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${PORT}`;
  console.log(`\n挂载完成，路由数=${webServer.count()}，测试服务 ${origin}\n`);

  const get = async (p, opt) => {
    const r = await fetch(origin + p, { redirect: 'manual', ...opt });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };

  console.log('【静态与路由】');
  {
    const r = await get('/photo-board');
    ok('GET /photo-board → 302', r.status === 302, `→ ${r.headers.get('location')}`);
  }
  {
    const r = await get('/photo-board/');
    ok('GET /photo-board/ → 200 html', r.status === 200 && r.text.includes('<canvas'), `${r.text.length}B`);
  }
  {
    const r = await get('/photo-board/app.js');
    ok('GET /photo-board/app.js → 200', r.status === 200 && r.text.includes("fetch('api/health'"));
  }
  {
    const r = await get('/photo-board/board.js');
    ok('GET /photo-board/board.js → 200', r.status === 200 && r.text.includes('renderBoard'));
  }
  {
    const r = await get('/dsh-photo-board/open');
    ok('GET /dsh-photo-board/open → 302 /photo-board/', r.status === 302 && r.headers.get('location') === '/photo-board/');
  }
  {
    const r = await get('/photo-board/../package.json');
    ok('目录穿越被挡', r.status === 404 || !r.text.includes('dsh-photo-board'), `status=${r.status}`);
  }

  console.log('\n【health / models】');
  {
    const r = await get('/photo-board/api/health');
    const j = JSON.parse(r.text);
    ok('health 200 + app 标识', r.status === 200 && j.app === 'photo-board');
    ok('health 报告 http 通道', j.http && j.http.base === BASE, JSON.stringify(j.http));
    ok('health 报告输出目录', typeof j.outputDir === 'string' && j.outputDir.endsWith('output'));
  }
  {
    const r = await get('/photo-board/api/models');
    const j = JSON.parse(r.text);
    ok('models 拿到视觉模型', r.status === 200 && Array.isArray(j.models) && j.models.length > 0, `${j.models?.length} 个`);
    ok('models 默认值可用', typeof j.default === 'string' && !!j.default, j.default);
  }

  console.log('\n【真图真模型：analyze → 排版数据】');
  const imgPath = path.resolve(ROOT, '..', 'feiyu-room-template', 'public', 'room', 'assets', 'generated', 'bedroom-preview.jpg');
  const buf = fs.readFileSync(imgPath);
  const dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
  let analysis = null;
  {
    const t0 = Date.now();
    const r = await get('/photo-board/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: dataUrl, model: '', source: 'http' }),
    });
    const j = JSON.parse(r.text);
    analysis = j.analysis;
    const ms = Date.now() - t0;
    ok('analyze 200', r.status === 200, `${(ms / 1000).toFixed(1)}s ${j.error || ''}`);
    if (analysis) {
      ok('title 非空', !!analysis.title, analysis.title);
      ok('keywords 5–9 条', analysis.keywords.length >= 5 && analysis.keywords.length <= 9, `${analysis.keywords.length} 条`);
      ok('annotations 5–8 处', analysis.annotations.length >= 5 && analysis.annotations.length <= 8, `${analysis.annotations.length} 处`);
      ok('details 恰好 5 张', analysis.details.length === 5, `${analysis.details.length} 张`);
      ok('light 6 条', analysis.light.length === 6, `${analysis.light.length} 条`);
      ok('中英提示词都在', !!analysis.promptZh && !!analysis.promptEn, `${analysis.promptZh.length}字 / ${analysis.promptEn.split(/\s+/).length}词`);
      const inRange = analysis.annotations.every((a) => a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1);
      ok('标注坐标都在 0–1 内', inRange);
      const boxesOk = analysis.details.every((d) => d.x + d.w <= 1.001 && d.y + d.h <= 1.001);
      ok('细节框不越界', boxesOk);
    }
  }

  console.log('\n【落盘】');
  if (analysis) {
    const tiny = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const r = await get('/photo-board/api/save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ png: 'data:image/png;base64,' + tiny, name: '测试照片.jpg', data: analysis }),
    });
    const j = JSON.parse(r.text);
    ok('save 200', r.status === 200, j.error || '');
    ok('PNG 落盘存在', !!j.png && fs.existsSync(j.png), j.png ? path.basename(j.png) : '');
    ok('JSON 落盘存在', !!j.json && fs.existsSync(j.json));
    if (j.json && fs.existsSync(j.json)) {
      const back = JSON.parse(fs.readFileSync(j.json, 'utf8'));
      ok('JSON 内容可回读', back.title === analysis.title);
      for (const p of [j.png, j.json]) if (p) fs.unlinkSync(p);
    }
  }

  console.log('\n【错误路径】');
  {
    const r = await get('/photo-board/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: 'hello' }),
    });
    ok('非图片数据 → 400', r.status === 400, r.text.slice(0, 60));
  }
  {
    const r = await get('/photo-board/api/nope');
    ok('未知端点 → 404 JSON', r.status === 404 && r.text.includes('no such endpoint'));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
  server.close();
  for (const fn of ctx.effects) fn(); // 模拟 fiber 释放
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('harness 崩了：', e);
  process.exit(2);
});