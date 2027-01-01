# StepAudio Studio UI 快速预览

用于日常调整 WebUI、翻译、主题和布局时快速检查界面，不需要重新打包、卸载、安装插件或重启 Step Code。

## 快速开始

双击桌面上的 `StepAudio UI Preview` 快捷方式，或运行：

```powershell
.\tools\Preview-UI.cmd
```

启动器会：

1. 在 `127.0.0.1:4178` 启动 Vite 开发服务器。
2. 启用 Mock API，不调用真实 StepAudio 服务。
3. 自动打开系统默认浏览器。
4. 把预览 URL 复制到剪贴板。

页面顶部会显示 `UI Preview · Mock 数据 · 不会调用真实 API`。Mock 操作只修改内存，刷新页面或重启预览服务后会恢复初始数据。

## 热更新

直接修改 `web/src` 下的 React、样式或翻译文件，浏览器会自动更新，无需重建插件包。

预览服务提供模拟的音色、历史音频、转写记录、音乐任务、声音设计和声音克隆数据；模拟音频是本地生成的静音 WAV，只用于检查播放器与布局。

## 预览不同状态

可以通过 URL 查询参数或命令行切换国内/海外、Step Plan/按量付费和默认页：

```powershell
npm run preview:ui -- --region overseas --route pay_as_you_go --tab settings
npm run preview:ui -- --region domestic --route step_plan --tab tts
```

也可以直接在浏览器地址栏追加参数，例如：

```text
http://127.0.0.1:4178/?region=overseas&route=pay_as_you_go&tab=settings
```

## 在 Step Code 内置浏览器中查看

当前 Step Code 1.1.5 没有公开的外部进程 API 或 deep link，可以由脚本直接打开内置浏览器标签页。启动器已经自动复制 URL：

1. 双击 `StepAudio UI Preview - StepCode` 快捷方式，或运行 `npm run preview:ui -- --no-open`。
2. 打开 Step Code 右侧的内置浏览器。
3. 在地址栏粘贴 URL 并回车。

系统浏览器快捷方式适合快速检查；Step Code 快捷方式适合确认插件实际运行环境下的显示效果。

## 停止与重复启动

- 关闭启动器控制台窗口或按 `Ctrl+C` 停止服务。
- 如果 4178 端口已有预览服务，再次启动会复用原服务，不会重复开端口。
- 预览服务只监听回环地址，不读取真实登录态，不写入真实音频输出目录。

## 验证

```powershell
npm run smoke:preview
```

冒烟测试覆盖回环绑定、Mock 标识、状态/音色/历史/转写/音乐接口、模拟 TTS、模拟音乐任务和 WAV 播放数据。
