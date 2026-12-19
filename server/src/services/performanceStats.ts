export const rounded = (n: number) => Math.round(n * 100) / 100;
export const percent = (n: number, total: number) => (total ? rounded((100 * n) / total) : null);

// Durations are recorded as integer milliseconds. Keep frequencies rather than raw logs.
export class PerformanceStats {
  private histogram = new Map<number, number>();
  private mean = 0;
  private m2 = 0;
  count = 0;
  successes = 0;
  timeouts = 0;

  add(ms: number, success: boolean, timeout = false) {
    this.count++;
    this.successes += Number(success);
    this.timeouts += Number(timeout);
    const delta = ms - this.mean;
    this.mean += delta / this.count;
    this.m2 += delta * (ms - this.mean);
    this.histogram.set(ms, (this.histogram.get(ms) ?? 0) + 1);
  }

  snapshot() {
    const values = [...this.histogram.keys()].sort((a, b) => a - b);
    const rank = (n: number) => {
      for (const v of values) {
        n -= this.histogram.get(v)!;
        if (n <= 0) return v;
      }
      return null;
    };
    const n = this.count;
    const p50 = rank(Math.ceil(n / 2));
    return {
      totalChecks: n,
      successfulChecks: this.successes,
      failedChecks: n - this.successes,
      timeoutChecks: this.timeouts,
      uptimePercent: percent(this.successes, n),
      errorRatePercent: percent(n - this.successes, n),
      timeoutRatePercent: percent(this.timeouts, n),
      avgResponseTimeMs: n ? rounded(this.mean) : null,
      minResponseTimeMs: values.at(0) ?? null,
      maxResponseTimeMs: values.at(-1) ?? null,
      medianResponseTimeMs: p50 === null ? null : (p50 + rank(Math.floor(n / 2) + 1)!) / 2,
      p50ResponseTimeMs: p50,
      p95ResponseTimeMs: rank(Math.ceil(n * 0.95)),
      p99ResponseTimeMs: rank(Math.ceil(n * 0.99)),
      standardDeviationMs: n ? rounded(Math.sqrt(Math.max(0, this.m2 / n))) : null,
    };
  }
}

export function comparePeriods(
  a: ReturnType<PerformanceStats['snapshot']>,
  b: ReturnType<PerformanceStats['snapshot']>,
) {
  return {
    latencyChangePercent:
      a.avgResponseTimeMs && b.avgResponseTimeMs !== null
        ? rounded((100 * (b.avgResponseTimeMs - a.avgResponseTimeMs)) / a.avgResponseTimeMs)
        : null,
    uptimeChangePoints:
      a.uptimePercent !== null && b.uptimePercent !== null
        ? rounded(b.uptimePercent - a.uptimePercent)
        : null,
  };
}

export function expectedChecks(start: number, end: number, created: number, intervalMs: number) {
  return Math.max(0, Math.floor((end - Math.max(start, created)) / intervalMs));
}

// Never extrapolate failures over a monitoring gap or past a recovery.
export function failedDuration(at: number, next: number, intervalMs: number) {
  return Math.max(0, Math.min(intervalMs, next - at));
}
