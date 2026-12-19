import { rounded } from './performanceStats.js';

export interface Finding {
  deviation?: number;
  zScore?: number;
  type: 'latency_spike' | 'sustained_degradation' | 'error_rate_surge';
  severity: 'low' | 'medium' | 'high';
  observedValue: number;
  baselineValue: number;
  threshold: number;
  at: number;
}
function median(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return (sorted[i] + sorted[(sorted.length - 1) >> 1]) / 2;
}

export function latencyBaseline(values: number[]) {
  if (values.length < 6) return null;
  const center = median([...values]);
  const mad = median(values.map((x) => Math.abs(x - center)));
  return { center, threshold: rounded(center + Math.max(50, center * 0.5, 3.5 * 1.4826 * mad)) };
}

// One instance per monitor. Only earlier successful checks train the latency baseline.
export class AnomalyDetector {
  private latency: number[] = [];
  private failures: number[] = [];
  private last?: { at: number; version: number };
  private run = 0;
  private surge = false;
  private current?: Finding;
  baselineStats() {
    if (!this.latency.length) return null;
    const mean = this.latency.reduce((a, b) => a + b, 0) / this.latency.length;
    const deviation = Math.sqrt(
      this.latency.reduce((a, b) => a + (b - mean) ** 2, 0) / this.latency.length,
    );
    return { mean, deviation };
  }
  ready = false;
  constructor(private interval: number) {}
  observe(at: number, version: number, ms: number, success: boolean, interval = this.interval) {
    if (this.last && (version !== this.last.version || at - this.last.at > interval * 3)) {
      this.ready = false;
      this.latency = [];
      this.failures = [];
      this.run = 0;
      this.surge = false;
      this.current = undefined;
    }
    this.last = { at, version };
    const baseline = latencyBaseline(this.latency);
    const findings: Finding[] = [];
    this.failures.push(Number(!success));
    if (this.failures.length > 29) this.failures.shift();
    if (this.failures.length >= 11) {
      this.ready = true;
      const earlier = this.failures.slice(0, -5);
      const prior = (100 * earlier.reduce((a, b) => a + b, 0)) / earlier.length;
      const recent = 20 * this.failures.slice(-5).reduce((a, b) => a + b, 0);
      const threshold = Math.max(40, prior + 25);
      if (recent >= threshold && !this.surge) {
        findings.push({
          at,
          type: 'error_rate_surge',
          severity: recent >= 80 ? 'high' : 'medium',
          observedValue: recent,
          baselineValue: rounded(prior),
          threshold: rounded(threshold),
        });
      }
      this.surge = recent >= threshold;
    }
    if (baseline) this.ready = true;
    if (success && baseline && ms > baseline.threshold) {
      this.run++;
      if (!this.current) {
        this.current = {
          at,
          type: 'latency_spike',
          severity: 'low',
          observedValue: ms,
          baselineValue: baseline.center,
          threshold: baseline.threshold,
        };
        findings.push(this.current);
      }
      const event = this.current;
      if (ms > event.observedValue) {
        event.observedValue = ms;
        event.at = at;
      }
      if (event.at === at) {
        const stats = this.baselineStats();
        if (stats) {
          event.deviation = rounded(stats.deviation);
          event.zScore = stats.deviation ? rounded((ms - stats.mean) / stats.deviation) : undefined;
        }
      }
      if (this.run >= 4) event.type = 'sustained_degradation';
      const ratio = event.observedValue / Math.max(1, event.baselineValue);
      event.severity =
        ratio >= 3 || this.run >= 8 ? 'high' : ratio >= 2 || this.run >= 4 ? 'medium' : 'low';
    } else {
      this.run = 0;
      this.current = undefined;
    }
    if (success && (!this.run || this.run > 12)) {
      this.latency.push(ms);
      if (this.latency.length > 24) this.latency.shift();
    }
    return { baseline, findings };
  }
}
