import type { MonitorStatus } from '../models/index.js';

export interface MonitorStateSnapshot {
  status: MonitorStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  consecutiveFailureThreshold: number;
  consecutiveRecoveryThreshold: number;
}

export interface CheckOutcome {
  success: boolean;
  degraded: boolean;
  isInfrastructureFailure?: boolean;
}

export interface NextMonitorState {
  status: MonitorStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  ignored: boolean;
}

/**
 * Concurrency-safe deterministic state machine for scheduled monitoring results.
 *
 * Rules:
 * - `paused` monitors never transition via stale background worker results.
 * - Infrastructure failures (Redis/worker/DB outages) never alter API status or counters.
 * - `pending` becomes `operational` (or `degraded` if slow) on first successful scheduled check.
 * - `operational` becomes `degraded` when response exceeds slow threshold.
 * - `operational` / `degraded` become `down` once `consecutiveFailures >= consecutiveFailureThreshold`.
 * - `down` recovers to `operational` / `degraded` only once `consecutiveSuccesses >= consecutiveRecoveryThreshold`.
 */
export function computeNextMonitorState(
  current: MonitorStateSnapshot,
  outcome: CheckOutcome,
): NextMonitorState {
  if (current.status === 'paused' || outcome.isInfrastructureFailure) {
    return {
      status: current.status,
      consecutiveFailures: current.consecutiveFailures,
      consecutiveSuccesses: current.consecutiveSuccesses,
      ignored: true,
    };
  }

  const failureThreshold = Math.max(1, current.consecutiveFailureThreshold);
  const recoveryThreshold = Math.max(1, current.consecutiveRecoveryThreshold);

  if (outcome.success) {
    const nextSuccesses = current.consecutiveSuccesses + 1;
    const healthyTarget: MonitorStatus = outcome.degraded ? 'degraded' : 'operational';

    if (current.status === 'down') {
      if (nextSuccesses >= recoveryThreshold) {
        return {
          status: healthyTarget,
          consecutiveFailures: 0,
          consecutiveSuccesses: nextSuccesses,
          ignored: false,
        };
      }
      return {
        status: 'down',
        consecutiveFailures: 0,
        consecutiveSuccesses: nextSuccesses,
        ignored: false,
      };
    }

    return {
      status: healthyTarget,
      consecutiveFailures: 0,
      consecutiveSuccesses: nextSuccesses,
      ignored: false,
    };
  }

  // Unsuccessful availability check (external HTTP error, timeout, DNS, TLS, assertion failure).
  const nextFailures = current.consecutiveFailures + 1;

  if (current.status === 'down') {
    return {
      status: 'down',
      consecutiveFailures: nextFailures,
      consecutiveSuccesses: 0,
      ignored: false,
    };
  }

  const shouldTransitionDown = nextFailures >= failureThreshold;
  return {
    status: shouldTransitionDown ? 'down' : current.status,
    consecutiveFailures: nextFailures,
    consecutiveSuccesses: 0,
    ignored: false,
  };
}
