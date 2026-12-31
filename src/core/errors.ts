export type StudioErrorCode =
  | "AUTH_REQUIRED"
  | "AUTH_EXPIRED"
  | "INVALID_INPUT"
  | "UNSUPPORTED_OPTION"
  | "PAID_API_CONFIRMATION_REQUIRED"
  | "INVALID_CONFIG"
  | "PATH_NOT_ALLOWED"
  | "ARTIFACT_NOT_FOUND"
  | "TASK_NOT_FOUND"
  | "TASK_BINDING_MISMATCH"
  | "TASK_FAILED"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UPSTREAM_BAD_REQUEST"
  | "UPSTREAM_AUTH"
  | "UPSTREAM_QUOTA"
  | "UPSTREAM_RATE_LIMIT"
  | "UPSTREAM_REJECTED"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_INVALID_RESPONSE"
  | "RESULT_TOO_LARGE"
  | "CANCELLED"
  | "INTERNAL";

export interface StudioErrorPayload {
  code: StudioErrorCode;
  message: string;
  reason?: string;
  possible_causes: string[];
  solutions: string[];
  retryable: boolean;
  status?: number;
  upstream_code?: string;
  request_id?: string;
  retry_after_seconds?: number;
}

interface ErrorGuidance {
  possibleCauses: string[];
  solutions: string[];
}

const ERROR_GUIDANCE: Record<StudioErrorCode, ErrorGuidance> = {
  AUTH_REQUIRED: {
    possibleCauses: ["Step Code 尚未登录或宿主未注入凭据", "独立 API 模式未配置密钥"],
    solutions: ["登录 Step Code 后重载会话或重启", "独立 API 模式配置环境变量或受保护凭据文件"],
  },
  AUTH_EXPIRED: {
    possibleCauses: ["登录态已过期", "密钥被撤销或更换"],
    solutions: ["重载 Step Code 会话或重启", "检查账户登录状态后重试"],
  },
  INVALID_INPUT: {
    possibleCauses: ["必填参数缺失", "参数格式或取值范围不正确"],
    solutions: ["按错误消息中的字段名修正输入", "查看对应工具的 input schema 后重试"],
  },
  UNSUPPORTED_OPTION: {
    possibleCauses: ["使用了当前版本不支持的参数或组合"],
    solutions: ["关闭错误消息中列出的选项", "改用当前版本支持的调用方式"],
  },
  PAID_API_CONFIRMATION_REQUIRED: {
    possibleCauses: ["当前为按量付费渠道", "本次调用可能产生真实费用但尚未确认"],
    solutions: ["确认费用后显式设置 confirm_paid_api=true", "创建正式克隆音色时还需 confirm_create=true"],
  },
  INVALID_CONFIG: {
    possibleCauses: ["配置文件格式无效", "认证模式、区域或渠道路径组合不合法"],
    solutions: ["检查配置中的认证模式、区域和 Base URL", "恢复默认设置后重新保存"],
  },
  PATH_NOT_ALLOWED: {
    possibleCauses: ["路径越过允许的输出目录", "扩展名与音频格式不一致", "目标文件已存在或通过符号链接逃逸"],
    solutions: ["使用输出目录内的相对路径", "更换文件名或扩展名", "移除冲突文件后重试"],
  },
  ARTIFACT_NOT_FOUND: {
    possibleCauses: ["音频已被删除", "资产 ID 不正确或尚未生成完成"],
    solutions: ["刷新历史列表", "确认资产 ID 后重试"],
  },
  TASK_NOT_FOUND: {
    possibleCauses: ["任务 ID 不正确", "任务记录已被清理"],
    solutions: ["刷新任务列表", "使用提交音乐任务时返回的 job_id"],
  },
  TASK_BINDING_MISMATCH: {
    possibleCauses: ["当前账户、区域或计费渠道与提交任务时不同"],
    solutions: ["切回提交任务时的账户、区域和渠道", "使用原 job_id 重新查询"],
  },
  TASK_FAILED: {
    possibleCauses: ["上游音乐任务失败", "任务停留在失败终态"],
    solutions: ["查看失败阶段和 request id", "修正输入后重新提交任务"],
  },
  FILE_TOO_LARGE: {
    possibleCauses: ["文件超过当前工具的大小限制"],
    solutions: ["压缩、裁剪或拆分文件", "按工具要求重新导出音频"],
  },
  UNSUPPORTED_MEDIA_TYPE: {
    possibleCauses: ["文件扩展名或媒体格式不受支持"],
    solutions: ["转换为工具支持的格式", "PCM 文件同时提供采样率、位深和声道"],
  },
  UPSTREAM_BAD_REQUEST: {
    possibleCauses: ["上游拒绝了请求参数", "模型、音色或输入组合当前不可用"],
    solutions: ["检查请求参数和模型名称", "查看脱敏后的上游原因并修正输入"],
  },
  UPSTREAM_AUTH: {
    possibleCauses: ["账户没有访问该模型或接口的权限"],
    solutions: ["检查账户权限和模型开通状态", "确认当前账户与区域后重试"],
  },
  UPSTREAM_QUOTA: {
    possibleCauses: ["账户额度不足", "当前渠道的配额已用完"],
    solutions: ["检查账户余额或配额", "切换到有额度的合法渠道后重试"],
  },
  UPSTREAM_RATE_LIMIT: {
    possibleCauses: ["请求过于频繁", "账户触发临时限流"],
    solutions: ["等待 retry_after_seconds 后重试", "降低并发或批量请求频率"],
  },
  UPSTREAM_REJECTED: {
    possibleCauses: ["内容未通过上游审核"],
    solutions: ["修改文本、歌词或音频内容", "确认符合服务条款后重试"],
  },
  UPSTREAM_UNAVAILABLE: {
    possibleCauses: ["上游服务暂时不可用", "网络连接中断、DNS 或 TLS 异常"],
    solutions: ["稍后重试", "检查网络、代理和系统时间", "持续失败时携带 request id 联系支持"],
  },
  UPSTREAM_INVALID_RESPONSE: {
    possibleCauses: ["上游响应格式不符合接口契约", "成功响应缺少必要字段"],
    solutions: ["重试一次确认是否为临时异常", "携带 request id 和脱敏响应摘要联系支持"],
  },
  RESULT_TOO_LARGE: {
    possibleCauses: ["生成结果超过插件允许保存的大小"],
    solutions: ["缩短文本或歌词", "降低输出时长或候选数量后重试"],
  },
  CANCELLED: {
    possibleCauses: ["调用方取消了请求", "本地等待已停止但上游可能仍在处理"],
    solutions: ["需要结果时重新发起请求", "先确认上游是否已受理，避免重复计费"],
  },
  INTERNAL: {
    possibleCauses: ["插件内部出现未预期错误"],
    solutions: ["重试一次", "持续失败时携带 request id 和脱敏日志联系支持"],
  },
};

function cleanText(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanList(value: string[] | undefined, fallback: string[]): string[] {
  if (!value?.length) return [...fallback];
  return value
    .filter((item) => typeof item === "string" && item.trim().length > 0)
    .map((item) => cleanText(item, 240))
    .slice(0, 6);
}

export function safeRequestId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : undefined;
}

export function safeUpstreamCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : undefined;
}

export function retryAfterSeconds(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 && value <= 86_400 ? Math.ceil(value) : undefined;
  }
  if (typeof value !== "string" || !value.trim()) return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 86_400) return Math.ceil(numeric);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return undefined;
  const seconds = Math.ceil((timestamp - Date.now()) / 1000);
  return seconds >= 0 && seconds <= 86_400 ? seconds : undefined;
}

export function networkReason(error: unknown): string | undefined {
  const reasons: Record<string, string> = {
    ETIMEDOUT: "network timeout (ETIMEDOUT)",
    ECONNRESET: "connection reset (ECONNRESET)",
    ECONNREFUSED: "connection refused (ECONNREFUSED)",
    ENOTFOUND: "DNS lookup failed (ENOTFOUND)",
    EAI_AGAIN: "DNS lookup temporarily failed (EAI_AGAIN)",
    UND_ERR_CONNECT_TIMEOUT: "connection timeout (UND_ERR_CONNECT_TIMEOUT)",
    CERT_HAS_EXPIRED: "TLS certificate expired (CERT_HAS_EXPIRED)",
    DEPTH_ZERO_SELF_SIGNED_CERT: "TLS self-signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT)",
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: "TLS certificate verification failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE)",
  };
  let current = error;
  for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && reasons[code]) return reasons[code];
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export class StudioError extends Error {
  readonly code: StudioErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;
  readonly reason?: string | undefined;
  readonly possibleCauses?: string[] | undefined;
  readonly solutions?: string[] | undefined;
  readonly upstreamCode?: string | undefined;
  readonly requestId?: string | undefined;
  readonly retryAfterSeconds?: number | undefined;

  constructor(
    code: StudioErrorCode,
    message: string,
    options: {
      status?: number;
      retryable?: boolean;
      details?: Record<string, unknown>;
      cause?: unknown;
      reason?: string | undefined;
      possibleCauses?: string[] | undefined;
      solutions?: string[] | undefined;
      upstreamCode?: string | undefined;
      requestId?: string | undefined;
      retryAfterSeconds?: number | undefined;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "StudioError";
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) this.details = options.details;
    if (options.reason !== undefined) this.reason = cleanText(options.reason, 300);
    if (options.possibleCauses !== undefined) this.possibleCauses = cleanList(options.possibleCauses, []);
    if (options.solutions !== undefined) this.solutions = cleanList(options.solutions, []);
    if (options.upstreamCode !== undefined) this.upstreamCode = safeUpstreamCode(options.upstreamCode);
    if (options.requestId !== undefined) this.requestId = safeRequestId(options.requestId);
    if (options.retryAfterSeconds !== undefined && Number.isInteger(options.retryAfterSeconds) && options.retryAfterSeconds >= 0 && options.retryAfterSeconds <= 86_400) {
      this.retryAfterSeconds = options.retryAfterSeconds;
    }
  }
}

export function asStudioError(error: unknown): StudioError {
  if (error instanceof StudioError) return error;
  return new StudioError("INTERNAL", "发生内部错误，请稍后重试。", { cause: error });
}

export function safeErrorMessage(error: unknown): string {
  return asStudioError(error).message;
}

export function studioErrorPayload(error: StudioError): StudioErrorPayload {
  const guidance = ERROR_GUIDANCE[error.code];
  return {
    code: error.code,
    message: error.message,
    ...(error.reason ? { reason: error.reason } : {}),
    possible_causes: cleanList(error.possibleCauses, guidance.possibleCauses),
    solutions: cleanList(error.solutions, guidance.solutions),
    retryable: error.retryable,
    ...(error.status !== undefined ? { status: error.status } : {}),
    ...(error.upstreamCode ? { upstream_code: error.upstreamCode } : {}),
    ...(error.requestId ? { request_id: error.requestId } : {}),
    ...(error.retryAfterSeconds !== undefined ? { retry_after_seconds: error.retryAfterSeconds } : {}),
  };
}

export function studioErrorStatus(error: StudioError): number {
  if (error.status !== undefined) return error.status;
  const statusByCode: Record<StudioErrorCode, number> = {
    AUTH_REQUIRED: 401,
    AUTH_EXPIRED: 401,
    INVALID_INPUT: 400,
    UNSUPPORTED_OPTION: 400,
    PAID_API_CONFIRMATION_REQUIRED: 400,
    INVALID_CONFIG: 400,
    PATH_NOT_ALLOWED: 400,
    ARTIFACT_NOT_FOUND: 404,
    TASK_NOT_FOUND: 404,
    TASK_BINDING_MISMATCH: 409,
    TASK_FAILED: 502,
    FILE_TOO_LARGE: 413,
    UNSUPPORTED_MEDIA_TYPE: 415,
    UPSTREAM_BAD_REQUEST: 400,
    UPSTREAM_AUTH: 403,
    UPSTREAM_QUOTA: 402,
    UPSTREAM_RATE_LIMIT: 429,
    UPSTREAM_REJECTED: 451,
    UPSTREAM_UNAVAILABLE: 503,
    UPSTREAM_INVALID_RESPONSE: 502,
    RESULT_TOO_LARGE: 413,
    CANCELLED: 499,
    INTERNAL: 500,
  };
  return statusByCode[error.code];
}
