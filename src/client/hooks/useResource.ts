import { useEffect, useState } from 'react';

export function useResource<T>(
  key: string,
  read: (key: string) => Promise<T>,
  { retainOnRetry = false }: { retainOnRetry?: boolean } = {},
) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    attempt: number;
    data: T | null;
    failed: boolean;
  }>();
  useEffect(() => {
    let current = true;
    void read(key).then(
      (data) => {
        if (current) setResult({ key, attempt, data, failed: false });
      },
      () => {
        if (current) setResult({ key, attempt, data: null, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [key, read, attempt]);
  return {
    data:
      result?.key === key && (result.attempt === attempt || retainOnRetry)
        ? result.data
        : null,
    failed: result?.key === key && result.attempt === attempt && result.failed,
    pending: result?.key !== key || result.attempt !== attempt,
    retry: () => retry((n) => n + 1),
  };
}
