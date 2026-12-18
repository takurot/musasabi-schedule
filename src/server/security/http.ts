import type { Context } from 'hono';
import type { ErrorCode } from '../../shared/schemas';
import type { Principal } from './session';

export type AppEnv = {
  Bindings: {
    DB: D1Database;
    API_RATE_LIMITER?: RateLimit;
    ASSETS?: Pick<Fetcher, 'fetch'>;
    LUNCH_IMAGES?: R2Bucket;
    LUNCH_IMAGE_GC_VERIFIED_RECOVERY_DAYS?: string;
  };
  Variables: { principal: Principal };
};
export type Ctx = Context<AppEnv>;

const errors = {
  UNAUTHORIZED: [401, 'ログインが必要です'],
  INVALID_CREDENTIALS: [401, 'ログイン名またはパスワードが正しくありません'],
  RATE_LIMITED: [429, '時間をおいて再試行してください'],
  INVALID_REQUEST: [400, 'リクエストの形式が不正です'],
  FORBIDDEN: [403, '操作を許可できません'],
  DEADLINE_EXCEEDED: [403, '回答期限を過ぎています'],
  EVENT_CLOSED: [403, '予定は終了しています'],
  NOT_FOUND: [404, '対象が見つかりません'],
  VERSION_CONFLICT: [409, '他のユーザーが先に更新しました'],
  VALIDATION_ERROR: [422, '回答内容を確認してください'],
  INTERNAL_ERROR: [500, '処理できませんでした'],
} as const satisfies Record<ErrorCode, readonly [number, string]>;
export function failure(c: Ctx, code: ErrorCode, details: unknown = null) {
  const [status, message] = errors[code];
  c.header('Cache-Control', 'private, no-store');
  return c.json(
    { success: false, data: null, error: { code, message, details } },
    status,
  );
}
export function success<T>(c: Ctx, data: T) {
  c.header('Cache-Control', 'private, no-store');
  return c.json({ success: true, data, error: null });
}
