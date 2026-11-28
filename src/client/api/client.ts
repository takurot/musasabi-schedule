import { z } from 'zod';
import {
  confirmedAnswer,
  eventDetail,
  failedEnvelope,
  monthlyEvents,
  participantList,
  successEnvelope,
  summary,
} from '../../shared/schemas';
import type { AnswerPatch, ErrorCode } from '../../shared/schemas';

export class Rejected extends Error {
  constructor(
    public code: ErrorCode,
    public details: unknown,
    message: string,
  ) {
    super(message);
  }
}
export const requestTimeoutMs = 8000;
async function request<T extends z.ZodType>(
  path: string,
  schema: T,
  patch?: AnswerPatch,
): Promise<z.infer<T>> {
  const response = await fetch(`/api${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(requestTimeoutMs),
    ...(patch
      ? {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }
      : {}),
  });
  const body: unknown = await response.json();
  if (response.ok)
    return (successEnvelope(schema).parse(body) as { data: z.infer<T> }).data;
  const failure = failedEnvelope.safeParse(body);
  if (response.status >= 400 && response.status < 500 && failure.success) {
    const { code, details, message } = failure.data.error;
    throw new Rejected(code, details, message);
  }
  throw new Error('応答を確認できませんでした');
}
const eventPath = (id: string) => `/events/${encodeURIComponent(id)}`;
export const api = {
  month: (month: string) =>
    request(`/events?month=${encodeURIComponent(month)}`, monthlyEvents),
  event: (id: string) => request(eventPath(id), eventDetail),
  participants: (id: string) =>
    request(`${eventPath(id)}/participants`, participantList),
  summary: (id: string) => request(`${eventPath(id)}/summary`, summary),
  save: (id: string, memberId: string, patch: AnswerPatch) =>
    request(
      `${eventPath(id)}/participants/${encodeURIComponent(memberId)}`,
      confirmedAnswer,
      patch,
    ),
};
