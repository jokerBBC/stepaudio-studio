import { useMemo, useState } from "react";
import type { ArtifactMetadata, TranscriptRecord, Voice } from "../../../src/shared/types";
import { api } from "../api";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { usePreferences } from "../preferences";
import { formatDate, translatePlural, type MessageKey } from "../i18n";

type HistoryFilter = "tts" | "gen" | "music" | "asr";

const filters: { id: HistoryFilter; label: MessageKey }[] = [
  { id: "tts", label: "语音合成" },
  { id: "gen", label: "场景音频" },
  { id: "music", label: "音乐创作" },
  { id: "asr", label: "语音识别" },
];

function TranscriptCard({ record }: { record: TranscriptRecord }) {
  const { locale, t, translateText } = usePreferences();
  const [notice, setNotice] = useState<string | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(record.text);
      setNotice("已复制");
    } catch {
      setNotice("复制失败");
    }
  }
  function download() {
    const blob = new Blob([record.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${record.sourceName}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }
  return (
    <article className="panel transcript-card">
      <div className="artifact-meta">
        <div><strong>{record.sourceName}</strong><span className="artifact-kind">ASR</span></div>
        <span>{formatDate(locale, record.createdAt)} · {record.language}</span>
      </div>
      <p className="transcript-text">{record.text || t("（空文本）")}</p>
      {record.segments.length ? (
        <div className="segment-list">
          {record.segments.map((segment, index) => (
            <div className="segment-row" key={`${segment.startTime ?? index}-${index}`}>
              <span>{segment.startTime !== undefined ? `${segment.startTime.toFixed(1)}s` : "–"}{segment.endTime !== undefined ? `–${segment.endTime.toFixed(1)}s` : ""}</span>
              <p>{segment.text}</p>
            </div>
          ))}
        </div>
      ) : null}
      <div className="artifact-actions">
        <button type="button" className="button secondary" onClick={() => void copy()}>{t("复制文本")}</button>
        <button type="button" className="button secondary" onClick={download}>{t("下载 TXT")}</button>
        {notice ? <span className="hint">{translateText(notice)}</span> : null}
      </div>
    </article>
  );
}

export function HistoryPage({
  artifacts,
  transcripts,
  voices,
  onDeleted,
}: {
  artifacts: ArtifactMetadata[];
  transcripts: TranscriptRecord[];
  voices: Voice[];
  onDeleted: (id: string) => void;
}) {
  const { locale, t } = usePreferences();
  const [filter, setFilter] = useState<HistoryFilter>("tts");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const visibleArtifacts = useMemo(
    () => (filter === "asr" ? [] : artifacts.filter((artifact) => (artifact.kind ?? "tts") === filter)),
    [artifacts, filter],
  );
  const visibleTranscripts = useMemo(
    () => (filter === "asr" ? transcripts : []),
    [transcripts, filter],
  );
  const total = filter === "asr" ? transcripts.length : artifacts.filter((artifact) => (artifact.kind ?? "tts") === filter).length;

  async function remove(id: string) {
    setDeleting(id);
    setError(null);
    try {
      await api(`/api/artifacts/${encodeURIComponent(id)}`, { method: "DELETE" });
      onDeleted(id);
    } catch (caught) {
      setError(caught);
    } finally {
      setDeleting(null);
    }
  }

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>{t("历史与下载")}</h1>
          <p className="muted">{t("按功能查看音频与转写记录；删除音频时会同时移除 sidecar。")}</p>
        </div>
        <span className="count-badge">{translatePlural(locale, total, "{count} 条")}</span>
      </div>

      <div className="history-filters" role="tablist" aria-label={t("历史分类")}>
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={filter === item.id}
            className={filter === item.id ? "history-filter active" : "history-filter"}
            onClick={() => setFilter(item.id)}
          >
            {t(item.label)}
          </button>
        ))}
      </div>

      <ErrorMessage error={error} fallback="删除失败。" />
      {visibleArtifacts.length ? (
        <div className="history-grid">
          {visibleArtifacts.map((artifact) => (
            <div key={artifact.id} className={deleting === artifact.id ? "is-deleting" : ""}>
              <ArtifactPlayer artifact={artifact} voices={voices} onDelete={remove} />
            </div>
          ))}
        </div>
      ) : null}
      {visibleTranscripts.length ? (
        <div className="history-grid transcript-history-grid">
          {visibleTranscripts.map((record) => <TranscriptCard key={record.id} record={record} />)}
        </div>
      ) : null}
      {!visibleArtifacts.length && !visibleTranscripts.length ? (
        <div className="panel empty-state">
          <div className="empty-icon">▤</div>
          <h3>{t("该分类还没有记录")}</h3>
          <p>{t("生成音频或完成转写后，记录会出现在这里。")}</p>
        </div>
      ) : null}
    </section>
  );
}
