import { useState } from "react";
import type { ArtifactMetadata, Voice } from "../../../src/shared/types";
import { audioUrl, downloadUrl } from "../api";
import { usePreferences } from "../preferences";
import { formatBytes, formatDate, formatDuration } from "../i18n";
import { voiceName } from "../voice-display";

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
  const matchedVoice = voices.find((voice) => (voice.upstreamId ?? voice.id) === artifact.voice);
  const displayVoiceName =
    artifact.voiceName ?? (matchedVoice ? voiceName(matchedVoice, locale) : undefined) ?? artifact.voice;
  const displayTitle =
    artifact.title ?? (kind === "gen" ? t("场景音频") : kind === "music" ? t("音乐作品") : displayVoiceName);
  const text = artifact.text?.trim();
  const collapsible = Boolean(text && text.length > 90);

  return (
    <article className="artifact-card">
      <div className="artifact-meta">
        <div>
          <strong title={artifact.voice}>{displayTitle}</strong>
          <span className="artifact-format">{artifact.request.responseFormat.toUpperCase()}</span>
          {kind !== "tts" ? <span className="artifact-kind">{kind.toUpperCase()}</span> : null}
          {duration !== null ? <span className="duration-badge">{formatDuration(locale, duration)}</span> : null}
        </div>
        <span>
          {formatDate(locale, artifact.createdAt)} · {formatBytes(locale, artifact.bytes)}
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
        {t("你的浏览器不支持音频播放。")}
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
