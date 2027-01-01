import { ApiError } from "../api";
import { usePreferences } from "../preferences";
import { presentApiError } from "../error-presentation";

export function ErrorMessage({ error, fallback }: { error: unknown; fallback: string }) {
  const { locale, t, translateText: localizeText } = usePreferences();
  if (!error) return null;

  const apiError = error instanceof ApiError ? error : undefined;
  const presentation = apiError ? presentApiError(apiError, locale) : undefined;
  const message = typeof error === "string"
    ? localizeText(error)
    : apiError
      ? presentation!.message
      : localizeText(fallback);

  return (
    <div className="message error" role="alert">
      <p>{message}</p>
      {presentation?.hasDetails ? (
        <details>
          <summary>{t("错误详情与处理建议")}</summary>
          {apiError?.reason ? <p><strong>{t("脱敏原因")}{locale === "zh" ? "：" : ": "}</strong>{apiError.reason}</p> : null}
          {presentation ? <p><strong>{t("可能原因")}{locale === "zh" ? "：" : ": "}</strong>{presentation.causes.join(locale === "zh" ? "；" : "; ")}</p> : null}
          {presentation ? <p><strong>{t("建议操作")}{locale === "zh" ? "：" : ": "}</strong>{presentation.solutions.join(locale === "zh" ? "；" : "; ")}</p> : null}
          {apiError?.retryAfterSeconds !== undefined ? (
            <p>{t("建议等待 {seconds} 秒后重试。", { seconds: apiError.retryAfterSeconds })}</p>
          ) : null}
          {apiError?.upstreamCode ? <p><strong>{t("上游类型")}{locale === "zh" ? "：" : ": "}</strong><code>{apiError.upstreamCode}</code></p> : null}
          {apiError?.requestId ? <p><strong>{t("请求 ID")}{locale === "zh" ? "：" : ": "}</strong><code>{apiError.requestId}</code></p> : null}
          <p><strong>{t("是否可重试")}{locale === "zh" ? "：" : ": "}</strong>{apiError?.retryable ? t("是") : t("否")}</p>
        </details>
      ) : null}
    </div>
  );
}
