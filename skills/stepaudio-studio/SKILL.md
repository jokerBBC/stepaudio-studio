---
name: stepaudio-studio
description: 使用 StepAudio Studio 生成 TTS、场景音频、音乐、语音转写或制作自定义音色，搜索音色并打开本地工作台。用户提到 StepAudio、TTS、语音合成、场景音频、角色配音、音乐生成、语音识别、音色设计、声音克隆、音色、试听、音频下载或 StepAudio 工作台时使用；不用于 Chat 或 Realtime。
---

# StepAudio Studio

## 适用范围

当前插件为 M3，提供：

- `tts_synthesize`：StepAudio 3 TTS，保存音频文件。
- `gen_generate_audio`：角色、台词、音效与 BGM 综合场景音频。
- `music_submit` / `music_query`：`text_to_music` 歌曲与纯音乐异步任务。
- `asr_transcribe`：本地音频文件 SSE 转写。
- `voice_clone_preview` / `voice_clone_create`：克隆试听与正式音色创建。
- `voice_design_preview`：音色设计试听；绑定官方音色 ID 后可用于 TTS。
- `voice_test`：使用已创建的自定义音色生成新的测试语音。
- `voices_list`：搜索官方与自定义音色，标注来源为官方、声音设计或声音克隆。
- `workbench_open` / `workbench_status` / `workbench_stop`：管理本地 WebUI。

不要声称 Chat、Realtime、`music_cover` 或 `vocal_to_music` 已实现。音色设计正式创建 API 尚未公开，未绑定官方音色 ID 时只能保存试听。

## 调用前

1. 先判断意图：文本朗读用 TTS；场景、角色、音效、BGM 用 Gen；歌曲或纯音乐用 Music；音频转文字用 ASR；制作音色用声音设计或声音克隆。
2. 确认模型、输出目录和文件名。未指定时让插件在配置的输出目录中生成随机文件名。
3. 简要说明当前渠道。默认是 Step Code 登录态 + Step Plan；按量付费也复用同一个宿主 Key，但必须由用户显式切换渠道。
4. 不要求用户手动填写 Plan 或 API Key；其他 MCP 客户端如需独立 API，再使用 `independent_api`。
5. 不读取、修改或刷新 `~/.stepcode/auth.json`，不读取原始环境变量，不把密钥写进日志或结果。

## TTS 规则

- `text` 最多 1000 个字符；超长文本按句切分，并明确告知用户会分多次计费。
- `instruction` 最多 500 个字符。
- 不支持 `voice_label`；情绪与风格使用 `instruction` 或文本中的 `()`。
- `()` 内内容作为不发音指令；需要朗读的括号内容不要包裹。
- `response_format`：`mp3`、`wav`、`flac`、`opus`、`pcm`。
- `speed`：0.5–2.0；`volume`：0.1–2.0。
- `sample_rate`：8000、16000、22050、24000、48000。
- 默认 `candidate_count=1`。用户明确需要多个候选时才使用 3；多个候选由独立请求生成，可能分别计费。
- 支持 `stream_format=sse`，并可选择 `stream_transport=sse|websocket`；WebUI 会增量播放，最终仍原子保存完整音频。MCP 不返回 Base64。低延迟场景优先 WebSocket；SSE 压缩格式可能回退到完整音频播放。
- `timestamp=true` 仅与 `stream_format=sse` 组合使用；`return_url=true` 暂不支持。
- `output_path` 相对 `<outputDir>/tts` 解析，且必须位于输出目录内；不能写入插件包目录。
- 自定义音色只有 `usable_for_tts=true` 时才能传给 `voice`；正式克隆音色使用 `upstream_voice_id`。

## 音色目录与试听

- `voices_list` 按当前账号解析到的区域返回官方音色：国内站 73 个，国际站 15 个（2027-01-01 官方文档快照，2027-01-02 接口与实测补充 8 个国际站音色）。
- 同一个官方 ID 在国内与国际站可能有不同展示名称和推荐场景；调用时始终使用 `id` 或 `upstreamId`，不要使用名称。
- 结果中的 `groups` 是场景分组，`tags` 是情绪与风格；`previewUrl` 表示存在官方公开试听。浏览、搜索和播放官方试听不会触发生成或费用。
- 已知官方音色在当前区域不可用时会直接报错，不会自动替换音色，也不会发起付费合成；请让用户手动选择其他音色。
- 展示名称与官方 ID 已解耦，官方改展示名不会影响现有调用。

## Gen 规则

- 使用正式模型 `stepaudio-3-gen`，`task=text_to_audio`。
- `instruction` 与 `scripts` 至少填写一个。
- `roles` 最多 5 个；角色名最多 20 字符；所有 `name` 与 `description` 合计最多 500 字符。
- `scripts` 文本合计最多 1000 字符。
- `roles[]` 结构为 `{name, description}`；`scripts[]` 结构为 `{speaker?, text}`。
- 对白通过 `speaker` 对应 `roles.name`；语气、风格、情绪写进文本括号，例如 `（轻声）你好`。
- 音效和 BGM 描述用 `[]` 包裹，例如 `[雨声与店门风铃]`，可不传 `speaker`。
- 不支持 `voice`、`voice_label` 或 `timestamp`。
- M3 只支持 Gen 非流式二进制音频；`return_url=true` 或 `stream_format=sse` 会返回暂不支持错误。

## Music 规则

- M3 只支持 `text_to_music` 歌曲与纯音乐。
- `caption` 必填，最多 500 字符；`lyrics` 可选，留空由模型写词。
- `instrumental=true` 时不能传 `lyrics`。
- `disable_caption_rewrite=true` 不能与 `lyrics_rewrite=true` 同时使用。
- 提交后立即保存 `job_id` 与 `task_id`，至少间隔 5 秒查询。
- 不重复提交结果不明的任务；已有相同未完成任务时优先查询原任务。
- `FAILED` 是业务终态，即使 HTTP 200 也按失败处理。
- 任务与账户、区域、渠道绑定；切换渠道后不能查询原任务。
- 成功响应音频只保存在服务端并写入文件，不返回 Base64。

## ASR 规则

- 支持 ogg、mp3、wav、pcm、m4a，单文件小于 100 MB。
- 默认模型 `stepaudio-3-asr-max`；也可显式选择 `stepaudio-3-asr`。
- PCM 必须提供采样率、位深和声道。
- 最终文本以 `transcript.text.done.text` 为准；增量文本只用于进度展示。
- 保留可选时间段与 usage，不返回音频 Base64。

## 音色制作规则

### 声音克隆

- 参考音频仅支持 mp3、wav，时长 5–18 秒。
- 先调用 `voice_clone_preview` 上传并试听；试听不会创建正式音色，也不收取正式音色创建费（仅按 TTS 合成字符产生少量合成费用，以实际账单为准）。向用户说明时可以明确：“试听阶段不扣正式克隆费”。
- 试听记录会作为“克隆试听草稿”保留在当前账号/区域下，可在工作台克隆页播放、单条删除或清空；未创建正式音色前不会进入音色库。
- 正式克隆创建会收取音色创建费：国内站约 ¥10/音色，国际站约 $1.50/音色（以实际账单为准）。调用 `voice_clone_create` 前必须明确提醒用户该费用并取得明确同意。
- 用户确认后再调用 `voice_clone_create`，必须设置 `confirm_create=true`；当前为按量付费（API）渠道时还必须设置 `confirm_paid_api=true`，并明确提醒用户“您当前为 API 模式/按量付费渠道”。
- MCP 工具不会弹出交互式确认框；Agent 应先确认当前区域与渠道，再执行正式创建。
- 成功后标注来源为“声音克隆”，并使用返回的 `upstream_voice_id` 进行 TTS。

### 声音设计

- 调用 `voice_design_preview`，提供名称、描述和试听文本。
- 官方正式音色设计创建 API 尚未公开：
  - 未提供 `official_voice_id` 时使用 Gen 生成试听，只保存预览，不能直接用于 TTS。
  - 提供官方音色 ID 时使用该 ID 的 TTS 生成试听，并标记为可用于 TTS。
- 按量付费必须显式确认。
- 设计或克隆试听保存在音色库，不进入音频历史。

## 认证与费用

- 默认 `host_login`：使用宿主注入的 `STEPFUN_API_KEY`。Step Plan 使用 `/step_plan/v1/...`，按量付费使用 `/v1/...`。
- 区域默认 `auto`：优先从宿主注入的 `STEPFUN_API_BASE_URL` 识别账号所属区域；没有可靠提示时按国内兼容处理并提示用户手动确认。
- 同一个账号的 Step Plan 与 API 调用复用该账号所属区域的 Key；国内与海外账号的 Key 不通用。
- 未检测到登录态时，直接返回清晰错误，不发起上游请求。
- 401 通常表示宿主凭据快照过期；提示用户重载会话或重启 Step Code。
- 国内与海外 URL 由区域和渠道自动选择：`api.stepfun.com` 或 `api.stepfun.ai`。
- `independent_api` 仅供其他 MCP 客户端显式使用；桌面工作台不要求手填 Key。
- 按量付费调用必须设置 `confirm_paid_api=true`。不得在 Step Plan 失败后静默回退到按量付费，反之亦然。
- 不承诺 Playground 活动额度等于 API 免费额度；实际费用以账户和渠道为准。
- 取消本地请求不保证上游不计费。

## 音频文件展示

- MCP 返回的音频通常位于配置的输出目录，可能不在当前工作区。需要让用户在 StepCode 桌面端点击试听时，先把音频复制到工作区内安全目录（例如 `tmp/` 或用户指定目录；禁止写入插件包目录），再用工作区相对路径的 Markdown 链接展示，例如 `[试听音频](tmp/xxx.wav)`。
- 点击工作区音频链接会打开右侧预览窗；当前音频格式通常不能内联播放，右侧窗会提供“用默认应用打开/在资源管理器中显示”等操作，桌面端后续支持后可直接播放。
- 不要只在正文贴绝对路径或 Base64；不要把凭据、Cookie、一次性票据或敏感文件复制到工作区。

## 输出契约

只返回文件路径和元数据，不返回 Base64：

```json
{
  "model": "stepaudio-3-tts",
  "route": "step_plan",
  "artifacts": [
    {
      "id": "…",
      "path": "<outputDir>/tts/example.mp3",
      "mimeType": "audio/mpeg",
      "bytes": 245123,
      "voice": "lively-girl",
      "requestId": "…"
    }
  ],
  "warnings": []
}
```

Music 未完成时返回：

```json
{
  "job_id": "music-…",
  "task_id": "…",
  "status": "PENDING",
  "poll_after_seconds": 5
}
```

告诉用户文件已保存，并给出可播放的本地路径。不要把音频字节、API Key、Cookie 或票据粘贴到对话中。

## 工作台

用户要求打开工作台时调用 `workbench_open`，把返回 URL 原样交给用户。URL 含一次性票据，提醒用户不要分享。前端会用 fragment 票据换取 HttpOnly Cookie，并立即清除 fragment。

## 示例

- 用户：“用温柔女声生成欢迎语，保存到 welcome.mp3。” → `tts_synthesize`，默认 1 个候选。
- 用户：“生成一段雨夜便利店的场景音频，有店员对白、雨声和风铃。” → `gen_generate_audio`。
- 用户：“写一首温暖的原声民谣。” → `music_submit`，随后按 `job_id` 查询。
- 用户：“把这段录音转成文字。” → `asr_transcribe`，返回最终文本与时间段。
- 用户：“用我的参考声音创建一个音色。” → 先 `voice_clone_preview`，确认后 `voice_clone_create`。
- 用户：“设计一个成熟温暖的深夜电台声音。” → `voice_design_preview`，说明当前是否为仅试听。
