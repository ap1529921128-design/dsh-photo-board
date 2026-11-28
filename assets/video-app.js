import { renderVideoBoard, prepareSegs } from './board-video.js';
import { extractVideo, fmtTime } from './video.js';

const $ = (id) => document.getElementById(id);
const el = {
  dot: $('dot'), statusText: $('statusText'),
  dropwrap: $('dropwrap'), drop: $('drop'), work: $('work'),
  vprev: $('vprev'), fileName: $('fileName'),
  model: $('model'), run: $('run'), reload: $('reload'), fromPath: $('fromPath'),
  pathRow: $('pathRow'), pathInput: $('pathInput'), picker: $('picker'),
  prog: $('prog'), stage: $('stage'), elapsed: $('elapsed'), err: $('err'),
  empty: $('empty'), canvasbox: $('canvasbox'), board: $('board'),
  meta: $('meta'), actions: $('actions'), dl: $('dl'), copy: $('copy'), savejson: $('savejson'),
  toast: $('toast'), banner: $('banner'), saved: $('saved'), openfolder: $('openfolder'),
};

const IS_FILE = location.protocol === 'file:';

const state = {
  file: null,        // 原始 File/Blob —— 抽帧与解音频都要它
  name: '',
  probe: null,       // extractVideo 的结果（segs / rms / cuts / beats / meta / sheet）
  analysis: null,
  busy: false,
  t0: 0,
  timer: null,
  offline: false,
  objUrl: '',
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
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.toast.classList.remove('on'), 1900);
}
function esc(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}
function showErr(msg) { el.err.textContent = msg; el.err.classList.add('on'); }
function clearErr() { el.err.classList.remove('on'); el.err.textContent = ''; }

/* 把技术报错翻成人话——「视频拆不开」的绝大多数原因是编码而不是模型 */
function friendly(e) {
  const msg = (e && e.message) || String(e);
  if (IS_FILE) {
    return '这个页面是双击打开的（file://），浏览器不允许它访问本地服务。请从 DSH 侧边栏的按钮打开，或用 DSH 的 Web 地址加 /photo-board/video.html 访问。';
  }
  if (/failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(msg)) {
    return '连不上 DSH 的本地服务（请求根本没到）。DSH 可能正在重启；重启完刷新本页即可，实在不行就关掉这条会话重开一个。';
  }
  if (/编码|decode|DEMUXER|不支持|时长/.test(msg)) {
    return `${msg}\n\n浏览器解不了这条片子的编码。试试：①换成 H.264 的 mp4；②用浏览器能播的版本另存一次；③时长控制在 3 分钟内。`;
  }
  return msg;
}

/* ───────── 状态 / 模型 ───────── */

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
    const httpOk = !!(j.http && j.http.ok);
    if (j.llm?.ready || httpOk) {
      el.dot.className = 'dot ok';
      el.statusText.textContent = j.llm?.ready ? '模型通道已连接 · DSH provider' : '模型通道已连接 · 直连';
    } else {
      el.dot.className = 'dot bad';
      el.statusText.textContent = '没有可用的模型通道';
      showBanner('插件起来了，但找不到可用的视觉模型通道。<br/>请到 <b>DSH 设置 → 插件 → 视觉基因分析板</b> 里填一个 OpenAI 兼容的 baseURL，或确认当前 profile 里有支持图片输入的 provider。');
    }
  } catch {
    state.offline = true;
    el.dot.className = 'dot bad';
    el.statusText.textContent = '本地服务未响应';
    showBanner('连不上 DSH 的本地服务，所以点分析一定失败。<b>DSH 正在重启的话，等它起来刷新本页</b>即可。');
  }
}

async function loadModels() {
  try {
    const r = await fetch('api/models');
    const j = await r.json();
    const list = j.models || [];
    const pref = ['gemini/gemini-3.5-flash', 'auto/deepseek-v4.1-flash', 'auto/qwen3.8-flash', 'auto/kimi-k3.1-pro', 'auto/glm-5.3', 'auto/gpt-5.5'];
    list.sort((a, b) => {
      const ga = a.id.startsWith('gemini/') ? -1 : 0;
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

/* ───────── 载入视频 ───────── */

async function acceptVideo(file, name) {
  state.file = file;
  state.name = name || 'clip.mp4';
  state.probe = null;
  state.analysis = null;

  if (state.objUrl) URL.revokeObjectURL(state.objUrl);
  state.objUrl = URL.createObjectURL(file);
  el.vprev.src = state.objUrl;

  el.fileName.textContent = state.name;
  el.dropwrap.style.display = 'none';
  el.work.classList.add('on');
  el.empty.style.display = 'grid';
  el.canvasbox.style.display = 'none';
  el.meta.style.display = 'none';
  el.actions.style.display = 'none';
  el.saved.classList.remove('on');
  el.saved.textContent = '';
  clearErr();

  // 先把时长读出来，让人知道"片子确实进去了"
  try {
    await new Promise((res, rej) => {
      const v = el.vprev;
      if (v.readyState >= 1 && v.duration) return res();
      const ok = () => { cleanup(); res(); };
      const bad = () => { cleanup(); rej(new Error('浏览器打不开这条片子（编码不支持或文件损坏）')); };
      const timer = setTimeout(() => { cleanup(); rej(new Error('读元信息超时：这条片子的编码可能不被浏览器支持')); }, 12000);
      function cleanup() { clearTimeout(timer); v.removeEventListener('loadedmetadata', ok); v.removeEventListener('error', bad); }
      v.addEventListener('loadedmetadata', ok);
      v.addEventListener('error', bad);
      v.load();
    });
  } catch (e) {
    showErr(friendly(e));
  }
}

async function handleFile(file) {
  if (!file) return;
  if (file.type && !file.type.startsWith('video/') && !/\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name || '')) {
    return showErr('这不是视频文件（支持 mp4 / mov / webm）');
  }
  try {
    clearErr();
    await acceptVideo(file, file.name);
  } catch (e) {
    showErr(friendly(e));
  }
}

/* ───────── 进度 ───────── */

function startProg() {
  state.t0 = Date.now();
  el.prog.classList.add('on');
  el.run.disabled = true;
  el.stage.textContent = '正在读片…';
  el.elapsed.textContent = '0s';
  clearInterval(state.timer);
  state.timer = setInterval(() => {
    el.elapsed.textContent = Math.floor((Date.now() - state.t0) / 1000) + 's';
  }, 250);
}
function setStage(t) { el.stage.textContent = t; }
function stopProg() {
  clearInterval(state.timer);
  el.prog.classList.remove('on');
  el.run.disabled = false;
}

/* ───────── 分析 ───────── */

async function generate() {
  if (state.busy) return;
  if (!state.file) { showErr('先放一条视频进来'); return; }

  state.busy = true;
  clearErr();
  startProg();

  try {
    /* 1. 本地实测：剪点 / 分镜 / 关键帧 / 音频包络 / BPM
          —— 这些是"看得见的真信号"，全部由浏览器算，不花模型一分钱 */
    const probe = await extractVideo(state.file, (s) => {
      if (/粗扫|解音频|抽关键帧|拼接触表/.test(s)) setStage(s);
    });
    state.probe = probe;

    if (!probe.segs.length) throw new Error('这条片子没扫出可用分镜（可能是单帧视频或全片静止）');

    /* 2. 交给模型做语义拆解（只喂接触表 + 实测区间，让它别自己编时间码） */
    setStage('模型正在拆解视听结构…');
    const r = await fetch('api/analyze-video', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sheet: probe.sheet,
        meta: probe.meta,
        segs: probe.segs.map((s) => ({ t: s.t, len: s.len })),
        model: el.model.value,
      }),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);

    /* 3. 本地排版 */
    setStage('排版分析板…');
    await new Promise((res) => setTimeout(res, 30));

    const segs = await prepareSegs(probe.segs);
    const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
    await renderVideoBoard(el.board, {
      data: j.analysis,
      segs,
      rms: probe.rms,
      rmsStep: probe.rmsStep,
      cuts: probe.cuts,
      beats: probe.beats,
      meta: { ...probe.meta, model: j.model || el.model.value, stamp },
      scale: 2,
    });

    state.analysis = {
      ...j.analysis,
      measured: {
        duration: probe.meta.duration,
        width: probe.meta.w,
        height: probe.meta.h,
        segments: probe.meta.segments,
        cuts: probe.meta.cuts,
        avgLen: probe.meta.avgLen,
        bpm: probe.meta.bpm,
        beats: probe.beats.length,
        audioOk: probe.meta.audioOk,
        audioReason: probe.meta.audioReason,
        cutTimes: probe.cuts,
      },
      meta: {
        model: j.model || el.model.value,
        video: state.name,
        generatedAt: new Date().toISOString(),
        size: '3200x1800',
      },
    };

    el.empty.style.display = 'none';
    el.canvasbox.style.display = 'block';
    el.actions.style.display = 'grid';

    const mm = probe.meta;
    el.meta.style.display = 'flex';
    el.meta.innerHTML = [
      ['时长', `${mm.duration.toFixed(1)}s`],
      ['规格', `${mm.w}×${mm.h}`],
      ['分镜', `${mm.segments} 段 · 均 ${mm.avgLen.toFixed(2)}s`],
      ['剪辑点', `${mm.cuts} 处`],
      ['BPM', mm.bpm ? `${mm.bpm} · ${probe.beats.length} 重音` : '音轨未解出'],
      ['耗时', `${(j.ms / 1000).toFixed(1)}s`],
      ['尺寸', '3200 × 1800'],
    ].map(([k, v]) => `<span class="chip">${k} <b>${v}</b></span>`).join('');

    toast('分析板已生成');
    saveAuto();
  } catch (e) {
    showErr(friendly(e));
    health();
  } finally {
    stopProg();
    state.busy = false;
  }
}

/* ───────── 自动落盘 ───────── */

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
    el.saved.innerHTML = `已保存 <b>${esc(String(j.png).split(/[\\/]/).pop())}</b> + 同名 <b>.json</b><br/>${esc(j.dir)}`;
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
    a.download = `视听分析板-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('已下载 PNG');
  }, 'image/png');
});

el.copy.addEventListener('click', async () => {
  try {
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
  a.download = `视听数据-${Date.now()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('已导出 JSON（含实测剪点/包络/BPM）');
});

el.openfolder.addEventListener('click', async () => {
  try {
    const r = await fetch('api/open-folder', { method: 'POST' });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || '打不开');
    toast('已打开 ' + j.dir);
  } catch (e) { toast(friendly(e)); }
});

/* ───────── 交互 ───────── */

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

async function loadByPath(p) {
  /* 走 /media/ 流式端点（支持 Range），不走 /api/load 的 base64：
     成片动辄几十上百 MB，base64 会膨胀 1.33 倍并把整个文件塞进一次 JSON 响应。 */
  const url = 'media/?path=' + encodeURIComponent(p);
  const r = await fetch(url);
  if (!r.ok) {
    let msg = `载入失败（HTTP ${r.status}）`;
    try { const j = await r.json(); if (j && j.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  const blob = await r.blob();
  const name = (p.split(/[\\/]/).pop() || 'clip.mp4');
  const f = new File([blob], name, { type: blob.type || 'video/mp4' });
  await acceptVideo(f, name);
  return name;
}

el.pathInput.addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const p = el.pathInput.value.trim();
  if (!p) return;
  try {
    clearErr();
    const name = await loadByPath(p);
    toast('已载入 ' + name);
  } catch (e2) { showErr(friendly(e2)); }
});

el.model.addEventListener('change', () => toast('模型：' + el.model.value));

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

/* ───────── 启动 ───────── */

(async function boot() {
  if (IS_FILE) {
    showBanner('这个页面是<b>直接双击打开的（file://）</b>，浏览器不允许它访问本地服务。<br/>请从 <b>DSH 侧边栏</b>的按钮打开，或访问 DSH 的 Web 地址加 <b>/photo-board/video.html</b>。');
  }
  health();
  loadModels();

  const q = new URLSearchParams(location.search);
  const p = q.get('path');
  if (p) {
    try {
      await loadByPath(p);
      if (q.get('auto') === '1') generate();
    } catch (e) { showErr(friendly(e)); }
  }
})();