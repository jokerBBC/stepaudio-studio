import { useEffect, useMemo, useState } from "react";
import type { ArtifactMetadata, Voice, VoiceGroup } from "../../../src/shared/types";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { usePreferences } from "../preferences";
import { deleteCustomVoice, officialVoicePreviewUrl, voicePreviewUrl } from "../api";
import {
  VOICE_MOOD_LABELS,
  voiceDescription,
  voiceGroupLabel,
  voiceLanguageLabel,
  voiceMoodLabel,
  voiceName,
  voiceSearchText,
  voiceTagLabel,
} from "../voice-display";
import { loadFavoriteVoices, saveFavoriteVoices } from "../voice-preferences";
import { translatePlural } from "../i18n";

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
  const { locale, t } = usePreferences();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<VoiceGroup | "all">("all");
  const [mood, setMood] = useState<string>("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(loadFavoriteVoices);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const sync = () => {
      setFavorites(loadFavoriteVoices());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const libraryVoices = useMemo(
    () => voices.filter((voice) =>
      view === "scene"
        ? voice.source === "designed" && voice.usableForTts === false
        : voice.usableForTts !== false,
    ),
    [voices, view],
  );
  const groups = useMemo(
    () => [...new Set(libraryVoices.flatMap((voice) => voice.groups ?? []))],
    [libraryVoices],
  );
  const moods = useMemo(
    () => [...new Set(libraryVoices.flatMap((voice) => voice.tags))]
      .filter((tag) => Object.hasOwn(VOICE_MOOD_LABELS, tag)),
    [libraryVoices],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return libraryVoices
      .filter((voice) => view !== "tts" || group === "all" || voice.groups?.includes(group))
      .filter((voice) => view !== "tts" || mood === "all" || voice.tags.includes(mood))
      .filter((voice) => view !== "tts" || !favoritesOnly || favorites.includes(voice.upstreamId ?? voice.id))
      .filter((voice) => !needle || voiceSearchText(voice).includes(needle));
  }, [favorites, favoritesOnly, group, libraryVoices, mood, query, view]);

  function toggleFavorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter((item) => item !== id) : [id, ...favorites];
    setFavorites(next);
    saveFavoriteVoices(next);
  }

  function useVoice(voice: Voice) {
    onUseVoice(voice, voice.sampleText);
  }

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
        <label className="search-box">
          <span>{t("搜索")}</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("名称、标签或语言")} />
        </label>
      </div>

      <div className="voice-library-toolbar">
        <div className="history-filters voice-library-tabs" role="tablist" aria-label={t("音色库分类")}>
          <button type="button" role="tab" aria-selected={view === "tts"} className={view === "tts" ? "history-filter active" : "history-filter"} onClick={() => onViewChange("tts")}>
            {t("语音合成库")}
          </button>
          <button type="button" role="tab" aria-selected={view === "scene"} className={view === "scene" ? "history-filter active" : "history-filter"} onClick={() => onViewChange("scene")}>
            {t("场景角色预设库")}
          </button>
        </div>
        <span className="count-badge">{translatePlural(locale, filtered.length, "{count} 个音色")}</span>
      </div>

      {view === "tts" ? (
        <div className="voice-filter-row">
          <label className="field compact-field">
            <span>{t("情绪与风格")}</span>
            <select value={mood} onChange={(event) => setMood(event.target.value)}>
              <option value="all">{t("全部")}</option>
              {moods.map((item) => <option key={item} value={item}>{voiceMoodLabel(locale, item)}</option>)}
            </select>
          </label>
          <label className="field compact-field">
            <span>{t("使用场景")}</span>
            <select value={group} onChange={(event) => setGroup(event.target.value as VoiceGroup | "all")}>
              <option value="all">{t("全部")}</option>
              {groups.map((item) => <option key={item} value={item}>{voiceGroupLabel(locale, item)}</option>)}
            </select>
          </label>
          <button type="button" aria-pressed={favoritesOnly} className={favoritesOnly ? "button secondary active" : "button secondary"} onClick={() => setFavoritesOnly((value) => !value)}>★ {t("收藏")}</button>
        </div>
      ) : null}

      <div className="voice-grid">
        {filtered.map((voice) => {
          const id = voice.upstreamId ?? voice.id;
          const latest = artifacts.find((artifact) => artifact.voice === id);
          const scenePreset = view === "scene";
          const favorite = favorites.includes(id);
          return (
            <article className="panel voice-card" key={voice.id}>
              <div className="voice-avatar">{voiceName(voice, locale).slice(0, 1)}</div>
              <div className="voice-title">
                <h2>{voiceName(voice, locale)}</h2>
                <code>{id}</code>
                <span className={`voice-source ${voice.source}`}>
                  {voice.source === "builtin" ? t("官方") : voice.source === "designed" ? t("声音设计") : t("声音克隆")}
                </span>
                {!scenePreset ? (
                  <button type="button" className={favorite ? "voice-favorite active" : "voice-favorite"} aria-label={favorite ? t("取消收藏") : t("收藏")} aria-pressed={favorite} onClick={() => toggleFavorite(id)}>{favorite ? "★" : "☆"}</button>
                ) : null}
              </div>
              <p>{voiceDescription(voice, locale)}</p>
              <div className="tag-list">
                {[...voice.languages, ...voice.tags].map((tag) => <span className="tag" key={tag}>{voice.languages.includes(tag) ? voiceLanguageLabel(locale, tag) : voiceTagLabel(locale, tag)}</span>)}
              </div>
              {voice.groups?.length ? <div className="tag-list">{voice.groups.map((item) => <span className="tag" key={item}>{voiceGroupLabel(locale, item)}</span>)}</div> : null}
              <blockquote>{voice.sampleText}</blockquote>
              {voice.previewUrl ? (
                <div className="voice-preview">
                  <span>{t("官方试听")}</span>
                  <audio controls preload="none" aria-label={`${voiceName(voice, locale)} · ${t("官方试听")}`} src={officialVoicePreviewUrl(voice.id)}>{t("你的浏览器不支持音频播放。")}</audio>
                  <small>{t("试听官方样本不会触发生成或费用。")}</small>
                </div>
              ) : voice.previewAvailable ? (
                <div className="voice-preview">
                  <span>{t("默认试听")}</span>
                  <audio controls preload="none" aria-label={`${voiceName(voice, locale)} · ${t("默认试听")}`} src={voicePreviewUrl(voice.id)}>{t("你的浏览器不支持音频播放。")}</audio>
                </div>
              ) : latest ? (
                <ArtifactPlayer artifact={latest} voices={voices} />
              ) : (
                <p className="hint">{t("尚无本地试听结果。载入文案后生成一段即可试听。")}</p>
              )}
              <div className="voice-actions">
                {scenePreset ? (
                  <>
                    <button className="button primary" type="button" onClick={onOpenScene}>{t("去场景选择")}</button>
                    <span className="hint">{t("在场景音频的角色编辑器中可选择此预设。")}</span>
                  </>
                ) : (
                  <>
                    <button className="button primary" type="button" disabled={voice.usableForTts === false} onClick={() => useVoice(voice)}>{t("用于合成")}</button>
                    <button className="button secondary" type="button" onClick={() => useVoice(voice)}>{t("载入试听文案")}</button>
                  </>
                )}
                {voice.source !== "builtin" ? (
                  <button className="button danger" type="button" onClick={() => {
                    if (window.confirm(t("确定删除这个自定义音色吗？"))) {
                      void deleteCustomVoice(voice.id).then(() => onChanged()).catch((caught) => setError(caught));
                    }
                  }}>{t("删除")}</button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
      <ErrorMessage error={error} fallback="删除音色失败。" />
      {filtered.length === 0 ? <div className="panel empty-state"><h3>{t("没有匹配的音色")}</h3><p>{t("试试“温暖”“故事”或音色 ID。")}</p></div> : null}
    </section>
  );
}
