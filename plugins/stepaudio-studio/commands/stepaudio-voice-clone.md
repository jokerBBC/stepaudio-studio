---
description: 试听并创建克隆音色
---

请按“朗读/上传 → 命名授权 → 对比测试”流程处理：

$ARGUMENTS

要求：
- 参考音频仅支持 mp3/wav，时长 5–18 秒；WebUI 支持直接录制 WAV。
- 用户确认授权后调用 `voice_clone_create`，必须显式确认可能收费。
- 创建成功后可用 `voice_test` 生成自定义文本测试；标注来源为“声音克隆”。
