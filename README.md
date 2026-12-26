# Suzu 铃音

| 下载 v0.5.7 | 解压后启动 |
| --- | --- |
| **[Mac 版 · Apple 芯片（arm64）](https://github.com/hzlgames/suzu-desktop/releases/download/v0.5.7/Suzu-v0.5.7-macOS-arm64.zip)** | 将 `Suzu.app` 拖入「应用程序」，双击打开。 |
| **[Windows 版 · x64](https://github.com/hzlgames/suzu-desktop/releases/download/v0.5.7/Suzu-v0.5.7-Windows-x64.zip)** | 完整解压 ZIP，保留同目录下的文件，双击 `Suzu.exe`。 |

[发行说明](https://github.com/hzlgames/suzu-desktop/releases/tag/v0.5.7) · [SHA-256 校验文件](https://github.com/hzlgames/suzu-desktop/releases/download/v0.5.7/SHA256SUMS.txt) · Mac 版使用本地自签名，未经 Apple 公证。Windows 版未签名。

Suzu 是一款非官方 Live2D 桌面伙伴，内置要乐奈的角色设定和中日双语台词。你可以为不同角色设置独立记忆、造型和主题，让她跟随鼠标、回应摸头，或陪你一起看网页。

**首次启动时，Suzu 会进入文字模式。** 两个桌面版都无需安装 Node.js 或 Go，也无需 API 密钥就能体验离线对话。下载包不含角色模型、Live2D Core 运行库或语音包。

## 让角色显示在桌面上

双击桌宠打开主面板，进入左侧「模型库」。先看模型文件的后缀，选对应的运行库。

| 模型版本 | 模型文件 | 需要安装的 Live2D Core |
| --- | --- | --- |
| Cubism 3 / 4 / 5 | `*.model3.json` 和 `*.moc3` | 官方 Web SDK 的 ZIP，或其中的 `Core/live2dcubismcore.min.js` |
| Cubism 2.1 | `*.model.json` 和 `*.moc` | 自行准备来源可信、有权使用的旧版 `live2d.min.js` |

### 1. 安装运行库

1. 使用 Cubism 3 / 4 / 5 模型时，点击「Live2D Core」下的「前往官方 SDK」，或打开 [Live2D 官方下载页](https://www.live2d.com/en/sdk/download/web/)。阅读并同意许可条款后，下载 **Cubism SDK for Web**。旧版 2.1 模型可直接使用上表对应的 JS 文件。
2. 回到「模型库」，点击「安装运行库」，选择 **SDK 的 ZIP**（无需解压）或对应的 Core JS 文件。运行库会作为代码执行，请核对文件名和来源后再确认安装。
3. 窗口会自动刷新。回到「模型库」，确认对应版本显示「已就绪」。同一版本的运行库只需安装一次。

### 2. 导入模型并换上

1. 准备好有权使用的模型，保留清单、模型文件、PNG 贴图和动作等文件的原始目录结构。
2. 如果拿到的是 **模型 ZIP**，点击「导入模型文件」选择它。如果已经解压，点击「导入文件夹」选择包含模型清单的完整文件夹。也可以把 ZIP 或文件夹拖进模型库。
3. 在列表上方选好目标角色，点击模型旁的「添为角色造型」。已添加的造型直接点「换上」。显示「使用中」后，桌宠就会切换到这个模型。

如果模型旁仍显示「安装运行库」，请对照上表检查版本。如果模型没有出现在列表里，请检查贴图和清单是否齐全，查看模型库中的导入提示。更多细节见[模型目录说明](models/README.md)和[运行库说明](runtime/README.md)。

在「主题配色」里，你可以从当前模型取色，自定义界面和气泡颜色，再将配色绑定到角色或模型。切换造型时会自动应用对应配色，也可以固定当前方案。

![Suzu 主题配色](docs/images/theme.png)

## 自主陪伴设置

![Suzu 陪伴浏览设置](docs/images/companion.png)

桌面版已附带浏览器扩展。在「自主陪伴」中点击「启用并打开目录」，再按[陪伴浏览指南](陪伴浏览指南.md)在 Chrome 或 Edge 中加载扩展。只在普通桌面应用中使用屏幕识图时可以跳过这一步。

打开「自主陪伴」，关闭安静模式，在支持视觉输入的模型下开启「屏幕识图」。桌宠可以看当前显示器的完整画面。时间、摸头、互动和新内容会增加兴趣值，兴趣越高，越可能接话。默认自然增加 60 点需要约 3 分钟，每轮上下浮动 25%。可以暂停、排除应用或核对刚才读到的图文。

触发 AI 互动后，乐奈有看点就接着说，没看点就让模型即兴聊一句自己的事。只有连接或服务不可用时才用本机短句。遇到重复或无效回应时，最多追加一次纯文字闲聊请求，不重发画面。

桌宠右侧最上方的眼睛按钮，外圈显示当前兴趣值。点一下「一起看」或使用同名右键菜单，就能跳过等待，让她直接用气泡回应当前内容。

在 B 站普通视频页会优先提取标题、UP 主、分 P、简介、播放进度与当前可读字幕。允许识图时可以看到视频的当前一帧，听不到声音。宽松模式默认附带可见评论，可在扩展中单独关闭。其他网页也支持选择文字、当前视口或提取网页正文。

## 角色语音

侧栏「语音」支持按角色配置本地语音包、Suzu 语音服务、原生 GPT-SoVITS v2 或自定义 HTTP 服务，支持独立字幕语言、实时打断和按振幅驱动口型。连接配置、请求模板及隐私说明见[语音指南](语音指南.md)。

源码不包含私有音频、参考录音、权重和服务端环境。开发版从 resources/private/voices/rana 读取以日文原文的 UTF-8 SHA-256 命名的 WAV。私人打包时显式运行 npm run dist -- --voices 才会包含匹配固定台词的音频。运行 npm run test:voice 需要本机语音包和已启动的 Suzu 服务。无服务时可用 npm test 运行接口与播放策略测试。

## AI 与隐私

首次启动保留无需密钥的离线短句。首选在线服务为火山方舟的豆包 Character，支持中日双语、网页片段和图片。打开「AI 配置 → 豆包 · 首选」，填入方舟北京地域的 API Key，测试后保存。也可继续使用 DeepSeek、Qwen、OpenAI、Ollama 或自定义 OpenAI 兼容接口。使用外部服务可能产生费用。

豆包预设使用 `doubao-seed-character-260628`，默认关闭思考，打开视觉和 JSON 模式。程序不会主动切换旧配置，也不会在失败时把内容转发给别的云服务。更换接口或模型后，请在「自主陪伴」重新确认网页与屏幕授权。

Chrome 和 Edge 用扩展补充正文、字幕与站点规则。打开「网页 AI 陪伴」和「屏幕识图」后，在允许的网站上，自动接话和「一起看」会把网页片段与一张整屏截图放进同一次请求。「自主陪伴 → 这次陪看」会显示上次网页请求是否带图。扩展内手动提问可点「附上网页截图」预览当前标签页。支持排除网站或只做本地陪看。AI 陪伴会附带当前角色的设定、可用示例和已保存的手动记忆，不带历史聊天或上次截图。请求可能计费，处理私密内容时可从托盘暂停。自动读取的文字、截图和回应均不写入聊天记录。

「自主陪伴 → 宽松陪看」可减少对普通搜索、在线文档、开发页面、普通编辑框和窗口标题的限制。开启后，屏幕上的草稿、评论和本机开发内容也可能发给模型。仍尊重暂停、网站与应用排除、无痕窗口及明确的密码与支付场景。

## 开发与测试

### 从源码运行

Suzu 使用 Electron 45、Vue 3 与 TypeScript。准备 Node.js 24+（建议 26）与 npm。首次启动会编译本机组件，macOS 需要 Xcode 命令行工具与 Node 开发头文件，Windows 需要 Go 1.22+。

```sh
git clone https://github.com/hzlgames/suzu-desktop.git
cd suzu-desktop
npm ci
npm start
```

如需浏览器扩展连接，两平台都要准备 Go 1.22+，在 `npm ci` 后、`npm start` 前执行 `npm run build:native`。

开发时也可将模型放入 `models/` 并保留相对路径，或将 Core 放入 `runtime/`。只有匹配 `electron/assets.cjs` 内置 SHA-256 的版本会自动加载，其他可信版本请在模型库中确认安装。

### 测试与打包

- `npm test` 仅运行单元测试。
- `npm run check` 依次执行类型检查、构建、单元测试与 Electron 冒烟测试，需要桌面环境。
- 扩展联调需先执行 `npm run build:native`、`npm run build`、`npx playwright install chromium`，再运行 `npm run test:browser`，过程使用隔离配置与本机模拟服务。
- `npm run test:companion` 按实际经过的时间，验证同一页连续陪看与去重。`node scripts/screen-probe.cjs` 显式检查本机签名包的真实取景，只输出尺寸和耗时等元数据。
- `node scripts/credentials-smoke.cjs .work/上一版目录 release` 在隔离配置中用测试值验证两个新版签名包之间的凭据兼容性，不读取个人配置。两个目录都需要包含新版独立凭据组件。
- `npm run pack:mac` 与 `npm run pack:win` 仅用于本机测试打包，打包前需执行 `npm run build:native`。若本机 `runtime/` 存在对应 Core 会一起进入包，请勿分发私人测试包。
- `npm run dist` 为私人开发环境使用的固定模型集打包脚本，依赖本地专用材料，普通克隆无需使用。

### 本机 macOS 签名

`npm run pack:mac` 和 `npm run dist` 通过 `scripts/sign-mac.cjs` 的 afterPack 步骤，用登录钥匙串中的 Suzu Local Code Signing 签名。私钥不可导出，项目中只记录公开证书指纹。保留该钥匙串身份和应用标识 `local.suzu.desktop`，以便后续版本沿用同一身份。旧临时签名首次切换时，可能需要在系统设置中移除旧的录屏授权并重新添加新版。

macOS 本地自签名应用的钥匙串权限还可能取决于程序的 CDHash。正式包将凭据交给单独签名的 `suzu-credentials`，它校验调用它的 Suzu 进程及应用签名，通过系统钥匙串保存独立保护密钥，用 CryptoKit 对凭据加密，密文绑定服务地址与凭据类型。更新应用时保留该组件的身份。变更 Swift 代码、编译器、签名或构建参数后可能需要再次授权。首次使用旧凭据时，由 Electron 正常请求系统授权，验证新密文可读后才更新原记录。只有已签名的正式包使用该组件，开发版和 Windows 继续使用 Electron 的异步安全存储。

构建日志中的 `Verified Suzu local signature` 表示签名校验已通过。随后 electron-builder 跳过内置签名，以免覆盖已经签好的应用。找不到匹配私钥或校验失败时，打包会报错。可用 `npm run dist:verify` 复查发布目录和 ZIP 解压后的签名。此自签名证书仅用于本机开发，未经 Apple Developer ID 签名或公证。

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
- `electron/reader.cjs` 负责授权、去重和统一搭话调度
- `electron/screen.cjs` 与 `electron/observe.cjs` 负责前台识别、整屏采样、画面变化和切换取消
- `electron/bridge.cjs` 负责 Native Messaging 注册与本地 IPC
- `native/` 存放 Go 本机连接和 Windows 前台识别程序，以及 macOS 的 Node-API 前台识别、整屏截图模块和 Swift 凭据组件
- `resources/reader.json` 与 `resources/personas/browse.json` 存放来自 Neon 的陪伴配置与人设数据

## 文档链接

- [操作指南](操作指南.md) 包含首次启动步骤与桌面互动说明。
- [陪伴浏览指南](陪伴浏览指南.md) 介绍整屏识图、应用排除、浏览器配合与授权流程。
- [models/README.md](models/README.md) 说明角色模型的导入与放置要求。
- [runtime/README.md](runtime/README.md) 说明 Live2D Core 的获取与加载规则。
- [src/live/README.md](src/live/README.md) 介绍 Live2D 渲染层与旧版适配细节。
- [Lucide](docs/third-party/lucide-LICENSE.txt) · `resources/trayTemplate*.png`
