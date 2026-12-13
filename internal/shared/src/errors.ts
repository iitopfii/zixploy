/**
 * Error codes และ error envelope กลางของระบบ — ดู docs/conventions.md
 * UI/clients ตัดสินใจจาก `code` เท่านั้น ไม่ parse `message`
 */
import { DEFAULT_LOCALE, type Locale, type LocalizedText } from "./i18n";

export const ERROR_CODES = {
  // generic
  INTERNAL_ERROR: 500,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,

  // auth (phase 1)
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CSRF_REJECTED: 403,
  INVALID_CREDENTIALS: 401,

  // web security (phase 8 M5)
  INVALID_HOST: 400,
  INVALID_ORIGIN: 403,

  // projects (phase 1)
  PROJECT_NOT_FOUND: 404,
  PROJECT_ARCHIVED: 409,

  // github (phase 2)
  GITHUB_UNAVAILABLE: 502,
  INSTALLATION_NOT_FOUND: 404,
  WEBHOOK_SIGNATURE_INVALID: 401,
  WEBHOOK_DUPLICATE_DELIVERY: 409,

  // deployments (phase 3)
  DEPLOYMENT_NOT_FOUND: 404,
  DEPLOY_ALREADY_ACTIVE: 409,
  INVALID_STATE_TRANSITION: 409,
  CLONE_FAILED: 502,
  DOCKERFILE_NOT_FOUND: 422,
  BUILD_FAILED: 500,
  BUILD_TIMEOUT: 504,
  HEALTH_CHECK_FAILED: 500,
  DOCKER_UNAVAILABLE: 503,
  CONTAINER_CRASH_LOOP: 500,
  DEPLOY_TIMEOUT_EXCEEDED: 504,
  WORKSPACE_ERROR: 500,
  WORKSPACE_TOO_LARGE: 413,
  ROLLBACK_TARGET_UNAVAILABLE: 422,
  ROLLBACK_IMAGE_UNAVAILABLE: 422,
  DISK_FULL: 507,

  // environment variables (phase 4)
  ENV_VAR_NOT_FOUND: 404,
  ENV_VAR_DUPLICATE_KEY: 409,
  ENV_VAR_INVALID_KEY: 422,
  ENV_ENCRYPTION_NOT_CONFIGURED: 503,
  // env ถูกตั้งไว้ใน DB แต่ฉีดเข้า deployment ไม่ได้เลยสักตัว (master key หาย/เปลี่ยน) —
  // fail ดัง ๆ แทนปล่อย container รันแบบไร้ config (บทเรียนจากเหตุการณ์จริง 2026-08-20)
  ENV_INJECTION_FAILED: 500,

  // domains (phase 5)
  DOMAIN_NOT_FOUND: 404,
  DOMAIN_DUPLICATE: 409,
  DOMAIN_INVALID: 422,
  DOMAIN_WILDCARD_NOT_ALLOWED: 422,
  DOMAIN_RESERVED: 422,

  // custom TLS certificates (phase 5 M5)
  TLS_CERT_INVALID: 422,
  TLS_KEY_INVALID: 422,
  TLS_CERT_KEY_MISMATCH: 422,
  TLS_CERT_EXPIRED: 422,
  TLS_CERT_HOSTNAME_MISMATCH: 422,
  TLS_CERT_NOT_FOUND: 404,
  TLS_ENCRYPTION_NOT_CONFIGURED: 503,
  TLS_MATERIALIZE_FAILED: 500,

  // volumes (phase 7)
  VOLUME_NOT_FOUND: 404,
  VOLUME_DUPLICATE_MOUNT: 409,
  VOLUME_INVALID_PATH: 422,
  VOLUME_SENSITIVE_PATH: 422,
  VOLUME_DRIVER_NOT_ALLOWED: 422,
  VOLUME_NOT_DETACHED: 409,
  VOLUME_IN_USE: 409,
  VOLUME_CREATE_FAILED: 500,
  // single-writer มี mount แบบเขียนได้เกิน 1 component (0.1.32 — volume_mounts)
  VOLUME_SINGLE_WRITER_CONFLICT: 409,

  // managed services / databases (phase 10)
  SERVICE_NOT_FOUND: 404,
  SERVICE_DUPLICATE_NAME: 409,
  SERVICE_TYPE_INVALID: 422,
  SERVICE_VERSION_INVALID: 422,
  SERVICE_PORT_IN_USE: 409,
  SERVICE_PORT_RESERVED: 422,
  SERVICE_PORT_OUT_OF_RANGE: 422,
  SERVICE_NOT_STOPPED: 409,
  SERVICE_PROVISION_FAILED: 500,
  SERVICE_BUSY: 409,

  // service backups (phase 16)
  SERVICE_BACKUP_NOT_FOUND: 404,
  SERVICE_BACKUP_NOT_READY: 409,
  SERVICE_BACKUP_FAILED: 500,
  SERVICE_RESTORE_FAILED: 500,

  // maintenance (phase 11)
  MAINTENANCE_BUSY: 409,
  MAINTENANCE_FAILED: 500,

  // interactive terminal (phase 17)
  TERMINAL_SESSION_NOT_FOUND: 404,
  TERMINAL_UNAVAILABLE: 503,

  // multi-container projects / components (phase 18)
  COMPONENT_NOT_FOUND: 404,
  COMPONENT_DUPLICATE_NAME: 409,
  COMPONENT_INVALID: 422,
  COMPONENT_DEP_INVALID: 422,
  PROJECT_NOT_COMPOSE: 409,
  COMPOSE_PROMOTE_INVALID: 422,

  // container registry credentials (0.1.24)
  REGISTRY_NOT_FOUND: 404,
  REGISTRY_DUPLICATE: 409,
  REGISTRY_INVALID: 422,
  REGISTRY_ENCRYPTION_NOT_CONFIGURED: 503,

  // system
  NOT_READY: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: Record<string, unknown>;
  };
}

/** Error ที่ตั้งใจโยนจาก business logic — ถูก map เป็น envelope + HTTP status โดย API layer */
export class AppError extends Error {
  /** ข้อความสองภาษา — null เมื่อสร้างด้วย string เดียว (ยังไม่ได้แปล) */
  readonly localized: LocalizedText | null;

  /**
   * `message` เป็น string เดียว หรือ `{ th, en }` — `error.message` เป็นภาษาไทยเสมอ
   * (log และค่าที่บันทึกลง DB ใช้ค่านี้) ส่วนข้อความที่ตอบ client เลือกด้วย `messageFor()`
   */
  constructor(
    readonly code: ErrorCode,
    message: string | LocalizedText,
    readonly details?: Record<string, unknown>,
  ) {
    super(typeof message === "string" ? message : message.th);
    this.name = "AppError";
    this.localized = typeof message === "string" ? null : message;
  }

  messageFor(locale: Locale): string {
    return this.localized ? this.localized[locale] : this.message;
  }

  get status(): number {
    return ERROR_CODES[this.code];
  }
}

export function toErrorEnvelope(
  error: AppError,
  requestId: string,
  locale: Locale = DEFAULT_LOCALE,
): ErrorEnvelope {
  return {
    error: {
      code: error.code,
      message: error.messageFor(locale),
      requestId,
      ...(error.details ? { details: error.details } : {}),
    },
  };
}
