/** Run a task with a signal that aborts it (with `reason`) once the time is up. */
export async function withTimeout<T>(
  timeoutMs: number,
  task: (signal: AbortSignal) => Promise<T>,
  reason?: Error
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(reason), timeoutMs);
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
