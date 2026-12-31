---
description: 调用 StepAudio 3 Gen 生成场景、角色、音效与 BGM 音频
---

请调用 `gen_generate_audio` 完成下面的场景音频需求：

$ARGUMENTS

要求：
- 使用正式模型 `stepaudio-3-gen`，`task=text_to_audio`。
- `roles` 最多 5 个，角色名最多 20 字符，name 与 description 合计最多 500 字符。
- `scripts` 合计最多 1000 字符；对白用 `speaker` 对应 `roles.name`，音效/BGM 文本用 `[]` 包裹。
- 不要传 `voice`、`voice_label` 或 `timestamp`。
- 只返回已保存文件的路径与元数据，不返回 Base64。
