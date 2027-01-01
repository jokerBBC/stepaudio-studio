import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ArtifactMetadata, AuthSnapshot, PublicConfig, TtsSubtitle, Voice } from "../../../src/shared/types";
import { api, streamTts, type TtsResponse } from "../api";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModelPicker } from "../components/ModelPicker";
import { TTS_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";
import { StreamingAudioPlayer } from "../streaming-audio";
import { formatBytes, translatePlural, translateWarnings } from "../i18n";
import { voiceName } from "../voice-display";

interface StreamState {
  status: "waiting" | "playing" | "complete" | "error";
  chunks: number;
  bytes: number;
  subtitles: TtsSubtitle[];
}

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
  const { locale, t } = usePreferences();
  const [text, setText] = useState(locale === "zh"
    ? "欢迎来到 StepAudio 工作台，希望今天创作顺利。"
    : "Welcome to the StepAudio workbench. I hope your creation goes smoothly today.");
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
  const [streamTransport, setStreamTransport] = useState<"websocket" | "sse">("websocket");
  const [outputPath, setOutputPath] = useState("");
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string[] | null>(null);
  const [latest, setLatest] = useState<ArtifactMetadata[]>([]);
  const [streamStates, setStreamStates] = useState<Record<number, StreamState>>({});
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const playersRef = useRef(new Map<number, StreamingAudioPlayer>());

  useEffect(() => {
    if (!draft) return;
    setVoice(draft.voice);
    setText(draft.text);
  }, [draft]);

  useEffect(() => () => {
    abortRef.current?.abort();
    for (const player of playersRef.current.values()) player.stop();
  }, []);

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
    if (streamFormat === "sse") payload["stream_transport"] = streamTransport;
    if (instruction.trim()) payload["instruction"] = instruction;
    if (pronunciation !== undefined) payload["pronunciation_map"] = pronunciation;
    if (outputPath.trim()) payload["output_path"] = outputPath.trim();

    const runId = ++runIdRef.current;
    abortRef.current?.abort();
    for (const player of playersRef.current.values()) player.stop();
    playersRef.current.clear();
    setBusy(true);
    try {
      if (streamFormat === "sse") {
        const controller = new AbortController();
        abortRef.current = controller;
        const isCurrent = () => runIdRef.current === runId;
        const runPlayers = new Map<number, StreamingAudioPlayer>();
        playersRef.current = runPlayers;
        setLatest([]);
        const initialStates: Record<number, StreamState> = {};
        for (let index = 0; index < candidateCount; index += 1) {
          if (index === 0) runPlayers.set(index, new StreamingAudioPlayer());
          initialStates[index] = { status: "waiting", chunks: 0, bytes: 0, subtitles: [] };
        }
        setStreamStates(initialStates);
        const starts = [...runPlayers.values()].map((player) => player.start().then(() => true).catch(() => false));
        const result = await streamTts(payload, async (event) => {
          if (!isCurrent()) return;
          if (event.type === "audio") {
            const player = runPlayers.get(event.candidate_index);
            const decoded = player ? await player.push(
              event.audio,
              responseFormat,
              sampleRate,
              streamTransport === "websocket" ? "independent" : "continuous",
            ) : false;
            const bytes = Math.floor((event.audio.length * 3) / 4);
            setStreamStates((current) => {
              const state = current[event.candidate_index] ?? { status: "waiting", chunks: 0, bytes: 0, subtitles: [] };
              return {
                ...current,
                [event.candidate_index]: {
                  ...state,
                  status: decoded ? "playing" : state.status,
                  chunks: state.chunks + 1,
                  bytes: state.bytes + bytes,
                },
              };
            });
          } else if (event.type === "subtitle") {
            setStreamStates((current) => {
              const state = current[event.candidate_index] ?? { status: "waiting", chunks: 0, bytes: 0, subtitles: [] };
              return {
                ...current,
                [event.candidate_index]: { ...state, subtitles: [...state.subtitles, event.subtitle] },
              };
            });
          }
        }, controller.signal);
        if (!isCurrent()) return;
        let startTimer: ReturnType<typeof setTimeout> | undefined;
        const started = await Promise.race([
          Promise.all(starts),
          new Promise<null>((resolve) => { startTimer = setTimeout(() => resolve(null), 2000); }),
        ]);
        if (startTimer) clearTimeout(startTimer);
        if (!isCurrent()) return;
        let playbackWarning = "";
        if (!started || started.some((value) => !value)) playbackWarning = "浏览器无法启动增量播放，请使用下方完整音频播放器。";
        const playerEntries = [...runPlayers.entries()];
        for (const [position, [, player]] of playerEntries.entries()) {
          if (!started || !started[position]) player.stop();
        }
        for (const [, player] of playerEntries) {
          if (!await player.finish(
            responseFormat,
            streamTransport === "websocket" ? "independent" : "continuous",
            sampleRate,
          )) {
            playbackWarning = "部分压缩音频分片无法由浏览器增量解码，请使用下方完整音频播放器重试。";
          }
          if (!isCurrent()) return;
        }
        const completedIndexes = new Set(result.artifacts.map((artifact) => artifact.candidateIndex));
        setStreamStates((current) => Object.fromEntries(
          Object.entries(current).map(([index, state]) => [
            index,
            { ...state, status: completedIndexes.has(Number(index)) ? "complete" : "error" },
          ]),
        ));
        setLatest(result.artifacts);
        onGenerated(result.artifacts);
        const warnings = [...result.warnings, ...(playbackWarning ? [playbackWarning] : [])];
        if (warnings.length) setNotice(warnings);
      } else {
        setStreamStates({});
        const result = await api<TtsResponse>("/api/tts", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setLatest(result.artifacts);
        onGenerated(result.artifacts);
        if (result.warnings.length) setNotice(result.warnings);
      }
    } catch (caught) {
      if (runIdRef.current !== runId) return;
      if (streamFormat === "sse" && abortRef.current?.signal.aborted) {
        setNotice(["已停止流式播放；取消本地等待不保证上游不计费。"]);
        setStreamStates((current) => Object.fromEntries(
          Object.entries(current).map(([index, state]) => [index, { ...state, status: "error" }]),
        ));
      } else {
        setError(caught);
        setStreamStates((current) => Object.fromEntries(
          Object.entries(current).map(([index, state]) => [index, { ...state, status: "error" }]),
        ));
      }
      for (const player of playersRef.current.values()) player.stop();
      playersRef.current.clear();
    } finally {
      if (runIdRef.current === runId) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  }

  function cancelStream() {
    abortRef.current?.abort();
    for (const player of playersRef.current.values()) player.stop();
    playersRef.current.clear();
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
                placeholder={t("输入需要朗读的文本；() 内内容将作为不发音指令。")}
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
                      {voiceName(item, locale)}（{item.upstreamId ?? item.id}）{item.usableForTts === false ? ` · ${t("仅试听")}` : ""}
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
                <input value={voice} onChange={(event) => setVoice(event.target.value)} placeholder={t("输入官方音色 ID")} />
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
                  <textarea rows={3} value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder={t("例如：温柔、自然，像在对朋友说话")} />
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
                    <input type="checkbox" checked={returnUrl} disabled onChange={(event) => setReturnUrl(event.target.checked)} />
                    return_url
                  </label>
                  <label className="check-field">
                    <input type="checkbox" checked={timestamp} disabled={streamFormat !== "sse"} onChange={(event) => setTimestamp(event.target.checked)} />
                    timestamp
                  </label>
                  <label className="field">
                    <span>stream_format</span>
                    <select value={streamFormat} onChange={(event) => {
                      const next = event.target.value as "audio" | "sse";
                      setStreamFormat(next);
                      if (next === "audio") setTimestamp(false);
                    }}>
                      <option value="audio">audio</option>
                      <option value="sse">sse</option>
                    </select>
                  </label>
                </div>
                {streamFormat === "sse" ? (
                  <label className="field">
                    <span>stream_transport</span>
                    <select value={streamTransport} onChange={(event) => setStreamTransport(event.target.value as "websocket" | "sse")}>
                      <option value="websocket">websocket</option>
                      <option value="sse">sse</option>
                    </select>
                  </label>
                ) : null}
                <p className="hint">{t("选择 sse 后可边生成边播放；WebSocket 使用独立音频分片，通常延迟更低。return_url 暂不支持。")}</p>
              </div>
            </details>

            {paid ? (
              <label className="check-field paid-confirm">
                <input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />
                {t("我确认当前为按量付费渠道，本次生成可能产生真实费用。")}
              </label>
            ) : null}

            <ErrorMessage error={error} fallback="生成失败，请稍后重试。" />
            {notice ? <p className="message notice">{translateWarnings(locale, notice)}</p> : null}
            {!auth.configured ? <p className="message notice">{t("请先在 Step Code 登录 Step 账户，然后重载会话或重启。")}</p> : null}

            <div className="submit-row">
              <button className="button primary" type="submit" disabled={busy || !auth.configured}>
                {busy
                  ? streamFormat === "sse" ? t("正在流式播放…") : t("正在生成并保存…")
                  : candidateCount === 3 ? t("生成 3 个候选") : t("生成语音")}
              </button>
              <ModelPicker options={TTS_MODEL_OPTIONS} value="stepaudio-3-tts" disabled={busy || !auth.configured} />
            </div>
          </fieldset>
          {busy && streamFormat === "sse" ? (
            <div className="submit-row">
              <button className="button secondary" type="button" onClick={cancelStream}>{t("停止播放")}</button>
            </div>
          ) : null}
        </form>

        <aside className="panel result-panel">
          <div className="panel-title">
            <h2>{t("最新结果")}</h2>
            <span className="muted">{t("音频仅在本机处理")}</span>
          </div>
          {Object.entries(streamStates).map(([index, state]) => (
            <article className="artifact-card stream-card" key={index}>
              <div className="artifact-meta">
                <div>
                  <strong>{t("候选")} {Number(index) + 1}</strong>
                  <span className={`stream-status ${state.status}`}>
                    {state.status === "waiting" ? t("等待音频") : state.status === "playing" ? t("正在播放") : state.status === "complete" ? t("生成完成") : t("已停止")}
                  </span>
                </div>
                <span>{formatBytes(locale, state.bytes)}</span>
              </div>
              <p className="hint">{t("已接收")} {state.chunks} {translatePlural(locale, state.chunks, "个音频分片")}</p>
              {state.subtitles.length ? (
                <div className="stream-subtitles">
                  {state.subtitles.map((subtitle) => (
                    <p key={`${subtitle.requestId}-${subtitle.timestamp ?? 0}`}>
                      <span>{subtitle.items[0]?.startTime ?? 0}–{subtitle.items.at(-1)?.endTime ?? 0} ms</span>
                      {subtitle.text}
                    </p>
                  ))}
                </div>
              ) : null}
            </article>
          ))}
          {latest.length ? (
            latest.map((artifact) => <ArtifactPlayer key={artifact.id} artifact={artifact} voices={voices} />)
          ) : !Object.keys(streamStates).length ? (
            <div className="empty-state">
              <div className="empty-icon">♪</div>
              <h3>{t("等待第一段音频")}</h3>
              <p>{t("生成后会在这里试听、下载，并自动进入历史记录。")}</p>
            </div>
          ) : null}
        </aside>
      </div>
    </section>
  );
}
