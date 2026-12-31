---
description: 调用 StepAudio 3 ASR 转写本地音频
---

请调用 `asr_transcribe` 转写下面的音频：

$ARGUMENTS

要求：
- 支持 ogg、mp3、wav、pcm、m4a，单文件小于 100 MB。
- 默认模型 `stepaudio-3-asr-max`；PCM 必须提供采样率、位深和声道。
- 最终文本以 `transcript.text.done.text` 为准，不拼接漂移的增量文本。
- 返回完整文本、可选时间段和 usage，不返回音频 Base64。
