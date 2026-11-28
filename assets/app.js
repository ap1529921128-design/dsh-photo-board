import { renderBoard } from './board.js';

const $ = (id) => document.getElementById(id);
const el = {
  dot: $('dot'), statusText: $('statusText'),
  dropwrap: $('dropwrap'), drop: $('drop'), work: $('work'),
  shot: $('shot'), fileName: $('fileName'),
  model: $('model'), run: $('run'), reload: $('reload'), fromPath: $('fromPath'),
  pathRow: $('pathRow'), pathInput: $('pathInput'), picker: $('picker'),
  prog: $('prog'), stage: $('stage'), elapsed: $('elapsed'), err: $('err'),
  empty: $('empty'), canvasbox: $('canvasbox'), board: $('board'),
  meta: $('meta'), actions: $('actions'), dl: $('dl'), copy: $('copy'), savejson: $('savejson'),
  swatches: $('swatches'),
  toast: $('toast'), banner: $('banner'), saved: $('saved'), openfolder: $('openfolder'),
};

function showBanner(html) {
  if (!el.banner) return;
  el.banner.innerHTML = html;
  el.banner.classList.add('on');
}
function hideBanner() {
  if (!el.banner) return;
  el.banner.classList.remove('on');
  el.banner.textContent = '';
}

const state = { image: null, dataUrl: null, name: '', analysis: null, busy: false, t0: 0, timer: null, offline: false };

/* 双击 index.html（file:// 打开）时页面能显示、但每个 fetch 都会 failed to fetch，
   以前这一步没有任何提示，用户只会看到"无论选什么模型都失败"。这里直接说清楚。 */
const IS_FILE = location.protocol === 'file:';
if (IS_FILE) {
  state.offline = true;
  document.documentElement.classList.add('no-server');
}

/* ───────── 小工具 ───────── */

function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.toast.classList.remove('on'), 1900);
}
function showErr(msg) {
  el.err.textContent = msg;
  el.err.classList.add('on');
}
function clearErr() { el.err.classList.remove('on'); el.err.textContent = ''; }

/* 把浏览器的原始报错翻成人话。
   以前直接显示 "Failed to fetch"，用户看到只会以为是"模型都不行"，
   而真实原因几乎都是：①双击 html 用 file:// 打开；②本地服务已退出/换了端口。 */
function friendly(e) {
  const msg = (e && e.message) || String(e);
  if (IS_FILE) {
    return '这个页面是双击打开的（file://），浏览器不允许它访问本地服务。请关掉它，双击 photo-board 目录里的「启动.bat」，用自动打开的 http://127.0.0.1:7788 访问。';
  }
  if (/failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(msg)) {
    return '连不上本地服务（请求根本没到）。服务可能已经退出，或跑在另一个端口上。请重新双击「启动.bat」；页面已经开着的话刷新一下即可。';
  }
  return msg;
}

/* ───────── 网关状态 ───────── */

async function health() {
  if (IS_FILE) {
    el.dot.className = 'dot bad';
    el.statusText.textContent = '本地服务未连接';
    return;
  }
  try {
    const r = await fetch('api/health', { cache: 'no-store' });
    const j = await r.json();
    state.offline = false;
    hideBanner();
    if (j.gateway === 'ok') {
      el.dot.className = 'dot ok';
      el.statusText.textContent = '模型网关已连接';
    } else {
      el.dot.className = 'dot bad';
      el.statusText.textContent = '模型网关不可用 · ' + j.gateway;
      showBanner(`本地服务在，但模型网关 <b>${j.gateway}</b> 没通（${j.base}）。网关起来后刷新本页即可。`);
    }
  } catch {
    state.offline = true;
    el.dot.className = 'dot bad';
    el.statusText.textContent = '本地服务未响应';
    showBanner('连不上本地服务，所以点生成一定失败。<b>请重新双击 photo-board 目录里的「启动.bat」</b>，再刷新本页（或直接用新弹出来的那个窗口）。');
  }
}

async function loadModels() {
  try {
    const r = await fetch('api/models');
    const j = await r.json();
    const list = j.models || [];
    const pref = ['auto/deepseek-v4.1-flash', 'auto/qwen3.8-flash', 'auto/kimi-k3.1-pro', 'auto/glm-5.3', 'auto/gpt-5.5'];
    list.sort((a, b) => {
      const ga = a.id.startsWith('gemini/') ? -1 : 0; // gemini 组永远排最前（专业视觉模型）
      const gb = b.id.startsWith('gemini/') ? -1 : 0;
      if (ga !== gb) return ga - gb;
      const ia = pref.indexOf(a.id), ib = pref.indexOf(b.id);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.id.startsWith('auto/') === b.id.startsWith('auto/') ? a.id.localeCompare(b.id) : a.id.startsWith('auto/') ? -1 : 1;
    });
    el.model.innerHTML = '';
    for (const m of list) {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.label || m.id;
      o.title = m.label || m.id;
      if (m.id === j.default) o.selected = true;
      el.model.appendChild(o);
    }
    if (!list.length) {
      const o = document.createElement('option');
      o.value = j.default; o.textContent = j.default;
      el.model.appendChild(o);
    }
    if (j.error) {
      // 服务在，但网关没起来：也要说清楚，别让用户以为是"模型都不行"
      const o = document.createElement('option');
      o.value = j.default; o.textContent = `${j.default}（网关未就绪）`;
      el.model.appendChild(o);
    }
  } catch {
    state.offline = true;
    el.model.innerHTML = '';
    const o = document.createElement('option');
    o.value = ''; o.textContent = '（本地服务未连接）';
    el.model.appendChild(o);
  }
}

/* ───────── 载入图片 ───────── */

const MAXEDGE = 1600;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

async function acceptImage(dataUrl, name) {
  const img = await loadImage(dataUrl);
  const s = Math.min(1, MAXEDGE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * s));
  const h = Math.max(1, Math.round(img.height * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  const small = c.toDataURL('image/jpeg', 0.92);

  state.image = await loadImage(small);
  state.dataUrl = small;
  state.name = name || 'clipboard.jpg';
  state.analysis = null;

  // 清掉上一张的色板预览
  if (el.swatches) { el.swatches.classList.remove('on'); el.swatches.innerHTML = ''; }

  el.shot.src = small;
  el.fileName.textContent = `${state.name}`;
  el.dropwrap.style.display = 'none';
  el.work.classList.add('on');
  el.empty.style.display = 'grid';
  el.canvasbox.style.display = 'none';
  el.meta.style.display = 'none';
  el.actions.style.display = 'none';
  clearErr();
}

function fileToDataUrl(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(new Error('读取文件失败'));
    fr.readAsDataURL(file);
  });
}

async function handleFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) return showErr('这不是图片文件');
  try {
    clearErr();
    await acceptImage(await fileToDataUrl(file), file.name);
  } catch (e) { showErr(e.message); }
}

/* ───────── 进度 ───────── */

const STAGES = [
  '正在读图…',
  '识别主体与视觉关系…',
  '解析构图与机位…',
  '提取光影与色彩…',
  '裁切关键细节…',
  '撰写反推提示词…',
  '排版分析板…',
];

function startProg() {
  state.t0 = Date.now();
  el.prog.classList.add('on');
  el.run.disabled = true;
  let i = 0;
  el.stage.textContent = STAGES[0];
  el.elapsed.textContent = '0s';
  state.timer = setInterval(() => {
    const sec = Math.floor((Date.now() - state.t0) / 1000);
    el.elapsed.textContent = sec + 's';
    const want = Math.min(STAGES.length - 1, Math.floor(sec / 5));
    if (want !== i) { i = want; el.stage.textContent = STAGES[i]; }
  }, 250);
}
function stopProg() {
  clearInterval(state.timer);
  el.prog.classList.remove('on');
  el.run.disabled = false;
}

/* ───────── 生成 ───────── */

async function generate() {
  if (state.busy || !state.dataUrl) return;
  state.busy = true;
  clearErr();
  startProg();

  try {
    const r = await fetch('api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: state.dataUrl, model: el.model.value }),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);

    el.stage.textContent = '排版分析板…';

    // 让浏览器有机会刷新 UI
    await new Promise((res) => setTimeout(res, 30));
    const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
    const rendered = renderBoard(el.board, {
      data: j.analysis,
      image: state.image,
      scale: 2,
      meta: `${j.model || el.model.value}  ·  ${stamp}`,
    });

    // 把本地采样的六色板并进分析数据（模型看不见色板，色板是本地像素算的），
    // 导出 JSON / 自动落盘 / 下载的 JSON 里都带着它
    state.analysis = {
      ...j.analysis,
      palette: (rendered.palette || []).map((p) => ({
        hex: p.hex, name: p.name, use: p.use,
        weight: Math.round((p.weight || 0) * 1000) / 1000,
      })),
      paletteNote: j.analysis.paletteNote || '',
      meta: { model: j.model || el.model.value, image: state.name || '', generatedAt: new Date().toISOString(), size: '3200x1800' },
    };

    el.empty.style.display = 'none';
    el.canvasbox.style.display = 'block';
    el.actions.style.display = 'grid';

    el.meta.style.display = 'flex';
    el.meta.innerHTML = [
      ['题材', j.analysis.genre || '—'],
      ['关键词', `${j.analysis.keywords.length} 条`],
      ['标注', `${j.analysis.annotations.length} 处`],
      ['细节', `${j.analysis.details.length} 张`],
      ['耗时', `${(j.ms / 1000).toFixed(1)}s`],
      ['尺寸', '3200 × 1800'],
    ].map(([k, v]) => `<span class="chip">${k} <b>${v}</b></span>`).join('');

    // 色板预览行：点一下复制 HEX
    if (el.swatches) {
      const pal = (state.analysis && state.analysis.palette) || [];
      if (pal.length) {
        el.swatches.classList.add('on');
        el.swatches.innerHTML = pal.map((p) =>
          `<span class="swatch" data-hex="${p.hex}" title="${esc(p.use)}（点击复制）"><i style="background:${p.hex}"></i>${p.hex}</span>`
        ).join('');
      } else { el.swatches.classList.remove('on'); el.swatches.innerHTML = ''; }
    }

    toast('分析板已生成');
    saveAuto();
  } catch (e) {
    showErr(friendly(e));
    health(); // 顺手重探一次：服务要是真挂了，顶部状态和横幅会跟着变
  } finally {
    stopProg();
    state.busy = false;
  }
}

/* ───────── 生成即落盘 ───────── */

function esc(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

/* 每生成一张，PNG 和同名的 JSON 一起写进 photo-board/output/
   （以前只在 canvas 上，不点下载就什么都没有，用户会以为"跑完的图去哪了"） */
async function saveAuto() {
  try {
    const blob = await new Promise((res) => el.board.toBlob(res, 'image/png'));
    const png = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = rej;
      fr.readAsDataURL(blob);
    });
    const r = await fetch('api/save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ png, name: state.name, data: state.analysis }),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || '保存失败');
    el.saved.classList.add('on');
    el.saved.innerHTML =
      `已保存 <b>${esc(String(j.png).split(/[\\/]/).pop())}</b> + 同名 <b>.json</b><br/>${esc(j.dir)}`;
  } catch (e) {
    el.saved.classList.add('on');
    el.saved.textContent = '自动保存失败：' + ((e && e.message) || e) + '（仍可用下面的按钮手动下载）';
  }
}

/* ───────── 导出 ───────── */

el.board.addEventListener('contextmenu', (e) => e.preventDefault());

el.dl.addEventListener('click', () => {
  el.board.toBlob((b) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `视觉分析板-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('已下载 PNG');
  }, 'image/png');
});

el.copy.addEventListener('click', async () => {
  try {
    // toBlob 是异步的；await 之后再写剪贴板会丢掉「用户手势」，
    // 所以直接把 Blob 的 Promise 交给 ClipboardItem —— 写调用本身仍在手势内，浏览器认。
    const p = new Promise((res) => el.board.toBlob(res, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
    toast('已复制到剪贴板');
    console.log('[copy] ok', (await p).size);
  } catch (e) {
    console.log('[copy] fail', e && e.name, e && e.message);
    toast('复制失败，请用下载');
  }
});

el.savejson.addEventListener('click', () => {
  if (!state.analysis) return;
  const blob = new Blob([JSON.stringify(state.analysis, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `分析数据-${Date.now()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('已导出 JSON（含六色板）');
});

/* 色板预览：点击复制 HEX */
if (el.swatches) {
  el.swatches.addEventListener('click', async (e) => {
    const t = e.target.closest('.swatch');
    if (!t) return;
    const hex = t.dataset.hex;
    try {
      await navigator.clipboard.writeText(hex);
      toast(`已复制 ${hex}`);
    } catch {
      toast(hex);
    }
  });
}

/* ───────── 交互绑定 ───────── */

el.drop.addEventListener('click', () => el.picker.click());
el.picker.addEventListener('change', (e) => handleFile(e.target.files[0]));
el.run.addEventListener('click', generate);
el.reload.addEventListener('click', () => {
  el.saved.classList.remove('on');
  el.saved.textContent = '';
  el.picker.click();
});

el.fromPath.addEventListener('click', () => {
  const on = el.pathRow.style.display === 'none';
  el.pathRow.style.display = on ? 'block' : 'none';
  if (on) el.pathInput.focus();
});
el.pathInput.addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const p = el.pathInput.value.trim();
  if (!p) return;
  try {
    clearErr();
    const r = await fetch('api/load', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || '载入失败');
    await acceptImage(j.dataUrl, j.name);
    toast('已载入 ' + j.name);
  } catch (e2) { showErr(friendly(e2)); }
});

el.model.addEventListener('change', () => toast('模型：' + el.model.value));

el.openfolder.addEventListener('click', async () => {
  try {
    const r = await fetch('api/open-folder', { method: 'POST' });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || '打不开');
    toast('已打开 ' + j.dir);
  } catch (e) { toast(friendly(e)); }
});

['dragenter', 'dragover'].forEach((ev) =>
  document.addEventListener(ev, (e) => { e.preventDefault(); el.drop.classList.add('hot'); })
);
['dragleave', 'drop'].forEach((ev) =>
  document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'dragleave' && e.target !== el.drop) return; el.drop.classList.remove('hot'); })
);
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) handleFile(f);
});
document.addEventListener('paste', (e) => {
  const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (it) handleFile(it.getAsFile());
});

/* ───────── 启动 ───────── */

(async function boot() {
  if (IS_FILE) {
    showBanner('这个页面是<b>直接双击打开的（file://）</b>，浏览器不允许它访问本地服务，所以点生成一定 failed to fetch。<br/>请关掉本页，双击 photo-board 目录里的 <b>「启动.bat」</b>，用自动打开的那个窗口（http://127.0.0.1:7788）。');
  }
  health();
  loadModels();

  const q = new URLSearchParams(location.search);
  const p = q.get('path');
  if (p) {
    try {
      const r = await fetch('api/load', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }),
      });
      const j = await r.json();
      if (r.ok && !j.error) {
        await acceptImage(j.dataUrl, j.name);
        if (q.get('auto') === '1') generate();
      } else showErr(j.error || '载入失败');
    } catch (e) { showErr(friendly(e)); }
  }
})();