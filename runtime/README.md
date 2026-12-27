# Live2D Core 运行时说明

本仓库不附带任何 Live2D Core 文件，缺少运行时仍可用文字模式启动。建议在「模型库 → Live2D 运行库」中安装对应版本的合法可信 Core，不要使用来源不明的文件。

## Cubism 3/4/5 模型

常规模型需要 `live2dcubismcore.min.js`。请先前往 [Live2D Web SDK 官方许可与下载页](https://www.live2d.com/en/sdk/download/web/) 阅读并同意条款，随后在「模型库 → Live2D 运行库 → 安装运行库」选择 Web SDK ZIP 或该 JS 文件。

## 旧版 Cubism 2.1 模型

旧版模型需要自行准备合法可信的 `live2d.min.js`。该版本已停止维护，且代码文件会在应用内执行，请确认来源可靠并有权使用。

## 开发目录与加载规则

开发时也可将对应的 Core 直接放入本目录。只有匹配 `electron/assets.cjs` 内置 SHA-256 的版本会自动加载，其他可信版本请在模型库中确认安装。本机测试打包时，本目录内的 Core 会一并打入包中，请勿分发私人测试包。
