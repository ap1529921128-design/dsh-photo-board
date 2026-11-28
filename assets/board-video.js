/**
 * board-video.js —— 视频分析板渲染器（16:9，逻辑 1600×900）
 *
 * 和 board.js 一个思路：文字、缩略图、波形全部由代码精确排版，模型只负责文字内容。
 * 波形、剪点、镜长都是 video.js 测出来的真信号，不是模型编的。
 */

export const VW = 1600;
export const VH = 900;

const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB",system-ui,sans-serif';
const MONO = '"JetBrains Mono","Cascadia Mono","Consolas","SF Mono",ui-monospace,monospace';

const C = {
  ink: '#F3F6F2',
  sub: '#A9B6AE',
  faint: '#71807A',
  sage: '#9DB396',
  panel: 'rgba(255,255,255,0.026)',
  panelEdge: 'rgba(255,255,255,0.075)',
  hair: 'rgba(255,255,255,0.10)',
  accent: 'rgba(201,115,107,0.72)',
  wave: 'rgba(120,178,222,0.85)',
  waveFill: 'rgba(120,178,222,0.16)',
  cut: 'rgba(232,196,124,0.85)',
  pillBg: 'rgba(157,179,150,0.15)',
  pillTx: '#C7D8BF',
};

const L = {
  head: { x: 22, y: 20, w: 1150 },
  M1: { x: 22, y: 122, w: 1522, h: 348 },
  M2: { x: 22, y: 480, w: 980, h: 190 },
  M3: { x: 1012, y: 480, w: 532, h: 190 },
  M4: { x: 22, y: 680, w: 490, h: 198 },
  M5: { x: 522, y: 680, w: 490, h: 198 },
  M6: { x: 1022, y: 680, w: 522, h: 198 },
};

/* ───────── 工具 ───────── */
function font(ctx, size, weight = 400, mono = false) {
  ctx.font = `${weight === 600 ? '600' : weight === 500 ? '500' : '400'} ${size}px ${mono ? MONO : FONT}`;
}

function wrap(ctx, text, maxW, maxLines = 99) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const lines = [];
  let cur = '';
  for (const ch of s) {
    const test = cur + ch;
    if (ctx.measureText(test).width > maxW && cur) {
      // 英文按词回退
      const m = /[A-Za-z0-9]$/.test(cur);
      if (m) {
        const sp = cur.lastIndexOf(' ');
        const last = cur.slice(sp + 1);
        if (/^[A-Za-z0-9]+$/.test(last) && sp > 0) {
          lines.push(cur.slice(0, sp));
          cur = last + ch;
          if (lines.length >= maxLines) break;
          continue;
        }
      }
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) break;
    } else cur = test;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function panel(ctx, r, title, idx) {
  ctx.save();
  ctx.fillStyle = C.panel;
  ctx.strokeStyle = C.panelEdge;
  ctx.lineWidth = 1;
  roundRect(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 8);
  ctx.fill();
  ctx.stroke();

  // 标题行
  font(ctx, 10.5, 600);
  const tw = ctx.measureText(title).width;
  ctx.fillStyle = C.sage;
  ctx.fillText(String(idx).padStart(2, '0'), r.x + 14, r.y + 20);
  ctx.fillStyle = C.ink;
  ctx.fillText(title, r.x + 34, r.y + 20);
  ctx.strokeStyle = C.hair;
  ctx.beginPath();
  ctx.moveTo(r.x + 34 + tw + 10, r.y + 16.5);
  ctx.lineTo(r.x + r.w - 14, r.y + 16.5);
  ctx.stroke();
  ctx.restore();
  return { x: r.x + 14, y: r.y + 32, w: r.w - 28, h: r.h - 46 };
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function pill(ctx, x, y, text, { bg = C.pillBg, fg = C.pillTx, size = 8.6, padX = 7, h = 15 } = {}) {
  font(ctx, size, 500);
  const w = ctx.measureText(text).width + padX * 2;
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 3);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.fillText(text, x + padX, y + h / 2 + size * 0.36);
  return w;
}

function cover(ctx, img, x, y, w, h) {
  const iw = img.width, ih = img.height;
  const s = Math.max(w / iw, h / ih);
  const dw = iw * s, dh = ih * s;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}`;
}

function fmtDur(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = Math.round((s - m * 60) * 10) / 10;
  return `${String(m).padStart(2, '0')}:${String(r.toFixed(1)).padStart(4, '0')}`;
}

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => res(null);
    i.src = src;
  });
}

/* ───────── 主渲染 ───────── */
export async function renderVideoBoard(canvas, { data, segs = [], rms = [], rmsStep = 0.02, cuts = [], beats = [], meta = {}, scale = 2 }) {
  const d = data || {};
  canvas.width = VW * scale;
  canvas.height = VH * scale;
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(scale, scale);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  /* 背景：深墨绿径向 */
  const bg = ctx.createRadialGradient(VW * 0.22, -120, 80, VW * 0.22, -120, 1500);
  bg.addColorStop(0, '#12211b');
  bg.addColorStop(0.45, '#0c1613');
  bg.addColorStop(1, '#070c0a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, VW, VH);

  /* 细网格 */
  ctx.strokeStyle = 'rgba(255,255,255,0.022)';
  ctx.lineWidth = 1;
  for (let x = 0; x < VW; x += 40) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, VH); ctx.stroke(); }
  for (let y = 0; y < VH; y += 40) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(VW, y + 0.5); ctx.stroke(); }

  /* ───── 页眉 ───── */
  font(ctx, 8.4, 500, true);
  ctx.fillStyle = C.sage;
  ctx.fillText('MAD AUDIO-VISUAL ARCHITECTURE  ·  AI PRODUCTION & STYLE GENOME V4.0', L.head.x, 24);

  font(ctx, 26, 600);
  ctx.fillStyle = C.ink;
  const titleLines = wrap(ctx, d.title || '视频视听基因拆解', 1050, 1);
  ctx.fillText(titleLines[0] || '', L.head.x, 54);

  font(ctx, 9, 400);
  ctx.fillStyle = C.sub;
  const sub = wrap(ctx, d.subtitle || d.sourceNote || '', 1050, 1);
  ctx.fillText(sub[0] || '', L.head.x, 70);

  /* 右上类型标签 */
  const tag = String(d.genreRoute || 'AI VIDEO REVERSE').slice(0, 58);
  font(ctx, 8.6, 500);
  const tagW = Math.min(430, ctx.measureText(tag).width + 26);
  const tagX = VW - 22 - tagW;
  ctx.fillStyle = 'rgba(157,179,150,0.10)';
  roundRect(ctx, tagX, 20, tagW, 22, 4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(157,179,150,0.34)';
  ctx.stroke();
  ctx.fillStyle = '#C7D8BF';
  ctx.fillText(tag, tagX + 13, 34.5);

  font(ctx, 6.8, 500, true);
  ctx.fillStyle = C.faint;
  ctx.textAlign = 'right';
  ctx.fillText('OVERVIEW  &  STYLE  GENOME  ·  16:9', VW - 22, 56);
  ctx.textAlign = 'left';

  /* ───── 元信息条 ───── */
  const ri = [
    ['总时长 / 规格', `${fmtDur(meta.duration)}  ·  ${meta.w}×${meta.h}  ·  ${meta.bytes ? (meta.bytes / 1048576).toFixed(1) + 'MB' : ''}`],
    ['分镜 / 平均镜长', `${meta.segments || segs.length} 镜  ·  均 ${meta.avgLen || 0}s`],
    ['实测剪辑点', `${meta.cuts != null ? meta.cuts : cuts.length} 处`],
    ['节拍估算 BPM', meta.bpm ? `${meta.bpm} BPM${beats.length ? ' · 重音 ' + beats.length + ' 处' : ''}` : '无音轨 / 未测出'],
    ['视点 / 素材', `${(d.styleProfile && d.styleProfile.genreRoute ? '短片' : '成片')}  ·  ${d.sourceNote ? 'AI 逆向' : '实拍'} `],
  ];
  let rx = 22;
  const ribY = 92;
  ctx.strokeStyle = C.hair;
  ctx.beginPath(); ctx.moveTo(22, 82.5); ctx.lineTo(1578, 82.5); ctx.stroke();
  for (const [k, v] of ri) {
    font(ctx, 6.6, 500);
    ctx.fillStyle = C.faint;
    ctx.fillText(k, rx, ribY);
    font(ctx, 9.2, 600);
    ctx.fillStyle = C.ink;
    ctx.fillText(String(v).slice(0, 34), rx, ribY + 14);
    rx += Math.max(190, ctx.measureText(String(v)).width + 46);
  }
  ctx.strokeStyle = C.hair;
  ctx.beginPath(); ctx.moveTo(22, 116.5); ctx.lineTo(1578, 116.5); ctx.stroke();

  /* ───── 01 分镜带 ───── */
  {
    const b = panel(ctx, L.M1, '全片分镜拆解带（实测剪辑点 · 逐镜时长与视听任务）', 1);
    const N = Math.min(12, segs.length);

    if (N <= 6) {
      /* 镜头少的时候，6 列单行只会占掉面板上半截、下面空一大片。
         改成"缩略图在左、文字在右"的卡片式排布，把面板高度用满。 */
      const rows = N <= 3 ? 1 : 2;
      const cols = Math.max(1, Math.ceil(N / rows));
      const gap = 10;
      const cellW = (b.w - gap * (cols - 1)) / cols;
      const cellH = (b.h - 8 - gap * (rows - 1)) / rows;

      for (let i = 0; i < N; i++) {
        const s = segs[i];
        const c = i % cols, r = Math.floor(i / cols);
        const x = b.x + c * (cellW + gap);
        const cellTop = b.y + r * (cellH + gap);

        const tw = Math.round(Math.min(cellW * (rows === 1 ? 0.60 : 0.56), (cellH - 8) * 16 / 9));
        const th = Math.round(tw * 9 / 16);
        // 竖向上居中（镜头少、格子高的时候不至于顶着上边）
        const y = Math.round(cellTop + Math.max(0, (cellH - th - 16) / 2));

        const img = s._img;
        if (img) cover(ctx, img, x, y, tw, th);
        else { ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(x, y, tw, th); }

        ctx.fillStyle = 'rgba(0,0,0,0.62)';
        ctx.fillRect(x, y, 62, 15);
        font(ctx, 8.2, 500, true);
        ctx.fillStyle = '#E3EDE6';
        ctx.fillText(fmtTime(s.t), x + 5, y + 11);

        font(ctx, 7.4, 500, true);
        const lenT = `${s.len.toFixed(2)}s`;
        const lw = ctx.measureText(lenT).width + 10;
        ctx.fillStyle = 'rgba(0,0,0,0.62)';
        ctx.fillRect(x + tw - lw, y, lw, 15);
        ctx.fillStyle = '#C7D8BF';
        ctx.fillText(lenT, x + tw - lw + 5, y + 11);

        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);

        /* 右侧文字栏 */
        const seg = (d.segments && d.segments[i]) || {};
        const tx = x + tw + 10;
        const tW = Math.max(60, cellW - tw - 10);
        let ty = y + 12;

        ctx.fillStyle = C.ink;
        font(ctx, 9.6, 600);
        const t1 = wrap(ctx, seg.title || `镜 ${i + 1}`, tW, 2);
        t1.forEach((ln, k) => ctx.fillText(ln, tx, ty + k * 11.5));
        ty += (t1.length - 1) * 11.5 + 13;

        font(ctx, 7.6, 400);
        ctx.fillStyle = C.sub;
        const cam = [seg.camera, seg.transition].filter(Boolean).join('  ·  ');
        const t2 = wrap(ctx, cam || (s.camera || ''), tW, 2);
        t2.forEach((ln, k) => ctx.fillText(ln, tx, ty + k * 9.4));
        ty += (t2.length - 1) * 9.4 + 12;

        font(ctx, 7.4, 400);
        ctx.fillStyle = C.faint;
        const t3 = wrap(ctx, [seg.subject, seg.action].filter(Boolean).join('　') || '', tW, 4);
        t3.forEach((ln, k) => ctx.fillText(ln, tx, ty + k * 9.2));
      }
      ctx.restore && 0;
    } else {
      /* 7–12 镜：胶片条。列数按"平均切成 rows 行"算，
         最后一排不满时整排水平居中（而不是左边挤完、右边空一大片），
         格子宽度全排一致，缩略图的宽高比才不会一行一个样。 */
      const gap = 8;
      const rows = N <= 12 ? 2 : 3;
      const baseCols = Math.max(1, Math.ceil(N / rows));
      const cw = (b.w - gap * (baseCols - 1)) / baseCols;
      const thumbH = Math.max(58, (b.h - 8 - gap * (rows - 1)) / rows - 26);
      const rowH = thumbH + 26 + gap;

      for (let r = 0; r < rows; r++) {
        const count = Math.min(baseCols, N - r * baseCols);
        if (count <= 0) continue;
        const rowW = count * cw + (count - 1) * gap;
        const x0 = b.x + Math.max(0, (b.w - rowW) / 2);

        for (let c = 0; c < count; c++) {
          const i = r * baseCols + c;
          if (i >= N) break;
          const s = segs[i];
          const x = x0 + c * (cw + gap);
          const y = b.y + r * rowH;
          const img = s._img;
          if (img) cover(ctx, img, x, y, cw, thumbH);
          else { ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(x, y, cw, thumbH); }

          // 时间码
          ctx.fillStyle = 'rgba(0,0,0,0.62)';
          ctx.fillRect(x, y, 62, 15);
          font(ctx, 8.2, 500, true);
          ctx.fillStyle = '#E3EDE6';
          ctx.fillText(fmtTime(s.t), x + 5, y + 11);

          // 时长
          font(ctx, 7.4, 500, true);
          const lenT = `${s.len.toFixed(2)}s`;
          const lw = ctx.measureText(lenT).width + 10;
          ctx.fillStyle = 'rgba(0,0,0,0.62)';
          ctx.fillRect(x + cw - lw, y, lw, 15);
          ctx.fillStyle = '#C7D8BF';
          ctx.fillText(lenT, x + cw - lw + 5, y + 11);

          // 边框
          ctx.strokeStyle = 'rgba(255,255,255,0.12)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, thumbH - 1);

          const seg = (d.segments && d.segments[i]) || {};
          font(ctx, 9, 600);
          ctx.fillStyle = C.ink;
          const t1 = wrap(ctx, seg.title || `镜 ${i + 1}`, cw, 1);
          ctx.fillText(t1[0] || '', x, y + thumbH + 12);
          font(ctx, 7.6, 400);
          ctx.fillStyle = C.sub;
          const t2 = wrap(ctx, seg.camera || s.camera || '', cw, 1);
          t2.forEach((ln, k) => ctx.fillText(ln, x, y + thumbH + 22 + k * 9.2));
        }
      }
      ctx.restore && 0;
    }
  }

  /* ───── 02 音频包络 × 剪点 ───── */
  {
    const b = panel(ctx, L.M2, '全片音频能量包络 × 剪辑密度与鼓点咬合图谱（实测信号）', 2);
    const dur = Math.max(0.1, meta.duration || (segs.length ? segs[segs.length - 1].t + segs[segs.length - 1].len : 1));
    const waveH = b.h - 34;

    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    for (let i = 0; i <= 4; i++) {
      const y = b.y + (waveH * i) / 4;
      ctx.beginPath(); ctx.moveTo(b.x, y + 0.5); ctx.lineTo(b.x + b.w, y + 0.5); ctx.stroke();
    }

    if (rms && rms.length > 2) {
      const n = rms.length;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = b.x + (i / (n - 1)) * b.w;
        const y = b.y + waveH - rms[i] * waveH * 0.96;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = C.wave;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.lineTo(b.x + b.w, b.y + waveH);
      ctx.lineTo(b.x, b.y + waveH);
      ctx.closePath();
      ctx.fillStyle = C.waveFill;
      ctx.fill();
    } else {
      font(ctx, 8.4, 400);
      ctx.fillStyle = C.faint;
      ctx.fillText(meta.audioReason ? `未取到音轨：${meta.audioReason}` : '这条视频没有音轨', b.x + 6, b.y + 22);
    }

    // 剪点
    cuts.forEach((t) => {
      const x = b.x + (t / dur) * b.w;
      ctx.strokeStyle = C.cut;
      ctx.lineWidth = 0.8;
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(x, b.y); ctx.lineTo(x, b.y + waveH); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.cut;
      ctx.beginPath(); ctx.arc(x, b.y + waveH, 1.6, 0, Math.PI * 2); ctx.fill();
    });

    // 重音刻度
    if (beats && beats.length) {
      ctx.strokeStyle = 'rgba(157,179,150,0.45)';
      ctx.lineWidth = 0.7;
      beats.forEach((t) => {
        const x = b.x + (t / dur) * b.w;
        ctx.beginPath(); ctx.moveTo(x, b.y + waveH - 5); ctx.lineTo(x, b.y + waveH); ctx.stroke();
      });
    }

    // 时间轴
    font(ctx, 6.8, 500, true);
    ctx.fillStyle = C.faint;
    for (let i = 0; i <= 6; i++) {
      const t = (dur * i) / 6;
      const x = b.x + (b.w * i) / 6;
      ctx.textAlign = i === 0 ? 'left' : i === 6 ? 'right' : 'center';
      ctx.fillText(fmtTime(t).slice(0, 5), x, b.y + waveH + 12);
    }
    ctx.textAlign = 'left';

    // 图例
    const ly = b.y + b.h - 3;
    let lx = b.x;
    ctx.fillStyle = C.wave; ctx.fillRect(lx, ly - 5, 10, 2.4);
    font(ctx, 7, 400); ctx.fillStyle = C.sub;
    ctx.fillText('音频能量包络 (RMS)', lx + 13, ly - 1);
    lx += ctx.measureText('音频能量包络 (RMS)').width + 34;
    ctx.strokeStyle = C.cut; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(lx, ly - 4); ctx.lineTo(lx, ly - 0.5); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = C.sub;
    ctx.fillText(`实测剪辑点（${cuts.length} 处）`, lx + 8, ly - 1);
    lx += ctx.measureText(`实测剪辑点（${cuts.length} 处）`).width + 34;
    ctx.strokeStyle = 'rgba(157,179,150,0.6)';
    ctx.beginPath(); ctx.moveTo(lx, ly - 5); ctx.lineTo(lx, ly - 0.5); ctx.stroke();
    ctx.fillStyle = C.sub;
    ctx.fillText('重音刻度', lx + 8, ly - 1);
  }

  /* ───── 03 风格基因 ───── */
  {
    const b = panel(ctx, L.M3, '素材基因与制作跨度总览', 3);
    const sp = d.mangaSourceProfile || {};
    const rows = [
      ['作品/素材', sp.workTitle],
      ['署名/出处', sp.authorAndSerial],
      ['原生形态', sp.rawColorFormat],
      ['线条质感', sp.rawLineAndTone],
      ['工程跨度', sp.madAdaptationGap],
    ].filter(([, v]) => v);
    let y = b.y + 4;
    for (const [k, v] of rows) {
      font(ctx, 7.4, 500);
      ctx.fillStyle = C.faint;
      ctx.fillText(k, b.x, y);
      font(ctx, 8.2, 400);
      ctx.fillStyle = C.ink;
      const lines = wrap(ctx, v, b.w, 3);
      lines.forEach((ln, i) => ctx.fillText(ln, b.x, y + 11 + i * 10.4));
      y += 11 + lines.length * 10.4 + 6;
      if (y > b.y + b.h - 12) break;
    }
  }

  /* ───── 04 运动耦合律 / 静帧设计律 ───── */
  {
    const b = panel(ctx, L.M4, '静帧设计律 × 运动耦合律', 4);
    const laws = [...(d.stillDesignLaw || []).map((t) => ['静', t]), ...(d.motionCouplingLaw || []).map((t) => ['动', t])];
    /* 先量高再铺开：条目少的时候（6 条常见）按固定 12px 间距会挤在上半截，
       下半截空一大块；这里把剩余高度均摊进条目间距，最多补到 24px。 */
    font(ctx, 8, 400);
    const items = laws.map(([kind, t]) => {
      const lines = wrap(ctx, t, b.w - 18, 3);
      return { kind, lines, h: Math.max(15, 5 + lines.length * 10) };
    });
    const avail = b.h - 8;
    const total = items.reduce((s, it) => s + it.h, 0);
    const cnt = Math.max(1, items.length - 1);
    const baseGap = 5;
    const extra = items.length && total + baseGap * cnt < avail
      ? Math.min(24, (avail - total - baseGap * cnt) / cnt)
      : 0;

    let y = b.y + 4;
    let n = 0;
    for (const it of items) {
      if (y > b.y + b.h - 14) break;
      ctx.fillStyle = it.kind === '静' ? 'rgba(157,179,150,0.22)' : 'rgba(201,115,107,0.22)';
      roundRect(ctx, b.x, y, 13, 13, 2);
      ctx.fill();
      font(ctx, 7.6, 600);
      ctx.fillStyle = it.kind === '静' ? '#C7D8BF' : '#E4B4AC';
      ctx.fillText(it.kind, b.x + 4, y + 9.4);
      font(ctx, 8, 400);
      ctx.fillStyle = C.sub;
      it.lines.forEach((ln, i) => ctx.fillText(ln, b.x + 18, y + 9 + i * 10));
      y += it.h + baseGap + extra;
      n++;
    }
    if (!n) {
      font(ctx, 8, 400); ctx.fillStyle = C.faint;
      ctx.fillText('（模型未给出设计律）', b.x, b.y + 14);
    }
  }

  /* ───── 05 技法胶囊 ───── */
  {
    const b = panel(ctx, L.M5, '核心技法与视听任务胶囊', 5);
    const caps = (d.techniqueCapsules || []).slice(0, 6);
    /* 同上：先量高，再把剩余空间均摊到胶囊间距里，让 6 个胶囊铺满面板 */
    font(ctx, 7.6, 400);
    const items = caps.map((cp) => {
      const w = ctx.measureText(cp.label || '技法').width + 14;
      const lines = wrap(ctx, cp.desc || '', Math.max(40, b.w - w - 10), 2);
      return { cp, labelW: w, lines, h: Math.max(17, 4 + lines.length * 9.6) };
    });
    const avail = b.h - 10;
    const total = items.reduce((s, it) => s + it.h, 0);
    const cnt = Math.max(1, items.length - 1);
    const baseGap = 6;
    const extra = items.length && total + baseGap * cnt < avail
      ? Math.min(22, (avail - total - baseGap * cnt) / cnt)
      : 0;

    let y = b.y + 5;
    for (const it of items) {
      if (y > b.y + b.h - 26) continue;
      const w = pill(ctx, b.x, y, it.cp.label || '技法', { size: 8.2, h: 15 });
      font(ctx, 7.6, 400);
      ctx.fillStyle = C.sub;
      it.lines.forEach((ln, i) => ctx.fillText(ln, b.x + w + 8, y + 10.5 + i * 9.6));
      y += it.h + baseGap + extra;
    }
    if (!caps.length) {
      font(ctx, 8, 400); ctx.fillStyle = C.faint;
      ctx.fillText('（模型未给出技法胶囊）', b.x, b.y + 14);
    }
  }

  /* ───── 06 提示词包 ───── */
  {
    const b = panel(ctx, L.M6, '反推提示词包（静帧 / 运动 / 整套配方）', 6);
    const p = d.prompts || {};
    const blocks = [
      ['图文 PROMPT', p.image, C.sage],
      ['视频 PROMPT', p.video, '#C9A66B'],
      ['整套配方', p.recipe, C.faint],
    ];
    let y = b.y + 4;
    for (const [k, v, col] of blocks) {
      if (!v) continue;
      if (y > b.y + b.h - 20) break;
      font(ctx, 6.8, 500, true);
      ctx.fillStyle = col;
      ctx.fillText(k, b.x, y + 8);
      font(ctx, 7.6, 400);
      ctx.fillStyle = C.ink;
      const lines = wrap(ctx, v, b.w, 4);
      lines.forEach((ln, i) => ctx.fillText(ln, b.x, y + 19 + i * 9.6));
      y += 19 + lines.length * 9.6 + 7;
    }
    if (!y) {
      font(ctx, 8, 400); ctx.fillStyle = C.faint;
      ctx.fillText('（模型未给出提示词）', b.x, b.y + 14);
    }
  }

  /* ───── 页脚 ───── */
  font(ctx, 6.6, 400, true);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillText(`MAD AUDIO-VISUAL ARCHITECTURE  ·  ${meta.name || 'video'}  ·  ${meta.w}×${meta.h}  ·  ${meta.segments || segs.length} SHOTS  ·  ${meta.bpm || 0} BPM`, 22, 890);
  ctx.textAlign = 'right';
  ctx.fillText('AI 负责理解与拆解 · 实测波形/剪点/时长来自真实解码 · Canvas 精确排版', VW - 22, 890);
  ctx.textAlign = 'left';

  ctx.restore();
  return { w: VW, h: VH };
}

/** 预加载所有关键帧，返回带 _img 的 segs */
export async function prepareSegs(segs) {
  const out = [];
  for (const s of segs) {
    const img = await loadImg(s.thumb);
    out.push({ ...s, _img: img });
  }
  return out;
}