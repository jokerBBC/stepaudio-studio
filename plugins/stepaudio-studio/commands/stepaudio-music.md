---
description: 提交或查询 StepAudio 3 音乐任务
---

请根据用户需求调用 `music_submit` 或 `music_query`：

$ARGUMENTS

要求：
- M3 只支持 `text_to_music` 歌曲与纯音乐。
- 提交后保存 `job_id` 和 `task_id`，至少间隔 5 秒查询。
- 不重复提交结果不明的任务；已有相同未完成任务时优先查询原任务。
- `FAILED` 即使 HTTP 200 也按失败处理。
- 按量付费必须显式确认；取消本地等待不保证上游不计费。
