import { useMemo, useState } from "react";
import type { ArtifactMetadata, Voice } from "../../../src/shared/types";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { usePreferences } from "../preferences";
import { deleteCustomVoice } from "../api";

export function VoicesPage({
  voices,
  artifacts,
  view,
  onViewChange,
  onUseVoice,
  onOpenScene,
  onChanged,
}: {
  voices: Voice[];
  artifacts: ArtifactMetadata[];
  view: "tts" | "scene";
  onViewChange: (view: "tts" | "scene") => void;
  onUseVoice: (voice: Voice, sampleText: string) => void;
  onOpenScene: () => void;
  onChanged: () => Promise<void>;
}) {
  const { t } = usePreferences();
  const [query, setQuery] = useState("");
  const [error, setError] = useState<unknown>(null);
  const libraryVoices = useMemo(
    () => voices.filter((voice) =>
      view === "scene"
        ? voice.source === "designed" && voice.usableForTts === false
        : voice.usableForTts !== false,
    ),
    [voices, view],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return libraryVoices;
    return libraryVoices.filter((voice) =>
      [voice.id, voice.upstreamId, voice.name, voice.description, ...voice.tags].filter(Boolean).join(" ").toLowerCase().includes(needle),
    );
  }, [libraryVoices, query]);

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Voices</p>
          <h1>{t("音色库")}</h1>
          <p className="muted">
            {view === "tts"
              ? t("官方音色与正式克隆音色，可直接用于语音合成。")
              : t("由声音设计生成的角色预设，可在场景音频中直接选择。")}
          </p>
        </div>
        <div className="voice-library-tools">
          <label className="search-box">
            <span>{t("搜索")}</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("名称、标签或语言")} />
          </label>
          <span className="count-badge">{filtered.length} 个</span>
        </div>
      </div>

      <div className="history-filters" role="tablist" aria-label={t("音色库分类")}>
        <button
          type="button"
          role="tab"
          aria-selected={view === "tts"}
          className={view === "tts" ? "history-filter active" : "history-filter"}
          onClick={() => onViewChange("tts")}
        >
          {t("语音合成库")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "scene"}
          className={view === "scene" ? "history-filter active" : "history-filter"}
          onClick={() => onViewChange("scene")}
        >
          {t("场景角色预设库")}
        </button>
      </div>

      <div className="voice-grid">
        {filtered.map((voice) => {
          const latest = artifacts.find((artifact) => artifact.voice === (voice.upstreamId ?? voice.id));
          const scenePreset = view === "scene";
          return (
            <article className="panel voice-card" key={voice.id}>
              <div className="voice-avatar">{voice.name.slice(0, 1)}</div>
              <div className="voice-title">
                <h2>{voice.name}</h2>
                <code>{voice.upstreamId ?? voice.id}</code>
                <span className={`voice-source ${voice.source}`}>
                  {voice.source === "builtin" ? t("官方") : voice.source === "designed" ? t("声音设计") : t("声音克隆")}
                </span>
              </div>
              <p>{voice.description}</p>
              <div className="tag-list">
                {[...voice.languages, ...voice.tags].map((tag) => <span className="tag" key={tag}>{tag}</span>)}
              </div>
              <blockquote>{voice.sampleText}</blockquote>
              {voice.previewAvailable ? (
                <div className="voice-preview">
                  <span>{t("默认试听")}</span>
                  <audio controls preload="metadata" src={`/api/voices/${encodeURIComponent(voice.id)}/preview`}>
                    你的浏览器不支持音频播放。
                  </audio>
                </div>
              ) : latest ? (
                <ArtifactPlayer artifact={latest} voices={voices} />
              ) : (
                <p className="hint">尚无本地试听结果。载入文案后生成一段即可试听。</p>
              )}
              <div className="voice-actions">
                {scenePreset ? (
                  <>
                    <button className="button primary" type="button" onClick={onOpenScene}>{t("去场景选择")}</button>
                    <span className="hint">{t("在场景音频的角色编辑器中可选择此预设。")}</span>
                  </>
                ) : (
                  <>
                    <button className="button primary" type="button" disabled={voice.usableForTts === false} onClick={() => onUseVoice(voice, voice.sampleText)}>
                      {t("用于合成")}
                    </button>
                    <button className="button secondary" type="button" onClick={() => onUseVoice(voice, voice.sampleText)}>
                      {t("载入试听文案")}
                    </button>
                  </>
                )}
                {voice.source !== "builtin" ? (
                  <button
                    className="button danger"
                    type="button"
                    onClick={() => {
                      if (window.confirm(t("确定删除这个自定义音色吗？"))) {
                        void deleteCustomVoice(voice.id)
                          .then(() => onChanged())
                          .catch((caught) => setError(caught));
                      }
                    }}
                  >
                    {t("删除")}
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
      <ErrorMessage error={error} fallback={t("删除音色失败。")} />
      {filtered.length === 0 ? <div className="panel empty-state"><h3>{t("没有匹配的音色")}</h3><p>{t("试试“温暖”“故事”或音色 ID。")}</p></div> : null}
    </section>
  );
}
