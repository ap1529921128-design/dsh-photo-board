/**
 * 视频版的真实路径测试台。
 *
 * 和 host.test.mjs 同一套路：造一个只实现 webServer.register 的 ctx，把真 HTTP 服务器跑起来，
 * 打真实端点 + 真实网关 + 真实视频文件。只有 DSH 的注入层是替身。
 *
 * 重点验三件事：
 *   1. /media/ 的 Range 流式（<video> 拖进度条靠它，没 206 就抽不了帧）
 *   2. /api/analyze-video 把「实测分镜区间」原样落进 analysis.segments，模型写的时间码一律被丢掉
 *   3. 视频版的静态资源都能取到
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PORT = 7792;
const BASE = String(process.env.MAGPIE_BASE || 'http://127.0.0.1:3425/v1');
const VIDEO = process.env.TEST_VIDEO || '';
const SHEET_SRC =
  process.env.TEST_SHEET || 'D:/yuyuchajian/feiyu-room-template/public/room/assets/generated/bedroom-preview.jpg';

function makeWebServer() {
  const routes = [];
  return {
    register(route) {
      if (routes.some((r) => r.kind === route.kind && r.path === route.path)) throw new Error('dup');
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
      res.writeHead(404);
      res.end('unmounted');
    },
  };
}

const ctx = {
  webServer: null,
  get: () => undefined, // 没有 llm：强制走 HTTP 直连
  effect() {},
};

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
  ctx.webServer = webServer;
  apply(ctx, { baseURL: BASE, timeoutMs: 240000 });
  const server = http.createServer((req, res) => webServer.dispatch(req, res));
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${PORT}`;
  console.log(`\n视频版测试台 ${origin}\n`);

  const get = async (p, opt) => {
    const r = await fetch(origin + p, { redirect: 'manual', ...opt });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, headers: r.headers, buf, text: buf.toString('utf8') };
  };

  console.log('【静态资源】');
  {
    const r = await get('/photo-board/video.html');
    ok('video.html 200', r.status === 200 && r.text.includes('视频视听基因拆解'), `${r.buf.length}B`);
  }
  {
    const r = await get('/photo-board/video-app.js');
    ok('video-app.js 200', r.status === 200 && r.text.includes("fetch('api/analyze-video'"));
  }
  {
    const r = await get('/photo-board/video.js');
    ok('video.js 200', r.status === 200 && r.text.includes('extractVideo'));
  }
  {
    const r = await get('/photo-board/board-video.js');
    ok('board-video.js 200', r.status === 200 && r.text.includes('renderVideoBoard'));
  }
  {
    const r = await get('/photo-board/');
    ok('照片版页面仍有「视频版」入口', r.status === 200 && r.text.includes('video.html'));
  }

  console.log('\n【/media/ 流式与 Range】');
  const hasVideo = !!VIDEO && fs.existsSync(VIDEO);
  if (!hasVideo) {
    console.log('  ⚠️ 跳过：请用 TEST_VIDEO=<本地视频路径> node test/video.test.mjs 指定测试片');
  } else {
    const size = fs.statSync(VIDEO).size;
    const q = '/photo-board/media/?path=' + encodeURIComponent(VIDEO);
    {
      const r = await get(q);
      ok('完整 GET → 200', r.status === 200, `content-length=${r.headers.get('content-length')}`);
      ok('accept-ranges: bytes', r.headers.get('accept-ranges') === 'bytes');
      ok('content-length = 文件大小', Number(r.headers.get('content-length')) === size, `${size}B`);
      ok('content-type 是 video/*', String(r.headers.get('content-type')).startsWith('video/'));
    }
    {
      const r = await get(q, { headers: { range: 'bytes=0-1023' } });
      ok('Range → 206', r.status === 206, r.headers.get('content-range') || '');
      ok('content-range 正确', r.headers.get('content-range') === `bytes 0-1023/${size}`);
      ok('range 只回 1024 字节', r.buf.length === 1024, `${r.buf.length}B`);
    }
    {
      const r = await get(q, { headers: { range: `bytes=${size - 100}-` } });
      ok('尾部 Range → 206', r.status === 206 && r.buf.length === 100, `${r.buf.length}B`);
    }
    {
      const r = await get('/photo-board/media/?path=' + encodeURIComponent(`${ROOT}/package.json`));
      ok('非视频扩展名 → 400', r.status === 400);
    }
    {
      const r = await get('/photo-board/media/?path=' + encodeURIComponent('C:/nope/none.mp4'));
      ok('不存在的文件 → 404', r.status === 404);
    }
    {
      const r = await get('/photo-board/media/');
      ok('缺 path → 400', r.status === 400);
    }
  }

  console.log('\n【/api/analyze-video：实测时间码必须赢】');
  const segs = [
    { t: 0.5, len: 4.25 },
    { t: 4.75, len: 6.5 },
  ];
  const meta = { duration: 11.25, w: 576, h: 1024, cuts: 1, avgLen: 5.375, bpm: 72 };
  const sheet = `data:image/jpeg;base64,${fs.readFileSync(SHEET_SRC).toString('base64')}`;
  {
    const r = await fetch(`${origin}/photo-board/api/analyze-video`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sheet, meta, segs, model: 'auto/deepseek-v4.1-flash' }),
    });
    const j = await r.json();
    ok('HTTP 200', r.status === 200, r.status === 200 ? `${j.ms}ms · ${j.model}` : JSON.stringify(j).slice(0, 180));
    const a = j.analysis;
    if (!a) {
      ok('返回 analysis', false, JSON.stringify(j).slice(0, 180));
    } else {
      ok('segments 条数 = 实测段数', a.segments?.length === segs.length, `${a.segments?.length}`);
      ok('t/len 用实测值', a.segments?.[0]?.t === 0.5 && a.segments?.[1]?.len === 6.5);
      ok('雷达六项齐全', Object.keys(a.radar || {}).length === 6);
      ok('stillDesignLaw 3 条以内', Array.isArray(a.stillDesignLaw) && a.stillDesignLaw.length <= 3);
      ok('motionCouplingLaw 3 条以内', Array.isArray(a.motionCouplingLaw) && a.motionCouplingLaw.length <= 3);
      ok('技法胶囊 6 条以内', Array.isArray(a.techniqueCapsules) && a.techniqueCapsules.length <= 6);
      ok('三段提示词都在', !!(a.prompts?.image && a.prompts?.video && a.prompts?.recipe));
      ok('标题非空', !!a.title, a.title);
      console.log(`     title=${a.title} | genreRoute=${String(a.genreRoute).slice(0, 30)} | promptZh/En 共 ${a.prompts.image.length + a.prompts.video.length} 字`);
    }
  }
  {
    const r = await get('/photo-board/api/analyze-video', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sheet, meta, segs: [] }),
    });
    ok('segs 为空 → 400', r.status === 400, r.text);
  }
  {
    const r = await get('/photo-board/api/analyze-video', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sheet: 'data:text/plain;base64,aaa', meta, segs }),
    });
    ok('sheet 非图片 → 400', r.status === 400, r.text);
  }

  await new Promise((r) => server.close(r));
  console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('测试台崩溃：', e);
  process.exit(1);
});