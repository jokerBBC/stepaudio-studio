import { useEffect, useState, type FormEvent } from "react";
import type { AuthSnapshot, PublicConfig, Voice } from "../../../src/shared/types";
import { saveSettings } from "../api";
import { ErrorMessage } from "../components/ErrorMessage";
import { usePreferences } from "../preferences";
import { buildSettingsPayload, effectiveSettingsRegion, preservesConfiguredBaseUrl } from "../settings-payload";

function presetBaseUrl(route: PublicConfig["route"], region: AuthSnapshot["region"]): string {
  const origin = region === "overseas" ? "https://api.stepfun.ai" : "https://api.stepfun.com";
  return route === "step_plan" ? `${origin}/step_plan/v1` : `${origin}/v1`;
}

export function SettingsPage({
  config,
  auth,
  voices,
  onSaved,
}: {
  config: PublicConfig;
  auth: AuthSnapshot;
  voices: Voice[];
  onSaved: () => Promise<void>;
}) {
  const { locale, t, translateText } = usePreferences();
  const [route, setRoute] = useState(config.route);
  const [region, setRegion] = useState(config.region);
  const [outputDir, setOutputDir] = useState(config.outputDir);
  const [voice, setVoice] = useState(config.defaults.voice);
  const [responseFormat, setResponseFormat] = useState(config.defaults.responseFormat);
  const [sampleRate, setSampleRate] = useState<number>(config.defaults.sampleRate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setRoute(config.route);
    setRegion(config.region);
    setOutputDir(config.outputDir);
    setVoice(config.defaults.voice);
    setResponseFormat(config.defaults.responseFormat);
    setSampleRate(config.defaults.sampleRate);
  }, [config]);

  const effectiveRegion = effectiveSettingsRegion(config, auth, { route, region });
  const baseUrl = preservesConfiguredBaseUrl(config, { route, region }) && config.baseUrl
    ? config.baseUrl
    : presetBaseUrl(route, effectiveRegion);
  const regionNotice = region === "auto"
    ? auth.regionSource === "host"
      ? t("已从 Step Code 登录状态自动识别区域。")
      : auth.regionSource === "config"
        ? t("已从 Base URL 自动识别区域。")
        : t("未检测到 Step Code 区域提示，当前按国内处理；可手动选择区域。")
    : t("区域由手动设置固定。");
  const speechVoices = voices.filter((item) => item.usableForTts !== false);
  const knownVoice = speechVoices.some((item) => (item.upstreamId ?? item.id) === voice);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await saveSettings(buildSettingsPayload(config, {
        route,
        region,
        outputDir,
        voice,
        responseFormat,
        sampleRate,
      }));
      setNotice(config.authMode === "host_login"
        ? "设置已保存，登录凭据继续复用 Step Code 登录态。"
        : "设置已保存，独立 API 认证配置已保留。");
      await onSaved();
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
          <p className="eyebrow">Settings</p>
          <h1>{t("设置")}</h1>
          <p className="muted">{t("同一个账号的 Step Plan 与 API 调用复用该账号所属区域的 Key；区域默认跟随 Step Code 登录状态。")}</p>
        </div>
      </div>

      <form className="panel settings-panel" onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="settings-section">
            <h2>{t("登录与计费")}</h2>
            <div className="credential-note">
              <span className={`status-dot ${auth.configured ? "ok" : "warn"}`} />
              <div>
              <strong>{t(auth.configured
                ? config.authMode === "independent_api" ? "正在使用独立 API 配置" : "已复用 Step Code 登录凭据"
                : config.authMode === "independent_api" ? "独立 API 尚未配置" : "未检测到 Step Code 登录凭据")}</strong>
              <p>{t(config.authMode === "independent_api"
                ? "独立 API 配置已保留；Key 不会展示或写回前端。"
                : "无需手填 API Key；插件读取 Step Code 登录账号所属区域，国内与海外账号的 Key 不通用。")}</p>
              </div>
            </div>
            <div className="field-row">
              <label className="field">
                <span>{t("区域")}</span>
                <select value={region} onChange={(event) => setRegion(event.target.value as typeof region)}>
                  <option value="auto">{t("自动（跟随 Step Code）")}</option>
                  <option value="domestic">{t("国内")}</option>
                  <option value="overseas">{t("海外")}</option>
                </select>
              </label>
              <label className="field">
                <span>{t("计费渠道")}</span>
                <select value={route} onChange={(event) => setRoute(event.target.value as typeof route)}>
                  <option value="step_plan">Step Plan</option>
                  <option value="pay_as_you_go">{t("按量付费")}</option>
                </select>
              </label>
            </div>
            <p className="hint">
              {t("当前实际区域")}：{effectiveRegion === "domestic" ? t("国内") : t("海外")}。{regionNotice}
            </p>
            <label className="field">
              <span>{t("自动选择的 Base URL")}</span>
              <input value={baseUrl} readOnly />
            </label>
            <p className="hint">{t("插件不会在失败后静默切换账户、区域或渠道。按量付费每次生成前仍需显式确认费用。")}</p>
            {route === "pay_as_you_go" ? (
              <p className="message warning">{t("按量付费可能产生真实费用；生成前需要勾选确认。")}</p>
            ) : null}
          </div>

          <div className="settings-section">
            <h2>{t("输出与默认参数")}</h2>
            <label className="field">
              <span>{t("输出目录")}</span>
              <input value={outputDir} onChange={(event) => setOutputDir(event.target.value)} />
            </label>
            <div className="field-row">
              <label className="field">
                <span>{t("默认音色")}</span>
                <select value={voice} onChange={(event) => setVoice(event.target.value)}>
                  {speechVoices.map((item) => <option key={item.id} value={item.upstreamId ?? item.id}>{locale === "zh" ? item.name : (item.nameEn ?? item.name)}（{item.upstreamId ?? item.id}）</option>)}
                  {!knownVoice ? <option value={voice}>{voice}（{t("自定义")}）</option> : null}
                </select>
              </label>
              <label className="field">
                <span>{t("默认格式")}</span>
                <select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value as typeof responseFormat)}>
                  <option value="mp3">MP3</option>
                  <option value="wav">WAV</option>
                  <option value="flac">FLAC</option>
                  <option value="opus">Opus</option>
                  <option value="pcm">PCM</option>
                </select>
              </label>
              <label className="field">
                <span>{t("默认采样率")}</span>
                <select value={sampleRate} onChange={(event) => setSampleRate(Number(event.target.value))}>
                  {[8000, 16000, 22050, 24000, 48000].map((rate) => <option key={rate} value={rate}>{rate} Hz</option>)}
                </select>
              </label>
            </div>
            <p className="hint">{t("输出目录不能位于插件包内；所有音频先写临时文件，再以原子方式暴露。")}</p>
          </div>

          <ErrorMessage error={error} fallback="保存失败。" />
          {notice ? <p className="message notice">{translateText(notice)}</p> : null}
          <button className="button primary" type="submit">{busy ? t("正在保存…") : t("保存设置")}</button>
        </fieldset>
      </form>
    </section>
  );
}
