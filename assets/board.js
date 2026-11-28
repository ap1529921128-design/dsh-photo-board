/**
 * board.js —— 分析板渲染器
 * 纯 Canvas 绘制：所有文字、色卡、裁剪、线稿、标注引线都由代码精确排版。
 * 逻辑画布 1600×900，按 scale 倍渲染导出。
 */

export const W = 1600;
export const H = 900;

const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB",system-ui,sans-serif';
const MONO = '"JetBrains Mono","Cascadia Mono","Consolas","SF Mono",ui-monospace,monospace';

const C = {
  ink: '#F3F6F2',
  sub: '#A9B6AE',
  faint: '#71807A',
  sage: '#9DB396',
  sageDim: '#7E9378',
  panel: 'rgba(255,255,255,0.026)',
  panelEdge: 'rgba(255,255,255,0.075)',
  hair: 'rgba(255,255,255,0.10)',
  guide: 'rgba(201,115,107,0.62)',
  pillBg: 'rgba(157,179,150,0.15)',
  pillTx: '#C7D8BF',
};

const L = {
  pad: 22,
  left: { x: 22, w: 978 },
  right: { x: 1012, w: 566 },
  A: { x: 22, y: 108, w: 978, h: 400 },
  D: { x: 22, y: 520, w: 978, h: 148 },
  E: { x: 22, y: 680, w: 470, h: 198 },
  F: { x: 512, y: 680, w: 488, h: 198 },
  B: { x: 1012, y: 108, w: 566, h: 236 },
  C: { x: 1012, y: 356, w: 566, h: 268 },
  G: { x: 1012, y: 636, w: 566, h: 242 },
};

/* ───────────────────────── 基础工具 ───────────────────────── */

function font(ctx, px, weight = 400, mono = false) {
  ctx.font = `${weight} ${px}px ${mono ? MONO : FONT}`;
}

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, rad);
  else {
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
}

function measure(ctx, t) {
  return ctx.measureText(t).width;
}

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

/** 按宽度折行，中英文混排 */
function wrap(ctx, text, maxW, maxLines = 99) {
  const s = String(text || '');
  const lines = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\n') { lines.push(cur); cur = ''; continue; }
    const test = cur + ch;
    if (measure(ctx, test) > maxW && cur) {
      // 英文按词断：最后一个 token 是正在构造的字母数字词 → 整词挪到下一行，不拦腰切断
      if (!CJK.test(ch) && /[A-Za-z0-9]/.test(ch)) {
        const sp = cur.lastIndexOf(' ');
        const lastTok = cur.slice(sp + 1);
        if (/^[A-Za-z0-9]+$/.test(lastTok) && sp > 0) {
          lines.push(cur.slice(0, sp));
          cur = lastTok + ch;
          if (lines.length >= maxLines) break;
          continue;
        }
      }
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) break;
    } else cur = test;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (measure(ctx, last) > maxW - 8) lines[maxLines - 1] = last.slice(0, -1) + '…';
    else if (s.length > lines.join('').length) lines[maxLines - 1] = last + '…';
  }
  return lines;
}

/** 单行截断 */
function fit(ctx, text, maxW) {
  let s = String(text || '');
  if (measure(ctx, s) <= maxW) return s;
  while (s.length > 1 && measure(ctx, s + '…') > maxW) s = s.slice(0, -1);
  return s + '…';
}

function para(ctx, text, x, y, maxW, lh, color, px, weight = 400, maxLines = 99) {
  font(ctx, px, weight);
  ctx.fillStyle = color;
  const lines = wrap(ctx, text, maxW, maxLines);
  lines.forEach((ln, i) => ctx.fillText(ln, x, y + i * lh));
  return y + lines.length * lh;
}

function hairline(ctx, x1, y, x2, alpha = 0.10) {
  ctx.save();
  ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}

/* ───────────────────────── 面板 ───────────────────────── */

function panel(ctx, box, index, title) {
  const { x, y, w, h } = box;
  ctx.save();
  rr(ctx, x, y, w, h, 9);
  ctx.fillStyle = C.panel;
  ctx.fill();
  ctx.strokeStyle = C.panelEdge;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 左上角标记
  ctx.strokeStyle = C.sage;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x + 0.5, y + 14);
  ctx.lineTo(x + 0.5, y + 26);
  ctx.stroke();

  // 序号
  font(ctx, 7.5, 700, true);
  ctx.fillStyle = C.sageDim;
  ctx.fillText(index, x + 13, y + 22);

  // 标题
  font(ctx, 10.5, 600);
  ctx.fillStyle = C.ink;
  ctx.letterSpacing = '0.6px';
  const tw = measure(ctx, title);
  ctx.fillText(title, x + 32, y + 22);
  ctx.letterSpacing = '0px';

  hairline(ctx, x + 32 + tw + 9, y + 18.5, x + w - 13, 0.09);
  ctx.restore();
}

/* ───────────────────────── 背景 ───────────────────────── */

function background(ctx) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0C1714');
  g.addColorStop(0.45, '#0A1211');
  g.addColorStop(1, '#070B0A');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const rg = ctx.createRadialGradient(W * 0.34, H * 0.28, 40, W * 0.34, H * 0.28, W * 0.78);
  rg.addColorStop(0, 'rgba(46,84,66,0.30)');
  rg.addColorStop(0.55, 'rgba(22,44,36,0.10)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, W, H);

  // 极细网格
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.018)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
  ctx.restore();

  // 暗角
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 1.05);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
}

/* ───────────────────────── 页眉 ───────────────────────── */

function header(ctx, data) {
  ctx.save();
  font(ctx, 7.8, 600, true);
  ctx.fillStyle = C.sageDim;
  ctx.letterSpacing = '1.7px';
  ctx.fillText('UNIVERSAL PHOTO VISUAL ANALYSIS SYSTEM  ·  V2.0', 22, 25);
  ctx.letterSpacing = '0px';

  font(ctx, 26, 700);
  ctx.fillStyle = C.ink;
  ctx.letterSpacing = '0.4px';
  ctx.fillText(fit(ctx, data.title || '视觉基因解析', 760), 22, 55);
  ctx.letterSpacing = '0px';

  font(ctx, 9.6, 400);
  const genreW = data.genre ? measure(ctx, data.genre) + 18 : 0;
  const subMax = 1560 - 22 - genreW - 28 - 150;
  ctx.fillStyle = C.sub;
  ctx.fillText(fit(ctx, data.summary || data.subtitle || '', subMax), 23, 70);

  // 题材胶囊（右上）
  if (data.genre) {
    const pw = measure(ctx, data.genre) + 18;
    const px = 1578 - pw, py = 26, ph = 18;
    rr(ctx, px, py, pw, ph, 9);
    ctx.fillStyle = C.pillBg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(157,179,150,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    font(ctx, 8.6, 600);
    ctx.fillStyle = C.pillTx;
    ctx.textAlign = 'center';
    ctx.fillText(data.genre, px + pw / 2, py + 12.5);
    ctx.textAlign = 'left';

    font(ctx, 7.2, 500, true);
    ctx.fillStyle = 'rgba(255,255,255,0.30)';
    ctx.letterSpacing = '1.2px';
    ctx.textAlign = 'right';
    ctx.fillText('ANALYSIS BOARD  ·  16:9', 1578, 60);
    ctx.textAlign = 'left';
    ctx.letterSpacing = '0px';
  }
  ctx.restore();
}

/* ───────────────────────── 视觉权重条 ───────────────────────── */

function ribbon(ctx, data) {
  const y = 80, h = 24;
  ctx.save();
  hairline(ctx, 22, y, 1578, 0.09);
  hairline(ctx, 22, y + h + 2, 1578, 0.09);

  const items = [
    ['第一焦点', data.focus?.first],
    ['第二焦点', data.focus?.second],
    ['记忆点', data.focus?.memory],
  ].filter(([, v]) => v);

  const colW = 1556 / Math.max(items.length, 1);
  items.forEach(([k, v], i) => {
    const x = 22 + i * colW;
    if (i > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 1, y + 5); ctx.lineTo(x - 1, y + h - 3); ctx.stroke();
    }
    // 菱形
    ctx.fillStyle = i === 2 ? C.guide : C.sage;
    ctx.beginPath();
    ctx.moveTo(x + 4, y + 9.5); ctx.lineTo(x + 7.5, y + 6); ctx.lineTo(x + 11, y + 9.5); ctx.lineTo(x + 7.5, y + 13);
    ctx.closePath(); ctx.fill();

    font(ctx, 7.4, 600);
    ctx.fillStyle = C.sageDim;
    ctx.letterSpacing = '0.8px';
    ctx.fillText(k, x + 17, y + 12);
    ctx.letterSpacing = '0px';
    const kw = measure(ctx, k) + 17 + 8;

    font(ctx, 9.2, 400);
    ctx.fillStyle = C.ink;
    ctx.fillText(fit(ctx, v, colW - kw - 18), x + kw, y + 12);
  });
  ctx.restore();
}

/* ───────────────────────── A 原图 + 标注 ───────────────────────── */

function moduleA(ctx, box, data, img) {
  const { x, y, w, h } = box;
  panel(ctx, box, '01', '原图主体与视觉标注');

  const cx = x + 13, cy = y + 34;
  const cw = w - 26, ch = h - 34 - 13;

  const iw = img.width, ih = img.height;
  const gutter = 15;
  const minLabel = 128;
  // 先按「两侧至少留 minLabel」的比例求照片最大尺寸，再把余量分给标签栏
  const s = Math.min((cw - 2 * (minLabel + gutter)) / iw, ch / ih);
  const pw = iw * s, ph = ih * s;
  const labelW = Math.max(minLabel, Math.min(300, Math.round((cw - pw) / 2 - gutter - 6)));
  // 让「照片 + 两侧标签栏」整体居中，而不是只把照片居中
  const groupW = pw + 2 * (labelW + gutter);
  const px = x + Math.round((w - groupW) / 2) + labelW + gutter;
  const py = y + 34 + Math.round((ch - ph) / 2);

  // 照片阴影
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#000';
  ctx.fillRect(px, py, pw, ph);
  ctx.restore();
  ctx.drawImage(img, px, py, pw, ph);

  // 极细描边
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px - 0.5, py - 0.5, pw + 1, ph + 1);

  // 四角标记
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1;
  const t = 9;
  [[px, py, 1, 1], [px + pw, py, -1, 1], [px, py + ph, 1, -1], [px + pw, py + ph, -1, -1]].forEach(([ox, oy, sx, sy]) => {
    ctx.beginPath(); ctx.moveTo(ox + sx * t, oy); ctx.lineTo(ox, oy); ctx.lineTo(ox, oy + sy * t); ctx.stroke();
  });

  /* —— 标注 —— */
  const anns = (data.annotations || []).slice(0, 8).map((a, i) => {
    const ax = Math.max(0.02, Math.min(0.98, Number(a.x) || 0.5));
    const ay = Math.max(0.02, Math.min(0.98, Number(a.y) || 0.5));
    return { ...a, ax: px + ax * pw, ay: py + ay * ph, anchorX: ax, idx: i + 1 };
  });

  const blocksL = [], blocksR = [];
  let toggle = 0;
  for (const a of anns) {
    let side = a.anchorX < 0.5 ? 'L' : 'R';
    if ((side === 'L' && blocksL.length >= Math.ceil(anns.length / 2)) ) side = 'R';
    else if ((side === 'R' && blocksR.length >= Math.ceil(anns.length / 2))) side = 'L';
    (side === 'L' ? blocksL : blocksR).push({ ...a, side });
    toggle++;
  }
  const stack = (arr) => {
    arr.sort((p, q) => p.ay - q.ay);
    // 一块标注 = 标题 8px + 最多两行说明（19 + 2*9.6 ≈ 38），gap 必须大于块高
    const gap = 42;
    for (let i = 0; i < arr.length; i++) {
      let ty = arr[i].ay - 9;
      if (i > 0) ty = Math.max(ty, arr[i - 1].ty + gap);
      arr[i].ty = ty;
    }
    // 整体回推避免越界
    const top = py - 4, bottom = py + ph + 4;
    if (arr.length) {
      const over = arr[arr.length - 1].ty + 38 - bottom;
      if (over > 0) arr.forEach((a) => (a.ty -= over));
      const under = top - arr[0].ty;
      if (under > 0) arr.forEach((a) => (a.ty += under));
    }
    return arr;
  };
  stack(blocksL);
  stack(blocksR);

  const drawAnn = (a) => {
    const isL = a.side === 'L';
    const bx = isL ? px - gutter - labelW : px + pw + gutter;
    const by = a.ty;

    // 引线：横出一段 → 折向锚点
    const elbX = isL ? bx + labelW + 6 : bx - 6;
    const dotY = a.ay;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.40)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(isL ? bx + labelW : bx, by + 8.5);
    ctx.lineTo(elbX, by + 8.5);
    ctx.lineTo(a.ax, dotY);
    ctx.stroke();

    // 锚点
    ctx.beginPath();
    ctx.arc(a.ax, dotY, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(a.ax, dotY, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.restore();

    // 文本
    ctx.save();
    ctx.textAlign = isL ? 'right' : 'left';
    const tx = isL ? bx + labelW : bx;
    font(ctx, 8.8, 700);
    ctx.fillStyle = C.ink;
    ctx.fillText(fit(ctx, a.title, labelW), tx, by + 8);
    font(ctx, 7.6, 400);
    ctx.fillStyle = 'rgba(196,208,200,0.72)';
    const lines = wrap(ctx, a.text, labelW, 2);
    lines.forEach((ln, i) => ctx.fillText(ln, tx, by + 19 + i * 9.6));
    ctx.restore();

    // 序号
    ctx.save();
    font(ctx, 6.4, 700, true);
    ctx.fillStyle = C.sageDim;
    const nx = isL ? bx + labelW + 2 : bx - 10;
    ctx.fillText(String(a.idx).padStart(2, '0'), nx, by - 1);
    ctx.restore();
  };
  blocksL.forEach(drawAnn);
  blocksR.forEach(drawAnn);

  return { px, py, pw, ph };
}

/* ───────────────────────── B 关键词 ───────────────────────── */

function moduleB(ctx, box, data) {
  const { x, y, w, h } = box;
  panel(ctx, box, '02', '核心关键词锚点');

  const items = (data.keywords || []).slice(0, 9);
  if (!items.length) return;
  const top = y + 38, bottom = y + h - 12;
  const rowH = Math.min(26, (bottom - top) / items.length);
  const cx = x + 13;
  const maxW = w - 26;

  items.forEach((it, i) => {
    const cy = top + i * rowH;
    font(ctx, 8.6, 600);
    const label = fit(ctx, it.label || '', 108);
    const pw = Math.min(measure(ctx, label) + 14, 118);
    const ph = 14.5;

    rr(ctx, cx, cy + 1, pw, ph, 7.2);
    ctx.fillStyle = i === 0 ? 'rgba(157,179,150,0.26)' : C.pillBg;
    ctx.fill();
    if (i === 0) {
      ctx.strokeStyle = 'rgba(157,179,150,0.55)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    font(ctx, 8.4, 600);
    ctx.fillStyle = C.pillTx;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx + pw / 2, cy + 11.6);
    ctx.textAlign = 'left';

    font(ctx, 8.3, 400);
    ctx.fillStyle = 'rgba(198,210,202,0.80)';
    ctx.fillText(fit(ctx, it.desc || '', maxW - pw - 12), cx + pw + 9, cy + 11.6);
  });
}

/* ───────────────────────── C 构图与机位 ───────────────────────── */

/* ───────────────────────── C 构图与机位 ───────────────────────── */

function moduleC(ctx, box, data, sketchCanvas) {
  const { x, y, w, h } = box;
  panel(ctx, box, '03', '构图与机位分析');

  const cx = x + 13, cy = y + 36;
  const cw = w - 26;
  const sh = y + h - 12 - cy;      // 可用高度（含纸下小注）
  const paperH = sh - 12;

  /* 线稿纸面（竖幅，贴左） */
  const ratio = sketchCanvas?.width ? sketchCanvas.width / sketchCanvas.height : 0.62;
  const paperW = Math.max(84, Math.min(160, Math.round((paperH - 14) * ratio + 14)));

  ctx.save();
  rr(ctx, cx, cy, paperW, paperH, 3);
  ctx.clip();
  ctx.fillStyle = '#EFEDE4';
  ctx.fillRect(cx, cy, paperW, paperH);

  let sr = { x: cx + 7, y: cy + 7, w: paperW - 14, h: paperH - 14 };
  if (sketchCanvas && sketchCanvas.width) {
    const aw = paperW - 14, ah = paperH - 14;
    const s = Math.min(aw / sketchCanvas.width, ah / sketchCanvas.height);
    const dw = sketchCanvas.width * s, dh = sketchCanvas.height * s;
    const dx = cx + (paperW - dw) / 2, dy = cy + (paperH - dh) / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.20)';
    ctx.fillRect(dx + 1.5, dy + 2, dw, dh);
    ctx.drawImage(sketchCanvas, dx, dy, dw, dh);
    ctx.strokeStyle = 'rgba(60,64,58,0.28)';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(dx + 0.4, dy + 0.4, dw - 0.8, dh - 0.8);
    sr = { x: dx, y: dy, w: dw, h: dh };
  }
  drawGuides(ctx, data.composition?.method, sr.x, sr.y, sr.w, sr.h);
  ctx.restore();

  ctx.strokeStyle = 'rgba(120,130,124,0.40)';
  ctx.lineWidth = 1;
  rr(ctx, cx + 0.5, cy + 0.5, paperW - 1, paperH - 1, 3);
  ctx.stroke();

  // 纸下小注：构图线稿 · 方法
  const met = data.composition?.method || '三分法';
  font(ctx, 6.6, 600, true);
  ctx.fillStyle = 'rgba(150,164,155,0.75)';
  ctx.fillText(fit(ctx, 'SKETCH · ' + met, paperW), cx, cy + paperH + 9.5);

  /* 右侧：两段上下排（竖向更满，不浪费纸面旁的空间） */
  const rx = cx + paperW + 16;
  const rw = cw - paperW - 16;
  const g1 = data.composition?.notes || [];
  const g2 = data.composition?.camera || [];

  const blockC = (ty, title, items, maxLines) => {
    font(ctx, 8.2, 700);
    ctx.fillStyle = C.sage;
    ctx.fillText(title, rx, ty);

    // 标题后接一条细线，延伸到右边界
    const tw = measure(ctx, title);
    ctx.strokeStyle = 'rgba(157,179,150,0.22)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(rx + tw + 8, ty - 2.6);
    ctx.lineTo(rx + rw, ty - 2.6);
    ctx.stroke();

    font(ctx, 7.8, 400);
    ctx.fillStyle = 'rgba(206,217,210,0.85)';
    const lines = wrap(ctx, items.join(' '), rw, maxLines);
    lines.forEach((ln, i) => ctx.fillText(ln, rx, ty + 12 + i * 11.2));
    return lines.length;
  };

  const n1 = blockC(cy + 9, '构图要点', g1, 4);
  blockC(cy + 9 + 12 + n1 * 11.2 + 16, '机位与镜头', g2, 4);
}

function drawGuides(ctx, method, x, y, w, h, sk, rect) {
  ctx.save();
  ctx.strokeStyle = C.guide;
  ctx.lineWidth = 0.9;
  ctx.setLineDash([]);
  const v = (fx) => x + fx * w;
  const hz = (fy) => y + fy * h;
  const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };

  const m = String(method || '三分法');
  if (m.includes('三分')) {
    [1 / 3, 2 / 3].forEach((f) => { line(v(f), y, v(f), y + h); line(x, hz(f), x + w, hz(f)); });
  } else if (m.includes('中心') || m.includes('轴线')) {
    ctx.setLineDash([4, 4]);
    line(v(0.5), y, v(0.5), y + h);
    line(x, hz(0.5), x + w, hz(0.5));
    ctx.setLineDash([]);
  } else if (m.includes('对称')) {
    line(v(0.5), y, v(0.5), y + h);
    ctx.setLineDash([3, 4]);
    line(v(0.22), y, v(0.22), y + h);
    line(v(0.78), y, v(0.78), y + h);
    ctx.setLineDash([]);
  } else if (m.includes('对角')) {
    line(x, y, x + w, y + h);
    line(x + w, y, x, y + h);
  } else if (m.includes('消失点')) {
    const vx = v(0.5), vy = hz(0.42);
    [[x, y], [x + w, y], [x, y + h], [x + w, y + h], [v(0.18), y], [v(0.82), y]].forEach(([qx, qy]) => line(qx, qy, vx, vy));
    ctx.fillStyle = C.guide;
    ctx.beginPath(); ctx.arc(vx, vy, 2.4, 0, Math.PI * 2); ctx.fill();
  } else if (m.includes('框架')) {
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(x + w * 0.16, y + h * 0.14, w * 0.68, h * 0.72);
    ctx.setLineDash([]);
  } else if (m.includes('曲线')) {
    ctx.beginPath();
    ctx.moveTo(v(0.18), y + h);
    ctx.bezierCurveTo(v(0.75), hz(0.78), v(0.2), hz(0.44), v(0.78), y);
    ctx.stroke();
  } else if (m.includes('负空间')) {
    ctx.fillStyle = 'rgba(201,115,107,0.10)';
    ctx.fillRect(x + w * 0.66, y, w * 0.34, h);
    ctx.setLineDash([4, 4]);
    line(v(0.66), y, v(0.66), y + h);
    ctx.setLineDash([]);
  } else if (m.includes('引导')) {
    line(x + w * 0.12, y + h, v(0.52), hz(0.3));
    line(x + w * 0.9, y + h, v(0.52), hz(0.3));
    line(x, hz(0.82), v(0.52), hz(0.3));
    ctx.fillStyle = C.guide;
    ctx.beginPath(); ctx.arc(v(0.52), hz(0.3), 2.4, 0, Math.PI * 2); ctx.fill();
  } else {
    [1 / 3, 2 / 3].forEach((f) => { line(v(f), y, v(f), y + h); line(x, hz(f), x + w, hz(f)); });
  }
  ctx.restore();
}

/* ───────────────────────── D 细节 ───────────────────────── */

function moduleD(ctx, box, data, img) {
  const { x, y, w, h } = box;
  panel(ctx, box, '04', '关键细节参考');

  const items = (data.details || []).slice(0, 5);
  if (!items.length) return;
  const cx = x + 13, cy = y + 36;
  const cw = w - 26;
  const gap = 9;
  const cwid = (cw - gap * (items.length - 1)) / items.length;
  const th = 70;

  items.forEach((d, i) => {
    const dx = cx + i * (cwid + gap);
    const rx = Math.max(0, Math.min(1, Number(d.x) || 0));
    const ry = Math.max(0, Math.min(1, Number(d.y) || 0));
    const rw = Math.max(0.02, Math.min(1 - rx, Number(d.w) || 0.2));
    const rh = Math.max(0.02, Math.min(1 - ry, Number(d.h) || 0.2));

    ctx.save();
    rr(ctx, dx, cy, cwid, th, 4);
    ctx.clip();
    // 底色：同一区域的模糊放大版（避免黑边像"图挂了"）
    ctx.filter = 'blur(9px) saturate(0.9)';
    drawCover(ctx, img, rx, ry, rw, rh, dx - 8, cy - 8, cwid + 16, th + 16);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(6,12,10,0.42)';
    ctx.fillRect(dx, cy, cwid, th);
    // 真实比例的原图局部，居中
    drawContain(ctx, img, rx, ry, rw, rh, dx, cy, cwid, th);
    // 底部渐隐
    const gr = ctx.createLinearGradient(0, cy + th * 0.55, 0, cy + th);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = gr;
    ctx.fillRect(dx, cy, cwid, th);
    ctx.restore();

    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    rr(ctx, dx + 0.5, cy + 0.5, cwid - 1, th - 1, 4);
    ctx.stroke();

    // 序号角标
    font(ctx, 6.4, 700, true);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(String(i + 1).padStart(2, '0'), dx + 5, cy + 11);

    font(ctx, 8.8, 700);
    ctx.fillStyle = C.ink;
    ctx.fillText(fit(ctx, d.title || '', cwid), dx, cy + th + 13);
    font(ctx, 7.6, 400);
    ctx.fillStyle = 'rgba(196,208,200,0.70)';
    ctx.fillText(fit(ctx, d.desc || '', cwid), dx, cy + th + 24);
  });
}

/* 局部裁切：不完全 fill（防止裁到别的部位），也不硬留大黑边——
   只在模型框内部居中裁掉最多 34% 的长边，剩下的用模糊底填满。 */
function drawContain(ctx, img, rx, ry, rw, rh, dx, dy, dw, dh) {
  const iw = img.width, ih = img.height;
  const sw = rw * iw, sh = rh * ih;
  const sx = rx * iw, sy = ry * ih;
  const target = dw / dh, src = sw / sh;
  let cw = sw, ch = sh;
  if (src > target) cw = sw * Math.max(target / src, 0.66);
  else if (src < target) ch = sh * Math.max(src / target, 0.66);
  const cxs = sx + (sw - cw) / 2, cys = sy + (sh - ch) / 2;
  const s = Math.min(dw / cw, dh / ch);
  const w2 = cw * s, h2 = ch * s;
  ctx.drawImage(img, cxs, cys, cw, ch, dx + (dw - w2) / 2, dy + (dh - h2) / 2, w2, h2);
}

function drawCover(ctx, img, rx, ry, rw, rh, dx, dy, dw, dh) {
  const iw = img.width, ih = img.height;
  const sw = rw * iw, sh = rh * ih;
  const sx = rx * iw, sy = ry * ih;
  const s = Math.max(dw / sw, dh / sh);
  const cw = dw / s, chh = dh / s;
  ctx.drawImage(img, sx + (sw - cw) / 2, sy + (sh - chh) / 2, cw, chh, dx, dy, dw, dh);
}

/* ───────────────────────── E 光影 ───────────────────────── */

function moduleE(ctx, box, data) {
  const { x, y, w, h } = box;
  panel(ctx, box, '05', '光影与色彩特征');

  const items = (data.light || []).slice(0, 6);
  if (!items.length) return;
  const cx = x + 13, cy = y + 38;
  const cw = w - 26;
  const availH = y + h - 12 - cy;
  const cols = items.length <= 4 ? 2 : 2;
  const rows = Math.ceil(items.length / cols);
  const cellW = cw / cols;
  const cellH = availH / rows;

  items.forEach((it, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const bx = cx + c * cellW, by = cy + r * cellH;

    // 左侧色条
    ctx.fillStyle = 'rgba(157,179,150,0.55)';
    ctx.fillRect(bx, by + 2, 1.6, 10);

    font(ctx, 7.8, 600);
    ctx.fillStyle = C.sage;
    ctx.fillText(fit(ctx, it.label || '', cellW - 16), bx + 8, by + 10);

    font(ctx, 7.6, 400);
    ctx.fillStyle = 'rgba(198,210,202,0.82)';
    const lines = wrap(ctx, it.desc, cellW - 24, 2);
    lines.forEach((ln, k) => ctx.fillText(ln, bx + 8, by + 21 + k * 9.4));
  });
}

/* ───────────────────────── F 配色 ───────────────────────── */

function moduleF(ctx, box, data, palette) {
  const { x, y, w, h } = box;
  panel(ctx, box, '06', '配色参考（近似）');

  const cx = x + 13, cy = y + 36;
  const cw = w - 26;
  const n = palette.length;
  if (!n) return;
  const gap = 5;
  const cardW = (cw - gap * (n - 1)) / n;
  const note = String(data.paletteNote || '').trim();
  const noteH = note ? 15 : 0;
  // 色卡本体高；标签区（HEX/中文名/用途）固定 30px
  const cardH = y + h - 12 - noteH - cy - 30;

  palette.forEach((p, i) => {
    const dx = cx + i * (cardW + gap);

    rr(ctx, dx, cy, cardW, cardH, 3);
    ctx.fillStyle = p.hex;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 覆盖比例条
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(dx + 1, cy + cardH - 4, cardW - 2, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(dx + 1, cy + cardH - 4, Math.max(2, (cardW - 2) * Math.min(1, p.weight * 2.2)), 3);

    font(ctx, 8.4, 700, true);
    ctx.fillStyle = C.ink;
    ctx.fillText(p.hex.toUpperCase(), dx, cy + cardH + 12);

    font(ctx, 7.8, 500);
    ctx.fillStyle = 'rgba(206,217,210,0.82)';
    ctx.fillText(fit(ctx, p.name, cardW - 1), dx, cy + cardH + 21.5);

    font(ctx, 7.0, 400);
    ctx.fillStyle = C.sageDim;
    ctx.fillText(fit(ctx, p.use || '', cardW - 1), dx, cy + cardH + 30);
  });

  if (note) {
    font(ctx, 7.0, 400);
    ctx.fillStyle = 'rgba(170,184,175,0.66)';
    ctx.fillText(fit(ctx, note, cw), cx, y + h - 12);
  }
}

/* ───────────────────────── G 提示词 ───────────────────────── */

function moduleG(ctx, box, data) {
  const { x, y, w, h } = box;
  panel(ctx, box, '07', '完整反推提示词');

  const cx = x + 13;
  const cw = w - 26;
  let ty = y + 40;

  const block = (label, text, lh, px) => {
    font(ctx, 7.4, 600, true);
    ctx.fillStyle = C.sageDim;
    ctx.letterSpacing = '1.3px';
    ctx.fillText(label, cx, ty);
    ctx.letterSpacing = '0px';
    ty += 11;
    font(ctx, px, 400);
    ctx.fillStyle = 'rgba(228,236,230,0.90)';
    const lines = wrap(ctx, text, cw, 6);
    lines.forEach((ln, i) => ctx.fillText(ln, cx, ty + 8 + i * lh));
    ty += 8 + lines.length * lh + 8;
  };

  block('中文 PROMPT  ·  IMAGE GENERATION', data.promptZh, 13.2, 8.2);
  block('ENGLISH PROMPT  ·  IMAGE GENERATION', data.promptEn, 11.4, 7.8);
}

/* ───────────────────────── 页脚 ───────────────────────── */

function footer(ctx, meta) {
  ctx.save();
  font(ctx, 6.8, 500, true);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.letterSpacing = '1.1px';
  ctx.fillText(meta || 'LOCAL VISUAL ANALYSIS', 22, 890);
  ctx.textAlign = 'right';
  ctx.fillText('参考图片决定分析内容 · 视觉分析系统决定信息组织', 1578, 890);
  ctx.restore();
}

/* ───────────────────────── 色板提取 ───────────────────────── */

export function extractPalette(img) {
  const S = 128;
  const ratio = img.height / img.width;
  const w = S, h = Math.max(8, Math.round(S * ratio));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;

  const px = [];
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a < 128) continue;
    px.push([d[i], d[i + 1], d[i + 2]]);
  }
  if (!px.length) return [];

  const K = 12;
  // 固定种子：同一张图每次跑出的色板一致（k-means 本身是随机的）
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // k-means++ 初始化
  const cents = [px[Math.floor(px.length / 2)]];
  while (cents.length < K) {
    let best = null, bestD = -1;
    for (let s = 0; s < 500; s++) {
      const p = px[Math.floor(rnd() * px.length)];
      let dd = Infinity;
      for (const c2 of cents) dd = Math.min(dd, dist2(p, c2));
      if (dd > bestD) { bestD = dd; best = p; }
    }
    cents.push(best);
  }

  for (let it = 0; it < 14; it++) {
    const sums = Array.from({ length: K }, () => [0, 0, 0, 0]);
    for (const p of px) {
      let bi = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const dd = dist2(p, cents[k]); if (dd < bd) { bd = dd; bi = k; } }
      sums[bi][0] += p[0]; sums[bi][1] += p[1]; sums[bi][2] += p[2]; sums[bi][3]++;
    }
    for (let k = 0; k < K; k++) if (sums[k][3]) cents[k] = [sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]];
  }

  const counts = new Array(K).fill(0);
  for (const p of px) {
    let bi = 0, bd = Infinity;
    for (let k = 0; k < K; k++) { const dd = dist2(p, cents[k]); if (dd < bd) { bd = dd; bi = k; } }
    counts[bi]++;
  }

  let out = cents.map((c2, i) => {
    const [r, gg, b] = c2.map((v) => Math.round(v));
    return { r, g: gg, b, hex: rgb2hex(r, gg, b), weight: counts[i] / px.length };
  }).filter((c2) => c2.weight > 0.006);
  out.sort((a, b) => b.weight - a.weight);

  /* 在 Lab 空间里挑 6 个：先保主色，再保一个"彩色重音"，其余按面积递减但必须彼此拉得开 */
  out.forEach((c2) => { c2.lab = toLab(c2.r, c2.g, c2.b); });
  const dE = (a, b) => Math.hypot(a.lab[0] - b.lab[0], a.lab[1] - b.lab[1], a.lab[2] - b.lab[2]);
  const farEnough = (c2, th) => pick.every((q) => dE(q, c2) >= th);

  const pick = [];
  const push = (c2) => { if (c2 && !pick.includes(c2) && pick.length < 6) pick.push(c2); };

  push(out[0]);                                              // 主色
  const accent = [...out]
    .filter((c2) => c2.weight >= 0.015)
    .sort((a, b) => Math.hypot(b.lab[1], b.lab[2]) - Math.hypot(a.lab[1], a.lab[2]))[0];
  if (accent && farEnough(accent, 18)) push(accent);          // 最鲜艳的一笔

  for (const th of [24, 16, 11, 7]) {
    for (const c2 of out) { if (pick.length < 6 && farEnough(c2, th)) push(c2); }
    if (pick.length >= 6) break;
  }
  for (const c2 of out) { if (pick.length < 6) push(c2); }     // 兜底
  pick.sort((a, b) => b.weight - a.weight);

  /* 用途标注：只按「在画面里担任的结构角色」命名，不臆测商业用途 */
  const byL = [...pick].sort((a, b) => a.lab[0] - b.lab[0]);
  const byC = [...pick].sort((a, b) => Math.hypot(b.lab[1], b.lab[2]) - Math.hypot(a.lab[1], a.lab[2]));
  const role = new Map();
  const take = (c2, label) => { if (c2 && !role.has(c2)) role.set(c2, label); };
  take(pick[0], '画面主色');
  take(byL[0], '暗部与阴影');
  take(byL[byL.length - 1], '高光与留白');
  take(byC[0], '彩色重音');
  pick.forEach((c2) => {
    if (role.has(c2)) return;
    const [, s2] = toHsl(c2.r, c2.g, c2.b);
    role.set(c2, s2 < 0.14 ? '中性过渡' : '次级结构色');
  });

  return pick.map((p) => {
    const hex = rgb2hex(p.r, p.g, p.b);
    return { ...p, hex, name: colorName(p.r, p.g, p.b), use: role.get(p) || '次级结构色' };
  });
}

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
function rgb2hex(r, g, b) {
  return '#' + [r, g, b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('');
}

/* sRGB → CIE Lab（D65），用于判断"两种颜色看起来是不是一回事" */
function toLab(r, g, b) {
  const f = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const R = f(r), G = f(g), B = f(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const h = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = h(x), fy = h(y), fz = h(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let hh = 0, s = 0;
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) hh = ((g - b) / d) % 6;
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
    if (hh < 0) hh += 360;
  }
  return [hh, s, l];
}

const HUES = [
  [4, '正红'], [16, '砖红'], [26, '赭石'], [34, '琥珀'], [44, '金盏'], [54, '明黄'],
  [74, '橄榄'], [96, '苔绿'], [140, '松绿'], [162, '墨绿'], [178, '青碧'], [196, '湖蓝'],
  [214, '钢蓝'], [230, '藏蓝'], [250, '靛蓝'], [272, '紫罗兰'], [292, '藕紫'], [316, '品紫'],
  [336, '玫红'], [352, '洋红'],
];

export function colorName(r, g, b) {
  const [hh, s, l] = toHsl(r, g, b);
  if (s < 0.11 || l < 0.06 || l > 0.96) {
    if (l < 0.10) return '墨黑';
    if (l < 0.24) return '炭黑';
    if (l < 0.40) return '烟灰';
    if (l < 0.60) return '中灰';
    if (l < 0.78) return '浅灰';
    if (l < 0.90) return '灰白';
    return '象牙白';
  }
  let best = HUES[0], bd = Infinity;
  for (const [h2, name] of HUES) {
    let d = Math.abs(h2 - hh);
    if (d > 180) d = 360 - d;
    d = d * (0.6 + s);
    if (d < bd) { bd = d; best = [h2, name]; }
  }
  const pre = l < 0.26 ? '深' : l < 0.34 ? '暗' : l > 0.78 ? '浅' : l > 0.66 ? '淡' : '';
  return pre + best[1];
}

/* ───────────────────────── 线稿 ───────────────────────── */

export function makeSketch(img, targetW = 760) {
  const ratio = img.height / img.width;
  const w = Math.min(targetW, img.width);
  const h = Math.max(8, Math.round(w * ratio));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const src = g.getImageData(0, 0, w, h);
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    lum[i] = 0.299 * src.data[p] + 0.587 * src.data[p + 1] + 0.114 * src.data[p + 2];
  }
  const out = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const xm = x > 0 ? i - 1 : i, xp = x < w - 1 ? i + 1 : i;
      const ym = y > 0 ? i - w : i, yp = y < h - 1 ? i + w : i;
      const gx = lum[xp] - lum[xm];
      const gy = lum[yp] - lum[ym];
      const m = Math.sqrt(gx * gx + gy * gy) / 255;
      const d = Math.min(1, Math.pow(m * 2.9, 0.9));
      const p = i * 4;
      out.data[p] = 247 - 196 * d;
      out.data[p + 1] = 245 - 192 * d;
      out.data[p + 2] = 239 - 188 * d;
      out.data[p + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}

/* ───────────────────────── 主入口 ───────────────────────── */

export function renderBoard(canvas, { data, image, scale = 2, meta = '' }) {
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const palette = extractPalette(image);
  const sketch = makeSketch(image);

  background(ctx);
  header(ctx, data);
  ribbon(ctx, data);
  moduleA(ctx, L.A, data, image);
  moduleD(ctx, L.D, data, image);
  moduleE(ctx, L.E, data);
  moduleF(ctx, L.F, data, palette);
  moduleB(ctx, L.B, data);
  moduleC(ctx, L.C, data, sketch, null);
  moduleG(ctx, L.G, data);
  footer(ctx, meta);

  return { palette, sketch };
}