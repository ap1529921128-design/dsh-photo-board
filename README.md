# dsh-photo-board · 视觉基因分析板

丢一张照片进去，出一张 **16:9 的专业视觉分析板** —— 原图标注、核心关键词、构图线稿、光影拆解、六色配色、中英反推提示词，全在一张图上。

一个 [DeepSeek Harness](https://github.com/deepseek-ai) 插件：装好之后，侧边栏底部多一个「分析板」按钮，点开就是整页工具。

---

## 它为什么不是"让生图模型画一张板"

让文生图模型直接画这种图，会稳定翻车：中文必糊成乱码、色卡 HEX 是编的、标注框和原图对不上、构图线稿是想象出来的、一张几十秒还按次收费。

这里的做法是 **把"看"和"画"拆开**：

| 环节 | 谁来做 | 产出 |
| --- | --- | --- |
| 理解照片 | 视觉模型（你 DSH 里配的那个） | 一份结构化 JSON |
| 排版成图 | 本地 Canvas 代码 | 3200×1800 PNG |

因为排版是代码画的，所以：文字永远锐利、色卡直接从原图像素 k-means 采样（真 HEX，不是编的）、细节框是原图真裁切、构图线稿是对原图做 Sobel 边缘提取的真线稿、同一张图跑两次结果一致（固定随机种子）。

## 一张板上有七个模块

- **A 原图主体与视觉标注** — 原图 + 5–8 个白色细引导线/圆形锚点/中文注释
- **B 核心关键词锚点** — 7–9 个维度，绿色胶囊标签
- **C 构图与机位解析** — 从原图提取的线稿 + 构图要点 + 机位推测
- **D 关键视觉细节** — 5 张原图真实局部裁切，带标题与一句解释
- **E 光影与色彩特征** — 光源方向/光线素质/明暗反差/阴影特征/高光形态/色温倾向
- **F 六色配色方案** — 色卡 + HEX + 中文色名 + 用途
- **G 完整反推提示词** — 中文 80–140 字 + English 60–100 words

硬规则：只写可观察的证据；焦距/光圈/器材/后期一律用推测措辞，不伪装成实测。

## 安装

插件以本地目录形式安装（`link:` 协议），不改 profile 的手写配置：

1. 把这个目录放到一个长期不会被删的位置，例如 `C:\Users\<你>\.dsh\plugins\dsh-photo-board`
2. 打开 DSH Web GUI → 插件页 → 右上「添加插件」→ 右侧箭头 →「安装第三方插件」→ 填上面的**绝对路径** → 安装 →「立即启用」
3. 重启 DSH。侧边栏底部出现「分析板」按钮，或直接访问 `http://<DSH 地址>/photo-board/`

> 用 `link:` 安装意味着**目录就是活的代码**：删了这个目录，插件就没了。

## 配置

装好后在插件设置里改（对应 `src/index.js` 的 `Config`）：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 关掉后 `/photo-board` 整条路由不挂 |
| `route` | `/photo-board` | 挂载路径 |
| `outputDir` | 空 | PNG/JSON 落盘目录，空 = 插件目录下 `output/` |
| `provider` / `model` | 空 | 走 llm 时指定 provider / 模型，空 = 自动挑一个支持图片的 |
| `baseURL` | 空 | 直连模式：OpenAI 兼容端点，如 `http://127.0.0.1:3425/v1` |
| `apiKey` | 空 | 直连模式的 key（可空） |
| `httpModel` | `auto/deepseek-v4.1-flash` | 直连模式默认模型 |
| `maxTokens` / `timeoutMs` | `8000` / `180000` | 单次分析预算 |

**模型通道怎么选**：优先用 DSH 的 `llm` 服务（跟着你 profile 里配的 provider 走，天然可移植）；`llm` 里没有支持图片的 provider 时退回 `baseURL` 直连。界面右上角会写明当前走的是哪条。

**Gemini 直连通道（可选）**：本机装有 [gemini-api-cli](https://github.com/google-gemini/gemini-api-cli)（`gemini-api.exe` 在 `%LOCALAPPDATA%\Programs\gemini-api\`，可用环境变量 `GEMINI_EXE` 改路径）且 `gemini-api` 已 `configure --api-key` 时，模型下拉最前面会多出一组 Gemini 官方直连模型（如 `gemini-3.5-flash`），分析走 Google 官方 API，不经过 DSH 网关。需要代理环境时请自行设置系统代理；gemini 通道的可用性随地区/负载波动。

## 用法

- 拖拽 / `Ctrl+V` 粘贴 / 点「按路径载入」（填本地绝对路径）
- 选模型 → 「生成分析板」
- 每生成一张，PNG 和同名 JSON 自动写进输出目录；也可以单独下载 PNG、复制图片、导出 JSON
- 支持 `?path=<本地路径>&auto=1` 直接跑，方便脚本化

## 开发

```bash
# 不开 DSH，把插件路由挂到一个本地端口点真界面
node test/serve.mjs            # http://127.0.0.1:7791/photo-board/

# Host 半边：假 webServer + 真 HTTP + 真模型 + 真落盘
node test/host.test.mjs

# Client 半边：假装载器 + 假 React，验证按钮注册与点击
node test/client.test.mjs
```

目录：

```
src/index.js      Host 半边：路由、模型调用、JSON 清洗、落盘
src/prompt.js     分析契约（SYSTEM_PROMPT / USER_HINT）
client.js         Client 半边：侧边栏按钮
assets/           页面与渲染器（board.js 是纯 Canvas，与宿主无关）
test/             测试台（不依赖 DSH）
```

改 `client.js` 之后要重启 DSH；客户端 bundle 带 `immutable` 缓存，rev 由入口文件 stat 决定，必要时改一下文件大小或插件入口路径让它换 rev。

## 已知取舍

- 色名表按邻近色规则匹配，个别颜色的中文名会偏（例如偏粉的色可能叫「淡砖红」）
- 构图面板右下会留白 —— 按"不为信息密度牺牲可读性"保留
- 极窄的细节框（横竖比悬殊）在缩略图里会带一点模糊边
- 一次分析 20–120s，取决于模型

## License

MIT