/**
 * Runs saves one at a time, in the order they were asked for (REM polish,
 * 17 Dec 2026). A failed save still rejects for its caller, and the next one
 * runs anyway.
 */
export function serialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>) => {
    const next = tail.then(job, job);
    tail = next.catch(() => undefined);
    return next;
  };
}
