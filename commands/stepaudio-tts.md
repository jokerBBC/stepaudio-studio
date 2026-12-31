---
description: 调用 StepAudio 3 TTS 生成并保存语音
---

请使用 `tts_synthesize` 完成下面的语音合成需求：

$ARGUMENTS

要求：
- 默认只生成 1 个候选；只有用户明确要求时才生成 3 个。
- 先确认模型为 `stepaudio-3-tts`，并说明当前认证渠道。
- 遵守文本 1000 字符、instruction 500 字符、语速/音量/采样率限制；不要传 `voice_label`。
- 按量付费渠道必须先获得用户明确确认并设置 `confirm_paid_api=true`。
- 只返回已保存文件的路径、元数据和必要的费用提示，不返回 Base64。
