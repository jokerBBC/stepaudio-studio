import { useCallback, useEffect, useState } from "react";
import type { ArtifactMetadata, TranscriptRecord, Voice } from "../../src/shared/types";
import {
  exchangeSession,
  loadArtifacts,
  loadStatus,
  loadTranscripts,
  loadVoices,
  type StatusResponse,
} from "./api";
import { ErrorMessage } from "./components/ErrorMessage";
import { TtsPage } from "./pages/TtsPage";
import { GenPage } from "./pages/GenPage";
import { MusicPage } from "./pages/MusicPage";
import { AsrPage } from "./pages/AsrPage";
import { VoicesPage } from "./pages/VoicesPage";
import { VoiceDesignPage } from "./pages/VoiceDesignPage";
import { VoiceClonePage } from "./pages/VoiceClonePage";
import { HistoryPage } from "./pages/HistoryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { usePreferences } from "./preferences";
import type { MessageKey } from "./i18n";
import "./styles.css";

type Tab = "tts" | "gen" | "music" | "asr" | "voices" | "voice-design" | "voice-clone" | "history" | "settings";
type VoiceLibraryView = "tts" | "scene";
type Phase = "loading" | "ready" | "error";

const tabs: { id: Tab; label: MessageKey; icon: string }[] = [
  { id: "tts", label: "语音合成", icon: "◖" },
  { id: "gen", label: "场景音频", icon: "≋" },
  { id: "music", label: "音乐创作", icon: "♫" },
  { id: "asr", label: "语音识别", icon: "文" },
  { id: "voices", label: "音色库", icon: "◎" },
  { id: "history", label: "历史", icon: "▤" },
  { id: "settings", label: "设置", icon: "⚙" },
];

function initialTab(): Tab {
  const value = new URLSearchParams(window.location.search).get("tab");
  const valid: Tab[] = [...tabs.map((tab) => tab.id), "voice-design", "voice-clone"];
  return valid.includes(value as Tab) ? (value as Tab) : "tts";
}

function initialLibraryView(): VoiceLibraryView {
  return new URLSearchParams(window.location.search).get("library") === "scene" ? "scene" : "tts";
}

export default function App() {
  const { locale, theme, setLocale, toggleTheme, t } = usePreferences();
  const [phase, setPhase] = useState<Phase>("loading");
  const [fatal, setFatal] = useState<unknown>(null);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [artifacts, setArtifacts] = useState<ArtifactMetadata[]>([]);
  const [transcripts, setTranscripts] = useState<TranscriptRecord[]>([]);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [libraryView, setLibraryView] = useState<VoiceLibraryView>(initialLibraryView);
  const [draft, setDraft] = useState<{ voice: string; text: string; nonce: number } | null>(null);

  const bootstrap = useCallback(async () => {
    setPhase("loading");
    setFatal(null);
    try {
      const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (token) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        await exchangeSession(token);
      }
      const [nextStatus, nextVoices, nextArtifacts, nextTranscripts] = await Promise.all([
        loadStatus(),
        loadVoices(),
        loadArtifacts(),
        loadTranscripts(),
      ]);
      setStatus(nextStatus);
      setVoices(nextVoices);
      setArtifacts(nextArtifacts);
      setTranscripts(nextTranscripts);
      setPhase("ready");
    } catch (error) {
      setFatal(error);
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const refreshStatus = useCallback(async () => {
    const next = await loadStatus();
    setStatus(next);
  }, []);

  const refreshVoices = useCallback(async () => {
    setVoices(await loadVoices());
  }, []);

  const generated = useCallback((next: ArtifactMetadata[]) => {
    setArtifacts((current) => {
      const ids = new Set(next.map((item) => item.id));
      return [...next, ...current.filter((item) => !ids.has(item.id))];
    });
  }, []);

  function useVoice(voice: Voice, sampleText: string) {
    setDraft({ voice: voice.upstreamId ?? voice.id, text: sampleText, nonce: Date.now() });
    setTab("tts");
  }

  function openVoiceLibrary(view: VoiceLibraryView) {
    setLibraryView(view);
    setTab("voices");
  }

  if (phase === "loading") {
    return (
      <main className="boot-screen">
        <div className="brand-mark">S</div>
        <h1>StepAudio Studio</h1>
        <p>{t("正在连接本地工作台…")}</p>
      </main>
    );
  }

  if (phase === "error" || !status) {
    return (
      <main className="boot-screen">
        <div className="brand-mark">S</div>
        <h1>StepAudio Studio</h1>
        <ErrorMessage error={fatal} fallback="无法连接本地工作台。请通过 workbench_open 返回的链接重新打开。" />
        <p className="muted">{t("请使用 MCP 工具 workbench_open 返回的本机 URL；不要分享含票据的链接。")}</p>
        <button className="button primary" type="button" onClick={() => void bootstrap()}>{t("重试")}</button>
      </main>
    );
  }

  const { auth, config } = status;
  const authTone = !auth.configured ? "warn" : auth.route === "pay_as_you_go" ? "paid" : "ok";
  const independent = auth.authMode === "independent_api";
  const authTitle: MessageKey = independent
    ? !auth.configured
      ? "独立 API 尚未配置"
      : auth.region === "domestic" ? "独立 API（国内）" : "独立 API（海外）"
    : !auth.configured
      ? "未登录"
      : auth.route === "step_plan"
        ? auth.region === "domestic" ? "Step Plan（国内）" : "Step Plan（海外）"
        : auth.region === "domestic" ? "API Key 按量付费（国内）" : "API Key 按量付费（海外）";
  const authSubtitle: MessageKey = independent
    ? !auth.configured
      ? "请配置独立 API 凭据"
      : "使用中"
    : !auth.configured
      ? "请先登录 Step Code"
      : auth.route === "step_plan"
        ? "已登录"
        : "使用中";
  const activeNavTab: Tab = tab === "voice-design" ? "gen" : tab === "voice-clone" ? "tts" : tab;

  return (
    <div className="app-shell">
      {config.version.includes("preview") ? (
        <div className="preview-banner" role="status">
          {t("UI Preview · Mock 数据 · 不会调用真实 API")}
        </div>
      ) : null}
      <header className="app-header">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div>
            <h1>StepAudio Studio</h1>
            <p>{t("StepAudio 3 · 本地创作工作台")}</p>
          </div>
        </div>
      </header>

      <div className="app-body">
        <nav className="sidebar" aria-label={t("工作台导航")}>
          <div className="sidebar-nav">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                className={activeNavTab === item.id ? "nav-item active" : "nav-item"}
                onClick={() => setTab(item.id)}
              >
                <span className="nav-icon">{item.icon}</span>
                {t(item.label)}
              </button>
            ))}
          </div>
          <div className="preference-controls">
            <button type="button" className="preference-button" onClick={toggleTheme} title={t(theme === "dark" ? "切换暖色主题" : "切换深色主题")}>
              <span>{theme === "dark" ? "◐" : "☀"}</span>
              <small>{theme === "dark" ? t("切换暖色主题") : t("切换深色主题")}</small>
            </button>
            <div className="language-switch" role="group" aria-label={t("语言切换")}>
              <button type="button" className={locale === "zh" ? "active" : ""} onClick={() => setLocale("zh")}>文</button>
              <button type="button" className={locale === "en" ? "active" : ""} onClick={() => setLocale("en")}>EN</button>
            </div>
          </div>
          <div className={`sidebar-auth ${authTone}`}>
            <span className="status-dot" />
            <div>
              <strong>{t(authTitle)}</strong>
              <small>{t(authSubtitle)}</small>
            </div>
          </div>
        </nav>

        <main className="content">
          {tab === "tts" ? (
            <TtsPage
              config={config}
              auth={auth}
              voices={voices}
              onGenerated={generated}
              draft={draft}
              onOpenClone={() => setTab("voice-clone")}
              onOpenLibrary={() => openVoiceLibrary("tts")}
            />
          ) : null}
          {tab === "gen" ? (
            <GenPage
              auth={auth}
              voices={voices}
              onGenerated={generated}
              onOpenDesign={() => setTab("voice-design")}
              onOpenLibrary={() => openVoiceLibrary("scene")}
            />
          ) : null}
          {tab === "music" ? <MusicPage auth={auth} artifacts={artifacts} onGenerated={generated} /> : null}
          {tab === "asr" ? <AsrPage auth={auth} /> : null}
          {tab === "voices" ? (
            <VoicesPage
              voices={voices}
              artifacts={artifacts}
              view={libraryView}
              onViewChange={setLibraryView}
              onUseVoice={useVoice}
              onOpenScene={() => setTab("gen")}
              onChanged={refreshVoices}
            />
          ) : null}
          {tab === "voice-design" ? <VoiceDesignPage auth={auth} onChanged={refreshVoices} /> : null}
          {tab === "voice-clone" ? <VoiceClonePage auth={auth} voices={voices} onChanged={refreshVoices} /> : null}
          {tab === "history" ? (
            <HistoryPage
              artifacts={artifacts}
              transcripts={transcripts}
              voices={voices}
              onDeleted={(id) => setArtifacts((current) => current.filter((item) => item.id !== id))}
            />
          ) : null}
          {tab === "settings" ? <SettingsPage config={config} auth={auth} voices={voices} onSaved={async () => { await Promise.all([refreshStatus(), refreshVoices()]); }} /> : null}
        </main>
      </div>

      <footer className="app-footer">
        <span>{t("M3 · TTS · Gen · Music · ASR · Voices · 仅监听 127.0.0.1")}</span>
        <span>{t("Node.js 20+ · v{version}", { version: config.version })}</span>
      </footer>
    </div>
  );
}
