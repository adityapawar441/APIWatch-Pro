import { describe, it, expect } from 'vitest';
import { AnomalyDetector, latencyBaseline } from '../src/services/anomalyDetector.js';
import {
  PerformanceStats,
  comparePeriods,
  expectedChecks,
  failedDuration,
} from '../src/services/performanceStats.js';

describe('Performance statistics', () => {
  it('distinguishes even median and nearest-rank P50 with duplicates and zeros', () => {
    const stats = new PerformanceStats();
    expect(stats.snapshot()).toMatchObject({
      totalChecks: 0,
      uptimePercent: null,
      avgResponseTimeMs: null,
      p99ResponseTimeMs: null,
    });
    for (const ms of [20, 0, 20, 10]) stats.add(ms, ms !== 0, ms === 0);
    expect(stats.snapshot()).toEqual({
      totalChecks: 4,
      successfulChecks: 3,
      failedChecks: 1,
      timeoutChecks: 1,
      timeoutRatePercent: 25,
      uptimePercent: 75,
      errorRatePercent: 25,
      minResponseTimeMs: 0,
      maxResponseTimeMs: 20,
      avgResponseTimeMs: 12.5,
      p50ResponseTimeMs: 10,
      medianResponseTimeMs: 15,
      p95ResponseTimeMs: 20,
      p99ResponseTimeMs: 20,
      standardDeviationMs: 8.29,
    });
  });
  it('uses raw frequencies for exact tails and compares check-weighted half windows', () => {
    const a = new PerformanceStats(),
      b = new PerformanceStats();
    for (let i = 1; i <= 100; i++) a.add(i, i % 2 === 0);
    b.add(101, true);
    expect(a.snapshot()).toMatchObject({
      p50ResponseTimeMs: 50,
      p95ResponseTimeMs: 95,
      p99ResponseTimeMs: 99,
    });
    expect(comparePeriods(a.snapshot(), b.snapshot())).toEqual({
      latencyChangePercent: 100,
      uptimeChangePoints: 50,
    });
    expect(
      comparePeriods(new PerformanceStats().snapshot(), b.snapshot()).latencyChangePercent,
    ).toBeNull();
  });
  it('clips downtime to recovery, interval and window and accounts for creation time', () => {
    expect(failedDuration(50, 70, 60)).toBe(20);
    expect(failedDuration(50, 500, 60)).toBe(60);
    expect(expectedChecks(0, 600, 300, 60)).toBe(5);
    expect(expectedChecks(400, 600, 300, 60)).toBe(3);
  });
});

describe('Per-monitor anomaly detection', () => {
  function trained() {
    const detector = new AnomalyDetector(1000);
    for (let i = 0; i < 6; i++)
      expect(detector.observe(i * 1000, 1, 100, true).findings).toEqual([]);
    return detector;
  }
  it('resists isolated outliers, flat baselines, and ordinary jitter', () => {
    expect(latencyBaseline([100, 100, 100, 100, 100, 9000])).toEqual({
      center: 100,
      threshold: 150,
    });
    expect(trained().observe(6000, 1, 149, true).findings).toHaveLength(0);
  });
  it('merges a slow streak into one sustained episode and tracks its peak', () => {
    const detector = trained();
    const first = detector.observe(6000, 1, 175, true).findings[0];
    expect(first).toMatchObject({ type: 'latency_spike', severity: 'low' });
    for (const i of [7, 8, 9])
      expect(detector.observe(i * 1000, 1, 215, true).findings).toHaveLength(0);
    expect(first).toMatchObject({
      type: 'sustained_degradation',
      severity: 'medium',
      observedValue: 215,
    });
    detector.observe(10000, 1, 100, true);
    expect(detector.observe(11000, 1, 800, true).findings[0].severity).toBe('high');
  });
  it('resets on config changes and long gaps', () => {
    expect(trained().observe(6000, 2, 900, true).findings).toHaveLength(0);
    expect(trained().observe(10000, 1, 900, true).findings).toHaveLength(0);
  });
  it('detects a burst of errors without training on failed durations', () => {
    const detector = trained();
    for (let i = 6; i < 10; i++) detector.observe(i * 1000, 1, 900, false);
    const observation = detector.observe(10000, 1, 900, false);
    expect(observation.baseline?.center).toBe(100);
    expect(observation.findings).toMatchObject([
      { type: 'error_rate_surge', severity: 'high', observedValue: 100, baselineValue: 0 },
    ]);
    expect(detector.observe(11000, 1, 900, false).findings).toHaveLength(0);
  });
});
