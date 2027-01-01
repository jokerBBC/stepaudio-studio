import { useEffect, useState, type FormEvent } from "react";
import type { ArtifactMetadata, AuthSnapshot, PublicConfig, Voice } from "../../../src/shared/types";
import { api, type TtsResponse } from "../api";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModelPicker } from "../components/ModelPicker";
import { TTS_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";

export function TtsPage({
  config,
  auth,
  voices,
  onGenerated,
  draft,
  onOpenClone,
  onOpenLibrary,
}: {
  config: PublicConfig;
  auth: AuthSnapshot;
  voices: Voice[];
  onGenerated: (artifacts: ArtifactMetadata[]) => void;
  draft: { voice: string; text: string; nonce: number } | null;
  onOpenClone: () => void;
  onOpenLibrary: () => void;
}) {
  const { t } = usePreferences();
  const [text, setText] = useState("欢迎来到 StepAudio 工作台，希望今天创作顺利。");
  const [voice, setVoice] = useState(config.defaults.voice);
  const [responseFormat, setResponseFormat] = useState(config.defaults.responseFormat);
  const [speed, setSpeed] = useState(1);
  const [candidateCount, setCandidateCount] = useState<1 | 3>(1);
  const [instruction, setInstruction] = useState("");
  const [volume, setVolume] = useState(1);
  const [sampleRate, setSampleRate] = useState<number>(config.defaults.sampleRate);
  const [normalization, setNormalization] = useState("standard");
  const [pronunciationMap, setPronunciationMap] = useState("");
  const [markdownFilter, setMarkdownFilter] = useState(false);
  const [returnUrl, setReturnUrl] = useState(false);
  const [timestamp, setTimestamp] = useState(false);
  const [streamFormat, setStreamFormat] = useState<"audio" | "sse">("audio");
  const [outputPath, setOutputPath] = useState("");
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [latest, setLatest] = useState<ArtifactMetadata[]>([]);

  useEffect(() => {
    if (!draft) return;
    setVoice(draft.voice);
    setText(draft.text);
  }, [draft]);

  const characters = Array.from(text).length;
  const paid = auth.route === "pay_as_you_go";
  const speechVoices = voices.filter((item) => item.usableForTts !== false);
  const knownVoice = speechVoices.some((item) => (item.upstreamId ?? item.id) === voice);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (characters > 1000) {
      setError("文本最多 1000 个字符。");
      return;
    }
    if (paid && !confirmPaid) {
      setError("按量付费 API 可能产生真实费用，请先勾选确认。");
      return;
    }
    let pronunciation: unknown;
    if (pronunciationMap.trim()) {
      try {
        pronunciation = JSON.parse(pronunciationMap);
      } catch {
        setError("发音映射不是有效 JSON。");
        return;
      }
    }
    const payload: Record<string, unknown> = {
      text,
      voice,
      response_format: responseFormat,
      speed,
      volume,
      sample_rate: sampleRate,
      text_normalization: normalization,
      markdown_filter: markdownFilter,
      return_url: returnUrl,
      timestamp,
      stream_format: streamFormat,
      candidate_count: candidateCount,
      confirm_paid_api: confirmPaid,
    };
    if (instruction.trim()) payload["instruction"] = instruction;
    if (pronunciation !== undefined) payload["pronunciation_map"] = pronunciation;
    if (outputPath.trim()) payload["output_path"] = outputPath.trim();

    setBusy(true);
    try {
      const result = await api<TtsResponse>("/api/tts", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setLatest(result.artifacts);
      onGenerated(result.artifacts);
      if (result.warnings.length) setNotice(result.warnings.join("；"));
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Speech · stepaudio-3-tts</p>
          <h1>{t("语音合成")}</h1>
          <p className="muted">{t("输入文本、选择音色并保存为本地音频。默认只生成 1 个候选以控制费用。")}</p>
        </div>
        <div className="inline-actions">
          <button type="button" className="button secondary" onClick={onOpenLibrary}>{t("语音合成库")}</button>
          <button type="button" className="button primary" onClick={onOpenClone}>{t("声音克隆")}</button>
        </div>
      </div>

      <div className="workspace-grid">
        <form className="panel form-panel" onSubmit={submit}>
          <fieldset disabled={busy || !auth.configured}>
            <label className="field">
              <span>{t("脚本文本")} <b>{characters}/1000</b></span>
              <textarea
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={7}
                maxLength={2000}
                placeholder="输入需要朗读的文本；() 内内容将作为不发音指令。"
              />
            </label>

            <div className="field-row">
              <label className="field">
                <span>{t("音色")}</span>
                <select
                  value={knownVoice ? voice : "__custom__"}
                  onChange={(event) => setVoice(event.target.value === "__custom__" ? "" : event.target.value)}
                >
                  {speechVoices.map((item) => (
                    <option key={item.id} value={item.upstreamId ?? item.id} disabled={item.usableForTts === false}>
                      {item.name}（{item.upstreamId ?? item.id}）{item.usableForTts === false ? ` · ${t("仅试听")}` : ""}
                    </option>
                  ))}
                  <option value="__custom__">{t("自定义音色 ID…")}</option>
                </select>
              </label>
              <label className="field">
                <span>{t("输出格式")}</span>
                <select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value as typeof responseFormat)}>
                  <option value="mp3">MP3</option>
                  <option value="wav">WAV</option>
                  <option value="flac">FLAC</option>
                  <option value="opus">Opus</option>
                  <option value="pcm">PCM</option>
                </select>
              </label>
            </div>

            {!knownVoice ? (
              <label className="field">
                <span>{t("自定义音色 ID")}</span>
                <input value={voice} onChange={(event) => setVoice(event.target.value)} placeholder="输入官方音色 ID" />
              </label>
            ) : null}

            <div className="field-row">
              <label className="field">
                <span>{t("语速")} {speed.toFixed(2)}</span>
                <input type="range" min="0.5" max="2" step="0.05" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} />
              </label>
              <label className="field">
                <span>{t("候选数量")}</span>
                <select value={candidateCount} onChange={(event) => setCandidateCount(Number(event.target.value) as 1 | 3)}>
                  <option value={1}>{t("1 个（推荐）")}</option>
                  <option value={3}>{t("3 个（分别计费）")}</option>
                </select>
              </label>
            </div>

            <details className="advanced">
              <summary>{t("高级参数")}</summary>
              <div className="advanced-body">
                <label className="field">
                  <span>{t("全局 instruction（最多 500 字符）")}</span>
                  <textarea rows={3} value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="例如：温柔、自然，像在对朋友说话" />
                </label>
                <div className="field-row">
                  <label className="field">
                    <span>{t("音量")} {volume.toFixed(2)}</span>
                    <input type="range" min="0.1" max="2" step="0.05" value={volume} onChange={(event) => setVolume(Number(event.target.value))} />
                  </label>
                  <label className="field">
                    <span>{t("采样率")}</span>
                    <select value={sampleRate} onChange={(event) => setSampleRate(Number(event.target.value))}>
                      {[8000, 16000, 22050, 24000, 48000].map((rate) => <option key={rate} value={rate}>{rate} Hz</option>)}
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span>{t("文本归一化")}</span>
                  <select value={normalization} onChange={(event) => setNormalization(event.target.value)}>
                    <option value="standard">standard</option>
                    <option value="enhanced">enhanced</option>
                  </select>
                </label>
                <label className="field">
                  <span>{t("发音映射 pronunciation_map（JSON）")}</span>
                  <textarea rows={3} value={pronunciationMap} onChange={(event) => setPronunciationMap(event.target.value)} placeholder='{"tone":["阿胶/e1胶"]}' />
                </label>
                <label className="check-field">
                  <input type="checkbox" checked={markdownFilter} onChange={(event) => setMarkdownFilter(event.target.checked)} />
                  {t("过滤 Markdown")}
                </label>
                <label className="field">
                  <span>{t("输出路径（相对输出目录，可选）")}</span>
                  <input value={outputPath} onChange={(event) => setOutputPath(event.target.value)} placeholder="welcome.mp3" />
                </label>
                <div className="compat-fields">
                  <label className="check-field">
                    <input type="checkbox" checked={returnUrl} onChange={(event) => setReturnUrl(event.target.checked)} />
                    return_url
                  </label>
                  <label className="check-field">
                    <input type="checkbox" checked={timestamp} onChange={(event) => setTimestamp(event.target.checked)} />
                    timestamp
                  </label>
                  <label className="field">
                    <span>stream_format</span>
                    <select value={streamFormat} onChange={(event) => setStreamFormat(event.target.value as "audio" | "sse")}>
                      <option value="audio">audio</option>
                      <option value="sse">sse</option>
                    </select>
                  </label>
                </div>
                <p className="hint">{t("M1 只保存非流式二进制音频；return_url、timestamp 和 SSE 组合会返回明确的“暂不支持”错误。")}</p>
              </div>
            </details>

            {paid ? (
              <label className="check-field paid-confirm">
                <input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />
                {t("我确认当前为按量付费渠道，本次生成可能产生真实费用。")}
              </label>
            ) : null}

            <ErrorMessage error={error} fallback="生成失败，请稍后重试。" />
            {notice ? <p className="message notice">{notice}</p> : null}
            {!auth.configured ? <p className="message notice">{t("请先在 Step Code 登录 Step 账户，然后重载会话或重启。")}</p> : null}

            <div className="submit-row">
              <button className="button primary" type="submit" disabled={busy || !auth.configured}>
                {busy ? t("正在生成并保存…") : candidateCount === 3 ? t("生成 3 个候选") : t("生成语音")}
              </button>
              <ModelPicker options={TTS_MODEL_OPTIONS} value="stepaudio-3-tts" disabled={busy || !auth.configured} />
            </div>
          </fieldset>
        </form>

        <aside className="panel result-panel">
          <div className="panel-title">
            <h2>{t("最新结果")}</h2>
            <span className="muted">{t("不返回 Base64")}</span>
          </div>
          {latest.length ? (
            latest.map((artifact) => <ArtifactPlayer key={artifact.id} artifact={artifact} voices={voices} />)
          ) : (
            <div className="empty-state">
              <div className="empty-icon">♪</div>
              <h3>{t("等待第一段音频")}</h3>
              <p>{t("生成后会在这里试听、下载，并自动进入历史记录。")}</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
