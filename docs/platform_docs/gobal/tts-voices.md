# StepFun TTS 官方音色资料

> 原始资料快照：2027-01-01。来源：https://platform.stepfun.ai/docs/en/guides/developer/tts
> 由官方公开页面提取，仅作研究与实现参考；名称、可用模型、推荐场景和试听内容以官方页面为准。

Use StepAudio 3 TTS to turn text into speech with a system voice or a voice you clone.

The latest release adds new voices and makes speech in Chinese and English sound more natural and expressive. If you already use stepaudio-3-tts, no code changes are required.To try a new voice, set voice in an HTTP request or data.voice_id in the tts.create event over WebSocket. Keep the same model ID.

Quick Start

Quickly Generate an Audio Clip

For pay-as-you-go requests, set model to stepaudio-3-tts. This example uses lively-girl and saves the result to step.mp3.

curl --location 'https://api.stepfun.ai/v1/audio/speech' \
--header 'Content-Type: application/json' \
--header "Authorization: Bearer $STEP_API_KEY" \
--data '{
"model": "stepaudio-3-tts",
"input": "Your table is ready. Please check in at the front desk.",
"voice": "lively-girl"
}' \
--output "step.mp3"

Voice Recommendations by Scenario

Listen to the samples below, then set voice to the ID of the voice you want. For a custom voice, preview the cloned voice before saving it to your voice library. Use stepaudio-3-tts for both requests. See Pricing and Rate Limits for preview and cloning charges.
1. Marketing

Marketing scenarios require voices with charisma, persuasiveness, and warmth that can effectively convey product value and inspire purchase intent. Our TTS delivers full emotional expression, building trust and professionalism to make marketing content more compelling.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Lively Breezy	livelybreezy-female	Sample 1 · Sample 2

2. Customer Service

Customer service scenarios require voices that are warm, patient, and professional, capable of calming users and providing clear solutions.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Elegant Gentle	elegantgentle-female	Sample 1 · Sample 2
stepaudio-3-tts, stepaudio-2.5-tts	Lively Breezy	livelybreezy-female	Sample 1 · Sample 2

3. Audiobook

Audiobooks require voices that are expressive and emotionally engaging, capable of vividly bringing different characters and story atmospheres to life. Our TTS stands out with its delicate emotional expression and versatile vocal styles, enabling listeners to fully immerse themselves in the world of the story.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Lively Girl	lively-girl	Sample 1 · Sample 2

4. Emotional Companionship

Emotional companionship requires voices that are warm, gentle, and empathetic, capable of providing users with comfort and psychological support. Our TTS features delicate, soothing voice timbres with strong emotional expressiveness, helping you create a safe and comforting interaction environment for users.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Soft-spoken Gentleman	soft-spoken-gentleman	Sample 1 · Sample 2
stepaudio-3-tts, stepaudio-2.5-tts	Elegant Gentle	elegantgentle-female	Sample 1 · Sample 2
stepaudio-3-tts, stepaudio-2.5-tts	Lively Breezy	livelybreezy-female	Sample 1 · Sample 2

5. Voice Assistant

Voice assistant scenarios require voices that are clear, natural, and efficient, capable of accurately understanding and responding to user commands. Our TTS features natural prosody and full emotional expression, making your voice assistant both professional and approachable.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Elegant Gentle	elegantgentle-female	Sample 1 · Sample 2
stepaudio-3-tts, stepaudio-2.5-tts	Lively Breezy	livelybreezy-female	Sample 1 · Sample 2

6. Video Dubbing

Video dubbing requires voices that are expressive, rhythmic, and visually evocative, capable of blending seamlessly with visual content. Our TTS excels in precise emotional delivery and fine-grained speech rhythm control, enhancing the impact and overall appeal of your videos.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Vibrant Youth	vibrant-youth	Sample 1 · Sample 2
stepaudio-3-tts, stepaudio-2.5-tts	Magnetic-voiced Male	magnetic-voiced-male	Sample 1 · Sample 2

7. Education & Training

Education and training scenarios require voices that are clear, accurate, and inspiring, capable of effectively conveying knowledge and sparking learning interest. Our TTS excels at capturing the vocal characteristics of instructors across different emotional states.
Supported Models	Voice Name	Voice ID	Audio Samples
stepaudio-3-tts, stepaudio-2.5-tts	Elegant Gentle	elegantgentle-female	Sample 1 · Sample 2
stepaudio-3-tts, stepaudio-2.5-tts	Lively Breezy	livelybreezy-female	Sample 1 · Sample 2

System Voice ID List

Voice Name	Voice ID	Supported Models	Recommended Use Cases
Vibrant Youth	vibrant-youth	stepaudio-3-tts, stepaudio-2.5-tts	Audiobook, video dubbing
Lively Girl	lively-girl	stepaudio-3-tts, stepaudio-2.5-tts	Audiobook, video dubbing
Soft-spoken Gentleman	soft-spoken-gentleman	stepaudio-3-tts, stepaudio-2.5-tts	Emotional companionship, audiobook
Magnetic-voiced Male	magnetic-voiced-male	stepaudio-3-tts, stepaudio-2.5-tts	Audiobook, video dubbing
Confident Male	zixinnansheng	stepaudio-3-tts, stepaudio-2.5-tts	Audiobook, emotional companionship, education, marketing
Elegant Gentle	elegantgentle-female	stepaudio-3-tts, stepaudio-2.5-tts	Customer service, voice-over, education, emotional companionship
Lively Breezy	livelybreezy-female	stepaudio-3-tts, stepaudio-2.5-tts	Emotional companionship, customer service, education, marketing

Output Format

StepFun TTS models support audio output in wav, mp3, flac, opus, and pcm formats. The default format is mp3. You can choose the format that best suits your use case.
Output Languages

StepFun TTS models support generating audio in Chinese, English, mixed Chinese-English, and Japanese.
FAQ

Do I own the audio I generate?
Yes. You own the audio you create. However, we recommend informing your end users that the audio was generated by AI so they are aware of its nature.
How do I adjust the volume of the generated audio?
You can set the volume parameter when calling the generation API. Valid values range from 0.1 to 2.0, representing 10% volume to 200% volume.
How do I adjust the speaking rate of the generated audio?
You can set the speed parameter when calling the generation API. Valid values range from 0.5 to 2.0, representing half-speed to double-speed.

## 官方试听 URL 索引

> 以下 URL 从同一官方页面提取；播放公开样本不调用生成 API。国际站部分样本与国内站共用静态资源。

| Voice ID | 展示名称 | 样本 | 试听文案 | 官方音频 URL |
| --- | --- | ---: | --- | --- |
| vibrant-youth | Vibrant Youth | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/vibrant-youth_Every.mp3 |
| vibrant-youth | Vibrant Youth | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/vibrant-youth_This.mp3 |
| lively-girl | Lively Girl | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/lively-girl_In.mp3 |
| lively-girl | Lively Girl | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/lively-girl_Years.mp3 |
| soft-spoken-gentleman | Soft-spoken Gentleman | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/Soft-spoken-Gentleman-1.wav |
| soft-spoken-gentleman | Soft-spoken Gentleman | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/Soft-spoken-Gentleman-2.wav |
| magnetic-voiced-male | Magnetic-voiced Male | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/Magnetic-voiced-Male-1.wav |
| magnetic-voiced-male | Magnetic-voiced Male | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.ai/static/platform-docs/resource/Magnetic-voiced-Male-2.wav |
| elegantgentle-female | Elegant Gentle | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764232963968_2lpzrh.wav |
| elegantgentle-female | Elegant Gentle | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764232975950_nb22zj.wav |
| elegantgentle-female | Elegant Gentle | 2 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764230170888_rpysp8.wav |
| elegantgentle-female | Elegant Gentle | 2 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764230185710_01rt1x.wav |
| elegantgentle-female | Elegant Gentle | 3 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228832095_29ybp3.wav |
| elegantgentle-female | Elegant Gentle | 3 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228840760_7lfeif.wav |
| elegantgentle-female | Elegant Gentle | 4 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228058073_102wb4.wav |
| elegantgentle-female | Elegant Gentle | 4 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228049743_8dc93a.wav |
| livelybreezy-female | Lively Breezy | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764227859773_6r0lga.wav |
| livelybreezy-female | Lively Breezy | 1 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764227873237_xbptdq.wav |
| livelybreezy-female | Lively Breezy | 2 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764233092953_7uj9hs.wav |
| livelybreezy-female | Lively Breezy | 2 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764233081037_2uelez.wav |
| livelybreezy-female | Lively Breezy | 3 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764230220618_qbsx4o.wav |
| livelybreezy-female | Lively Breezy | 3 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764230236362_tfyy2l.wav |
| livelybreezy-female | Lively Breezy | 4 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228850379_g5udri.wav |
| livelybreezy-female | Lively Breezy | 4 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228867575_iogyx5.wav |
| livelybreezy-female | Lively Breezy | 5 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228115572_zfgvsz.wav |
| livelybreezy-female | Lively Breezy | 5 | Sample 1 · Sample 2 | https://static-openapi.stepfun.com/static/platform-docs/resource/1764228129774_s17gwn.wav |
