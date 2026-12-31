import { ApiError } from "../api";
import { usePreferences } from "../preferences";

export function ErrorMessage({ error, fallback }: { error: unknown; fallback: string }) {
  const { t } = usePreferences();
  if (!error) return null;

  const apiError = error instanceof ApiError ? error : undefined;
  const message = typeof error === "string" ? error : apiError?.message ?? fallback;
  const hasDetails = Boolean(
    apiError &&
      (apiError.reason ||
        apiError.possibleCauses.length ||
        apiError.solutions.length ||
        apiError.upstreamCode ||
        apiError.requestId ||
        apiError.retryAfterSeconds !== undefined),
  );

  return (
    <div className="message error" role="alert">
      <p>{message}</p>
      {hasDetails ? (
        <details>
          <summary>{t("错误详情与处理建议")}</summary>
          {apiError?.reason ? <p><strong>{t("脱敏原因")}：</strong>{apiError.reason}</p> : null}
          {apiError?.possibleCauses.length ? (
            <p><strong>{t("可能原因")}：</strong>{apiError.possibleCauses.join("；")}</p>
          ) : null}
          {apiError?.solutions.length ? (
            <p><strong>{t("建议操作")}：</strong>{apiError.solutions.join("；")}</p>
          ) : null}
          {apiError?.retryAfterSeconds !== undefined ? (
            <p>{t("建议等待")} {apiError.retryAfterSeconds} {t("秒后重试")}。</p>
          ) : null}
          {apiError?.upstreamCode ? <p><strong>{t("上游类型")}：</strong><code>{apiError.upstreamCode}</code></p> : null}
          {apiError?.requestId ? <p><strong>{t("请求 ID")}：</strong><code>{apiError.requestId}</code></p> : null}
          <p><strong>{t("是否可重试")}：</strong>{apiError?.retryable ? t("是") : t("否")}</p>
        </details>
      ) : null}
    </div>
  );
}
