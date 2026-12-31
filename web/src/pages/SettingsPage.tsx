import { useEffect, useState, type FormEvent } from "react";
import type { AuthSnapshot, PublicConfig, Voice } from "../../../src/shared/types";
import { ApiError, saveSettings } from "../api";
import { usePreferences } from "../preferences";

function presetBaseUrl(route: PublicConfig["route"], region: PublicConfig["region"]): string {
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
  const { t } = usePreferences();
  const [route, setRoute] = useState(config.route);
  const [region, setRegion] = useState(config.region);
  const [outputDir, setOutputDir] = useState(config.outputDir);
  const [voice, setVoice] = useState(config.defaults.voice);
  const [responseFormat, setResponseFormat] = useState(config.defaults.responseFormat);
  const [sampleRate, setSampleRate] = useState<number>(config.defaults.sampleRate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setRoute(config.route);
    setRegion(config.region);
    setOutputDir(config.outputDir);
    setVoice(config.defaults.voice);
    setResponseFormat(config.defaults.responseFormat);
    setSampleRate(config.defaults.sampleRate);
  }, [config]);

  const baseUrl = presetBaseUrl(route, region);
  const speechVoices = voices.filter((item) => item.usableForTts !== false);
  const knownVoice = speechVoices.some((item) => (item.upstreamId ?? item.id) === voice);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await saveSettings({
        auth_mode: "host_login",
        route,
        region,
        base_url: null,
        output_dir: outputDir.trim(),
        defaults: {
          voice: voice.trim(),
          response_format: responseFormat,
          sample_rate: sampleRate,
        },
      });
      setNotice("设置已保存，登录凭据继续复用 Step Code 登录态。");
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "保存失败。");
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
          <p className="muted">{t("Step Plan 与按量付费复用同一个 Step Code 登录 Key，只切换区域与计费 URL。")}</p>
        </div>
      </div>

      <form className="panel settings-panel" onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="settings-section">
            <h2>{t("登录与计费")}</h2>
            <div className="credential-note">
              <span className={`status-dot ${auth.configured ? "ok" : "warn"}`} />
              <div>
                <strong>{t(auth.configured ? "已复用 Step Code 登录凭据" : "未检测到 Step Code 登录凭据")}</strong>
                <p>{t("无需手填 API Key；Step Plan、按量付费、国内和海外使用同一个登录 Key。")}</p>
              </div>
            </div>
            <div className="field-row">
              <label className="field">
                <span>{t("区域")}</span>
                <select value={region} onChange={(event) => setRegion(event.target.value as typeof region)}>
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
                  {speechVoices.map((item) => <option key={item.id} value={item.upstreamId ?? item.id}>{item.name}（{item.upstreamId ?? item.id}）</option>)}
                  {!knownVoice ? <option value={voice}>{voice}（自定义）</option> : null}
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

          {error ? <p className="message error">{error}</p> : null}
          {notice ? <p className="message notice">{notice}</p> : null}
          <button className="button primary" type="submit">{busy ? t("正在保存…") : t("保存设置")}</button>
        </fieldset>
      </form>
    </section>
  );
}
