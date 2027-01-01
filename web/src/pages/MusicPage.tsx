import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ArtifactMetadata, AuthSnapshot, PublicMusicJob } from "../../../src/shared/types";
import {
  ApiError,
  loadArtifacts,
  loadMusicJobs,
  queryMusic,
  submitMusic,
} from "../api";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModelPicker } from "../components/ModelPicker";
import { MUSIC_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";
import { formatDate } from "../i18n";

function JobStatus({ status }: { status: PublicMusicJob["status"] }) {
  return <span className={`job-status ${status.toLowerCase()}`}>{status}</span>;
}

export function MusicPage({
  auth,
  artifacts,
  onGenerated,
}: {
  auth: AuthSnapshot;
  artifacts: ArtifactMetadata[];
  onGenerated: (artifacts: ArtifactMetadata[]) => void;
}) {
  const { locale, t, translateText } = usePreferences();
  const [caption, setCaption] = useState(locale === "zh"
    ? "温暖的原声民谣，木吉他与轻手鼓，女声，治愈系"
    : "Warm acoustic folk, acoustic guitar and soft hand drums, female vocals, healing mood");
  const [lyrics, setLyrics] = useState("");
  const [title, setTitle] = useState("");
  const [instrumental, setInstrumental] = useState(false);
  const [responseFormat, setResponseFormat] = useState("wav");
  const [sampleRate, setSampleRate] = useState(48000);
  const [bitRate, setBitRate] = useState("");
  const [lyricsRewrite, setLyricsRewrite] = useState(false);
  const [disableCaptionRewrite, setDisableCaptionRewrite] = useState(false);
  const [maxTokens, setMaxTokens] = useState(16000);
  const [temperature, setTemperature] = useState(0.85);
  const [topK, setTopK] = useState(80);
  const [topP, setTopP] = useState(0.92);
  const [repetitionPenalty, setRepetitionPenalty] = useState(1.08);
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [jobs, setJobs] = useState<PublicMusicJob[]>([]);
  const [activeJob, setActiveJob] = useState<PublicMusicJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [pollingStopped, setPollingStopped] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lyricsRef = useRef<HTMLTextAreaElement>(null);

  const paid = auth.route === "pay_as_you_go";

  function insertLyricTag(tag: string) {
    const textarea = lyricsRef.current;
    const token = `[${tag}]\n`;
    if (!textarea) {
      setLyrics((current) => `${current}${current ? "\n" : ""}${token}`);
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    setLyrics((current) => `${current.slice(0, start)}${token}${current.slice(end)}`);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function refreshJobs() {
    setJobs(await loadMusicJobs());
  }

  useEffect(() => {
    void refreshJobs().catch((caught) => setError(caught));
  }, []);

  useEffect(() => {
    if (!activeJob || pollingStopped || (activeJob.status !== "PENDING" && activeJob.status !== "RUNNING")) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const result = await queryMusic(activeJob.id);
        if (cancelled) return;
        setActiveJob(result.job);
        setJobs(await loadMusicJobs());
        if (result.job.status === "SUCCESS" && result.job.artifactId) {
          const latestArtifacts = await loadArtifacts();
          if (!cancelled) onGenerated(latestArtifacts);
        }
      } catch (caught) {
        if (cancelled) return;
        setError(caught);
        if (caught instanceof ApiError && !caught.retryable) setPollingStopped(true);
        const latestJobs = await loadMusicJobs().catch(() => []);
        if (!cancelled) {
          setJobs(latestJobs);
          const failed = latestJobs.find((job) => job.id === activeJob.id);
          if (failed) setActiveJob(failed);
        }
      }
    }, 5000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeJob, onGenerated, pollingStopped]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!caption.trim()) {
      setError("请填写风格描述 caption。");
      return;
    }
    if (instrumental && lyrics.trim()) {
      setError("纯音乐模式不能填写歌词。");
      return;
    }
    if (disableCaptionRewrite && lyricsRewrite) {
      setError("disable_caption_rewrite 不能与 lyrics_rewrite 同时开启。");
      return;
    }
    if (paid && !confirmPaid) {
      setError("按量付费 API 可能产生真实费用，请先勾选确认。");
      return;
    }
    const payload: Record<string, unknown> = {
      task: "text_to_music",
      caption,
      instrumental,
      response_format: responseFormat,
      sample_rate: sampleRate,
      lyrics_rewrite: lyricsRewrite,
      disable_caption_rewrite: disableCaptionRewrite,
      max_tokens: maxTokens,
      temperature,
      top_k: topK,
      top_p: topP,
      repetition_penalty: repetitionPenalty,
      confirm_paid_api: confirmPaid,
    };
    if (!instrumental && lyrics.trim()) payload["lyrics"] = lyrics;
    if (title.trim()) payload["title"] = title;
    if (bitRate.trim()) payload["bit_rate"] = Number(bitRate);
    setBusy(true);
    try {
      const result = await submitMusic(payload);
      setActiveJob(result.job);
      setPollingStopped(false);
      setJobs(await loadMusicJobs());
      if (result.warning) setNotice(result.warning);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function queryNow() {
    if (!activeJob) return;
    setBusy(true);
    setError(null);
    try {
      const result = await queryMusic(activeJob.id);
      setActiveJob(result.job);
      setPollingStopped(false);
      setJobs(await loadMusicJobs());
      if (result.job.status === "SUCCESS" && result.job.artifactId) {
        onGenerated(await loadArtifacts());
      }
    } catch (caught) {
      setError(caught);
      if (caught instanceof ApiError && !caught.retryable) setPollingStopped(true);
      await refreshJobs();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Music · stepaudio-3-music</p>
          <h1>{t("音乐创作")}</h1>
          <p className="muted">{t("M2 仅开放 text_to_music 歌曲与纯音乐；提交后每 5 秒查询原任务。")}</p>
        </div>
        <button type="button" className="button secondary" onClick={() => void refreshJobs()}>{t("刷新任务")}</button>
      </div>

      <div className="workspace-grid">
        <form className="panel form-panel" onSubmit={submit}>
          <fieldset disabled={busy || !auth.configured}>
            <label className="field">
              <span>{t("风格描述 caption")} <b>{Array.from(caption).length}/500</b></span>
              <textarea rows={4} value={caption} onChange={(event) => setCaption(event.target.value)} />
            </label>
            <div className="field-row">
              <label className="field"><span>{t("标题（可选）")}</span><input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
              <label className="check-field instrumental-toggle"><input type="checkbox" checked={instrumental} onChange={(event) => setInstrumental(event.target.checked)} />{t("纯音乐（不填写歌词）")}</label>
            </div>
            {!instrumental ? (
              <>
                <label className="field">
                  <span>{t("歌词（可选，留空由模型写词）")}</span>
                  <textarea ref={lyricsRef} rows={8} value={lyrics} onChange={(event) => setLyrics(event.target.value)} placeholder={locale === "zh" ? "[Verse]\n晚风轻轻吹\n\n[Chorus]\n把今天唱成歌" : "[Verse]\nThe evening breeze blows gently\n\n[Chorus]\nTurn today into a song"} />
                </label>
                <div className="lyric-tags" aria-label={t("歌曲结构")}>
                  {["Verse", "Chorus", "Instrumental", "Intro", "Outro", "Pre-Chorus", "Bridge", "Hook", "Drop"].map((tag) => (
                    <button key={tag} type="button" onClick={() => insertLyricTag(tag)}>{tag}</button>
                  ))}
                </div>
              </>
            ) : null}

            <details className="advanced">
              <summary>{t("高级参数")}</summary>
              <div className="advanced-body">
                <div className="field-row">
                  <label className="field"><span>{t("格式")}</span><select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value)}>{["wav", "mp3", "flac", "opus", "pcm"].map((format) => <option key={format}>{format}</option>)}</select></label>
                  <label className="field"><span>{t("采样率")}</span><select value={sampleRate} onChange={(event) => setSampleRate(Number(event.target.value))}><option value={0}>{t("原生")}</option>{[8000, 16000, 22050, 24000, 48000].map((rate) => <option key={rate} value={rate}>{rate} Hz</option>)}</select></label>
                  <label className="field"><span>{t("MP3 / Opus 比特率")}</span><input value={bitRate} onChange={(event) => setBitRate(event.target.value)} placeholder="128" inputMode="numeric" /></label>
                </div>
                <label className="check-field"><input type="checkbox" checked={lyricsRewrite} onChange={(event) => setLyricsRewrite(event.target.checked)} />{t("改写歌词")}</label>
                <label className="check-field"><input type="checkbox" checked={disableCaptionRewrite} onChange={(event) => setDisableCaptionRewrite(event.target.checked)} />{t("跳过 caption 自动改写")}</label>
                <div className="field-row">
                  <label className="field"><span>max_tokens</span><input type="number" min={1} max={32000} value={maxTokens} onChange={(event) => setMaxTokens(Number(event.target.value))} /></label>
                  <label className="field"><span>temperature</span><input type="number" min={0.01} max={2} step={0.01} value={temperature} onChange={(event) => setTemperature(Number(event.target.value))} /></label>
                </div>
                <div className="field-row">
                  <label className="field"><span>top_k</span><input type="number" min={1} max={1000} value={topK} onChange={(event) => setTopK(Number(event.target.value))} /></label>
                  <label className="field"><span>top_p</span><input type="number" min={0} max={1} step={0.01} value={topP} onChange={(event) => setTopP(Number(event.target.value))} /></label>
                  <label className="field"><span>repetition_penalty</span><input type="number" min={0.5} max={2} step={0.01} value={repetitionPenalty} onChange={(event) => setRepetitionPenalty(Number(event.target.value))} /></label>
                </div>
              </div>
            </details>

            {paid ? <label className="check-field paid-confirm"><input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />{t("我确认当前为按量付费渠道，本次音乐任务可能产生真实费用。")}</label> : null}
            <ErrorMessage error={error} fallback="音乐操作失败。" />
            {notice ? <p className="message notice">{translateText(notice)}</p> : null}
            <div className="submit-row">
              <button className="button primary" type="submit" disabled={busy || !auth.configured}>{busy ? t("正在提交…") : t("提交音乐任务")}</button>
              <ModelPicker options={MUSIC_MODEL_OPTIONS} value="stepaudio-3-music" disabled={busy || !auth.configured} />
            </div>
          </fieldset>
        </form>

        <aside className="panel result-panel">
          <div className="panel-title"><h2>{t("当前任务")}</h2>{activeJob ? <JobStatus status={activeJob.status} /> : null}</div>
          {activeJob ? (
            <div className="active-job">
              <h3>{activeJob.title || activeJob.caption}</h3>
              {activeJob.taskId ? <p className="muted">task_id：<code>{activeJob.taskId}</code></p> : null}
              {activeJob.status === "UNKNOWN" ? <p className="message warning">{activeJob.error ? translateText(activeJob.error) : t("提交结果不明，请不要重复提交。")}</p> : null}
              <p className="muted">{t("提交于")} {formatDate(locale, activeJob.createdAt)}</p>
              {(activeJob.status === "PENDING" || activeJob.status === "RUNNING") ? <p className="hint">{t("每 5 秒自动查询；取消本地等待不保证上游不计费。")}</p> : null}
              {activeJob.failureStage ? <p className="message error">{t("失败阶段：{stage}", { stage: activeJob.failureStage })}</p> : null}
              <button type="button" className="button secondary" disabled={busy || pollingStopped || activeJob.status === "FAILED" || activeJob.status === "UNKNOWN"} onClick={() => void queryNow()}>{t("立即查询")}</button>
              {activeJob.artifactId ? (() => {
                const artifact = artifacts.find((item) => item.id === activeJob.artifactId);
                return artifact ? <ArtifactPlayer artifact={artifact} /> : <p className="hint">{t("音频已保存，正在刷新历史。")}</p>;
              })() : null}
            </div>
          ) : <div className="empty-state"><div className="empty-icon">♫</div><h3>{t("尚未提交音乐任务")}</h3><p>{t("完整歌曲通常需要数十秒到数分钟。")}</p></div>}

          <div className="job-history">
            <h3>{t("任务历史")}</h3>
            {jobs.length ? jobs.map((job) => (
              <button key={job.id} type="button" className="job-row" onClick={() => { setActiveJob(job); setPollingStopped(false); }}>
                <div><strong>{job.title || job.caption}</strong><small>{formatDate(locale, job.createdAt)}</small></div>
                <JobStatus status={job.status} />
              </button>
            )) : <p className="hint">{t("暂无任务。")}</p>}
          </div>
        </aside>
      </div>
    </section>
  );
}
