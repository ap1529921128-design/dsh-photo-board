/**
 * 视觉基因分析板 · Client 半边
 *
 * 只做一件事：在侧边栏底部（设置旁边）挂一个按钮，点开整页的分析板界面。
 * 界面本身是 Host 侧的 /photo-board 路由（新标签页打开，不挤占对话区）。
 */

window.__ModuleLoader__.load({
  id: 'dsh-photo-board',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;

    const React = require('react');

    // 固定出口：Host 侧注册了 /dsh-photo-board/open，会 302 到配置里的真实路由。
    // 这样改了 route 配置也不用改客户端。
    const OPEN_PATH = '/dsh-photo-board/open';
    const ROUTE = '/photo-board';

    function openBoard(e) {
      try {
        if (e && e.preventDefault) e.preventDefault();
      } catch {
        /* 忽略 */
      }
      try {
        window.open(OPEN_PATH || ROUTE, '_blank', 'noopener,noreferrer');
      } catch {
        try {
          location.href = OPEN_PATH || ROUTE;
        } catch {
          /* 忽略 */
        }
      }
    }

    const baseStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: '6px 8px',
      border: 'none',
      borderRadius: '8px',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: '12px',
      lineHeight: 1.2,
      cursor: 'pointer',
      opacity: 0.82,
    };

    function FooterAction(props) {
      const wide = !!(props && props.wide);
      const [hover, setHover] = React.useState(false);
      const style = {
        ...baseStyle,
        background: hover ? 'rgba(127,127,127,0.14)' : 'transparent',
        opacity: hover ? 1 : 0.82,
        padding: wide ? '6px 10px' : '6px',
        justifyContent: wide ? 'flex-start' : 'center',
      };
      return React.createElement(
        'button',
        {
          type: 'button',
          style,
          title: '视觉基因分析板 — 丢一张照片，出一张分析板',
          'aria-label': '视觉基因分析板',
          onClick: openBoard,
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
        },
        React.createElement(
          'svg',
          { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          React.createElement('rect', {
            x: 1.6,
            y: 2.6,
            width: 12.8,
            height: 10.8,
            rx: 2,
            stroke: 'currentColor',
            strokeWidth: 1.3,
          }),
          React.createElement('path', {
            d: 'M1.6 10.4l3.3-3.1 2.7 2.5 2.2-1.9 3 2.7',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
          React.createElement('circle', { cx: 10.9, cy: 5.7, r: 1.15, fill: 'currentColor' }),
        ),
        wide ? React.createElement('span', { key: 'label' }, '分析板') : null,
      );
    }

    function apply(ctx) {
      try {
        if (!ctx || !ctx.slots) return;
        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register(
            { name: 'sidebar.footer.action', id: 'photo-board', order: 30, label: () => '分析板' },
            FooterAction,
          ),
        );
      } catch (e) {
        // 客户端半边永远不能把宿主 UI 拖挂
        try {
          console.warn('[dsh-photo-board] 挂载侧边栏按钮失败', e);
        } catch {
          /* 忽略 */
        }
      }
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    return module.exports;
  },
});