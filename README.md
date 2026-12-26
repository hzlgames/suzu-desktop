# Suzu 铃音

基于 Electron 45、Vue 3 与 TypeScript 的非官方 Live2D 桌面伙伴，面向 macOS Apple 芯片与 Windows x64。
内置首位角色预设要乐奈，支持多角色人格、独立记忆、换装、表情动作、中日双语气泡、鼠标跟随、拖动、摸头、手动截图预览与陪伴浏览。
支持自定义界面与气泡配色，可从本地模型画面自动取色，并按角色或模型自动切换，也能固定当前方案。

![Suzu 主题配色](docs/images/theme.png)

本仓库仅包含源码、界面素材与预设文本，不含角色模型、Live2D Core、API 密钥、私人数据与公开安装包。尚未导入模型或 Core 时也能以文字模式运行，双击桌宠即可打开主面板。

## 快速开始

运行环境需要 Node.js 24+ 与 npm，建议使用 Node.js 26。克隆仓库后在终端依次执行以下命令即可本机启动。

```sh
git clone https://github.com/hzlgames/suzu-desktop.git
cd suzu-desktop
npm ci
npm start
```

## 模型导入

双击桌宠打开主面板并进入模型库，先安装对应的可信 Live2D Core，再导入自己有权使用的模型目录或 ZIP 并绑定给角色。开发时也可把模型直接放到 `models/` 目录并保留相对路径，或将 Core 放在 `runtime/` 目录使用（仅匹配 `electron/assets.cjs` 内置 SHA-256 的版本会自动加载，其他可信版本请在模型库中确认安装）。

Cubism 3/4/5 常规模型需要 `live2dcubismcore.min.js`，请先访问 [Live2D Web SDK 官方下载页](https://www.live2d.com/en/sdk/download/web/) 阅读并同意条款，模型库支持直接导入 Web SDK ZIP 或该 JS 文件。旧版 Cubism 2.1 模型需要自行准备合法可信的 `live2d.min.js`，该版本已停止维护且代码会在应用内执行。

## 陪伴浏览设置

![Suzu 陪伴浏览设置](docs/images/companion.png)

首次启用浏览器扩展前需要 Go 1.22+。先在源码目录执行 `npm run build:native`，再运行 `npm start`（已集成扩展构建）。

```sh
npm run build:native
npm start
```

打开主面板的陪伴浏览页并点击「启用并打开目录」，在 Chrome 或 Edge 手动加载已解压扩展并按网站逐一授权。如需桌宠主动搭话，可在设置中关闭默认开启的安静模式。

在 B 站普通视频页会优先提取标题、UP 主、分 P、简介、播放进度与当前可读字幕，无法读取音视频本身，自动携带可见评论需要单独开启开关。其他网页也支持选择文字、当前视口或提取网页正文。

## AI 与隐私

离线预设对话无需任何 API 密钥。如需接入 AI 服务，可在面板中配置 Qwen、OpenAI、Ollama 或自定义 OpenAI 兼容接口，使用外部服务可能产生费用。

手动分享与自动陪伴彼此分开，AI 自动陪伴需要桌宠与浏览器扩展按网站双重确认，且不包含自动截屏。自动模式产生的网页摘录与回复不会保存到聊天记录，手动对话记录与角色记忆保存在本机，请勿向扩展授权隐私页面。

## 开发与测试

- `npm test` 仅运行单元测试。
- `npm run check` 依次执行类型检查、构建、单元测试与 Electron 冒烟测试，需要桌面环境。
- 扩展联调需先执行 `npm run build:native`、`npm run build`、`npx playwright install chromium`，再运行 `npm run test:browser`，过程使用隔离配置与本机模拟服务。
- `npm run pack:mac` 与 `npm run pack:win` 仅用于本机测试打包，打包前需执行 `npm run build:native`。若本机 `runtime/` 存在对应 Core 会一起进入包，请勿分发私人测试包。
- `npm run dist` 为私人开发环境使用的固定模型集打包脚本，依赖本地专用材料，普通克隆无需使用。

## 代码结构

| 路径 | 说明 |
| --- | --- |
| `electron/main.cjs` | Electron 45 主进程入口 |
| `electron/data.cjs` | SQLite 本地数据层 |
| `electron/library.cjs` | 模型导入与管理 |
| `electron/chat.cjs`、`electron/dialogue.cjs` | 对话请求与台词调度 |
| `electron/rana.cjs` | 要乐奈预设映射 |
| `electron/preload.cjs` | 渲染进程预加载桥接 |
| `src/Pet.vue` | Vue 3 + TypeScript + Vite 透明桌宠窗口 |
| `src/Panel.vue` | Vue 3 + TypeScript + Vite 主面板 |
| `src/live/` | 双代 Live2D 模型 WebGL 渲染实现 |
| `resources/personas/rana.json`、`resources/personas/rana.ja.json` | 要乐奈人格配置、中文离线台词及对应日文 |
| `src/ThemeView.vue`、`electron/themes.cjs`、`resources/palettes.json` | 主题配色 |
| `resources/ui.json` | 界面标签文案 |

- `browser/` 存放 MV3 扩展源码
- `electron/reader.cjs` 负责会话权限管理与陪伴调度
- `electron/bridge.cjs` 负责 Native Messaging 注册与本地 IPC
- `native/` 存放纯 Go 辅助程序，在 macOS 使用 Unix socket，在 Windows 使用命名管道
- `resources/reader.json` 与 `resources/personas/browse.json` 存放来自 Neon 的陪伴配置与人设数据

## 文档链接

- [操作指南](操作指南.md) 包含首次启动步骤与桌面互动说明。
- [陪伴浏览指南](陪伴浏览指南.md) 介绍浏览器扩展配置与逐站授权流程。
- [models/README.md](models/README.md) 说明角色模型的导入与放置要求。
- [runtime/README.md](runtime/README.md) 说明 Live2D Core 的获取与加载规则。
- [src/live/README.md](src/live/README.md) 介绍 Live2D 渲染层与旧版适配细节。
- [Lucide](docs/third-party/lucide-LICENSE.txt) · `resources/trayTemplate*.png`
