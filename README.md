# Suzu 铃音

Suzu 是一款可以在 macOS 和 Windows 上使用的 Live2D 桌面伙伴。你可以给每位角色准备衣柜、提示词、互动台词、记忆和声音，切换角色时一起切换。聊天 AI 可以共用，也可以给每个人单独设置。

| 下载 v0.6.2 | 解压后启动 |
| --- | --- |
| **[Windows 版 · x64](https://github.com/hzlgames/suzu-desktop/releases/download/v0.6.2/Suzu-v0.6.2-Windows-x64.zip)** | 保留整个文件夹，双击 `Suzu.exe`。 |
| **[Mac 版 · Apple 芯片（arm64）](https://github.com/hzlgames/suzu-desktop/releases/download/v0.6.2/Suzu-v0.6.2-macOS-arm64.zip)** | 将 `Suzu.app` 拖入「应用程序」，双击打开。 |

[发行说明](https://github.com/hzlgames/suzu-desktop/releases/tag/v0.6.2) · [SHA-256 校验文件](https://github.com/hzlgames/suzu-desktop/releases/download/v0.6.2/SHA256SUMS.txt) · Mac 版使用本地自签名，未经 Apple 公证。Windows 版未签名。

## 第一次使用

下载的是应用框架。角色模板、Live2D 模型、运行库和语音包按需导入。无需安装开发工具。没有模型和密钥时可以先用「聊天」体验文字陪伴。

1. **有模型**就把整个文件夹或普通 ZIP 拖入「模型库」，选角色或新建，确认换上。原文件留在原处。
2. **收到朋友的角色包**就点「导入角色包」，选择 `.suzu.zip`，检查角色资料和模型后确认。无需解压。
3. **出现运行库提示**就打开「模型库 → Live2D 运行库」。每个版本只装一次。运行库会执行代码，请核对许可、文件名和来源。
4. **有单独的语音包**就点「语音 → 导入语音包」，选择 `.suzu-voice.zip`，确认要绑定的角色。无需解压。

| 模型 | 安装哪个运行库 |
| --- | --- |
| Cubism 3 / 4 / 5，`.model3.json` + `.moc3` | [Live2D 官方 Cubism SDK for Web](https://www.live2d.com/en/sdk/download/web/) 的 ZIP 或其中的 `Core/live2dcubismcore.min.js` |
| Cubism 2.1，`.model.json` + `.moc` | 自行准备合法、可信的旧版 `live2d.min.js` |

使用 Cubism 3 / 4 / 5 时，如果界面有「一键下载安装」，请先阅读按钮下方的两份协议。同意后点击按钮，Suzu 会从 Live2D 官网下载运行库，校验通过后安装并刷新窗口。如果没有这个按钮或下载失败，点「安装运行库」或「本地导入」，选择上表中的文件。Cubism 2.1 只支持本地导入。

左上角可以「切换角色」。在「模型库」按角色浏览、搜索、改名或批量整理。想直接管理文件，点「我的模型文件夹」，按 **角色名 / 模型名 / 模型文件** 放置。详细示例见[模型说明](models/README.md)。

## 换电脑或分享角色

在「角色 → 角色包」选当前或全部角色，点「导出 ZIP」。把这个文件复制到另一台电脑，打开「模型库 → 导入角色包」。同名会另存副本，相同模型会复用。

- 包含角色资料、提示词、互动台词、绑定的模型文件、当前穿搭、造型参数、动作表情映射、收藏和配色绑定。未分配模型可选。语音包和手动记忆需要在导出和导入时分别勾选。
- 不含聊天记录、密钥、请求头、AI 和语音服务配置、合成权重或运行库。角色包没有加密，请检查提示词和记忆中的个人信息，并确认有权分享模型和音频。

[查看发行记录](https://github.com/hzlgames/suzu-desktop/releases) · [操作指南](操作指南.md) · [运行库说明](runtime/README.md)

「穿搭 → 染色」支持快捷调整头饰、衣服主色、辅色、点缀和鞋袜。也可直接点角色上的部件来调色，或在「穿搭 → 部件」中单独隐藏、显示、改名和调节不透明度。新导入的模型无需匹配角色预设，没有快捷色区时会直接显示模型部件。设置可以存为新造型，原贴图保持不变。

在「主题配色」里，你可以从当前模型取色，自定义界面和气泡颜色，再将配色绑定到角色或模型。切换造型时会自动应用对应配色，也可以固定当前方案。

![Suzu 主题配色](docs/images/theme.png)

## 自主陪伴设置

![Suzu 陪伴浏览设置](docs/images/companion.png)

桌面版已附带浏览器扩展。在「自主陪伴」中点击「启用并打开目录」，再按[陪伴浏览指南](陪伴浏览指南.md)在 Chrome 或 Edge 中加载扩展。只在普通桌面应用中使用屏幕识图时可以跳过这一步。

打开「自主陪伴」，关闭安静模式，在支持视觉输入的模型下开启「屏幕识图」。桌宠可以看当前显示器的完整画面。时间、摸头、互动和新内容会增加兴趣值，兴趣越高，越可能接话。默认自然增加 60 点需要约 3 分钟，每轮上下浮动 25%。可以暂停、排除应用或核对刚才读到的图文。

本机话题匹配支持所有角色。开启 AI 后，角色按自己的设定回应获准分享的内容。带有闲聊素材的模板还支持即兴闲聊与离线备用台词。

桌宠右侧最上方的眼睛按钮，外圈显示当前兴趣值。点一下「一起看」或使用同名右键菜单，就能跳过等待，让她直接用气泡回应当前内容。

在 B 站普通视频页会优先提取标题、UP 主、分 P、简介、播放进度与当前可读字幕。允许识图时可以看到视频的当前一帧，听不到声音。宽松模式默认附带可见评论，可在扩展中单独关闭。其他网页也支持选择文字、当前视口或提取网页正文。

## 角色语音

打开「语音」选择系统音色、导入独立语音包，或接入自己的语音服务。每位角色单独保存语言、声音、音量和语速。语音包离线播放固定台词，新内容需要实时合成。详见[语音指南](语音指南.md)。

应用构建不读取个人音频、参考录音、权重或服务端环境。开发者可用 `npm run packs:voice` 从本机 `resources/private/voices/<角色标识>` 索引和配套示例模板制作独立文件，输出到 `.work/voice-packs`。运行 `npm run test:voice` 需要这些本地素材和已启动的 Suzu 服务。无外部服务时可用 `npm run test:voice -- --system-only` 验证系统音色和角色切换。

## AI 与隐私

初次使用为离线短句。需要联网时，到「AI 配置」选「共用默认」或「仅当前角色」，选择服务并填写自己有权使用的模型 ID。新连接的模型名留空，切回已保存的连接会恢复上次选择。使用外部服务可能产生费用。

连接测试、聊天和陪看共用「JSON 输出」选项。自动适配和手动选择的区别见[操作指南](操作指南.md#ai-配置)。请求失败不会转发给其他云服务。更换接口、模型或切换到独立 AI 配置后，请在「自主陪伴」重新确认网页与屏幕授权。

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

本地测试可将模型放入 `models/` 并保留相对路径，或将 Core 放入 `runtime/`。测试只会自动加载与 `electron/assets.cjs` 内置 SHA-256 匹配的 Core。日常使用时请在模型库安装运行库并导入模型。

### 测试与打包

- `npm test` 仅运行单元测试。
- `npm run check` 依次执行类型检查、构建、单元测试与 Electron 冒烟测试，需要桌面环境。
- 扩展联调需先执行 `npm run build:native`、`npm run build`、`npx playwright install chromium`，再运行 `npm run test:browser`，过程使用隔离配置与本机模拟服务。
- `npm run test:companion` 按实际经过的时间，验证同一页连续陪看与去重。`node scripts/screen-probe.cjs` 显式检查本机签名包的真实取景，只输出尺寸和耗时等元数据。
- `node scripts/credentials-smoke.cjs .work/上一版目录 release` 在隔离配置中用测试值验证两个新版签名包之间的凭据兼容性，不读取个人配置。两个目录都需要包含新版独立凭据组件。
- `npm run pack:mac` 与 `npm run pack:win` 用于本机测试打包。Mac 版打包前需执行 `npm run build:native`。Windows 版会自动构建原生组件，写入并校验图标和版本号。在 Windows x64 上可用 `npm run pack:win -- --config.electronDist=node_modules/electron/dist` 复用已安装的 Electron。所有构建均排除个人模型、角色模板、运行库和语音包。
- `npm run test:library` 在两套临时配置间验证导入、改名、共享、迁移和重启。默认使用模拟模型。要检查实际渲染，请将匹配的 Core 放入 `runtime/`，再用环境变量 `SUZU_TEST_IMPORT` 指向一个 Cubism 3 模型文件夹。
- `npm run dist -- --output .work/clean` 在配置了签名身份和原生工具链的 Mac 上构建纯框架双平台包，并检查 ZIP、资源清单和签名。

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
| `electron/catalog.cjs`、`electron/collections.cjs` | 按角色管理模型与可选文件名识别 |
| `electron/folders.cjs`、`electron/transfer.cjs` | 可读目录、角色包导出与导入 |
| `electron/lines.cjs`、`electron/voice.cjs`、`electron/system-speech.cjs` | 角色台词、语音选择和系统合成 |
| `electron/preload.cjs` | 渲染进程预加载桥接 |
| `src/Pet.vue` | Vue 3 + TypeScript + Vite 透明桌宠窗口 |
| `src/Panel.vue` | Vue 3 + TypeScript + Vite 主面板 |
| `src/live/` | 双代 Live2D 模型 WebGL 渲染实现 |
| `resources/personas/`、`scripts/persona-source.cjs` | 通用浏览话题及本地制作角色包使用的示例数据。示例模板仅用于制作和测试 |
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
