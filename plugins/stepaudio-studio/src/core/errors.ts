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

export class StudioError extends Error {
  readonly code: StudioErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: StudioErrorCode,
    message: string,
    options: {
      status?: number;
      retryable?: boolean;
      details?: Record<string, unknown>;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "StudioError";
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) this.details = options.details;
  }
}

export function asStudioError(error: unknown): StudioError {
  if (error instanceof StudioError) return error;
  return new StudioError("INTERNAL", "发生内部错误，请稍后重试。", { cause: error });
}

export function safeErrorMessage(error: unknown): string {
  return asStudioError(error).message;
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
    UPSTREAM_AUTH: 401,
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
