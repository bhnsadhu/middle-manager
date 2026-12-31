const SECOND = 1000

/** How long to wait before the next attempt: 1s, 2s, 4s and so on, up to an hour. */
export const delayAfter = attempts => Math.min(2 ** attempts * SECOND, 3600 * SECOND)

export const canRetry = job => job.attempts <= (job.maxAttempts ?? 5)

/** What a job looks like after an attempt that threw. */
export function failed(job, error, now = Date.now()) {
  const attempts = job.attempts + 1
  if (!canRetry(job)) return { attempts, status: 'dead', error: String(error) }
  return { attempts, status: 'waiting', runAt: now + delayAfter(attempts), error: String(error) }
}
