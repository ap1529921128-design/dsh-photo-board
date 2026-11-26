/**
 * 客户端半边的最小真实验证：把 client.js 放进一个假装载器里跑起来，
 * 用假的 React 记录 createElement 调用，确认
 *   ① 模块能被 __ModuleLoader__ 收下；
 *   ② apply 会把按钮注册进 sidebar.footer.action；
 *   ③ 组件渲染出来的确实是个可点的按钮，点了会打开 /dsh-photo-board/open。
 * 它不能替代「装进 DSH 后真点一下」，但能挡住语法/契约层面的低级错误。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT = path.resolve(__dirname, '..', 'client.js');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}${extra ? '  ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${extra ? '  ' + extra : ''}`);
  }
};

/* ── 假 React：只要能表达 createElement 与 useState 就够 ── */
const created = [];
function h(type, props, ...children) {
  const node = { type, props: props || {}, children: children.flat().filter((c) => c != null) };
  created.push(node);
  return node;
}
const React = {
  createElement: h,
  useState(init) {
    return [typeof init === 'function' ? init() : init, () => {}];
  },
};

let loaded = null;
globalThis.window = {
  __ModuleLoader__: {
    load(def) {
      loaded = def;
    },
  },
};

const require = (name) => {
  if (name === 'react') return React;
  throw new Error('unexpected require: ' + name);
};

/* ── 跑起来 ── */
const src = fs.readFileSync(CLIENT, 'utf8');
// client.js 是给宿主装载器吃的脚本，不是 ESM，用间接 eval 执行以便拿到 window
// eslint-disable-next-line no-new-func
new Function('window', 'require', src)(globalThis.window, require);

ok('client.js 被装载器收下', !!loaded && loaded.id === 'dsh-photo-board', loaded?.id || '');
ok('factory 可执行', typeof loaded?.factory === 'function');

const mod = loaded.factory(require);
ok('导出 apply', typeof mod.apply === 'function');
ok('声明 inject: slots', Array.isArray(mod.inject) && mod.inject.includes('slots'));

/* ── 假 ctx.slots ── */
const registry = [];
const injected = [];
const ctx = {
  slots: {
    inject(name, cb) {
      injected.push(name);
      cb();
    },
    register(def, Comp) {
      registry.push({ def, Comp });
    },
  },
};
mod.apply(ctx);

ok('注入 sidebar.footer.action', injected.includes('sidebar.footer.action'), injected.join(','));
const entry = registry.find((r) => r.def.name === 'sidebar.footer.action');
ok('注册到 sidebar.footer.action', !!entry);
ok('注册 id = photo-board', entry?.def.id === 'photo-board');
ok('label 是函数且返回「分析板」', typeof entry?.def.label === 'function' && entry.def.label() === '分析板');

/* ── 渲染按钮 ── */
const nodes = [];
created.length = 0;
const rendered = entry.Comp({ wide: true });
ok('组件渲染出 button', rendered?.type === 'button');
ok('有 title 提示', typeof rendered?.props?.title === 'string' && rendered.props.title.includes('分析板'));

/* ── 点一下会打开固定出口 ── */
let opened = null;
globalThis.window.open = (url) => {
  opened = url;
};
rendered.props.onClick({ preventDefault() {} });
ok('点击打开 /dsh-photo-board/open', opened === '/dsh-photo-board/open', String(opened));

/* ── 窄栏（56px rail）也必须能渲染 ── */
const narrow = entry.Comp({ wide: false });
ok('窄栏也能渲染', narrow?.type === 'button');
ok('窄栏不带文字标签', !narrow.children.some((c) => c?.type === 'span'));

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
