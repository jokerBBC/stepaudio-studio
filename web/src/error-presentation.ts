import type { StudioErrorCode } from "../../src/core/errors.js";
import { ApiError } from "./api.js";
import { translate, translateText, type Locale, type MessageKey } from "./i18n.js";

interface ErrorGuidance {
  message: MessageKey;
  causes: MessageKey[];
  solutions: MessageKey[];
}

const ERROR_GUIDANCE: Record<StudioErrorCode, ErrorGuidance> = {
  AUTH_REQUIRED: {
    message: "登录 Step Code 或配置独立 API 凭据后重试。",
    causes: ["凭据缺失或已过期"],
    solutions: ["重载会话或重启", "检查账户权限与额度"],
  },
  AUTH_EXPIRED: {
    message: "登录态已过期，请重载 Step Code 会话或重启。",
    causes: ["凭据缺失或已过期"],
    solutions: ["重载会话或重启"],
  },
  INVALID_INPUT: {
    message: "请求参数无效，请按字段名修正输入。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  UNSUPPORTED_OPTION: {
    message: "当前选项或参数组合不受支持。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  PAID_API_CONFIRMATION_REQUIRED: {
    message: "按量付费调用前需要显式确认费用。",
    causes: ["账户额度或权限不足"],
    solutions: ["检查账户权限与额度"],
  },
  INVALID_CONFIG: {
    message: "配置无效，请检查认证模式、区域与 Base URL。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  PATH_NOT_ALLOWED: {
    message: "路径不在允许的输出目录内。",
    causes: ["路径越界或文件冲突"],
    solutions: ["使用允许的路径"],
  },
  ARTIFACT_NOT_FOUND: {
    message: "请求的音频或资源不存在。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  TASK_NOT_FOUND: {
    message: "音乐任务不存在。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  TASK_BINDING_MISMATCH: {
    message: "当前账户、区域或渠道与任务提交时不一致。",
    causes: ["任务绑定不一致"],
    solutions: ["切回原账户、区域或渠道"],
  },
  TASK_FAILED: {
    message: "音乐任务失败，请查看失败阶段与请求 ID。",
    causes: ["网络或上游服务异常"],
    solutions: ["携带 request id 联系支持"],
  },
  FILE_TOO_LARGE: {
    message: "文件超过大小限制。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  UNSUPPORTED_MEDIA_TYPE: {
    message: "不支持的音频格式。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  UPSTREAM_BAD_REQUEST: {
    message: "上游拒绝了请求参数或音色组合。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  UPSTREAM_AUTH: {
    message: "上游认证失败，请检查账户权限与登录态。",
    causes: ["账户额度或权限不足"],
    solutions: ["检查账户权限与额度", "重载会话或重启"],
  },
  UPSTREAM_QUOTA: {
    message: "账户额度或渠道配额不足。",
    causes: ["账户额度或权限不足"],
    solutions: ["检查账户权限与额度"],
  },
  UPSTREAM_RATE_LIMIT: {
    message: "请求被限流，请稍后重试。",
    causes: ["请求过于频繁"],
    solutions: ["稍后重试或降低并发"],
  },
  UPSTREAM_REJECTED: {
    message: "内容未通过上游审核。",
    causes: ["内容未通过审核"],
    solutions: ["修改内容后重试"],
  },
  UPSTREAM_UNAVAILABLE: {
    message: "上游服务暂时不可用。",
    causes: ["网络或上游服务异常"],
    solutions: ["稍后重试或降低并发", "携带 request id 联系支持"],
  },
  UPSTREAM_INVALID_RESPONSE: {
    message: "上游响应格式不符合预期。",
    causes: ["网络或上游服务异常"],
    solutions: ["稍后重试或降低并发", "携带 request id 联系支持"],
  },
  RESULT_TOO_LARGE: {
    message: "生成结果超过允许保存的大小。",
    causes: ["参数格式或取值不正确"],
    solutions: ["检查输入后重试"],
  },
  CANCELLED: {
    message: "请求已取消；取消本地等待不保证上游不计费。",
    causes: ["网络或上游服务异常"],
    solutions: ["检查输入后重试"],
  },
  INTERNAL: {
    message: "插件内部错误，请稍后重试。",
    causes: ["网络或上游服务异常"],
    solutions: ["稍后重试或降低并发", "携带 request id 联系支持"],
  },
};

function guidanceFor(code: string): ErrorGuidance {
  return Object.hasOwn(ERROR_GUIDANCE, code)
    ? ERROR_GUIDANCE[code as StudioErrorCode]
    : ERROR_GUIDANCE.INTERNAL;
}

export function presentApiError(error: ApiError, locale: Locale) {
  const guidance = guidanceFor(error.code);
  const message = translateText(locale, error.message || guidance.message);
  const causes = error.possibleCauses.length
    ? error.possibleCauses.map((item) => translateText(locale, item))
    : guidance.causes.map((key) => translate(locale, key));
  const solutions = error.solutions.length
    ? error.solutions.map((item) => translateText(locale, item))
    : guidance.solutions.map((key) => translate(locale, key));
  return {
    message,
    causes,
    solutions,
    hasDetails: Boolean(
      error.reason ||
        causes.length ||
        solutions.length ||
        error.upstreamCode ||
        error.requestId ||
        error.retryAfterSeconds !== undefined,
    ),
  };
}
