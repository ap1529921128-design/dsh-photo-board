/**
 * video.js —— 纯浏览器的视频实测抽取（不依赖 ffmpeg）
 *
 * 做四件事，全部是真信号，不是猜的：
 *   1. 元信息：时长 / 分辨率 / 文件大小
 *   2. 剪辑点：把整片按 ≤2fps 抽成小帧，逐帧算亮度差，自适应阈值找突变 → 切点
 *   3. 关键帧：每段中点抽一张真图（含时间码）
 *   4. 音频：decodeAudioData 解出 PCM，算 20ms RMS 包络 + 自相关估 BPM + 找重音
 *
 * 产出：接触表（接触表给模型看）+ 分段（渲染用）+ 包络（画波形用）
 */

const SMALL_W = 64;

function once(el, ev, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const bad = (e) => { cleanup(); reject(e && e.message ? new Error(e.message) : new Error(String(e))); };
    const timer = setTimeout(() => { cleanup(); reject(new Error(`等待 ${ev} 超时`)); }, timeout);
    function cleanup() {
      clearTimeout(timer);
      el.removeEventListener(ev, ok);
      el.removeEventListener('error', bad);
    }
    el.addEventListener(ev, ok, { once: true });
    el.addEventListener('error', bad, { once: true });
  });
}

function seekTo(v, t) {
  const target = Math.max(0, Math.min(t, Math.max(0, (v.duration || 0) - 0.06)));
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (done) return; done = true; v.removeEventListener('seeked', fin); resolve(); };
    v.addEventListener('seeked', fin);
    // 已经在这一帧了：某些浏览器不会再派发 seeked
    if (Math.abs(v.currentTime - target) < 0.001) return setTimeout(fin, 30);
    v.currentTime = target;
    setTimeout(fin, 5000); // 兜底，宁可拿到近似的帧也不卡死
  });
}

function lumaDiff(a, b) {
  let s = 0;
  const n = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    // 粗略亮度，避免每次乘浮点
    const la = (a[i] * 77 + a[i + 1] * 150 + a[i + 2] * 29) >> 8;
    const lb = (b[i] * 77 + b[i + 1] * 150 + b[i + 2] * 29) >> 8;
    s += Math.abs(la - lb);
  }
  return s / n / 255;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/* ───────── 音频 ───────── */
async function readAudio(file, onStep) {
  try {
    onStep && onStep('解音频轨道…');
    const buf = await file.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return { ok: false, reason: '浏览器不支持 WebAudio' };
    const ac = new AC();
    const audio = await ac.decodeAudioData(buf.slice(0));
    const ch = audio.getChannelData(0);
    const sr = audio.sampleRate;
    const bin = Math.max(1, Math.round(sr * 0.02)); // 20ms
    const n = Math.floor(ch.length / bin);
    const rms = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const off = i * bin;
      for (let j = 0; j < bin; j++) { const x = ch[off + j]; s += x * x; }
      rms[i] = Math.sqrt(s / bin);
    }
    const peak = Math.max(...rms) || 1;
    for (let i = 0; i < n; i++) rms[i] = Math.min(1, rms[i] / peak);
    ac.close && ac.close();
    return { ok: true, rms: Array.from(rms), step: 0.02, duration: audio.duration };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}

/* 用 RMS 的上升沿找重音，再对间隔做自相关估 BPM */
function detectBeats(rms, step) {
  if (!rms || rms.length < 20) return { bpm: 0, beats: [] };
  const onset = [];
  for (let i = 1; i < rms.length; i++) {
    const d = rms[i] - rms[i - 1];
    if (d > 0.06) onset.push({ i, t: i * step, v: d });
  }
  // 相邻重音间隔 → 自相关
  const ivs = [];
  for (let i = 1; i < onset.length; i++) {
    const dt = onset[i].t - onset[i - 1].t;
    if (dt > 0.2 && dt < 2) ivs.push(dt);
  }
  let bpm = 0;
  if (ivs.length > 4) {
    const cand = {};
    for (const dt of ivs) {
      let b = Math.round(60 / dt);
      while (b < 60) b *= 2;
      while (b > 200) b /= 2;
      const k = Math.round(b / 4) * 4;
      cand[k] = (cand[k] || 0) + 1;
    }
    const best = Object.entries(cand).sort((a, b) => b[1] - a[1])[0];
    if (best) bpm = Number(best[0]);
  }
  // 只保留能量足够强的重音做刻度
  const strong = onset.filter((o) => o.v > 0.12).map((o) => Number(o.t.toFixed(2)));
  return { bpm, beats: strong.slice(0, 400) };
}

/* ───────── 主流程 ───────── */
export async function extractVideo(file, onStep = () => {}) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = 'anonymous';
  v.src = url;

  try {
    await once(v, 'loadedmetadata');
    const duration = v.duration || 0;
    if (!duration || !isFinite(duration)) throw new Error('拿不到时长，这个视频可能用了浏览器不支持的编码');
    const W = v.videoWidth, H = v.videoHeight;

    /* 1. 粗扫：≤2fps 取小帧看亮度突变 */
    onStep('粗扫全片找剪辑点…');
    const stepSec = Math.max(0.25, Math.min(0.5, duration / 260));
    const small = document.createElement('canvas');
    small.width = SMALL_W;
    small.height = Math.max(8, Math.round((SMALL_W * H) / W) || 36);
    const sg = small.getContext('2d', { willReadFrequently: true });

    const times = [];
    for (let t = 0; t < duration - 0.02; t += stepSec) times.push(+t.toFixed(3));

    const diffs = [];
    let prev = null;
    for (let k = 0; k < times.length; k++) {
      await seekTo(v, times[k]);
      sg.drawImage(v, 0, 0, small.width, small.height);
      const px = sg.getImageData(0, 0, small.width, small.height).data;
      diffs.push(prev ? lumaDiff(prev, px) : 0);
      prev = px;
      if (k % 12 === 0) onStep(`粗扫全片找剪辑点… ${Math.round(((k + 1) / times.length) * 100)}%`);
    }

    /* 2. 自适应阈值找切点 */
    const d = diffs.slice(1);
    const med = median(d);
    const mad = median(d.map((x) => Math.abs(x - med))) || 0.01;
    const thr = Math.max(0.11, med + 4.5 * mad);
    const cuts = [];
    for (let i = 1; i < diffs.length; i++) {
      if (diffs[i] > thr) {
        const t = times[i];
        if (!cuts.length || t - cuts[cuts.length - 1] > 0.45) cuts.push(+t.toFixed(2));
      }
    }

    /* 3. 分镜区间 */
    const bounds = [0, ...cuts.filter((t) => t > 0.5), duration];
    const segs = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      const t = bounds[i], e = bounds[i + 1], len = e - t;
      if (len < 0.4) continue;
      segs.push({ t: +t.toFixed(2), len: +len.toFixed(2) });
    }
    // 段数过多时合并最短的，最多留 12 段（接触表与板面都放得下）
    while (segs.length > 12) {
      let mi = 0;
      for (let i = 1; i < segs.length; i++) if (segs[i].len < segs[mi].len) mi = i;
      if (mi > 0) {
        segs[mi - 1].len = +(segs[mi - 1].len + segs[mi].len).toFixed(2);
        segs.splice(mi, 1);
      } else {
        segs[1].len = +(segs[0].len + segs[1].len).toFixed(2);
        segs.splice(0, 1);
      }
    }

    /* 4. 关键帧 + 接触表 */
    onStep('抽关键帧…');
    const KW = 480;
    const KH = Math.max(2, Math.round((KW * H) / W));
    const kc = document.createElement('canvas');
    kc.width = KW; kc.height = KH;
    const kg = kc.getContext('2d');

    for (let i = 0; i < segs.length; i++) {
      const mid = segs[i].t + Math.min(segs[i].len * 0.5, segs[i].len - 0.05);
      await seekTo(v, mid);
      kg.drawImage(v, 0, 0, KW, KH);
      segs[i].thumb = kc.toDataURL('image/jpeg', 0.72);
      segs[i].at = +mid.toFixed(2);
      onStep(`抽关键帧 ${i + 1}/${segs.length}…`);
    }

    /* 5. 接触表 4×3 */
    onStep('拼接触表…');
    const cols = 4, rows = Math.max(1, Math.ceil(segs.length / cols));
    const TW = 420, TH = Math.round((TW * H) / W);
    const sheet = document.createElement('canvas');
    sheet.width = TW * cols;
    sheet.height = TH * rows;
    const sh = sheet.getContext('2d');
    sh.fillStyle = '#0b0f0d';
    sh.fillRect(0, 0, sheet.width, sheet.height);
    for (let i = 0; i < segs.length; i++) {
      const img = await loadImg(segs[i].thumb);
      const cx = (i % cols) * TW, cy = Math.floor(i / cols) * TH;
      sh.drawImage(img, cx, cy, TW, TH);
      sh.fillStyle = 'rgba(0,0,0,0.55)';
      sh.fillRect(cx, cy, 96, 26);
      sh.fillStyle = '#EAF0EA';
      sh.font = '600 17px Consolas, monospace';
      sh.fillText(fmtTime(segs[i].t), cx + 6, cy + 19);
      sh.fillStyle = 'rgba(255,255,255,0.22)';
      sh.fillRect(cx, cy, TW, 1);
      sh.fillRect(cx, cy, 1, TH);
    }

    /* 6. 音频 */
    const audio = await readAudio(file, onStep);
    const { bpm, beats } = audio.ok ? detectBeats(audio.rms, audio.step) : { bpm: 0, beats: [] };

    return {
      meta: {
        duration: +duration.toFixed(2),
        w: W, h: H,
        bytes: file.size,
        name: file.name,
        segments: segs.length,
        cuts: cuts.length,
        bpm: bpm || 0,
        audioOk: audio.ok,
        audioReason: audio.reason || '',
        avgLen: +(duration / Math.max(1, segs.length)).toFixed(2),
      },
      segs,
      cuts,
      rms: audio.ok ? audio.rms : [],
      rmsStep: audio.ok ? audio.step : 0,
      beats,
      sheet: sheet.toDataURL('image/jpeg', 0.8),
    };
  } finally {
    URL.revokeObjectURL(url);
    v.removeAttribute('src');
    v.load && v.load();
  }
}

function loadImg(src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('关键帧解码失败'));
    i.src = src;
  });
}

export function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}`;
}