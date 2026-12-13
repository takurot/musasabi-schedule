type ScheduledTask =
  'deadline-notifications' | 'd1-retention' | 'lunch-image-audit';

type ErrorSource =
  | { source: 'http'; route: string }
  | { source: 'scheduled'; task: ScheduledTask };

function errorType(error: unknown) {
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof RangeError) return 'RangeError';
  if (error instanceof ReferenceError) return 'ReferenceError';
  if (error instanceof SyntaxError) return 'SyntaxError';
  return error instanceof Error ? 'Error' : 'NonError';
}

export function reportInternalError(error: unknown, source: ErrorSource) {
  const correlationId = crypto.randomUUID();
  console.error({
    code: 'INTERNAL_ERROR',
    correlationId,
    errorType: errorType(error),
    ...source,
  });
  return { correlationId };
}

export async function runScheduledTask(
  task: ScheduledTask,
  run: () => Promise<void>,
) {
  try {
    await run();
  } catch (error) {
    const { correlationId } = reportInternalError(error, {
      source: 'scheduled',
      task,
    });
    throw new Error(`Scheduled task failed (${correlationId})`);
  }
}
