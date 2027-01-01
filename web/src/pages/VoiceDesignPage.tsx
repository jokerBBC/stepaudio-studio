import { useState, type FormEvent } from "react";
import type { AuthSnapshot, CustomVoiceRecord } from "../../../src/shared/types";
import { designVoicePreview, voicePreviewUrl } from "../api";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModelPicker } from "../components/ModelPicker";
import { GEN_MODEL_OPTIONS, TTS_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";

const inspirations = [
  "三十岁左右的女声，温暖低沉，语速偏慢，像深夜电台主持人。",
  "清爽的年轻男声，明亮自然，略带笑意，像旅行 Vlogger。",
  "专业女声旁白，字正腔圆，沉稳大气，适合纪录片与广告。",
  "飒爽女侠，干净利落，略带英气，台词有力量感。",
  "亲切的男声老师，耐心温和，讲解清晰，有感染力。",
  "活泼的女声，语速轻快，情绪明亮，像综艺主持人。",
];

const styles = [
  { label: "旁白", text: "专业旁白，字正腔圆，沉稳自然" },
  { label: "女侠", text: "飒爽女侠，干净利落，略带英气" },
  { label: "Vlogger", text: "轻快 Vlogger，自然亲切，口语化" },
  { label: "Host", text: "专业主持人，热情大气，控场感强" },
];

export function VoiceDesignPage({ auth, onChanged }: { auth: AuthSnapshot; onChanged: () => Promise<void> }) {
  const { t } = usePreferences();
  const [language, setLanguage] = useState("zh");
  const [name, setName] = useState("设计角色");
  const [description, setDescription] = useState("三十岁左右的女声，温暖低沉，语速偏慢，像深夜电台主持人。");
  const [sampleText, setSampleText] = useState("明天周末你有空不？咱俩去看电影，听说新上的那部喜剧片挺好笑。");
  const [officialVoiceId, setOfficialVoiceId] = useState("");
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<CustomVoiceRecord | null>(null);
  const paid = auth.route === "pay_as_you_go";
  const usesOfficialVoice = Boolean(officialVoiceId.trim());
  const modelOptions = usesOfficialVoice ? TTS_MODEL_OPTIONS : GEN_MODEL_OPTIONS;
  const modelId = usesOfficialVoice ? "stepaudio-3-tts" : "stepaudio-3-gen";

  function addStyle(text: string) {
    setDescription((current) => (current.includes(text) ? current : `${current.trim()}${current.trim() ? "，" : ""}${text}`.slice(0, 500)));
  }

  function inspire() {
    const next = inspirations[Math.floor(Math.random() * inspirations.length)];
    if (next) setDescription(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (paid && !confirmPaid) {
      setError(t("按量付费可能产生真实费用；生成前需要勾选确认。"));
      return;
    }
    const roleName = name.trim();
    if (!roleName) {
      setError(t("请填写角色名。"));
      return;
    }
    setBusy(true);
    try {
      const voice = await designVoicePreview({
        name: roleName,
        description,
        sample_text: sampleText,
        language,
        ...(officialVoiceId.trim() ? { official_voice_id: officialVoiceId.trim() } : {}),
        confirm_paid_api: confirmPaid,
      });
      setResult(voice);
      await onChanged();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page voice-design-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Voice library · Voice design</p>
          <h1>{t("声音设计")}</h1>
          <p className="muted">{t("用一段描述设计音色。")}</p>
        </div>
      </div>

      <div className="voice-design-layout">
        <form className="panel voice-design-form" onSubmit={submit}>
          <fieldset disabled={busy || !auth.configured}>
            <label className="field language-field">
              <span>{t("语言")}</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                <option value="zh">🇨🇳 {t("中文")}</option>
                <option value="en">🇺🇸 English</option>
                <option value="ja">🇯🇵 日本語</option>
                <option value="ko">🇰🇷 한국어</option>
              </select>
            </label>

            <label className="field">
              <span>{t("角色名")} <b>{Array.from(name).length}/20</b></span>
              <input value={name} maxLength={20} onChange={(event) => setName(event.target.value)} placeholder={t("例如：深夜电台")} />
            </label>

            <div className="voice-description-block">
              <div className="field-heading">
                <label htmlFor="voice-description">{t("音色描述")}</label>
                <span>{Array.from(description).length}/500</span>
              </div>
              <textarea
                id="voice-description"
                rows={7}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t("例如：三十岁左右的女声，温暖低沉，语速偏慢，像深夜电台主持人。")}
              />
              <div className="voice-style-row">
                <div className="voice-style-chips">
                  {styles.map((style) => (
                    <button key={style.label} type="button" onClick={() => addStyle(style.text)}>{style.label}</button>
                  ))}
                </div>
                <button type="button" className="inspiration-button" onClick={inspire}>✦ {t("来个灵感")}</button>
              </div>
            </div>

            <div className="voice-sample-block">
              <div className="field-heading">
                <label htmlFor="voice-sample">{t("试听文本")}</label>
                <span>{Array.from(sampleText).length}/500</span>
              </div>
              <textarea
                id="voice-sample"
                rows={5}
                value={sampleText}
                onChange={(event) => setSampleText(event.target.value)}
              />
            </div>

            <details className="advanced voice-design-advanced">
              <summary>{t("高级选项")}</summary>
              <div className="advanced-body">
                <label className="field">
                  <span>{t("官方音色 ID（可选）")}</span>
                  <input value={officialVoiceId} onChange={(event) => setOfficialVoiceId(event.target.value)} placeholder="voice-..." />
                </label>
                <p className="hint">{t("填写官方音色 ID 后，试听使用该 ID 的 TTS，保存的音色可直接用于语音合成；留空则使用 Gen 生成设计试听。")}</p>
              </div>
            </details>

            {paid ? <label className="check-field paid-confirm"><input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />{t("我确认当前为按量付费渠道，本次设计试听可能产生真实费用。")}</label> : null}
            <ErrorMessage error={error} fallback={t("音色设计试听失败。")} />
            <div className="submit-row">
              <button className="button primary" type="submit">{busy ? t("正在生成…") : t("生成设计试听")}</button>
              <ModelPicker options={modelOptions} value={modelId} disabled={busy || !auth.configured} />
            </div>
          </fieldset>
        </form>

        <aside className="panel voice-design-result">
          <div className="panel-title"><h2>{t("设计试听")}</h2>{result ? <span className="voice-source designed">{t("声音设计")}</span> : null}</div>
          {result ? (
            <div className="custom-voice-result">
              <h3>{result.name}</h3>
              <p className="muted">{result.description}</p>
              <audio controls preload="metadata" src={voicePreviewUrl(result.id)} />
              <p className={result.usableForTts ? "message notice" : "message warning"}>
                {result.usableForTts ? t("已绑定官方音色 ID，可用于 TTS。") : t("当前仅保存试听，不能直接用于 TTS。")}
              </p>
              <code>{result.upstreamId ?? result.id}</code>
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-icon">✧</div>
              <h3>{t("等待设计试听")}</h3>
              <p>{t("生成后会保存在音色库中，不会进入音频历史。")}</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
