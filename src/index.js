/**
 * 视觉基因分析板 · DSH Host 半边
 *
 * 职责：在 DSH 自己的 Web 服务里挂一个 /photo-board 前缀路由，提供
 *   1. 静态页面（assets/：index.html + app.js + board.js）
 *   2. 一套 JSON API（health / models / analyze / save / open-folder）
 *
 * 设计要点：
 *   - 模型只负责「看图 → 输出结构化 JSON」，分析板由浏览器端 Canvas 精确排版。
 *     所以这里不需要图片生成模型，也不需要把成千上万字塞回对话。
 *   - 视觉模型调用优先走宿主 llm 服务（跟着用户 profile 里配的 provider，天然可移植）；
 *     没有可用 provider 时退回「显式 baseURL 直连 OpenAI 兼容端点」。
 *   - 所有异常只吞不抛：这条路由挂了不该影响 DSH 主循环。
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import z from '@deepseek-ai/schemastery';
import { SYSTEM_PROMPT, USER_HINT } from './prompt.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');

export const name = 'photo-board';
/** webServer 是硬依赖；llm / attachments 可选（没有就走 HTTP 直连）。 */
export const inject = ['webServer'];

export const Config = z.object({
  enabled: z.boolean().default(true).description('关掉后整条 /photo-board 路由都不挂。'),
  route: z.string().default('/photo-board').description('挂载路径（前缀路由）。'),
  outputDir: z.string().default('').description('PNG/JSON 落盘目录，留空 = 插件目录下的 output/。'),
  provider: z.string().default('').description('llm 模式用的 provider，留空自动挑一个支持图片的。'),
  model: z.string().default('').description('llm 模式用的模型，留空自动挑。'),
  baseURL: z.string().default('').description('HTTP 直连模式的 OpenAI 兼容端点，如 http://127.0.0.1:3425/v1。'),
  apiKey: z.string().default('').description('HTTP 直连模式的 API key（可空）。'),
  httpModel: z.string().default('auto/deepseek-v4.1-flash').description('HTTP 直连模式的默认模型。'),
  maxTokens: z.number().default(8000),
  timeoutMs: z.number().default(180000),
});

const DEFAULT_ROUTE = '/photo-board';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/* ───────── 文件名与清洗 ───────── */

function safeStem(input) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const base = String(input || 'photo').replace(/\.[^.]+$/, '');
  const clean = base.replace(/[^\w\u4e00-\u9fa5.-]/g, '_').replace(/^[.-]+/, '').slice(0, 60) || 'photo';
  return `${clean}-${stamp}`;
}

function stripFence(s) {
  let t = String(s || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  if (t.startsWith('{') && t.endsWith('}')) return t;
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i >= 0 && j > i) return t.slice(i, j + 1);
  return t;
}

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const str = (v, d = '') => (typeof v === 'string' ? v.trim() : v == null ? d : String(v));

/** 把模型输出夹紧成渲染器能吃、且不会画出界的数据。 */
function normalize(d) {
  const o = d && typeof d === 'object' ? d : {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const out = {
    title: str(o.title, '视觉基因解析'),
    subtitle: str(o.subtitle),
    genre: str(o.genre),
    summary: str(o.summary),
    focus: {
      first: str(o.focus?.first),
      second: str(o.focus?.second),
      memory: str(o.focus?.memory),
    },
    keywords: arr(o.keywords)
      .map((k) => ({ label: str(k?.label || k?.name || k), desc: str(k?.desc || k?.description) }))
      .filter((k) => k.label)
      .slice(0, 9),
    annotations: arr(o.annotations)
      .map((a) => ({
        x: clamp(num(a?.x, 0.5), 0.015, 0.985),
        y: clamp(num(a?.y, 0.5), 0.015, 0.985),
        title: str(a?.title),
        text: str(a?.text || a?.desc),
      }))
      .filter((a) => a.title)
      .slice(0, 8),
    composition: {
      method: str(o.composition?.method, '三分法'),
      notes: arr(o.composition?.notes).map((s) => str(s)).filter(Boolean).slice(0, 3),
      camera: arr(o.composition?.camera).map((s) => str(s)).filter(Boolean).slice(0, 3),
    },
    details: arr(o.details)
      .map((x) => {
        const rx = clamp(num(x?.x, 0.1), 0, 0.96);
        const ry = clamp(num(x?.y, 0.1), 0, 0.96);
        return {
          x: rx,
          y: ry,
          w: clamp(num(x?.w, 0.2), 0.05, 1 - rx),
          h: clamp(num(x?.h, 0.2), 0.05, 1 - ry),
          title: str(x?.title),
          desc: str(x?.desc || x?.text),
        };
      })
      .filter((x) => x.title)
      .slice(0, 5),
    light: arr(o.light)
      .map((x) => ({ label: str(x?.label || x?.name), desc: str(x?.desc || x?.description) }))
      .filter((x) => x.label)
      .slice(0, 6),
    paletteNote: str(o.paletteNote),
    promptZh: str(o.promptZh),
    promptEn: str(o.promptEn),
  };
  // 反推提示词兜底：强制带构图开头（模型偶尔忘写构图词）、压长度
  const zh = out.promptZh;
  if (zh) {
    const COMPO = /(中心构图|三分法|对称构图|对角线|引导线|消失点|框架式|负空间|曲线构图|中心轴线|对称结构|斜向透视|正面平视|平视|俯视|仰视|微俯视|特写|半身|全身|全景|中景|近景|构图|机位|取景|透视|视角)/;
    if (!COMPO.test(zh)) out.promptZh = `画面采用${out.composition.method || '中心构图'}，${zh}`;
    if (zh.length > 150) {
      const cut = out.promptZh.slice(0, 150);
      const dot = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('，'), cut.lastIndexOf('；'));
      out.promptZh = dot > 60 ? cut.slice(0, dot + 1) : cut;
    }
  }
  const en = out.promptEn;
  if (en) {
    const COMPO_EN = /(composition|centered|centre|rule of thirds|symmetrical|symmetry|diagonal|leading line|vanishing|framed|negative space|curved|waist-up|full-body|full body|close-up|closeup|close up|portrait|wide shot|top-down|topdown|aerial|eye-level|eye level|low angle|high angle|overhead|perspective|frontal|three-quarter|profile view|bird|fisheye|panorama|landscape orientation|portrait orientation)/i;
    if (!COMPO_EN.test(en)) {
      const m = (out.composition.method || 'centered composition');
      const enMap = { '三分法': 'rule-of-thirds', '中心轴线': 'centered', '对称结构': 'symmetrical', '对角线': 'diagonal', '引导线': 'leading-line', '消失点': 'one-point-perspective', '框架式': 'framed', '曲线': 'curved', '负空间': 'negative-space' };
      out.promptEn = `${enMap[m] || 'centered composition'} composition, ` + en;
    }
    const words = en.split(/\s+/).length;
    if (words > 95) {
      const parts = en.split(/(?<=[,.])\s+/);
      let acc = '';
      for (const p of parts) { if ((acc + ' ' + p).split(/\s+/).length > 95) break; acc = acc ? acc + ' ' + p : p; }
      out.promptEn = acc || en;
    }
  }
  if (!out.composition.notes.length) out.composition.notes = [str(o.composition?.note)];
  if (!out.composition.camera.length) out.composition.camera = [str(o.composition?.cameraNote)];
  return out;
}

function parseModelJson(content) {
  const clean = stripFence(content);
  try {
    return { parsed: JSON.parse(clean), raw: clean };
  } catch (e) {
    throw new Error(`模型输出不是合法 JSON：${e.message}｜片段：${clean.slice(0, 160)}`);
  }
}

/* ───────── HTTP 小工具 ───────── */

function json(res, code, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(s);
}

function readBody(req, limit = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isLoopback(req) {
  const a = req.socket?.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

/* ───────── 插件本体 ───────── */

export function apply(ctx, config) {
  const cfg = { ...Config({}), ...(config || {}) };
  if (!cfg.enabled) return;

  const ROUTE = normalizeRoute(cfg.route);
  const webServer = ctx.webServer;
  if (!webServer || typeof webServer.register !== 'function') return;

  const outputDir = () => (cfg.outputDir ? path.resolve(cfg.outputDir) : path.join(ROOT, 'output'));

  const getLlm = () => (typeof ctx.get === 'function' ? ctx.get('llm') : undefined);
  const getAttachments = () => (typeof ctx.get === 'function' ? ctx.get('attachments') : undefined);

  /* ── 模型侧：llm 服务优先，HTTP 直连兜底 ── */

  async function pickRoute(preferred) {
    const llm = getLlm();
    if (!llm) return null;
    let providers = [];
    try {
      providers = llm.listProviders() || [];
    } catch {
      providers = [];
    }
    if (!providers.length) return null;

    const order = cfg.provider
      ? providers.filter((p) => p.id === cfg.provider)
      : providers;
    for (const p of order) {
      let models = [];
      try {
        models = (await llm.listModels(p.id)) || [];
      } catch {
        models = [];
      }
      const vision = models.filter((m) => (m.inputModalities || []).includes('image'));
      if (!vision.length) continue;
      const hitsPreferred = preferred && vision.find((m) => m.id === preferred || `${p.id}/${m.id}` === preferred);
      const chosen = cfg.model
        ? vision.find((m) => m.id === cfg.model) || null
        : hitsPreferred || vision[0];
      if (chosen) return { provider: p.id, model: chosen.id, via: 'llm' };
    }
    return null;
  }

  async function analyzeViaLlm({ dataUrl, modelId }) {
    const llm = getLlm();
    const attachments = getAttachments();
    if (!llm) throw new Error('宿主没有 llm 服务');
    if (!attachments) throw new Error('宿主没有 attachments 服务（无法把图片送进模型）');

    const route = await pickRoute(modelId);
    if (!route) throw new Error('llm 服务里没有可用的视觉模型（没有 provider 或没有支持图片输入的模型）');

    const m = /^data:(image\/[a-z+]+);base64,(.*)$/s.exec(dataUrl);
    if (!m) throw new Error('图片不是 data:image/...;base64 格式');
    const mediaType = m[1];
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mediaType)) {
      throw new Error(`不支持的图片类型：${mediaType}`);
    }
    const bytes = Buffer.from(m[2], 'base64');
    const ref = await attachments.saveImage({
      data: new Uint8Array(bytes),
      mediaType,
      name: 'photo',
    });

    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.timeoutMs);
    let text = '';
    try {
      const stream = llm.stream({
        provider: route.provider,
        model: route.model,
        system: SYSTEM_PROMPT,
        temperature: 0.35,
        maxTokens: cfg.maxTokens,
        signal: ac.signal,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: USER_HINT },
              { type: 'image', attachment: ref },
            ],
          },
        ],
      });
      let failure = null;
      for await (const chunk of stream) {
        if (!chunk || typeof chunk !== 'object') continue;
        if (chunk.type === 'text-delta') text += chunk.text || '';
        else if (chunk.type === 'finish') {
          const kind = chunk.reason?.kind;
          if (kind === 'error' || kind === 'aborted') {
            failure = chunk.reason?.failure?.message || kind;
          } else if (kind === 'max-tokens') {
            failure = '模型输出被 max-tokens 截断（把 maxTokens 调大）';
          }
        }
      }
      if (failure) throw new Error(`模型调用失败：${failure}`);
    } finally {
      clearTimeout(timer);
    }
    if (!text.trim()) throw new Error('模型没有返回内容');
    const { parsed, raw } = parseModelJson(text);
    return {
      analysis: normalize(parsed),
      ms: Date.now() - t0,
      raw,
      model: `${route.provider}/${route.model}`,
    };
  }

  async function analyzeViaHttp({ dataUrl, modelId }) {
    const base = String(cfg.baseURL || '').replace(/\/+$/, '');
    if (!base) throw new Error('没有可用的模型通道：llm 服务里没有视觉模型，也没配 baseURL');
    const model = modelId || cfg.httpModel;
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.timeoutMs);
    let res, body;
    try {
      res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        signal: ac.signal,
        body: JSON.stringify({
          model,
          temperature: 0.35,
          max_tokens: cfg.maxTokens,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user',
              content: [
                { type: 'text', text: USER_HINT },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
      });
      body = await res.text();
    } finally {
      clearTimeout(timer);
    }

    let j;
    try {
      j = JSON.parse(body);
    } catch {
      throw new Error(`网关返回非 JSON（HTTP ${res.status}）：${String(body).slice(0, 200)}`);
    }
    if (j.error) throw new Error(`模型调用失败：${j.error.message || JSON.stringify(j.error)}`);
    const content = j.choices?.[0]?.message?.content;
    if (!content) throw new Error(`模型没有返回内容（finish_reason=${j.choices?.[0]?.finish_reason}）`);
    const { parsed, raw } = parseModelJson(content);
    return { analysis: normalize(parsed), ms: Date.now() - t0, raw, model: j.model || model };
  }

  async function listModels() {
    const out = [];
    const llm = getLlm();
    let llmTried = false;
    if (llm) {
      let providers = [];
      try {
        providers = llm.listProviders() || [];
      } catch {
        providers = [];
      }
      if (providers.length) llmTried = true;
      for (const p of providers) {
        let models = [];
        try {
          models = (await llm.listModels(p.id)) || [];
        } catch {
          models = [];
        }
        for (const m of models) {
          if (!(m.inputModalities || []).includes('image')) continue;
          out.push({ id: `${p.id}/${m.id}`, label: m.name || m.id, group: p.name || p.id, source: 'llm' });
        }
      }
    }
    const base = String(cfg.baseURL || '').replace(/\/+$/, '');
    if (base && (cfg.forceHttp || !llmTried || !out.length)) {
      try {
        const r = await fetch(`${base}/models`, { signal: AbortSignal.timeout(8000) });
        const j = await r.json();
        for (const m of j.data || []) {
          if (!(m.modalities?.input || []).includes('image')) continue;
          const id = m.id;
          if (out.some((x) => x.id === id)) continue;
          out.push({ id, label: m.magpie_label || m.display_name || id, group: String(id).split('/')[0], source: 'http' });
        }
      } catch (e) {
        if (!out.length) return { models: [], error: `模型列表拉取失败：${e.message}` };
      }
    }
    // 排序：先把平时验证过好用的放前面，再 auto/*，最后其余
    const PREF = ['auto/deepseek-v4.1-flash', 'auto/qwen3.8-flash', 'auto/kimi-k3.1-pro', 'auto/glm-5.3', 'auto/gpt-5.5'];
    const rank = (id) => {
      const i = PREF.indexOf(id);
      if (i >= 0) return i;
      return id.startsWith('auto/') ? 100 : 200;
    };
    out.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
    return { models: out, default: out[0]?.id || cfg.httpModel };
  }

  /* ── 路由 ── */

  async function api(rest, req, res, url) {
    const method = req.method || 'GET';

    if (rest === 'health') {
      const llm = getLlm();
      let providers = [];
      try {
        providers = llm?.listProviders?.() || [];
      } catch {
        providers = [];
      }
      const base = String(cfg.baseURL || '').replace(/\/+$/, '');
      let httpOk = null;
      if (base) {
        try {
          const r = await fetch(`${base}/models`, { signal: AbortSignal.timeout(4000) });
          httpOk = r.ok;
        } catch {
          httpOk = false;
        }
      }
      return json(res, 200, {
        app: 'photo-board',
        ok: true,
        version: '0.1.0',
        pid: process.pid,
        llm: { ready: providers.length > 0, providers: providers.map((p) => p.id) },
        http: { base: base || null, ok: httpOk },
        outputDir: outputDir(),
      });
    }

    if (rest === 'models') {
      const r = await listModels();
      return json(res, 200, r);
    }

    if (rest === 'analyze' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const dataUrl = String(body.image || '');
      if (!dataUrl.startsWith('data:image/')) return json(res, 400, { error: '缺少图片数据' });
      const wanted = String(body.model || '').trim();
      const source = String(body.source || '').trim();
      const preferHttp = source === 'http';
      try {
        const out = preferHttp
          ? await analyzeViaHttp({ dataUrl, modelId: wanted })
          : await analyzeViaLlm({ dataUrl, modelId: wanted }).catch(async (e) => {
              // llm 走不通但有 HTTP 兜底时，不让用户的等待白费
              if (!cfg.baseURL || source === 'llm') throw e;
              return analyzeViaHttp({ dataUrl, modelId: '' });
            });
        return json(res, 200, out);
      } catch (e) {
        return json(res, 502, { error: e.message, model: wanted || null });
      }
    }

    if (rest === 'save' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const b64 = String(body.png || '').replace(/^data:image\/png;base64,/, '');
      if (!b64) return json(res, 400, { error: '缺少 png' });
      if (!isLoopback(req)) return json(res, 403, { error: '只允许本机调用' });
      const dir = outputDir();
      await fs.mkdir(dir, { recursive: true });
      const stem = safeStem(body.name);
      const abs = path.join(dir, stem + '.png');
      const buf = Buffer.from(b64, 'base64');
      await fs.writeFile(abs, buf);
      let jsonPath = null;
      if (body.data) {
        jsonPath = path.join(dir, stem + '.json');
        await fs.writeFile(jsonPath, JSON.stringify(body.data, null, 2), 'utf8');
      }
      return json(res, 200, { ok: true, dir, png: abs, json: jsonPath, bytes: buf.length });
    }

    if (rest === 'open-folder' && method === 'POST') {
      if (!isLoopback(req)) return json(res, 403, { error: '只允许本机调用' });
      const dir = outputDir();
      await fs.mkdir(dir, { recursive: true });
      openPath(dir);
      return json(res, 200, { ok: true, dir });
    }

    if (rest === 'load' && method === 'POST') {
      if (!isLoopback(req)) return json(res, 403, { error: '只允许本机调用' });
      const body = JSON.parse((await readBody(req)) || '{}');
      const p = String(body.path || '').trim();
      if (!p) return json(res, 400, { error: '缺少 path' });
      const abs = path.resolve(p);
      const buf = await fs.readFile(abs);
      const mime = MIME[path.extname(abs).toLowerCase()];
      if (!mime || !mime.startsWith('image/')) return json(res, 400, { error: '不是图片文件' });
      if (buf.length > 30 * 1024 * 1024) return json(res, 400, { error: '图片过大（>30MB）' });
      return json(res, 200, { dataUrl: `data:${mime};base64,${buf.toString('base64')}`, name: path.basename(abs) });
    }

    return json(res, 404, { error: 'no such endpoint' });
  }

  async function serveStatic(rel, res) {
    if (rel === '/' || rel === '') rel = '/index.html';
    const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
    const abs = path.join(ASSETS, safe);
    if (!abs.startsWith(ASSETS)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('forbidden');
      return;
    }
    let buf;
    try {
      buf = await fs.readFile(abs);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(buf);
  }

  async function handler(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (!url.pathname.startsWith(ROUTE)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      let rest = url.pathname.slice(ROUTE.length);
      if (rest === '') {
        // 只有「没带尾斜杠」时才补上：页面里的相对路径 api/xxx 才能落在 /photo-board/api/xxx 上。
        // 注意 '/photo-board/' 不能再跳回自己，否则就是死循环。
        res.writeHead(302, { location: `${ROUTE}/${url.search || ''}` });
        res.end();
        return;
      }
      if (rest.startsWith('/api/')) {
        await api(rest.slice(5), req, res, url);
        return;
      }
      await serveStatic(rest, res);
    } catch (e) {
      try {
        json(res, 500, { error: e?.message || String(e) });
      } catch {
        /* 响应已经发出就什么也不做 */
      }
    }
  }

  const off = webServer.register({ kind: 'prefix', path: ROUTE, handler });

  // 固定出口：客户端按钮只管打到这个地址，路由改了也不用改客户端
  let offAlias = null;
  try {
    offAlias = webServer.register({
      kind: 'exact',
      path: '/dsh-photo-board/open',
      handler(req, res) {
        res.writeHead(302, { location: `${ROUTE}/`, 'cache-control': 'no-store' });
        res.end();
      },
    });
  } catch {
    offAlias = null;
  }

  const dispose = () => {
    try {
      off?.();
    } catch {
      /* 忽略 */
    }
    try {
      offAlias?.();
    } catch {
      /* 忽略 */
    }
  };
  if (typeof ctx.effect === 'function') ctx.effect(() => dispose);
  else if (typeof ctx.on === 'function') ctx.on('dispose', dispose);
  return dispose;
}

function normalizeRoute(r) {
  let s = String(r || DEFAULT_ROUTE).trim();
  if (!s.startsWith('/')) s = '/' + s;
  s = s.replace(/\/+$/, '');
  return s || DEFAULT_ROUTE;
}

function openPath(target) {
  const opts = { detached: true, stdio: 'ignore' };
  if (process.platform === 'win32') spawn('explorer', [target], opts).unref();
  else if (process.platform === 'darwin') spawn('open', [target], opts).unref();
  else spawn('xdg-open', [target], opts).unref();
}

export default { name, inject, Config, apply };