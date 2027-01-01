import { useState, type FormEvent } from "react";
import type { ArtifactMetadata, AuthSnapshot, Voice } from "../../../src/shared/types";
import { generateGen, type GenResponse } from "../api";
import { ArtifactPlayer } from "../components/ArtifactPlayer";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModelPicker } from "../components/ModelPicker";
import { GEN_MODEL_OPTIONS } from "../models";
import { usePreferences } from "../preferences";
import { translateWarnings } from "../i18n";

interface RoleRow {
  id: string;
  presetId: string;
  name: string;
  description: string;
}

interface ScriptRow {
  id: string;
  type: "dialogue" | "sound";
  speaker: string;
  text: string;
}

const examples = [
  {
    name: "雨夜便利店",
    nameEn: "Rainy convenience store",
    instruction: "雨夜便利店，门口风铃与雨声，温暖安静。",
    instructionEn: "A convenience store on a rainy night, with a doorbell and rain, warm and quiet.",
    roles: [{ name: "店员", description: "年轻女声，亲切自然，语速稍慢" }],
    rolesEn: [{ name: "Clerk", description: "Young female voice, warm and natural, slightly slow" }],
    scripts: [
      { type: "sound" as const, text: "[雨声与店门风铃]" },
      { type: "dialogue" as const, speaker: "店员", text: "（轻声）欢迎光临，今天辛苦了。" },
    ],
    scriptsEn: [
      { type: "sound" as const, text: "[Rain and the convenience store doorbell]" },
      { type: "dialogue" as const, speaker: "Clerk", text: "(Softly) Welcome. You must be tired today." },
    ],
  },
  {
    name: "午夜机坪",
    nameEn: "Midnight apron",
    instruction: "夜间机场停机坪，引擎低鸣，专业冷静。",
    instructionEn: "An airport apron at midnight, engines humming, professional and calm.",
    roles: [
      { name: "地勤", description: "干练男声，语速快，略提高音量" },
      { name: "机长", description: "沉稳男声，带无线电电子压缩感" },
    ],
    rolesEn: [
      { name: "Ground crew", description: "Capable male voice, fast pace, slightly raised volume" },
      { name: "Captain", description: "Steady male voice with a compressed radio effect" },
    ],
    scripts: [
      { type: "sound" as const, text: "[客机 APU 高频呜鸣与牵引车引擎]" },
      { type: "dialogue" as const, speaker: "地勤", text: "（对着通话器）检查完毕，可以推出。" },
      { type: "dialogue" as const, speaker: "机长", text: "（无线电话音）收到，请求后推许可。" },
    ],
    scriptsEn: [
      { type: "sound" as const, text: "[Aircraft APU high-frequency hum and tug engine]" },
      { type: "dialogue" as const, speaker: "Ground crew", text: "(Into the radio) Checks complete. Ready for pushback." },
      { type: "dialogue" as const, speaker: "Captain", text: "(Radio) Copy. Request pushback clearance." },
    ],
  },
  {
    name: "地铁站",
    nameEn: "Subway station",
    instruction: "晚高峰地铁站，人群嘈杂，广播清晰。",
    instructionEn: "A crowded subway station at rush hour, with a clear announcement.",
    roles: [{ name: "广播", description: "标准女声，字正腔圆，略带空间混响" }],
    rolesEn: [{ name: "Announcement", description: "Standard female voice, clear diction, slight spatial reverb" }],
    scripts: [
      { type: "sound" as const, text: "[地铁进站呼啸与人流嘈杂]" },
      { type: "dialogue" as const, speaker: "广播", text: "（车站广播）列车即将进站，请站在安全线后。" },
    ],
    scriptsEn: [
      { type: "sound" as const, text: "[Subway arrival roar and crowd noise]" },
      { type: "dialogue" as const, speaker: "Announcement", text: "(Station announcement) The train is arriving. Please stay behind the safety line." },
    ],
  },
];

function rowId(): string {
  return crypto.randomUUID();
}

export function GenPage({
  auth,
  voices,
  onGenerated,
  onOpenDesign,
  onOpenLibrary,
}: {
  auth: AuthSnapshot;
  voices: Voice[];
  onGenerated: (artifacts: ArtifactMetadata[]) => void;
  onOpenDesign: () => void;
  onOpenLibrary: () => void;
}) {
  const { locale, t } = usePreferences();
  const [instruction, setInstruction] = useState(locale === "zh" ? examples[0]!.instruction : examples[0]!.instructionEn);
  const [roles, setRoles] = useState<RoleRow[]>((locale === "zh" ? examples[0]!.roles : examples[0]!.rolesEn).map((role) => ({ ...role, id: rowId(), presetId: "" })));
  const [scripts, setScripts] = useState<ScriptRow[]>(
    (locale === "zh" ? examples[0]!.scripts : examples[0]!.scriptsEn).map((script) => ({ ...script, id: rowId(), speaker: "speaker" in script ? script.speaker : "" })),
  );
  const [responseFormat, setResponseFormat] = useState("mp3");
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [sampleRate, setSampleRate] = useState(24000);
  const [normalization, setNormalization] = useState("standard");
  const [pronunciationMap, setPronunciationMap] = useState("");
  const [outputPath, setOutputPath] = useState("");
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string[] | null>(null);
  const [latest, setLatest] = useState<ArtifactMetadata | null>(null);

  const roleCharacters = roles.reduce((total, role) => total + Array.from(role.name).length + Array.from(role.description).length, 0);
  const scriptCharacters = scripts.reduce((total, script) => total + Array.from(script.text).length, 0);
  const paid = auth.route === "pay_as_you_go";
  const presetRoles = voices.filter((voice) => voice.source === "designed" && voice.usableForTts === false);

  function loadExample(index: number) {
    const example = examples[index];
    if (!example) return;
    setInstruction(locale === "zh" ? example.instruction : example.instructionEn);
    setRoles((locale === "zh" ? example.roles : example.rolesEn).map((role) => ({ ...role, id: rowId(), presetId: "" })));
    setScripts((locale === "zh" ? example.scripts : example.scriptsEn).map((script) => ({ ...script, id: rowId(), speaker: "speaker" in script ? script.speaker : "" })));
  }

  function updateRole(id: string, patch: Partial<RoleRow>) {
    setRoles((current) => current.map((role) => (role.id === id ? { ...role, ...patch } : role)));
  }

  function selectRolePreset(id: string, presetId: string) {
    const preset = presetRoles.find((voice) => voice.id === presetId);
    if (!preset) {
      updateRole(id, { presetId: "" });
      return;
    }
    updateRole(id, { presetId: preset.id, name: preset.name, description: preset.description });
  }

  function updateScript(id: string, patch: Partial<ScriptRow>) {
    setScripts((current) => current.map((script) => (script.id === id ? { ...script, ...patch } : script)));
  }

  function moveScript(index: number, direction: -1 | 1) {
    setScripts((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item!);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!instruction.trim() && scripts.length === 0) {
      setError("instruction 与 scripts 至少填写一个。");
      return;
    }
    if (roles.some((role) => !role.name.trim() || !role.description.trim())) {
      setError("每个角色都需要填写名称和描述。");
      return;
    }
    if (scripts.some((script) => !script.text.trim() || (script.type === "dialogue" && !script.speaker))) {
      setError("对白需要选择说话人，所有剧本行都需要文本。");
      return;
    }
    if (paid && !confirmPaid) {
      setError("按量付费 API 可能产生真实费用，请先勾选确认。");
      return;
    }
    let pronunciation: unknown;
    if (pronunciationMap.trim()) {
      try {
        pronunciation = JSON.parse(pronunciationMap);
      } catch {
        setError("发音映射不是有效 JSON。");
        return;
      }
    }
    const payload: Record<string, unknown> = {
      instruction,
      roles: roles.map(({ name, description }) => ({ name, description })),
      scripts: scripts.map((script) => {
        const text = script.type === "sound" && !/^\[.*\]$/.test(script.text.trim()) ? `[${script.text.trim()}]` : script.text;
        return script.type === "dialogue" ? { speaker: script.speaker, text } : { text };
      }),
      response_format: responseFormat,
      speed,
      volume,
      sample_rate: sampleRate,
      text_normalization: normalization,
      stream_format: "audio",
      return_url: false,
      confirm_paid_api: confirmPaid,
    };
    if (pronunciation !== undefined) payload["pronunciation_map"] = pronunciation;
    if (outputPath.trim()) payload["output_path"] = outputPath.trim();
    setBusy(true);
    try {
      const result = await generateGen(payload);
      setLatest(result.artifact);
      onGenerated([result.artifact]);
      if (result.warnings.length) setNotice(result.warnings);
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
          <p className="eyebrow">Gen · stepaudio-3-gen</p>
          <h1>{t("场景音频")}</h1>
          <p className="muted">{t("用角色、台词、音效和 BGM 描述一次生成完整声音场景。")}</p>
        </div>
        <div className="page-heading-actions">
          <div className="example-buttons">
            {examples.map((example, index) => (
              <button key={example.name} type="button" className="button secondary" onClick={() => loadExample(index)}>{locale === "zh" ? example.name : example.nameEn}</button>
            ))}
          </div>
          <div className="inline-actions">
            <button type="button" className="button secondary" onClick={onOpenLibrary}>{t("场景角色预设库")}</button>
            <button type="button" className="button primary" onClick={onOpenDesign}>{t("声音设计")}</button>
          </div>
        </div>
      </div>

      <div className="workspace-grid">
        <form className="panel form-panel" onSubmit={submit}>
          <fieldset disabled={busy || !auth.configured}>
            <label className="field">
              <span>{t("场景 instruction")} <b>{Array.from(instruction).length}/500</b></span>
              <textarea rows={4} value={instruction} onChange={(event) => setInstruction(event.target.value)} />
            </label>

            <div className="section-heading">
              <div><h3>{t("角色")}</h3><p>{roleCharacters}/500</p></div>
              <button type="button" className="button secondary" disabled={roles.length >= 5} onClick={() => setRoles((current) => [...current, { id: rowId(), presetId: "", name: "", description: "" }])}>{t("添加角色")}</button>
            </div>
            <div className="role-list">
              {roles.map((role, index) => (
                <div className="role-row" key={role.id}>
                  <label className="field role-preset-field">
                    <span>{t("场景角色预设")}</span>
                    <select value={role.presetId} onChange={(event) => selectRolePreset(role.id, event.target.value)}>
                      <option value="">{t("自定义角色")}</option>
                      {presetRoles.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                    </select>
                  </label>
                  <label className="field"><span>{t("角色 {index}", { index: index + 1 })}</span><input value={role.name} maxLength={20} onChange={(event) => updateRole(role.id, { presetId: "", name: event.target.value })} placeholder={t("例如：店员")} /></label>
                  <label className="field"><span>{t("音色描述")}</span><input value={role.description} onChange={(event) => updateRole(role.id, { presetId: "", description: event.target.value })} placeholder={t("年轻女声，亲切自然")} /></label>
                  <button type="button" className="icon-button danger" onClick={() => setRoles((current) => current.filter((item) => item.id !== role.id))}>×</button>
                </div>
              ))}
            </div>
            {!presetRoles.length ? (
              <p className="hint">
                {t("还没有场景角色预设。")}{" "}
                <button type="button" className="text-button" onClick={onOpenDesign}>{t("去声音设计")}</button>
              </p>
            ) : null}

            <div className="section-heading">
              <div><h3>{t("剧本时间线")}</h3><p>{scriptCharacters}/1000</p></div>
              <div className="inline-actions">
                <button type="button" className="button secondary" onClick={() => setScripts((current) => [...current, { id: rowId(), type: "dialogue", speaker: roles[0]?.name ?? "", text: "" }])}>{t("添加对白")}</button>
                <button type="button" className="button secondary" onClick={() => setScripts((current) => [...current, { id: rowId(), type: "sound", speaker: "", text: "" }])}>{t("添加音效")}</button>
              </div>
            </div>
            <div className="script-list">
              {scripts.map((script, index) => (
                <div className="script-row" key={script.id}>
                  <div className="script-order">
                    <span>{index + 1}</span>
                    <button type="button" onClick={() => moveScript(index, -1)} disabled={index === 0}>↑</button>
                    <button type="button" onClick={() => moveScript(index, 1)} disabled={index === scripts.length - 1}>↓</button>
                  </div>
                  <div className="script-fields">
                    <div className="field-row">
                      <label className="field"><span>{t("类型")}</span><select value={script.type} onChange={(event) => updateScript(script.id, { type: event.target.value as ScriptRow["type"] })}><option value="dialogue">{t("对白")}</option><option value="sound">{t("音效 / BGM")}</option></select></label>
                      {script.type === "dialogue" ? <label className="field"><span>{t("说话人")}</span><select value={script.speaker} onChange={(event) => updateScript(script.id, { speaker: event.target.value })}><option value="">{t("请选择")}</option>{roles.map((role) => <option key={role.id} value={role.name}>{role.name}</option>)}</select></label> : <div />}
                    </div>
                    <label className="field"><span>{script.type === "sound" ? t("声音描述（自动包裹 []）") : t("台词（语气写在小括号中）")}</span><textarea rows={2} value={script.text} onChange={(event) => updateScript(script.id, { text: event.target.value })} /></label>
                  </div>
                  <button type="button" className="icon-button danger" onClick={() => setScripts((current) => current.filter((item) => item.id !== script.id))}>×</button>
                </div>
              ))}
            </div>

            <details className="advanced">
              <summary>{t("高级参数")}</summary>
              <div className="advanced-body">
                <div className="field-row">
                  <label className="field"><span>{t("格式")}</span><select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value)}>{["mp3", "wav", "flac", "opus", "pcm"].map((format) => <option key={format}>{format}</option>)}</select></label>
                  <label className="field"><span>{t("采样率")}</span><select value={sampleRate} onChange={(event) => setSampleRate(Number(event.target.value))}>{[8000, 16000, 22050, 24000, 48000].map((rate) => <option key={rate} value={rate}>{rate} Hz</option>)}</select></label>
                </div>
                <div className="field-row">
                  <label className="field"><span>{t("语速")} {speed.toFixed(2)}</span><input type="range" min="0.5" max="2" step="0.05" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} /></label>
                  <label className="field"><span>{t("音量")} {volume.toFixed(2)}</span><input type="range" min="0.1" max="2" step="0.05" value={volume} onChange={(event) => setVolume(Number(event.target.value))} /></label>
                </div>
                <label className="field"><span>{t("文本归一化")}</span><select value={normalization} onChange={(event) => setNormalization(event.target.value)}><option value="standard">standard</option><option value="enhanced">enhanced</option></select></label>
                <label className="field"><span>{t("发音映射（JSON）")}</span><textarea rows={2} value={pronunciationMap} onChange={(event) => setPronunciationMap(event.target.value)} /></label>
                <label className="field"><span>{t("输出路径（可选）")}</span><input value={outputPath} onChange={(event) => setOutputPath(event.target.value)} placeholder="scene.mp3" /></label>
              </div>
            </details>

            {paid ? <label className="check-field paid-confirm"><input type="checkbox" checked={confirmPaid} onChange={(event) => setConfirmPaid(event.target.checked)} />{t("我确认当前为按量付费渠道，本次生成可能产生真实费用。")}</label> : null}
            <ErrorMessage error={error} fallback="场景音频生成失败。" />
            {notice ? <p className="message notice">{translateWarnings(locale, notice)}</p> : null}
            <div className="submit-row">
              <button className="button primary" type="submit" disabled={busy || !auth.configured}>{busy ? t("正在生成场景音频…") : t("生成场景音频")}</button>
              <ModelPicker options={GEN_MODEL_OPTIONS} value="stepaudio-3-gen" disabled={busy || !auth.configured} />
            </div>
          </fieldset>
        </form>

        <aside className="panel result-panel">
          <div className="panel-title"><h2>{t("最新结果")}</h2><span className="muted">{t("角色 + 时间线")}</span></div>
          {latest ? <ArtifactPlayer artifact={latest} /> : <div className="empty-state"><div className="empty-icon">≋</div><h3>{t("等待场景音频")}</h3><p>{t("生成后可试听、下载，并自动进入历史。")}</p></div>}
        </aside>
      </div>
    </section>
  );
}
