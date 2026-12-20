import { useEffect, useState } from 'react';
import { usePanelVisible } from '../components/ModePanel';
import { fetchActivity } from '../services/activity';
import type { ActivityReport } from '../utils/attribution';

export function useActivity(names: string[], from: number, to: number, demo: ActivityReport | null,
  hasToken: boolean, batchPattern?: string) {
  const visible = usePanelVisible();
  const [attempt, retry] = useState(0);
  const namesKey = names.join('|');
  const key = JSON.stringify([namesKey, from, to, batchPattern, hasToken, attempt]);
  const [result, setResult] = useState<{ key: string; data?: ActivityReport; error?: string }>();
  useEffect(() => {
    if (demo || !visible || !hasToken || !namesKey || result?.key === key) return;
    const controller = new AbortController();
    // Let synchronous cleanup cancel a superseded request without delaying cache hits.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      fetchActivity(namesKey.split('|'), from, to, controller.signal, batchPattern)
        .then(data => { if (!controller.signal.aborted) setResult({ key, data }); })
        .catch((e: Error) => { if (!controller.signal.aborted) setResult({ key, error: e.message }); });
    });
    return () => controller.abort();
  }, [key, demo, visible, hasToken, namesKey, from, to, batchPattern, result]);
  const current = result?.key === key ? result : null;
  return { data: demo ?? current?.data, error: demo ? null : current?.error, retry: () => retry(a => a + 1) };
}
