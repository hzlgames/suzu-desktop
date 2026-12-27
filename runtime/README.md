# Live2D Core 运行时说明

本仓库不附带任何 Live2D Core 文件，缺少运行时仍可用文字模式启动。建议在「模型库 → Live2D 运行库」中安装对应版本的合法可信 Core，不要使用来源不明的文件。

## Cubism 3/4/5 模型

在「模型库 → Live2D 运行库」阅读 [专有软件协议](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_cn.html) 和 [开放软件协议](https://www.live2d.com/eula/live2d-open-software-license-agreement_cn.html)。同意后点击「一键下载安装」。应用会从 Live2D 官方下载 Cubism 5.3 的 `live2dcubismcore.min.js`，核对内置的 SHA-256，保存到用户数据目录的 `runtime/` 下。窗口刷新后会显示「已就绪」，以后无需联网下载。

如果官方文件更新导致校验失败，应用会停止安装。你也可以从 [Live2D Web SDK 官方下载页](https://www.live2d.com/zh-CHS/sdk/download/web/) 获取 SDK，点击「本地导入」（发行版为「安装运行库」）选择 SDK ZIP 或上述 JS 文件。导入的 JS 会在应用中执行，请先确认来源。

## 旧版 Cubism 2.1 模型

旧版模型需要自行准备合法可信的 `live2d.min.js`。该版本已停止维护，且代码文件会在应用内执行，请确认来源可靠并有权使用。

## 开发目录与加载规则

本地测试可将对应的 Core 放入本目录。测试只会自动加载与 `electron/assets.cjs` 内置 SHA-256 匹配的版本。日常启动和打包版都从用户数据目录读取已安装的运行库，构建时不会把本目录下的 Core 打进应用。
