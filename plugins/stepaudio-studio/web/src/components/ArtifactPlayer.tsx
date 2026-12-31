import { useState } from "react";
import type { ArtifactMetadata, Voice } from "../../../src/shared/types";
import { audioUrl, downloadUrl } from "../api";
import { usePreferences } from "../preferences";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

export function formatDate(value: string, locale: "zh" | "en" = "zh"): string {
  return new Date(value).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", { hour12: false });
}

export function ArtifactPlayer({
  artifact,
  voices = [],
  onDelete,
}: {
  artifact: ArtifactMetadata;
  voices?: Voice[];
  onDelete?: (id: string) => void;
}) {
  const { locale, t } = usePreferences();
  const [duration, setDuration] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const kind = artifact.kind ?? "tts";
  const voiceName =
    artifact.voiceName ?? voices.find((voice) => (voice.upstreamId ?? voice.id) === artifact.voice)?.name ?? artifact.voice;
  const displayTitle =
    artifact.title ?? (kind === "gen" ? t("场景音频") : kind === "music" ? t("音乐作品") : voiceName);
  const text = artifact.text?.trim();
  const collapsible = Boolean(text && text.length > 90);

  return (
    <article className="artifact-card">
      <div className="artifact-meta">
        <div>
          <strong title={artifact.voice}>{displayTitle}</strong>
          <span className="artifact-format">{artifact.request.responseFormat.toUpperCase()}</span>
          {kind !== "tts" ? <span className="artifact-kind">{kind.toUpperCase()}</span> : null}
          {duration !== null ? <span className="duration-badge">{formatDuration(duration)}</span> : null}
        </div>
        <span>
          {formatDate(artifact.createdAt, locale)} · {formatBytes(artifact.bytes)}
        </span>
      </div>

      {text ? (
        <div className="artifact-text">
          <p className={collapsible && !expanded ? "clamped" : ""}>{text}</p>
          {collapsible ? (
            <button className="text-toggle" type="button" onClick={() => setExpanded((value) => !value)}>
              {expanded ? t("收起文本") : t("展开文本")}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="old-text">{t("旧版本未记录音频文本")}</p>
      )}

      <audio
        controls
        preload="metadata"
        src={audioUrl(artifact.id)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
      >
        你的浏览器不支持音频播放。
      </audio>
      <div className="artifact-actions">
        <a className="button secondary" href={downloadUrl(artifact.id)} download>
          {t("下载音频")}
        </a>
        {onDelete ? (
          <button
            className="button danger"
            type="button"
            onClick={() => {
              if (window.confirm(t("确定删除这条音频历史吗？文件也会从输出目录删除。"))) {
                onDelete(artifact.id);
              }
            }}
          >
            {t("删除")}
          </button>
        ) : null}
      </div>
    </article>
  );
}
