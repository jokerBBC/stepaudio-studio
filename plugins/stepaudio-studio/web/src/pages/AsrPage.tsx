import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AuthSnapshot, TranscriptRecord } from "../../../src/shared/types";
import { ApiError, loadTranscripts, transcribeAudio } from "../api";
import { formatDate } from "../components/ArtifactPlayer";
import { usePreferences } from "../preferences";

const MAX_BYTES = 100 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["ogg", "mp3", "wav", "pcm", "m4a"]);

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("无法读取音频文件。"));
    reader.readAsDataURL(file);
  });
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function AsrPage({ auth }: { auth: AuthSnapshot }) {
  const { locale, t } = usePreferences();
  const [file, setFile] = useState<File | null>(null);
  const [model, setModel] = useState("stepaudio-3-asr-max");
  const [language, setLanguage] = useState("zh");
  const [hotwords, setHotwords] = useState("");
  const [enableItn, setEnableItn] = useState(true);
  const [enableTimestamp, setEnableTimestamp] = useState(false);
  const [disableVad, setDisableVad] = useState(false);
  const [pcmRate, setPcmRate] = useState(16000);
  const [pcmBits, setPcmBits] = useState(16);
  const [pcmChannel, setPcmChannel] = useState(1);
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [latest, setLatest] = useState<TranscriptRecord | null>(null);
  const [history, setHistory] = useState<TranscriptRecord[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const paid = auth.route === "pay_as_you_go";

  async function refreshHistory() {
    setHistory(await loadTranscripts());
  }

  useEffect(() => {
    void refreshHistory().catch((caught) => setError(caught instanceof ApiError ? caught.message : "无法读取转写历史。"));
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function chooseFile(next: File | null) {
    setError(null);
    if (!next) return;
    const extension = next.name.split(".").pop()?.toLowerCase() ?? "";
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      setError("仅支持 ogg、mp3、wav、pcm、m4a 音频。");
      return;
    }
    if (next.size === 0 || next.size > MAX_BYTES) {
      setError("音频文件必须非空且小于 100 MB。");
      return;
    }
    setFile(next);
  }

  async function startRecording() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")
        ? "audio/ogg;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "";
      if (!mimeType) throw new Error("当前浏览器不支持可上传的录音格式。");
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const filename = mimeType.includes("ogg") ? "recording.ogg" : "recording.m4a";
        setFile(new File([blob], filename, { type: mimeType }));
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setRecording(false);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "无法开始录音。");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!file) {
      setError("请选择或录制一段音频。");
      return;
    }
    if (paid && !confirmPaid) {
      setError("按量付费 API 可能产生真实费用，请先勾选确认。");
      return;
    }
    setBusy(true);
    try {
      const audioBase64 = await fileToBase64(file);
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      const result = await transcribeAudio({
        audio_base64: audioBase64,
        filename: file.name,
        model,
        language,
        hotwords: hotwords.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
        enable_itn: enableItn,
        enable_timestamp: enableTimestamp,
        disable_vad: disableVad,
        pcm_rate: pcmRate,
        pcm_bits: pcmBits,
        pcm_channel: pcmChannel,
        ...(extension === "pcm" ? { format_type: "pcm" } : {}),
        confirm_paid_api: confirmPaid,
      });
      setLatest(result);
      setHistory(await loadTranscripts());
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "语音识别失败。");
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("转写文本已复制。");
    } catch {
      setError("复制失败，请手动选择文本。");
    }
  }

  function downloadText(record: TranscriptRecord) {
    const blob = new Blob([record.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${record.sourceName}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Transcribe · StepAudio 3 ASR</p>
          <h1>{t("语音识别")}</h1>
          <p className="muted">{t("上传本地音频或使用麦克风录音，SSE 返回最终转写文本与可选时间戳。")}</p>
        </div>
        <button type="button" className="button secondary" onClick={() => void refreshHistory()}>{t("刷新历史")}</button>
      </div>

      <div className="workspace-grid">
        <form className="panel form-panel" onSubmit={submit}>
          <fieldset disabled={busy || !auth.configured}>
            <label className="file-drop">
              <input type="file" accept=".ogg,.mp3,.wav,.pcm,.m4a,audio/*" onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
              <span className="file-drop-icon">⇧</span>
              <strong>{file ? file.name : t("选择音频文件")}</strong>
              <small>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB` : t("ogg / mp3 / wav / pcm / m4a，小于 100 MB")}</small>
            </label>
            <div className="inline-actions record-actions">
              <button type="button" className={recording ? "button danger" : "button secondary"} onClick={() => void (recording ? stopRecording() : startRecording())}>
                {recording ? t("停止录音") : t("麦克风录音")}
              </button>
              {file ? <button type="button" className="button secondary" onClick={() => setFile(null)}>{t("清除文件")}</button> : null}
            </div>

            <div className="field-row">
              <label className="field"><span>{t("模型")}</span><select value={model} onChange={(event) => setModel(event.target.value)}><option value="stepaudio-3-asr-max">stepaudio-3-asr-max</option><option value="stepaudio-3-asr">stepaudio-3-asr</option></select></label>
              <label className="field"><span>{t("语言")}</span><input value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="zh / en" /></label>
            </div>
            <label className="field"><span>{t("热词（逗号分隔）")}</span><input value={hotwords} onChange={(event) => setHotwords(event.target.value)} placeholder="StepAudio, 阶跃星辰" /></label>

            <details className="advanced">
              <summary>{t("高级参数")}</summary>
              <div className="advanced-body">
                <label className="check-field"><input type="checkbox" checked={enableItn} onChange={(event) => setEnableItn(event.target.checked)} />{t("ITN 文本规范化")}</label>
                <label className="check-field"><input type="checkbox" checked={enableTimestamp} onChange={(event) => setEnableTimestamp(event.target.checked)} />{t("返回时间戳")}</label>
                <label className="check-field"><input type="checkbox" checked={disableVad} onChange={(event) => setDisableVad(event.target.checked)} />{t("关闭 VAD")}</label>
                <div className="field-row">
                  <label className="field"><span>{t("PCM 采样率")}</span><select value={pcmRate} onChange={(event) => setPcmRate(Number(event.target.value))}>{[8000, 16000, 22050, 24000, 48000].map((rate) => <option key={rate} value={rate}>{rate} Hz</option>)}</select></label>
                  <label className="field"><span>{t("PCM 位深")}</span><select value={pcmBits} onChange={(event) => setPcmBits(Number(event.target.value))}>{[8, 16, 24, 32].map((bits) => <option key={bits} value={bits}>{bits} bit</option>)}</select></label>
                  <label className="field"><span>{t("PCM 声道")}</span><select value={pcmChannel} onChange={(event) => setPcmChannel(Number(event.target.value))}><option value={1}>{t("单声道")}</option><option value={2}>{t("双声道")}</option></select></label>
                </div>
              </div>
            </details>

            {paid ? <label className="check-field paid-confirm"><input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />{t("我确认当前为按量付费渠道，本次转写可能产生真实费用。")}</label> : null}
            {error ? <p className="message error">{error}</p> : null}
            {notice ? <p className="message notice">{notice}</p> : null}
            <button className="button primary" type="submit" disabled={busy || !auth.configured}>{busy ? t("正在转写…") : t("开始转写")}</button>
          </fieldset>
        </form>

        <aside className="panel result-panel">
          <div className="panel-title"><h2>{t("转写结果")}</h2>{latest ? <span className="muted">{latest.model}</span> : null}</div>
          {latest ? (
            <div className="transcript-result">
              <p className="transcript-text">{latest.text || "（空文本）"}</p>
              <div className="inline-actions">
                <button type="button" className="button secondary" onClick={() => void copyText(latest.text)}>{t("复制文本")}</button>
                <button type="button" className="button secondary" onClick={() => downloadText(latest)}>{t("下载 TXT")}</button>
              </div>
              {latest.segments.length ? (
                <div className="segment-list">
                  {latest.segments.map((segment, index) => (
                    <div className="segment-row" key={`${segment.startTime ?? index}-${index}`}>
                      <span>{segment.startTime !== undefined ? formatTime(segment.startTime) : "–"}{segment.endTime !== undefined ? `–${formatTime(segment.endTime)}` : ""}</span>
                      <p>{segment.text}</p>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : <div className="empty-state"><div className="empty-icon">文</div><h3>{t("等待转写")}</h3><p>{t("最终文本以 transcript.text.done 事件为准。")}</p></div>}

          <div className="transcript-history">
            <h3>{t("转写历史")}</h3>
            {history.length ? history.map((record) => (
              <button key={record.id} type="button" className="transcript-row" onClick={() => setLatest(record)}>
                <div><strong>{record.sourceName}</strong><p>{record.text || "（空文本）"}</p><small>{formatDate(record.createdAt, locale)} · {record.language}</small></div>
              </button>
            )) : <p className="hint">{t("暂无转写记录。")}</p>}
          </div>
        </aside>
      </div>
    </section>
  );
}
