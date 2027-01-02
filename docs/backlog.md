# StepAudio Studio 后续功能待做清单

> 当前基线：`v0.4.1`。账号国内 / 海外区域自动识别、宿主登录态复用、国内 Step Plan 与海外真实 API 调用均已验收通过；TTS 上游 SSE / WebSocket 流式播放已实现，真实流式 API 与听感仍需用户验收。
>
> 本文件用于后续开发对话接续。不要记录 API Key、Cookie、一次性票据、认证文件内容或用户隐私数据。

## 优先级说明

- `P0`：影响核心体验或正确性，优先处理。
- `P1`：明显提升创作效率，排在核心稳定性之后。
- `P2`：增强项，根据实际使用反馈安排。

## 已完成

- [x] M3 TTS 上游 SSE / WebSocket 流式合成、字幕事件、取消与原子落盘。
- [x] WebUI 本机 SSE 转发与浏览器增量播放，完整音频仍进入历史记录。
- [x] P0 多语言翻译重构：类型安全中英文词典、动态参数/复数/日期/时长/字节格式化、结构化错误翻译与即时语言切换。
- [x] P1 默认 TTS 音色库：国内 73 个、国际 15 个官方音色按区域过滤，支持场景/情绪下拉筛选、收藏筛选与免生成官方试听。
- [x] v0.4.1 UI 改善：固定高度布局与内容区内部滚动，侧栏登录状态和底部信息保持可见；音色库搜索、库切换和筛选区重排，删除最近使用。
- [x] v0.4.1 默认试听补全：34 个缺失试听的国内音色中 24 个已生成本地预览缓存，10 个英文音色上游持续返回空音频并记录待核查。
- [x] 修复 WebUI 音色克隆语言选项：仅保留中文 `zh` 与英文 `en`，与官方“克隆音色仅支持省略 `language`、`zh`、`en`”的限制一致；后端 schema 同步拒绝其他语言并补充回归测试。

## P0：UI 改善

- [ ] 统一导航、页面标题、按钮层级、表单间距和空状态。
- [ ] 优化音频播放器、历史记录、任务进度和错误详情卡片的可读性。
- [ ] 补齐加载中、空数据、失败、取消和重试状态。
- [ ] 检查常见桌面宽度与窄窗口布局，避免表单和操作区溢出。
- [ ] 保持本地资源加载，不引入远程脚本、字体、图标或遥测。

验收建议：TTS、Gen、Music、ASR、音色库、声音设计、声音克隆、历史、设置九页均完成桌面视觉检查。

## P0：国际站兼容与实测核对（2027-01-02 新增）

- [ ] 国际站禁用 `stepaudio-3-asr` 标准模型：国际站文档未列出该模型，实测提示不可用；UI 的 ASR 模型选择器按区域只保留 `stepaudio-3-asr-max`，后端（WebUI 与 MCP）在解析区域为 `overseas` 时直接返回结构化错误，不向上游发起付费请求；国内站保持现状，补充区域相关测试。
- [x] 核对国际站官方音色列表（2027-01-02 带认证实测）：`GET /v1/audio/system_voices?model=stepaudio-3-tts` 返回 200，共 **15** 个官方音色；内置 `data/voices.json` 的 7 个国际站音色全部在内，但缺少 8 个：`Alfie`、`Ethan`、`Matthew`、`kailangqingnian`、`linjiagege`、`nuanxinlizi`、`qingshunvsheng`、`tianrunnvsheng`（这 8 个在官方国际站响应的 `voices-details` 中名称为空、描述和推荐场景均为空字符串）。需要评估把 8 个新增音色补进海外目录，或改为在线刷新 + 内置兜底。
- [x] 核对国内站官方音色列表（2027-01-02 带认证实测，用户充值按量付费 1 元后）：`GET https://api.stepfun.com/v1/audio/system_voices?model=stepaudio-3-tts` 返回 200，共 **73** 个官方音色，与内置 `data/voices.json` 国内站 73 个 IDs 完全一致（无缺失、无多余）。`voices-details` 中 `kailangqingnian`、`linjiagege`、`nuanxinlizi` 的 `voice-name` / `voice-description` / `recommended_scene` 为空字符串，其余有详情；本地目录保留文档中的名称。
- [x] 处理国际站新增 8 个官方音色（2027-01-02 用户明确同意按量付费实测）：通过 MCP 使用英文默认欢迎文本 `Welcome to StepAudio Studio. Let's create something great today.` 对 `Alfie`、`Ethan`、`Matthew`、`kailangqingnian`、`linjiagege`、`nuanxinlizi`、`qingshunvsheng`、`tianrunnvsheng` 逐一试跑，8 个均可调用且返回可用 WAV；已补入 `data/voices.json` 国际站目录（国际站内置音色 7 → 15），复用试跑音频写入本地 `~/.stepaudio-studio/previews/` 试听缓存并清理临时设计音色记录；`Alfie`、`Ethan`、`Matthew` 在国内站空音频问题仍需国内站账号复测。
- [x] 调查 Step Plan 与按量付费渠道的克隆音色是否按账号共享：国内站 `/step_plan/v1/audio/voices` 与 `/v1/audio/voices` 是两个接口（均已验证可返回 200）。**2027-01-02 国际站实测**：按量付费创建正式克隆音色 `voice-tone-XHJVo5WKtE` 后，`GET https://api.stepfun.ai/v1/audio/voices?limit=100` 与 `GET https://api.stepfun.ai/step_plan/v1/audio/voices?limit=100` 均返回 200 且返回同一列表（`voice-tone-XHJVo5WKtE`、`file_id: file-XHJVo5WKtE`、`created_at: 1798861996` 即 2027-01-02T03:53:16Z、`has_more=false`）。**2027-01-02 国内站反向实测**：通过 Step Plan 路径创建正式克隆音色 `voice-tone-XHMLzLebyq` 后，`GET https://api.stepfun.com/v1/audio/voices?limit=100` 与 `GET https://api.stepfun.com/step_plan/v1/audio/voices?limit=100` 均返回 200 且返回同一列表（`voice-tone-XHMLzLebyq`、`file_id: file-XHMLzLebyq`、`created_at: 1798865145` 即 2027-01-02T04:45:45Z、`has_more=false`）。结论：同区域账号下 Step Plan 与按量付费共享克隆音色列表，音色按账号/区域保存，不按渠道隔离；国内与国际仍不互通。
- [ ] 核对 Skill 与 `voices_list` 是否覆盖自定义音色获取：`GET /v1/audio/voices` 可获取已克隆/自建音色；2027-01-02 国际站实测在创建克隆音色后返回 200、1 个音色（`voice-tone-XHJVo5WKtE`，`has_more=false`），国内站 `/v1/audio/voices` 与 `/step_plan/v1/audio/voices` 在创建克隆音色后均返回 200、1 个音色（`voice-tone-XHMLzLebyq`）；国内站无克隆音色时两接口均返回 200、0 个。目前 `voices_list` 只读取本地音色目录与本地自定义音色记录，需确认是否接入上游列表。
- [ ] 确认 TTS / ASR 流式入口与展示：TTS 流式在 WebUI 位于“高级参数 → `stream_format=sse`”（默认 `stream_transport=websocket`），MCP 通过 `tts_synthesize` 的 `stream_format` / `stream_transport`；ASR 上游走 SSE，但 WebUI 只展示最终 `transcript.text.done`，未展示 `transcript.text.delta`，也没有明显的流式入口。需确认是否把入口前置，以及 ASR 是否需要增量展示。
- [ ] 排查国内站 10 个英文音色空音频报错（`energeticconfident-female`、`yingwennvsheng`、`yingwennansheng`、`Ethan`、`Edward`、`Emily`、`Kaye`、`Matthew`、`soft-girl`、`Alfie`）：需要切换国内站账号后复测；当前为国际站账号登录，无法生成。
- [ ] 确认国内站音色克隆的语言限制：目前只找到国际站说明（克隆音色仅支持省略 `language`、`zh`、`en`，其他语言返回 `400 input_invalid`），国内站文档未找到对应说明，暂时按统一限制 `zh` / `en` 处理。

## P0：音色克隆与账号隔离修复（2027-01-02）

- [x] 修复本地自定义音色跨账号/跨区域显示：国内站账号登录时，国际站账号创建的自定义音色记录仍显示在音色库（使用后上游返回 400）。已为 `CustomVoiceRecord` 增加 `region` 与 `accountFingerprint`（API Key 的 SHA-256 摘要，不保存原始 Key）；`Studio.listVoices`、自定义试听、删除、`testCustomVoice`、`cloneCreate` 均校验当前账号与区域作用域；历史无作用域记录保留在本地 `voices.json` 但从列表隐藏；已补充跨区域/跨账号回归测试。
- [x] 修复国内 Step Plan 路径克隆上传 404：实测 `GET/POST https://api.stepfun.com/step_plan/v1/files` 返回 404，而 `https://api.stepfun.com/v1/files` 路由存在（空请求返回 400）；`/step_plan/v1/audio/voices/preview`、`/step_plan/v1/audio/voices`、`/v1/audio/voices/preview`、`/v1/audio/voices` 均存在（空请求返回 400 `input_invalid`）。文件上传统一使用公共 `/v1/files`（Step Plan 路径时把 `/step_plan/v1` 替换为 `/v1`），克隆试听/创建接口仍走当前渠道路径；已更新回归测试。
- [x] 国内站 MCP 克隆流程实测（2027-01-02）：使用海外克隆试听 WAV 作为参考音频，`voice_clone_preview` 生成试听 `voice-4d29e698-376c-47a2-ae3d-71b4cd8462c5`；用户确认后 `voice_clone_create` 成功创建正式音色，`upstream_voice_id=voice-tone-XHMLzLebyq`，`usable_for_tts=true`，`voices_list` 与 UI 音色库均可见；国内站 UI 不再显示海外账号的自定义音色记录。
- [x] 修复自定义音色试听与内置试听缓存混放：克隆/设计/测试生成的试听改存 `~/.stepaudio-studio/voice-previews/`，`previews/` 只保留内置官方音色缓存；启动时自动迁移旧 `previews/voice-*` 试听并清理旧清单项。`Studio.voicePreview` 只对内置音色 ID 回退到内置缓存，未登记记录的自定义 ID 直接返回 `ARTIFACT_NOT_FOUND`，修复孤儿预览可被其他账号读取。
- [x] 修复重复设计同一官方音色遗留孤儿预览：`designPreview` 在同账号同区域复用已有 `upstreamId` 记录并覆盖试听，不再返回旧记录的同时留下新试听文件；补充同账号复用、跨账号与跨区域独立记录的回归测试。
- [x] 恢复国际站 `elegantgentle-female`、`livelybreezy-female` 官方试听 URL 作为干净安装回退：存在区域专用本地试听（`voiceId__region`）时优先使用本地试听并在列表隐藏官方 URL，否则回退官方链接。`zixinnansheng` 与新增 8 个音色没有官方试听 URL，干净安装仍无试听（插件包不包含音频，`verify:package` 禁止音频文件）。
- [x] WebUI 克隆/设计/测试接口改为返回剔除 `accountFingerprint` 的公共记录（与 `toPublicMusicJob` 一致）；`/api/voices` 的自定义音色补充 `createdAt`。
- [x] WebUI 克隆页新增“克隆试听草稿”列表：展示当前账号/区域未转正的克隆试听，可播放、单条删除或清空；不做自动清理（TTL 与生成前自动删除均未实现）。
- [x] 复审补充修复：`VoicePreviewStore.load()` 在读取/隔离 manifest 前校验目录与文件包含关系，拒绝符号链接逃逸且不触碰 home 外文件；区域试听仅按已验证可读的文件计算可用性，文件缺失时回退共享/官方试听；删除接口支持 `?draft=1` 仅删除未转正的试听草稿，避免与正式创建并发时误删已转正音色，预览清理失败不再让删除报错；并发重复设计会清理未使用的试听文件；UI Preview Mock 的克隆创建按 `preview_voice_id` 更新原草稿。旧试听迁移失败保持静默并留在原目录，每次启动重试（按用户要求不处理历史遗留记录）。
- [x] 最终复核修复：`CustomVoiceStore` 写盘改为串行队列并在失败时回滚内存（`add` / `update` / `remove`）；`cloneCreate` 在 `update` 失败且记录仍存在时返回 `INTERNAL` 而不是静默成功；`VoicePreviewStore.get()` 发现文件缺失时清除 `available` 状态，`listVoices` 自定义音色 `previewAvailable` 改用 `available()`；UI Preview Mock 补齐 `?draft=1` 草稿校验、`preview_voice_id` 校验与语言列表同步。
- [x] 收尾复核修复：`CustomVoiceStore` 的 `add` / `update` / `remove` 改为串行事务（内存修改与写盘在同一队列任务内完成，失败时恢复完整旧快照，包含 500 条上限淘汰项）；UI Preview Mock 统一静态/动态自定义音色查找并按服务端 Zod 语义校验 `preview_voice_id`；克隆页草稿仅在 `previewAvailable` 为真时渲染播放器。
- [x] 并发草稿删除竞态修复：`draftOnly` 校验移入 `CustomVoiceStore.remove()` 的队列任务内，与 `update()` 转正串行执行，转正排队在前时草稿删除返回 `INVALID_INPUT` 而不是删掉正式音色；补充队列顺序回归测试。

## 2027-01-02 海外实测记录

测试环境：客户端海外版，无 Step Plan，使用黑客松提供的 API Key（账单显示 Prepaid）。

- TTS：7 个官方音色全部成功。
- 场景音频：测试 1 次成功。
- 音乐：测试 1 首成功。
- ASR：`stepaudio-3-asr-max` 测试 1 次成功；`stepaudio-3-asr` 国际站文档未提及，实测提示不可用。
- 音色克隆：用 Gen 生成约 16.4 秒“性感魅魔”参考音频后，`voice_clone_preview` 上传并试听成功；用户随后创建正式克隆音色 `voice-tone-XHJVo5WKtE` 并用于 TTS 成功。账单：`stepaudio-2.5-tts` / `Voice Clone (times)` 1 次 / Prepaid / $1.50。
- TTS / ASR 流式：测试音频较短，未定位到使用入口；需确认 UI 与 MCP 的支持情况和入口位置（见上面的 P0 待办）。

账单核对（4 条均与当前记录的国际站官方价格一致）：

| 模型 | 账单维度与用量 | 账单金额（USD） | 核对结果 |
| --- | --- | ---: | --- |
| `stepaudio-3-tts` | TTS (characters) 506 | 0.007084 | 506 × $14 / 1M = $0.007084，一致 |
| `stepaudio-3-gen` | TTS (characters) 330 | 0.00462 | 330 × $14 / 1M = $0.00462，一致 |
| `stepaudio-3-music` | ASR (hours) 0.0558 | 0.134 | 0.0558h × $2.40/h = $0.13392 ≈ $0.134，一致；账单维度显示为 ASR (hours)，实际按输出音频小时计费 |
| `stepaudio-3-asr-max` | ASR (hours) 0.0014 | 0.000833 | 约 5.0 秒（0.001388h）× $0.60/h ≈ $0.000833，一致；展示小时数四舍五入为 0.0014 |

克隆语言限制（国际站文档）：克隆音色只能在省略 `language`、`zh` 或 `en` 时使用；其他语言调用 TTS 返回 `400 input_invalid`（`voice <voice_id> does not support language <language>`），其他语言需改用支持该语言的官方音色（见官方 Get system voices 文档）。本次已按此限制修复 WebUI 克隆语言选项并增加后端校验。

国际站原有 7 个官方音色试听核对（2027-01-02）：

- 使用 `stepaudio-3-asr-max` 通过 MCP 对 7 个试听音频执行 ASR（用户已确认按量付费；音频为官方文档样本或本地试听缓存）。
- 中文试听：`elegantgentle-female`（“您的满意是我们最大的追求，感谢您选择我们的服务。”）、`livelybreezy-female`（“我们的在线课程帮助数千人实现了职业突破，下一个成功的就是您。”）、`zixinnansheng`（本地试听“欢迎来到 Step Audio 工作台，希望今天创作顺利。”）。已使用这些音色以英文默认欢迎文本重新合成，写入 `~/.stepaudio-studio/previews/` 的海外专用试听；海外目录移除 `/static/platform-docs` 中文官方试听链接，改为使用本地英文试听（后续修复项已把这两个官方链接恢复为无本地英文试听时的回退，本地区域试听仍优先）。
- 英文试听：`vibrant-youth`、`lively-girl`、`soft-spoken-gentleman`、`magnetic-voiced-male` 保留官方英文试听 URL，并将 `data/voices.json` 海外 `sampleText` 更新为 ASR 得到的对应官方英文文本。
- 本地试听缓存新增区域专用键 `voiceId__region`（优先于共享 `voiceId` 回退），避免海外英文试听覆盖国内已有中文试听；`Studio` / WebUI 已适配并补充回归测试。

官方音色 / 已克隆音色查询接口调研（2027-01-02）：

- `GET /v1/audio/system_voices?model=...` 需要 `Authorization: Bearer`；未认证请求在国际站 `api.stepfun.ai` 与国内站 `api.stepfun.com` 均返回 HTTP 401 `invalid_api_key`（`Incorrect API key provided`）。当前会话的 shell 未注入 `STEPFUN_API_KEY`，需要由插件进程使用现有宿主登录态调用。
- 官方文档响应结构：`voices` 为音色 ID 列表，`voices-details` 为以音色 ID 为 key 的详情对象（`voice-name`、`voice-description`、`recommended_scene`）。
- 文档区域差异已实测：国际站 `system-voices` 页只列出 `stepaudio-2.5-tts` 为允许的 `model` 并声称其他值返回 `400 invalid model`，但实际用 `stepaudio-3-tts` 请求返回 200，说明该国际站文档已过期/不准确；国内站页面列出 `stepaudio-3-tts`、`stepaudio-2.5-tts` 等。
- `GET /v1/audio/voices` 查询当前账号已克隆音色，支持 `limit`（1–100，默认 20）、`order`（`asc`/`desc`）、`before`/`after` 游标；响应为 `object: "list"`、`data[]`（`id`、`file_id`、`created_at`）、`has_more`、`first_id`、`last_id`。
- 功能设想：按用户意见做成插件的按需只读功能，仅在官方更新音色库而插件内置 `data/voices.json` 尚未更新时使用；保留内置音色库作为兜底，不自动覆盖或静默回退。具体实现范围待确认。
- 带认证实测结果（2027-01-02；使用用户提供的临时桌面密钥文件，测试后已覆盖并删除临时密钥文件与临时脚本）：
  - 国际站 `GET /v1/audio/system_voices?model=stepaudio-3-tts`：HTTP 200，返回 15 个音色：`Alfie`、`Ethan`、`Matthew`、`elegantgentle-female`、`kailangqingnian`、`linjiagege`、`lively-girl`、`livelybreezy-female`、`magnetic-voiced-male`、`nuanxinlizi`、`qingshunvsheng`、`soft-spoken-gentleman`、`tianrunnvsheng`、`vibrant-youth`、`zixinnansheng`。原有 7 个的 `voices-details` 与文档一致；新增 8 个在 `voices-details` 中名称为空、描述和推荐场景均为空字符串。
  - 国际站 `GET /v1/audio/voices`：HTTP 200，返回 `object: "list"`、`data: []`、`has_more: false`。
  - 国内站 `GET https://api.stepfun.com/v1/audio/system_voices?model=stepaudio-3-tts`：充值按量付费前返回 HTTP 402 `quota_exceeded`；充值 1 元后返回 HTTP 200，73 个音色 ID 与内置目录完全一致。`voices-details` 仅 `kailangqingnian`、`linjiagege`、`nuanxinlizi` 三个条目为空字符串，其余有名称/描述/推荐场景。
  - 国内站 `GET /v1/audio/voices`：HTTP 200，0 个已克隆音色、`has_more=false`。
  - 国内站 Step Plan 路径：`GET https://api.stepfun.com/step_plan/v1/audio/voices` 返回 HTTP 200（0 个已克隆音色）；`GET https://api.stepfun.com/step_plan/v1/audio/system_voices?model=stepaudio-3-tts` 返回 HTTP 404，说明 `system_voices` 管理接口只存在于公共 `/v1` 路径，Step Plan 专属路径没有该接口。后续做在线核对功能时应对 `system_voices` 始终使用公共 `/v1`，并对仅订阅 Step Plan、按量付费余额不足导致的 402 做明确提示与内置目录兜底。
- 环境说明：StepCode 只把宿主 `STEPFUN_API_KEY` 注入插件 MCP 进程，开发会话 shell 与本地终端没有该变量；本次通过用户临时写入桌面配置文件完成带认证核对，未将密钥写入仓库、日志或聊天。

## P0：多语言翻译重构

- [x] 抽取全部用户可见文案，消除页面和组件中的硬编码中文。
- [x] 建立类型安全的中英文词典，补充缺失 key 与回退策略测试。
- [x] 处理动态字符串、复数、日期、时长、字节数和错误信息翻译。
- [x] 切换语言后无需刷新即可完整生效，并保持用户选择。
- [x] 核对 MCP 工具结果、CLI、WebUI 与 Skill 说明的术语一致性。

验收建议：英文界面下无意外中文；中文界面无遗漏英文；语言切换后所有页面和弹窗同步更新。

## P1：默认 TTS 音色库

- [x] 为不同语言、场景和情绪整理精选默认音色。
- [x] 增加音色分组、收藏筛选和试听入口。
- [x] 为无效或不可用音色提供安全回退，并明确提示；按用户确认，仅在合成前拒绝已知区域不可用 ID，不自动替换或重试。
- [x] 将官方音色 ID 与展示名称解耦，避免展示名变化影响调用。
- [x] 浏览、搜索和试听不触发付费生成；实际合成前遵守渠道确认规则。

## P1：Music 创作功能增强

- [ ] 增强歌词编辑器、结构标签、段落复用和格式保持。
- [ ] 增加风格提示模板、参数预设和创作历史对比。
- [ ] 优化任务提交、轮询、失败、取消与恢复体验。
- [ ] 避免结果不明时重复提交，保留原 `job_id` / `task_id`。
- [ ] 继续绑定账户、区域和计费渠道，不跨渠道查询旧任务。

## P1：工具与 Skill 阶段性披露

- [ ] 将 MCP 工具按核心创作、音色制作、工作台管理分组。
- [ ] 在 Skill 中采用渐进式说明：先暴露常用路径，再披露高级参数。
- [ ] 为复杂工具补充短示例、费用提醒和错误恢复指引。
- [ ] 核对工具描述与 Skill 术语，避免重复注册相同能力。
- [ ] 验证工具按需加载或渐进披露后，常用能力仍可直接发现。

## P2：其他增强

- [ ] ASR 批量处理、时间轴编辑和转写历史搜索。
- [ ] 声音设计 / 克隆工作流的状态可视化与试听对比。
- [ ] 音频批量导出、打包下载和清理策略。
- [ ] 更完整的无头浏览器回归与跨平台实机验收。

## 后续开发约束

- 不读取、修改或刷新 `~/.stepcode/auth.json`；宿主登录态只使用注入的环境变量。
- 不静默回退或切换账户、区域、Step Plan / 按量付费渠道。
- 按量付费调用必须由用户显式确认；真实付费 API 测试需先获得明确同意。
- 用户可见错误保留稳定机器码、脱敏原因和可执行建议。
- 所有用户可控路径继续执行规范化、包含关系和符号链接逃逸校验。
- 修改安全边界、错误映射、会话、路径或打包逻辑时，必须同步补充测试。

## 完成定义

- [x] `npm run typecheck`
- [x] `npm test`
- [x] `npm run build`
- [x] `npm run smoke:mcp`
- [x] `npm run smoke:webui`
- [x] `npm run package`
- [x] `npm run verify:package`
- [x] UI 改动完成视觉检查
- [ ] 涉及真实账户或费用的项目另有用户明确验收记录

> 本轮补充：`npm run smoke:preview`、`npm audit --omit=dev` 与 `gitleaks dir` 均通过。MCP ASR 首次调用使用按量付费渠道并返回 `UPSTREAM_QUOTA`（HTTP 402）；随后已按用户确认把持久配置切回 Step Plan。用户安装 0.4.0 并重启后，MCP 状态已变为 `step_plan`，同一个 ASR 样本复测成功并返回转写文本；用户核对本次实际消耗为 12,500 Credit。国际站试听文本使用国内站同 ID 官方文案或明确建议文案。UI 已用 Edge 无头模式完成中英文九页 1440×1000 与重点页 900×900 截图检查，材料位于 `artifacts/ui-review/`。
>
> v0.4.1 补充：工作台改为固定高度布局，仅内容区内部滚动，侧栏登录状态与底部信息保持可见；音色库改为“库切换 + 搜索 + 情绪/场景下拉 + 收藏筛选”，最近使用入口、状态与本地记录逻辑均已删除。34 个缺失试听的国内音色中 24 个已通过 Step Plan 生成并写入本地预览缓存，对应音频历史已清理；`energeticconfident-female`、`yingwennvsheng`、`yingwennansheng`、`Ethan`、`Edward`、`Emily`、`Kaye`、`Matthew`、`soft-girl`、`Alfie` 连续两次返回 `UPSTREAM_INVALID_RESPONSE`（空音频），未替换音色或静默回退，待上游核查。v0.4.1 已通过类型检查、152 项测试、构建、MCP/WebUI/Preview 冒烟、干净包验证、依赖审计与工作树密钥扫描；另在 1440、900、700 宽度下验证内容区内部滚动、侧栏状态与页脚固定、收藏筛选及场景库筛选隔离。
>
> DeepSeek V4.1 flash review 复核：无阻断问题，确认 v0.4.1 打包产物与当时工作树一致；随后已修复其有效发现，包括国际站占位试听文案、服务端错误信息展示、双语音色搜索、官方试听按需加载与 Range/缓存/取消/体积边界、设置区域刷新、矮视口侧栏固定、动态警告翻译、星标布局与可访问性，并补充相应回归测试。最终复核又指出错误响应缓存头、英文错误覆盖、警告切换语言、场景别名、死 key、提前拒绝取消响应体、独立 API 未配置副标题和自定义标签本地化等非阻断问题，均已修复并补充测试；最后一轮复核仅残留 3 个未使用翻译 key，亦已删除并重新构建、打包和验证。
>
> 2027-01-02 国际站音色补充：8 个原仅国内目录包含的官方音色（`Alfie`、`Ethan`、`Matthew`、`kailangqingnian`、`linjiagege`、`nuanxinlizi`、`qingshunvsheng`、`tianrunnvsheng`）经用户确认按量付费通过 MCP 以英文默认欢迎文本试跑，均成功返回可用 WAV；已加入 `data/voices.json` 国际站目录（7 → 15），试跑音频已写入本地 `~/.stepaudio-studio/previews/` 试听缓存，临时设计音色记录与临时试听文件已清理。已同步更新 `README.md`、`skills/stepaudio-studio/SKILL.md` 与测试计数；已通过类型检查、168 项测试、构建、MCP/WebUI 冒烟、重新打包与干净包验证。
