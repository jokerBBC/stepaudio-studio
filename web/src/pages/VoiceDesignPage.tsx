import { useState, type FormEvent } from "react";
import type { AuthSnapshot, CustomVoiceRecord } from "../../../src/shared/types";
import { designVoicePreview, voicePreviewUrl } from "../api";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModelPicker } from "../components/ModelPicker";
import { GEN_MODEL_OPTIONS, TTS_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";
import type { MessageKey } from "../i18n";

const inspirations = [
  { zh: "三十岁左右的女声，温暖低沉，语速偏慢，像深夜电台主持人。", en: "A woman in her thirties, warm and low, speaking slowly like a late-night radio host." },
  { zh: "清爽的年轻男声，明亮自然，略带笑意，像旅行 Vlogger。", en: "A fresh young male voice, bright and natural with a slight smile, like a travel vlogger." },
  { zh: "专业女声旁白，字正腔圆，沉稳大气，适合纪录片与广告。", en: "A professional female narrator with clear diction, steady and grand, ideal for documentaries and ads." },
  { zh: "飒爽女侠，干净利落，略带英气，台词有力量感。", en: "A spirited heroine, crisp and capable, slightly bold, with powerful dialogue." },
  { zh: "亲切的男声老师，耐心温和，讲解清晰，有感染力。", en: "A friendly male teacher, patient and warm, with clear and engaging explanations." },
  { zh: "活泼的女声，语速轻快，情绪明亮，像综艺主持人。", en: "A lively female voice, quick-paced and bright, like a variety show host." },
];

const styles = [
  { label: "旁白" as MessageKey, text: "专业旁白，字正腔圆，沉稳自然", textEn: "Professional narration, clear diction, steady and natural" },
  { label: "女侠" as MessageKey, text: "飒爽女侠，干净利落，略带英气", textEn: "Spirited heroine, crisp and capable, slightly bold" },
  { label: "Vlogger" as MessageKey, text: "轻快 Vlogger，自然亲切，口语化", textEn: "Lively vlogger, natural and friendly, conversational" },
  { label: "主持人" as MessageKey, text: "专业主持人，热情大气，控场感强", textEn: "Professional host, warm and grand, strong stage control" },
];

export function VoiceDesignPage({ auth, onChanged }: { auth: AuthSnapshot; onChanged: () => Promise<void> }) {
  const { locale, t } = usePreferences();
  const [language, setLanguage] = useState("zh");
  const [name, setName] = useState(locale === "zh" ? "设计角色" : "Designed role");
  const [description, setDescription] = useState(inspirations[0]![locale]);
  const [sampleText, setSampleText] = useState(locale === "zh"
    ? "明天周末你有空不？咱俩去看电影，听说新上的那部喜剧片挺好笑。"
    : "Are you free this weekend? Let's go to the movies. I heard the new comedy is really funny.");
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
    setDescription((current) => (current.includes(text) ? current : `${current.trim()}${current.trim() ? (locale === "zh" ? "，" : ", ") : ""}${text}`.slice(0, 500)));
  }

  function inspire() {
    const next = inspirations[Math.floor(Math.random() * inspirations.length)];
    if (next) setDescription(next[locale]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (paid && !confirmPaid) {
      setError("按量付费可能产生真实费用；生成前需要勾选确认。");
      return;
    }
    const roleName = name.trim();
    if (!roleName) {
      setError("请填写角色名。");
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
                <option value="ja">🇯🇵 {t("日语")}</option>
                <option value="ko">🇰🇷 {t("韩语")}</option>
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
                    <button key={style.label} type="button" onClick={() => addStyle(locale === "zh" ? style.text : style.textEn)}>{t(style.label)}</button>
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
            <ErrorMessage error={error} fallback="音色设计试听失败。" />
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
