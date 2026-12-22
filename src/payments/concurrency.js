/**
 * Runs `fn` over `items` with at most `limit` calls in flight. Sweeps use it so one slow Razorpay
 * call does not hold up the whole tick, without opening dozens of connections at once. Errors are
 * swallowed per item (pass a `fn` that logs its own failures); the call resolves when all are done.
 */
export async function forEachLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : []
  let next = 0
  const workers = Array.from({ length: Math.min(Math.max(1, Math.trunc(limit) || 1), list.length) }, async () => {
    while (next < list.length) {
      const index = next++
      try {
        await fn(list[index], index)
      } catch {
        /* the item's own handler logs; keep the other workers going */
      }
    }
  })
  await Promise.all(workers)
}

/** How many Razorpay calls a sweep keeps in flight at once. */
export const SWEEP_CONCURRENCY = Math.min(Math.max(Number(process.env.RAZORPAY_SWEEP_CONCURRENCY) || 4, 1), 16)

/** Greppable marker for anything a human must look at (failed refund, amount mismatch). */
export const NEEDS_ATTENTION = "PAYMENT_NEEDS_ATTENTION"
