import { useEffect, useRef, useState } from "react";
import { findModelOption, PRICING_VERIFIED_AT, type ModelOption } from "../models";
import { usePreferences } from "../preferences";

function ModelTooltip({ option }: { option: ModelOption }) {
  const { locale, t } = usePreferences();
  return (
    <span className="model-tooltip" role="tooltip">
      <code>{option.id}</code>
      {option.description ? <span className="model-tooltip-description">{option.description[locale]}</span> : null}
      <span><b>{t("国内")}</b>{option.pricing.domestic[locale]}</span>
      <span><b>{t("海外")}</b>{option.pricing.overseas[locale]}</span>
      {option.pricing.note ? <span className="model-tooltip-note">{option.pricing.note[locale]}</span> : null}
      <small>{t("价格核对：{date}，以控制台为准", { date: PRICING_VERIFIED_AT })}</small>
    </span>
  );
}

export function ModelPicker({
  options,
  value,
  onChange,
  disabled = false,
}: {
  options: ModelOption[];
  value: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = findModelOption(options, value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="model-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="model-picker-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          setOpen(true);
          requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[role="option"]')?.focus());
        }}
      >
        <span className="model-picker-copy">
          <small>{t("模型")}</small>
          <strong>{selected.label}</strong>
        </span>
        <span className="model-picker-caret" aria-hidden="true">▾</span>
        <ModelTooltip option={selected} />
      </button>
      {open ? (
        <div className="model-menu" role="listbox" aria-label={t("模型")}>
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={option.id === selected.id}
              className="model-option"
              onClick={() => {
                onChange?.(option.id);
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <span className="model-option-copy">
                <strong>{option.label}</strong>
                <small>{option.id}</small>
              </span>
              <span className="model-option-check" aria-hidden="true">{option.id === selected.id ? "✓" : ""}</span>
              <ModelTooltip option={option} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
