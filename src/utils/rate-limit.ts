// Small in-memory fixed-window rate limiter (same approach as automation-connection).
// Per-process state: good enough as an abuse brake, not a distributed quota.
export function createRateLimiter({ max, windowMs, maxBuckets = 10000, now = () => Date.now() }: {
  max: number; windowMs: number; maxBuckets?: number; now?: () => number;
}) {
  const buckets = new Map<string, { count: number; reset: number }>();
  // Returns true when the request is allowed.
  return (key: string): boolean => {
    const current = now();
    for (const [bucketKey, bucket] of buckets) if (bucket.reset <= current) buckets.delete(bucketKey);
    const bucket = buckets.get(key);
    if (!bucket && buckets.size >= maxBuckets) return false;
    const next = bucket ?? { count: 0, reset: current + windowMs };
    next.count += 1;
    buckets.set(key, next);
    return next.count <= max;
  };
}
