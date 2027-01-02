# StepAudio Studio

[![CI](https://github.com/jokerBBC/stepaudio-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/jokerBBC/stepaudio-studio/actions/workflows/ci.yml)
[![Secret Scan](https://github.com/jokerBBC/stepaudio-studio/actions/workflows/secret-scan.yml/badge.svg)](https://github.com/jokerBBC/stepaudio-studio/actions/workflows/secret-scan.yml)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-5FA04E?logo=node.js&logoColor=white)](https://nodejs.org/)

StepAudio Studio 是一个可导入 Step Code 桌面端的独立插件。M3 提供：

- 无头 MCP 工具：TTS、Gen、Music 提交/查询、ASR、音色设计/克隆、音色目录和工作台管理。
- 本地 WebUI：语音合成、场景音频、音乐创作、语音识别、音色库、声音设计、声音克隆、播放下载、历史与设置。
- TTS 支持上游 SSE / WebSocket 流式合成，WebUI 可在音频到达时增量播放，并在完成后原子保存完整文件。
- 暖色主题、中英双语、历史分类筛选、歌词结构标签快捷插入。
- 类型安全中英文词典、动态参数/日期/时长/字节格式化与结构化错误翻译，切换语言无需刷新。
- 默认音色库按账号区域过滤：国内 73 个、国际 15 个官方音色；支持场景/情绪下拉筛选、收藏筛选和免生成官方试听，缺失试听可使用本地默认试听缓存。
- 生成页展示当前模型，悬停查看国内/海外价格；ASR 支持 Max 与标准模型切换。
- 默认复用 Step Code 登录态并自动识别账号区域；同一账号的 Step Plan 与按量付费复用该区域 Key，但必须显式切换渠道。
- 音频原子写入、元数据 sidecar、音乐任务持久化、转写记录、路径包含关系校验和密钥不回传。

> M3 不包含 Chat、Realtime、`music_cover` 或 `vocal_to_music`。音色设计正式创建 API 尚未公开，当前支持设计试听与绑定官方音色 ID。

## 运行要求

- 需要 **Node.js 20+**；MCP 通过 `node` 启动，npm 仅用于源码构建。
- 如果安装后提示缺少 `node`，Step Code Agent 可以引导用户安装 Node.js 20+。

## 构建与验证

在仓库根目录执行：

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run smoke:mcp
npm run smoke:webui
npm run package
npm run verify:package
```

`npm run package` 会在 `releases/` 目录生成 `stepaudio-studio-0.4.1.zip`。ZIP 只包含运行所需文件，不包含源码、测试、`node_modules`、`.env`、缓存、凭据或生成音频。

打包脚本使用 Python 3 标准库；插件运行本身不需要 Python。
`verify:package` 会把 ZIP 解压到干净临时目录，并在没有 `node_modules` 的发布产物上重新运行 MCP 与 WebUI 冒烟测试。

GitHub Actions 会在 Ubuntu 和 Windows 上使用 Node.js 20 和 26 自动运行依赖审计、类型检查、测试、构建、MCP/WebUI 冒烟与干净包验证。macOS 兼容性检查仅通过 `macOS Compatibility` 工作流手动触发，用于 Node.js、关键依赖大版本升级或正式发布前验证。Secret Scan 工作流使用 gitleaks 扫描完整 Git 历史，并拒绝跟踪依赖、构建产物、ZIP、`.env`、凭据文件和日志。Dependabot 每周检查 npm 依赖与 GitHub Actions 更新；CI 与 Secret Scan 都会取消同一分支上过期的重复运行。

## UI 快速预览

调整 WebUI、翻译或主题时，可双击 `StepAudio UI Preview` 快捷方式，或运行 `npm run preview:ui`。预览服务使用 Mock API，不调用真实模型，也不需要重新安装插件。详见 [UI 快速预览](docs/ui-preview.md)。

## 本地导入 Step Code

1. 打开 Step Code 桌面端 →「插件」→「新建/导入插件」。
2. 选择 `releases/stepaudio-studio-0.4.1.zip`，确认来源和权限。
3. 重启 Step Code，使 MCP 服务重新加载。
4. 在 `/mcp` 中确认 `stepaudio-studio` 已连接。
5. 新建对话，选择 `stepaudio-studio` Skill。
6. 发送试用提示词，或输入 `/stepaudio-workbench` 打开工作台。

导入文件成功不等于真实模型调用成功。真实桌面端登录态注入和真实付费 API 需要在目标账户上单独验收。

## 试用提示词

```text
用 StepAudio 3 TTS 生成一段温柔女声的欢迎语：
“欢迎来到 StepAudio 工作台，希望今天创作顺利。”
保存到 welcome.mp3，并告诉我文件路径、格式和大小。
```

其他示例：

```text
/stepaudio-gen 生成一段雨夜便利店的场景音频，有店员对白、雨声和风铃。
/stepaudio-music 写一首温暖的原声民谣，先提交任务。
/stepaudio-transcribe 帮我把这段录音转成文字。
/stepaudio-workbench
```

## 认证与计费

### 默认：复用 Step Code 登录态

- 插件 manifest 不声明 `STEPFUN_API_KEY`，以便宿主注入已登录凭据。
- `host_login` 只读取宿主注入的 `STEPFUN_API_KEY`。
- 同一个账号的 Step Plan 与 API 调用复用该账号所属区域的 Key，但计费路径不同；国内与海外账号的 Key 不通用。
- 新配置的区域默认使用 `auto`：Step Code v1.1.5+ 注入 `STEPFUN_API_BASE_URL` 时，插件据此识别国内或海外；也可手动固定区域。已有配置会保留原区域，可在设置中切换为自动。
- 国内与海外 URL 自动选择：
  - 国内 Step Plan：`https://api.stepfun.com/step_plan/v1`
  - 国内按量付费：`https://api.stepfun.com/v1`
  - 海外 Step Plan：`https://api.stepfun.ai/step_plan/v1`
  - 海外按量付费：`https://api.stepfun.ai/v1`
- 不直接读取、修改或刷新 `~/.stepcode/auth.json`。
- 宿主注入的是启动时快照；401 时请重载会话或重启 Step Code。
- 若宿主未提供区域提示，插件按国内兼容处理，并在工作台状态中标记为回退；此时应手动选择正确区域。

### 独立 API（其他 MCP 客户端）

- 后端仍保留 `independent_api`，供非 Step Code 客户端使用。
- 可显式选择 `step_plan` 或 `pay_as_you_go`，并通过环境变量或受保护凭据文件提供 Key。
- Step Code 桌面工作台不暴露手填 API Key，避免增加泄露风险。
- 按量付费调用必须设置 `confirm_paid_api=true`，WebUI 也会要求勾选费用确认。
- 不允许 Step Plan 与按量付费之间静默回退。
- 克隆参考音频上传统一使用公共 `/v1/files`（Step Plan 路径没有 `/files` 路由，实测返回 404）；该上传不计费、不改变当前渠道路径，克隆试听与创建接口仍走当前渠道。

Playground 活动额度不必然等于 API 免费额度；实际费用以账户和渠道为准。

## MCP 工具

### `tts_synthesize`

- `text`：必填，最多 1000 字符。
- `voice`：可选，默认取配置中的音色。
- `instruction`：最多 500 字符。
- `response_format`：`mp3` / `wav` / `flac` / `opus` / `pcm`。
- `speed`：0.5–2.0；`volume`：0.1–2.0。
- `sample_rate`：8000 / 16000 / 22050 / 24000 / 48000。
- `candidate_count`：默认 1，可显式选择 3。
- `stream_format`：默认 `audio`；设为 `sse` 时启用上游流式合成。
- `stream_transport`：流式传输方式，可选 `sse` / `websocket`，API 默认 `sse`，WebUI 默认 `websocket`。
- `timestamp`：仅与 `stream_format=sse` 组合使用，返回词级字幕事件。
- `output_path`：相对 `<outputDir>/tts`，必须位于输出目录内。
- `confirm_paid_api`：按量付费时必须为 `true`。

流式请求仍会原子保存完整音频；MCP 只返回文件元数据，不返回 Base64。WebUI 使用本机 SSE 端点转发音频分片并增量播放。WebSocket 的普通格式为独立完整分片，通常延迟更低；SSE 压缩格式依赖浏览器解码能力，可能缓冲到结束并回退到完整音频播放器。`return_url=true` 暂不支持。

### `gen_generate_audio`

- `instruction` 与 `scripts` 至少填写一个。
- `roles[]`：`{name, description}`，最多 5 个，合计最多 500 字符。
- `scripts[]`：`{speaker?, text}`，合计最多 1000 字符。
- 对白用 `speaker` 对应 `roles.name`；音效/BGM 用 `[]` 包裹。
- 不支持 `voice`、`voice_label` 或 `timestamp`。
- M3 只支持非流式二进制音频。

### `music_submit` / `music_query`

- M3 只支持 `text_to_music` 歌曲与纯音乐。
- `caption` 必填；`lyrics` 可选；`instrumental=true` 时不得传 `lyrics`。
- 提交后返回 `job_id`、`task_id` 和 `poll_after_seconds=5`。
- 查询必须使用原 `job_id`；任务与账户、区域、渠道绑定。
- `FAILED` 即使 HTTP 200 也按失败处理。
- 成功后音频保存到 `<outputDir>/music/`，不返回 Base64。

### `asr_transcribe`

- 输入本地音频路径，支持 ogg、mp3、wav、pcm、m4a，小于 100 MB。
- 默认模型 `stepaudio-3-asr-max`。
- 支持语言、热词、ITN、时间戳和 VAD 开关。
- PCM 必须提供采样率、位深和声道。
- 最终文本以 `transcript.text.done.text` 为准。

### 音色制作工具

- `voice_clone_preview`：上传 mp3/wav 参考音频并生成试听，不创建正式音色。
- `voice_clone_create`：试听确认后创建正式克隆音色，必须设置 `confirm_create=true`。
- `voice_design_preview`：用自然语言生成设计试听；未绑定官方音色 ID 时仅保存试听。
- `voice_test`：使用已创建的自定义音色生成新的测试语音，并更新音色库试听。

### `voices_list` 与工作台工具

- `voices_list`：搜索官方与自定义音色，标注来源为官方、声音设计或声音克隆。
- `workbench_open`：启动仅监听 `127.0.0.1` 的 WebUI，返回带一次性票据的 URL。
- `workbench_status`：查看运行状态、认证来源和渠道，不返回密钥。
- `workbench_stop`：停止服务并使会话失效。

## 手动启动工作台

```bash
node dist/webui/server.mjs --no-open
node dist/webui/server.mjs --port 8765 --no-open --profile demo
```

终端会打印含一次性票据的 URL。请勿分享。`--profile` 会使用 `~/.stepaudio-studio/profiles/<name>/` 作为配置目录。

## 配置与文件

默认配置目录：`~/.stepaudio-studio/`

```text
config.json                 # 非敏感设置
credentials.json            # 仅独立 API 模式，服务端保存
jobs.json                   # Music 异步任务
transcripts.json            # ASR 转写记录
voices.json                 # 自定义音色元数据
previews/
  manifest.json             # 内置官方音色试听映射
  <voice>.mp3               # 用户导入的试听，不进入插件包
voice-previews/
  manifest.json             # 自定义音色（克隆/设计/测试）试听映射
  <voiceId>.wav             # 自定义音色试听，删除音色时一并删除
artifacts/
  tts/  gen/  music/        # 音频与 sidecar
```

可用环境变量：

- `STEPAUDIO_HOME`：配置目录。
- `STEPAUDIO_CONFIG_PATH`：配置文件路径；设置后配置目录为其所在目录。
- `STEPAUDIO_API_KEY`：独立 API 模式备用密钥来源。
- `STEPFUN_API_KEY`：宿主登录态默认来源；独立 API 模式也可作为备用来源。
- `STEPFUN_API_BASE_URL`：Step Code 宿主注入的账号区域提示；插件只读取其官方 Host 来判断国内或海外，不把它当作音频 API Base URL。

API Key 不会进入前端 bundle、日志、工具结果或错误信息。输出目录不能位于插件包内。

## 音色试听

桌面试听音频可以导入用户数据目录，并在音色库页面直接播放：

```bash
node scripts/import-previews.mjs "/path/to/preview-audio"
```

脚本会复制 `<voice>.mp3` 到 `~/.stepaudio-studio/previews/`，生成 `manifest.json`，并按 SHA-256 回填能确认是默认试听的历史文本。试听文件不会打入插件 ZIP。

自定义音色的试听单独保存在 `~/.stepaudio-studio/voice-previews/`，与内置试听缓存分开；旧版本遗留在 `previews/` 下的 `voice-*` 试听会在启动时自动迁移。未创建为正式音色的克隆试听会出现在 WebUI 克隆页的“克隆试听草稿”列表，可播放、单条删除或清空。

## 安全模型

- WebUI 只绑定 `127.0.0.1`。
- 一次性票据通过 URL fragment 传递，不进入 HTTP Referer。
- fragment token 换取 `HttpOnly`、`SameSite=Strict` Cookie。
- API 校验 Host、Origin 和会话 Cookie；不启用 CORS。
- 静态资源不加载远程脚本、字体、图标或遥测。
- 音频支持 Range 请求，下载使用 `Content-Disposition: attachment`。

## 故障排查

- **未检测到 Step Code 登录态**：先在 Step Code 登录 Step 账户，再重载会话或重启。
- **401 / 登录态过期**：重载会话或重启 Step Code；插件不会自行刷新 OAuth。
- **按量付费确认错误**：显式设置 `confirm_paid_api=true`，确认理解可能产生真实费用。
- **音乐任务渠道不匹配**：切回提交任务时的账户、区域和计费渠道后再查询。
- **音乐提交超时**：上游可能已受理；不要盲目重复提交，先检查是否已获得 `task_id`。
- **输出路径被拒绝**：检查是否越过输出目录、扩展名不匹配或文件已存在。
- **海外 URL**：在设置中选择“海外”，插件会自动使用 `api.stepfun.ai` 与对应渠道路径。
- **MCP 已连接但工具报错**：安装、握手、认证、权限、模型调用和计费是不同状态，需要分别确认。
- **查看错误详情**：MCP 和 WebUI 会返回稳定错误码、脱敏原因、可能原因、建议操作、`retryable` 和可用的 `request_id`；WebUI 可展开错误卡片查看。分享排障信息前请遮盖密钥、Cookie、票据和用户隐私数据。

## 验证边界

本地自动化覆盖参数校验、Mock 契约、原子落盘、TTS 上游 SSE/WebSocket 与浏览器增量播放、MCP 握手、宿主环境变量注入、未登录路径、Music 任务恢复与 `FAILED` 终态、ASR SSE、音色克隆试听/创建、音色设计试听、WebUI 票据/Cookie/Host/Origin/Range、独立产物启动，以及 Edge 无头浏览器九页截图检查。未覆盖：

- 真实 Step Code 桌面端导入与宿主注入实机验收。
- 真实 Step Plan 或按量付费 API 调用及账单核对。
- 浏览器人工交互与主观听感验收。
