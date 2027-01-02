import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AuthSnapshot, CustomVoiceRecord, Voice } from "../../../src/shared/types";
import {
  cloneVoiceCreate,
  cloneVoicePreview,
  deleteCloneDraft,
  testCustomVoice,
  voicePreviewUrl,
  type VoiceClonePreviewResponse,
} from "../api";
import { ErrorMessage } from "../components/ErrorMessage";
import { formatDate } from "../i18n";
import { ModelPicker } from "../components/ModelPicker";
import { VOICE_CLONE_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";
import { WavRecorder } from "../recorder";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function VoiceClonePage({ auth, voices, onChanged }: { auth: AuthSnapshot; voices: Voice[]; onChanged: () => Promise<void> }) {
  const { locale, t } = usePreferences();
  const [file, setFile] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [referenceText, setReferenceText] = useState(locale === "zh"
    ? "你看我新买的这件T恤咋样？才几十块钱，感觉质量还挺好的。"
    : "What do you think of this T-shirt I just bought? It only cost a few dollars, and the quality feels pretty good.");
  const [language, setLanguage] = useState(locale === "zh" ? "zh" : "en");
  const [name, setName] = useState(locale === "zh" ? "我的声音" : "My voice");
  const [description, setDescription] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [preview, setPreview] = useState<VoiceClonePreviewResponse | null>(null);
  const [created, setCreated] = useState<CustomVoiceRecord | null>(null);
  const [testText, setTestText] = useState(locale === "zh"
    ? "然后当时让我觉得，哇，原来我可以找到自己之后，我可以专注于自己的内心，去去创造很多东西。所以那个时候，那个展览其实非常打开我，一个一个眼界的一个世界，我内心非常的触动。"
    : "At that moment I thought, wow, after finding myself I could focus on my inner world and create so many things. That exhibition opened up a whole new world for me, and I was deeply moved.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState<unknown>(null);
  const recorderRef = useRef<WavRecorder | null>(null);
  const paid = auth.route === "pay_as_you_go";
  const activeVoice = created ?? preview?.voice ?? null;
  const drafts = voices.filter((voice) => voice.source === "cloned" && voice.usableForTts === false);

  useEffect(() => {
    if (!file) {
      setOriginalUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setOriginalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (recording && recordSeconds >= 18) void stopRecording();
  }, [recordSeconds, recording]);

  useEffect(() => () => recorderRef.current?.cancel(), []);

  useEffect(() => {
    if (!created) setPreview(null);
  }, [file, referenceText, language, name, description, testText, created]);

  function chooseFile(next: File | null) {
    setError(null);
    setPreview(null);
    setCreated(null);
    if (!next) return;
    const extension = next.name.split(".").pop()?.toLowerCase();
    if (extension !== "mp3" && extension !== "wav") {
      setError("音色克隆仅支持 mp3、wav 参考音频。");
      return;
    }
    if (next.size > 128 * 1024 * 1024) {
      setError("参考音频必须小于 128 MB。");
      return;
    }
    setFile(next);
  }

  async function startRecording() {
    setError(null);
    try {
      const recorder = new WavRecorder();
      await recorder.start();
      recorderRef.current = recorder;
      setFile(null);
      setPreview(null);
      setCreated(null);
      setRecordSeconds(0);
      setRecording(true);
    } catch {
      setError("无法开始录音，请检查麦克风权限。");
    }
  }

  async function stopRecording() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    setRecording(false);
    try {
      const result = await recorder.stop();
      recorderRef.current = null;
      if (result.duration < 5) {
        setError("录音至少需要 5 秒。");
        return;
      }
      setFile(result.file);
      setPreview(null);
      setCreated(null);
    } catch {
      setError("录音保存失败，请重试。");
    }
  }

  async function createClone(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (created) return;
    if (!file) {
      setError("请选择或录制参考音频。");
      return;
    }
    if (!name.trim()) {
      setError("请填写音色名称。");
      return;
    }
    if (!authorized) {
      setError("请确认拥有此声音的权利并同意服务条款。");
      return;
    }
    if (paid && !confirmPaid) {
      setError("按量付费可能产生真实费用；生成前需要勾选确认。");
      return;
    }
    setBusy(true);
    try {
      if (!preview) {
        const result = await cloneVoicePreview({
          audio_base64: await fileToBase64(file),
          filename: file.name,
          text: referenceText,
          sample_text: testText,
          name,
          description,
          language,
          confirm_paid_api: confirmPaid,
        });
        setPreview(result);
        await onChanged();
        return;
      }
      const voice = await cloneVoiceCreate({
        file_id: preview.fileId,
        preview_voice_id: preview.voice.id,
        text: referenceText,
        name,
        description,
        language,
        confirm_create: true,
        confirm_paid_api: confirmPaid,
      });
      setCreated(voice);
      await onChanged();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function generateTest() {
    if (!created) return;
    setError(null);
    if (paid && !confirmPaid) {
      setError("按量付费可能产生真实费用；生成前需要勾选确认。");
      return;
    }
    setBusy(true);
    try {
      const voice = await testCustomVoice(created.id, {
        sample_text: testText,
        confirm_paid_api: confirmPaid,
      });
      setCreated(voice);
      await onChanged();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function discardDraft(id: string) {
    setDraftError(null);
    setDraftBusy(true);
    try {
      await deleteCloneDraft(id);
      if (preview?.voice.id === id) setPreview(null);
      if (created?.id === id) setCreated(null);
      await onChanged();
    } catch (caught) {
      setDraftError(caught);
    } finally {
      setDraftBusy(false);
    }
  }

  async function clearDrafts() {
    if (!drafts.length || !window.confirm(t("确定清空全部克隆试听草稿吗？"))) return;
    setDraftError(null);
    setDraftBusy(true);
    try {
      for (const draft of drafts) {
        try {
          await deleteCloneDraft(draft.id);
          if (preview?.voice.id === draft.id) setPreview(null);
        } catch (caught) {
          setDraftError(caught);
        }
      }
      await onChanged();
    } catch (caught) {
      setDraftError(caught);
    } finally {
      setDraftBusy(false);
    }
  }

  return (
    <section className="page voice-clone-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Voice library · Voice clone</p>
          <h1>{t("声音克隆")}</h1>
          <p className="muted">{t("上传 5–18 秒 mp3/wav 参考音频，先生成试听，确认后再创建正式音色。")}</p>
        </div>
      </div>

      <div className="clone-steps">
        <section className={`panel clone-step ${file ? "completed" : "active"}`}>
          <div className="clone-step-heading">
            <span className="step-number">{file ? "✓" : "1"}</span>
            <div><h2>{t("朗读并录制")}</h2><p>{t("在安静的环境中朗读以下段落，约需 10–15 秒。")}</p></div>
          </div>
          <label className="field language-field">
            <span>{t("语言")}</span>
            <select value={language} onChange={(event) => setLanguage(event.target.value)}>
              <option value="zh">🇨🇳 {t("中文")}</option>
              <option value="en">🇺🇸 English</option>
            </select>
            <small>{t("克隆音色仅支持中文和英文；其他语言请使用支持该语言的官方音色。")}</small>
          </label>
          <label className="field">
            <span>{t("请朗读")}</span>
            <textarea rows={4} value={referenceText} onChange={(event) => setReferenceText(event.target.value)} />
          </label>
          <div className="clone-record-row">
            <button type="button" className={recording ? "button danger" : "button primary"} onClick={() => void (recording ? stopRecording() : startRecording())}>
              {recording ? `${t("停止录音")} · ${recordSeconds}s` : t("开始录制")}
            </button>
            <label className="button secondary upload-button">
              {t("上传音频")}
              <input type="file" accept=".mp3,.wav,audio/*" onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
            </label>
            <span className="hint">5–18s · mp3 / wav</span>
          </div>
          {originalUrl ? (
            <div className="original-audio">
              <span>{t("原始录音")}</span>
              <audio controls preload="metadata" src={originalUrl} />
            </div>
          ) : null}
        </section>

        <section className={`panel clone-step ${created ? "completed" : file ? "active" : ""}`}>
          <div className="clone-step-heading">
            <span className="step-number">{created ? "✓" : "2"}</span>
            <div><h2>{t("命名与授权确认")}</h2><p>{t("为你的声音命名，并确认你拥有克隆它的权利。")}</p></div>
          </div>
          <form onSubmit={createClone}>
            <label className="field">
              <span>{t("声音名称")}</span>
              <input value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder={t("我的声音")} />
              <small>{t("为声音起一个易于识别的名称，之后可在声音库中快速找到它。")}</small>
            </label>
            <label className="field">
              <span>{t("描述")} <b>{Array.from(description).length}/140</b></span>
              <textarea rows={3} maxLength={140} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("例如：温暖、耐心的老师声音")} />
            </label>
            <label className="check-field clone-authorization">
              <input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
              {t("我确认拥有此声音的权利，并同意服务条款。")}
            </label>
            {paid ? <label className="check-field paid-confirm"><input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />{t("我确认当前为按量付费渠道，本次克隆可能产生真实费用。")}</label> : null}
            <ErrorMessage error={error} fallback={preview ? "创建克隆音色失败。" : "克隆试听失败。"} />
            <div className="submit-row">
              <button className="button primary" type="submit" disabled={busy || draftBusy || !file || !authorized || recording || Boolean(created)}>
                {busy
                  ? t("正在处理…")
                  : created
                    ? t("正式音色已创建，可用于 TTS。")
                    : preview
                      ? t("确认创建正式音色")
                      : t("生成克隆试听")}
              </button>
              <ModelPicker
                options={VOICE_CLONE_MODEL_OPTIONS}
                value="stepaudio-3-tts"
                disabled={busy || draftBusy || !file || !authorized || recording || Boolean(created) || !auth.configured}
              />
            </div>
          </form>
        </section>

        <section className={`panel clone-step ${created ? "completed" : preview ? "active" : ""}`}>
          <div className="clone-step-heading">
            <span className="step-number">{created ? "✓" : "3"}</span>
            <div>
              <h2>{created ? t("对比与测试") : t("试听确认")}</h2>
              <p>{created
                ? t("对比原始录音与克隆效果，然后用自定义文本测试。")
                : t("试听满意后，返回上一步点击“确认创建正式音色”。")}</p>
            </div>
          </div>
          <div className="clone-compare-grid">
            <div className="clone-audio-card">
              <span>{t("原始录音")}</span>
              {originalUrl ? <audio controls preload="metadata" src={originalUrl} /> : <p className="hint">—</p>}
            </div>
            <div className="clone-audio-card">
              <span>{created ? `${t("已生成")} · ${created.name}` : preview ? `${t("克隆试听")} · ${preview.voice.name}` : t("等待克隆试听")}</span>
              {activeVoice ? <audio controls preload="metadata" src={voicePreviewUrl(activeVoice.id)} /> : <p className="hint">—</p>}
            </div>
          </div>
          {preview && !created ? <p className="message notice">{t("试听不会创建正式音色，也不会进入音频历史。")}</p> : null}
          <label className="field">
            <span>{t("测试文本")}</span>
            <textarea rows={5} value={testText} onChange={(event) => setTestText(event.target.value)} />
          </label>
          <button className="button primary" type="button" disabled={!created || busy || draftBusy} onClick={() => void generateTest()}>
            {busy ? t("正在生成…") : t("生成测试")}
          </button>
        </section>
      </div>

      {drafts.length > 0 ? (
        <section className="panel clone-drafts">
          <div className="panel-title">
            <h2>{t("克隆试听草稿")}</h2>
            <button type="button" className="button secondary" disabled={draftBusy || busy} onClick={() => void clearDrafts()}>{t("清空草稿")}</button>
          </div>
          <p className="muted">{t("未创建为正式音色的克隆试听会保留在这里，可随时试听或删除。")}</p>
          <ul className="draft-list">
            {drafts.map((draft) => (
              <li className="draft-item" key={draft.id}>
                <div className="draft-meta">
                  <strong>{draft.name}</strong>
                  <code>{draft.id}</code>
                  {draft.createdAt ? <small>{formatDate(locale, draft.createdAt)}</small> : null}
                </div>
                {draft.previewAvailable ? (
                  <audio controls preload="none" src={voicePreviewUrl(draft.id)} />
                ) : (
                  <span className="hint">{t("试听文件缺失")}</span>
                )}
                <button type="button" className="button danger" disabled={draftBusy || busy} onClick={() => void discardDraft(draft.id)}>{t("删除")}</button>
              </li>
            ))}
          </ul>
          <ErrorMessage error={draftError} fallback="删除音色失败。" />
        </section>
      ) : null}
    </section>
  );
}
