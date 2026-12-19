import { onCheck, isolate } from './alertEngine.js';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { env } from '../configuration/env.js';
import {
  MonitoringLogModel,
  MonitorModel,
  type IAssertionResult,
  type IMonitor,
  type MonitoringErrorType,
  type MonitorStatus,
} from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { evaluateAssertions } from '../utilities/assertions.js';
import { decryptSecret } from '../utilities/encryption.js';
import {
  isRestrictedHeaderName,
  validateOutboundTarget,
  type DnsResolverFn,
  type ValidatedTarget,
} from '../utilities/ssrfGuard.js';
import { computeNextMonitorState } from './monitorStateMachine.js';
import { computeNextEstimatedCheckAt } from './schedulerService.js';
import { evaluateScheduledIncident } from '../services/incidentDetection.js';
import { publish } from '../sockets/bridge.js';

let activeChecksCount = 0;

export interface CheckExecutionOptions {
  resolver?: DnsResolverFn;
  allowPrivateIpsForTests?: boolean;
  maxResponseBytes?: number;
  source?: 'manual' | 'scheduled';
  executionId?: string;
  expectedConfigVersion?: number;
  scheduledAt?: Date | null;
  queueDelayMs?: number | null;
}

export interface ManualCheckResult {
  logId: string;
  executionId: string;
  monitorId: string;
  source: 'manual' | 'scheduled';
  status: MonitorStatus;
  success: boolean;
  degraded: boolean;
  staleIgnored?: boolean;
  duplicate?: boolean;
  statusCode: number | null;
  responseTimeMs: number;
  workerProcessingDurationMs: number;
  queueDelayMs: number | null;
  responseSizeBytes: number | null;
  errorType: MonitoringErrorType;
  errorMessage: string | null;
  assertionResults: IAssertionResult[];
  checkedAt: string;
}

interface RawHttpResult {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  bodyBuffer: Buffer;
  responseSizeBytes: number;
}

function classifyNetworkError(error: unknown): {
  errorType: MonitoringErrorType;
  message: string;
} {
  if (error instanceof AppError) {
    if (error.code === 'SSRF_BLOCKED') {
      return { errorType: 'ssrf_blocked', message: 'Destination blocked by security policy' };
    }
    if (error.code === 'DNS_ERROR') {
      return { errorType: 'dns_error', message: 'Unable to resolve target hostname' };
    }
    if (error.code === 'RESPONSE_TOO_LARGE') {
      return { errorType: 'response_too_large', message: 'Response exceeded maximum allowed size' };
    }
    return { errorType: 'network_error', message: error.message };
  }

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  if (code === 'ETIMEDOUT' || code === 'TIMEOUT') {
    return { errorType: 'timeout', message: 'Request timed out before a response was received' };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { errorType: 'dns_error', message: 'DNS lookup failed for target hostname' };
  }
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH') {
    return { errorType: 'connection_refused', message: 'Connection to target endpoint failed' };
  }
  if (
    code.startsWith('CERT_') ||
    code.startsWith('ERR_TLS_') ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT'
  ) {
    return { errorType: 'tls_error', message: 'TLS certificate validation failed' };
  }

  return { errorType: 'network_error', message: 'Network error while checking endpoint' };
}

function performSingleRequest(
  target: ValidatedTarget,
  method: string,
  headers: Record<string, string>,
  body: string | null,
  timeoutMs: number,
  maxResponseBytes: number,
): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const requestPath = `${target.url.pathname}${target.url.search}` || '/';

    const req = transport.request(
      {
        agent: false,
        hostname: target.hostname,
        port: target.port,
        path: requestPath,
        method,
        headers: {
          ...headers,
          Host: target.url.host,
        },
        // Pin DNS resolution directly to the pre-validated IP address to prevent DNS rebinding.
        lookup: (_hostname, opts, cb) => {
          if (opts && opts.all) {
            cb(null, [{ address: target.resolvedAddress, family: target.family }]);
            return;
          }
          cb(null, target.resolvedAddress, target.family);
        },
        ...(isHttps
          ? {
              servername: target.hostname,
              rejectUnauthorized: true,
            }
          : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let abortedForSize = false;

        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxResponseBytes) {
            abortedForSize = true;
            req.destroy();
            res.destroy();
            reject(
              new AppError('Response exceeded maximum allowed size', 413, {
                code: 'RESPONSE_TOO_LARGE',
              }),
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (abortedForSize) return;
          const bodyBuffer = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            bodyBuffer,
            responseSizeBytes: totalBytes,
          });
        });

        res.on('error', (err) => {
          if (!abortedForSize) reject(err);
        });
      },
    );

    const timer = setTimeout(() => {
      const timeoutErr = new Error('Request timed out') as Error & { code?: string };
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    }, timeoutMs);

    req.on('close', () => clearTimeout(timer));
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    if (body && method !== 'GET' && method !== 'HEAD') {
      req.write(body);
    }

    req.end();
  });
}

function buildOutboundHeaders(
  monitor: IMonitor,
  decryptedSecret: string | null,
  source: 'manual' | 'scheduled',
): { headers: Record<string, string>; queryAuthParam?: { name: string; value: string } } {
  const headers: Record<string, string> = {
    'User-Agent':
      source === 'scheduled'
        ? 'APIWatchPro/1.0 (Automated Health Check)'
        : 'APIWatchPro/1.0 (Manual Health Check)',
    Accept: 'application/json, text/plain, */*',
  };

  for (const h of monitor.headers ?? []) {
    if (!isRestrictedHeaderName(h.key)) {
      headers[h.key.trim()] = h.value;
    }
  }

  let queryAuthParam: { name: string; value: string } | undefined;

  if (decryptedSecret) {
    if (monitor.auth.type === 'bearer') {
      headers.Authorization = `Bearer ${decryptedSecret}`;
    } else if (monitor.auth.type === 'basic') {
      const encoded = Buffer.from(`${monitor.auth.username ?? ''}:${decryptedSecret}`).toString(
        'base64',
      );
      headers.Authorization = `Basic ${encoded}`;
    } else if (monitor.auth.type === 'api_key' && monitor.auth.apiKeyName) {
      if (
        monitor.auth.apiKeyLocation !== 'query' &&
        isRestrictedHeaderName(monitor.auth.apiKeyName)
      )
        throw new AppError('Restricted header', 400, { code: 'SSRF_BLOCKED' });
      if (monitor.auth.apiKeyLocation === 'query') {
        queryAuthParam = { name: monitor.auth.apiKeyName, value: decryptedSecret };
      } else {
        headers[monitor.auth.apiKeyName] = decryptedSecret;
      }
    }
  }

  if (monitor.body && monitor.method !== 'GET' && monitor.method !== 'HEAD') {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
  }

  return { headers, queryAuthParam };
}

/**
 * Unified, SSRF-hardened health check executor reused by both manual REST checks
 * and the BullMQ background worker.
 */
export async function executeHealthCheck(
  monitorId: string,
  workspaceId: string,
  options: CheckExecutionOptions = {},
): Promise<ManualCheckResult> {
  const source = options.source ?? 'manual';

  if (source === 'manual' && activeChecksCount >= env.manualCheckMaxConcurrency) {
    throw new AppError(
      'Too many concurrent health checks in progress. Please try again shortly.',
      429,
      { code: 'CHECK_CONCURRENCY_LIMIT' },
    );
  }

  const monitor = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    deletedAt: null,
  }).select('+auth.encryptedSecret');

  if (!monitor) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  if (monitor.status === 'paused' || !monitor.isActive) {
    throw new AppError('Paused monitors cannot be checked until resumed.', 409, {
      code: 'MONITOR_PAUSED',
    });
  }

  if (
    options.expectedConfigVersion !== undefined &&
    (monitor.configVersion ?? 1) !== options.expectedConfigVersion
  ) {
    throw new AppError('Stale monitor configuration version', 409, {
      code: 'STALE_CONFIG_VERSION',
    });
  }

  const executionId = options.executionId ?? `${source}-${crypto.randomUUID()}`;

  // Idempotency fast-path: skip re-execution if this executionId already persisted a log.
  const existingLog = await MonitoringLogModel.findOne({ executionId }).lean();
  if (existingLog) {
    if (source === 'scheduled') await evaluateScheduledIncident(String(existingLog._id));
    return {
      logId: String(existingLog._id),
      executionId,
      monitorId: String(monitor._id),
      source: existingLog.source,
      status: monitor.status,
      success: existingLog.success,
      degraded: Boolean(existingLog.degraded),
      duplicate: true,
      statusCode: existingLog.statusCode,
      responseTimeMs: existingLog.responseTimeMs,
      workerProcessingDurationMs: existingLog.workerProcessingDurationMs ?? 0,
      queueDelayMs: existingLog.queueDelayMs ?? null,
      responseSizeBytes: existingLog.responseSizeBytes,
      errorType: existingLog.errorType,
      errorMessage: existingLog.errorMessage,
      assertionResults: existingLog.assertionResults ?? [],
      checkedAt: new Date(existingLog.checkedAt).toISOString(),
    };
  }

  activeChecksCount += 1;
  const startedAt = new Date();
  const maxResponseBytes = options.maxResponseBytes ?? env.monitorMaxResponseBytes;
  const workerStartPerf = performance.now();

  let statusCode: number | null = null;
  let responseSizeBytes: number | null = null;
  let success = false;
  let degraded = false;
  let errorType: MonitoringErrorType = 'none';
  let errorMessage: string | null = null;
  let assertionResults: IAssertionResult[] = [];
  let responseTimeMs = 0;

  let prepared = false;
  try {
    const decryptedSecret =
      monitor.auth.type !== 'none' && monitor.auth.encryptedSecret
        ? decryptSecret(monitor.auth.encryptedSecret)
        : null;

    const { headers: initialHeaders, queryAuthParam } = buildOutboundHeaders(
      monitor,
      decryptedSecret,
      source,
    );

    prepared = true;
    let currentUrl = monitor.url;
    if (queryAuthParam) {
      const parsed = new URL(currentUrl);
      parsed.searchParams.set(queryAuthParam.name, queryAuthParam.value);
      currentUrl = parsed.toString();
    }

    const originalOrigin = new URL(monitor.url).origin;
    if (decryptedSecret && new URL(monitor.url).protocol !== 'https:' && env.nodeEnv !== 'test')
      throw new AppError('Credentials require HTTPS', 400, { code: 'SSRF_BLOCKED' });
    let currentHeaders = { ...initialHeaders };
    let redirectsRemaining = monitor.followRedirects ? Math.min(monitor.maxRedirects, 5) : 0;
    let response: RawHttpResult | null = null;

    const reqStartPerf = performance.now();
    while (true) {
      const target = await validateOutboundTarget(currentUrl, {
        resolver: options.resolver,
        allowPrivateIpsForTests: options.allowPrivateIpsForTests,
      });

      // Never forward credentials or sensitive headers across origins during redirects.
      if (target.url.origin !== originalOrigin) {
        if (!['GET', 'HEAD'].includes(monitor.method))
          throw new AppError('Cross-origin request blocked', 400, { code: 'SSRF_BLOCKED' });
        currentHeaders = {};
      }

      response = await performSingleRequest(
        target,
        monitor.method,
        currentHeaders,
        monitor.body,
        monitor.timeoutMs,
        maxResponseBytes,
      );

      const isRedirect =
        response.statusCode >= 300 &&
        response.statusCode < 400 &&
        typeof response.headers.location === 'string';

      if (isRedirect && redirectsRemaining > 0) {
        redirectsRemaining -= 1;
        currentUrl = new URL(response.headers.location!, target.url).toString();
        continue;
      }

      break;
    }

    responseTimeMs = Math.max(0, Math.round(performance.now() - reqStartPerf));
    statusCode = response.statusCode;
    responseSizeBytes = response.responseSizeBytes;
    const bodyText = response.bodyBuffer.toString('utf8');

    const expectedCodes =
      monitor.expectedStatusCodes.length > 0
        ? monitor.expectedStatusCodes
        : [monitor.expectedStatusCode];

    assertionResults = evaluateAssertions({
      statusCode,
      expectedStatusCodes: expectedCodes,
      responseTimeMs,
      bodyText,
      assertions: monitor.assertions,
    });

    const allPassed = assertionResults.every((r) => r.passed);
    const statusMatched = assertionResults[0]?.passed ?? true;

    if (!statusMatched) {
      success = false;
      errorType = 'http_error';
      errorMessage = assertionResults[0]?.message ?? `Unexpected HTTP status ${statusCode}`;
    } else if (!allPassed) {
      success = false;
      const failedAssertion = assertionResults.find((r) => !r.passed);
      errorType = 'assertion_failed';
      errorMessage = failedAssertion?.message ?? 'One or more assertions failed';
    } else if (responseTimeMs > monitor.responseTimeThresholdMs) {
      success = true;
      degraded = true;
      errorType = 'slow_response';
      errorMessage = `Response time ${responseTimeMs}ms exceeded slow threshold ${monitor.responseTimeThresholdMs}ms`;
    } else {
      success = true;
      degraded = false;
      errorType = 'none';
      errorMessage = null;
    }
  } catch (error) {
    responseTimeMs = Math.max(0, Math.round(performance.now() - workerStartPerf));
    const classified = classifyNetworkError(error);
    success = false;
    degraded = false;
    errorType = classified.errorType;
    errorMessage = classified.message;
  } finally {
    activeChecksCount = Math.max(0, activeChecksCount - 1);
  }

  const completedAt = new Date();
  const workerProcessingDurationMs = Math.max(0, Math.round(performance.now() - workerStartPerf));
  const queueDelayMs =
    options.queueDelayMs !== undefined && options.queueDelayMs !== null
      ? Math.max(0, Math.round(options.queueDelayMs))
      : options.scheduledAt
        ? Math.max(0, startedAt.getTime() - options.scheduledAt.getTime())
        : null;

  const internalFailure =
    !prepared || errorType === 'ssrf_blocked' || errorType === 'response_too_large';
  // Persist log idempotently (unique executionId prevents duplicates on retries/restarts).
  let logId = '';
  let duplicate = false;
  try {
    const log = await MonitoringLogModel.create({
      workspaceId: monitor.workspaceId,
      monitorId: monitor._id,
      executionId,
      source,
      configVersion: monitor.configVersion ?? 1,
      intervalSeconds: Math.max(env.monitorMinIntervalSeconds, monitor.intervalSeconds),
      scheduledAt: options.scheduledAt ?? null,
      startedAt,
      completedAt,
      checkedAt: completedAt,
      responseTimeMs,
      workerProcessingDurationMs,
      queueDelayMs,
      statusCode,
      success,
      degraded,
      isInfrastructureFailure: internalFailure,
      errorType,
      errorMessage,
      responseSizeBytes,
      assertionResults,
      isDemo: false,
    });
    logId = String(log._id);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 11000
    ) {
      duplicate = true;
      const existing = await MonitoringLogModel.findOne({ executionId }).lean();
      logId = existing ? String(existing._id) : '';
    } else {
      throw error;
    }
  }

  // Re-fetch latest monitor state before applying update so paused/deleted/edited monitors
  // are never overwritten by stale in-flight check results.
  const latest = await MonitorModel.findOne({
    _id: monitor._id,
    workspaceId: monitor.workspaceId,
  }).lean();

  if (
    !latest ||
    (source === 'scheduled' &&
      (internalFailure ||
        (options.scheduledAt &&
          latest.lastScheduledAt &&
          latest.lastScheduledAt >= options.scheduledAt))) ||
    (latest.lastCheckedAt && latest.lastCheckedAt > completedAt) ||
    latest.deletedAt !== null ||
    latest.status === 'paused' ||
    !latest.isActive ||
    (latest.configVersion ?? 1) !== (monitor.configVersion ?? 1)
  ) {
    return {
      logId,
      executionId,
      monitorId: String(monitor._id),
      source,
      status: latest?.status ?? monitor.status,
      success,
      degraded,
      staleIgnored: true,
      duplicate,
      statusCode,
      responseTimeMs,
      workerProcessingDurationMs,
      queueDelayMs,
      responseSizeBytes,
      errorType,
      errorMessage,
      assertionResults,
      checkedAt: completedAt.toISOString(),
    };
  }

  let resultingStatus: MonitorStatus = latest.status;

  async function notify() {
    const previousStatus = latest!.status;
    const event = {
      monitorId: String(monitor!._id),
      workspaceId: String(monitor!.workspaceId),
      source,
      configVersion: latest!.configVersion,
      resultId: logId,
      resultVersion: completedAt.getTime(),
      previousStatus,
      status: resultingStatus,
      success,
      degraded,
    };
    if (previousStatus !== resultingStatus) {
      await MonitoringLogModel.updateOne(
        { _id: logId },
        { $set: { previousStatus, changedTo: resultingStatus } },
      ).catch(() => console.warn({ event: 'transition_annotation_failed' }));
      publish({ ...event, type: 'monitor:status-changed' });
    }
    publish({ ...event, type: 'monitor:check-completed' });
  }
  if (source === 'scheduled' && !duplicate) {
    const nextState = computeNextMonitorState(
      {
        status:
          latest.scheduledStatus ??
          (latest.lastCheckSource === 'manual' ? 'pending' : latest.status),
        consecutiveFailures: latest.consecutiveFailures ?? 0,
        consecutiveSuccesses: latest.consecutiveSuccesses ?? 0,
        consecutiveFailureThreshold: latest.consecutiveFailureThreshold ?? 3,
        consecutiveRecoveryThreshold: latest.consecutiveRecoveryThreshold ?? 2,
      },
      { success, degraded },
    );

    if (!nextState.ignored) {
      resultingStatus = nextState.status;
      const updateResult = await MonitorModel.updateOne(
        {
          _id: monitor._id,
          deletedAt: null,
          isActive: true,
          status: { $ne: 'paused' },
          lastScheduledLogId: latest.lastScheduledLogId ?? null,
          lastCheckedAt: latest.lastCheckedAt ?? null,
          configVersion: latest.configVersion ?? 1,
        },
        {
          $set: {
            scheduledStatus: nextState.status,
            lastScheduledLogId: logId,
            status: nextState.status,
            consecutiveFailures: nextState.consecutiveFailures,
            consecutiveSuccesses: nextState.consecutiveSuccesses,
            lastCheckedAt: completedAt,
            lastScheduledAt: options.scheduledAt ?? startedAt,
            lastCheckDurationMs: workerProcessingDurationMs,
            lastResponseTimeMs: responseTimeMs,
            lastStatusCode: statusCode,
            lastErrorMessage: errorMessage,
            lastCheckSource: 'scheduled',
            nextEstimatedCheckAt: computeNextEstimatedCheckAt(latest.intervalSeconds, completedAt),
            ...(success ? { lastSuccessfulCheckAt: completedAt } : {}),
          },
        },
      );

      if (updateResult.modifiedCount === 0) {
        return {
          logId,
          executionId,
          monitorId: String(monitor._id),
          source,
          status: latest.status,
          success,
          degraded,
          staleIgnored: true,
          duplicate,
          statusCode,
          responseTimeMs,
          workerProcessingDurationMs,
          queueDelayMs,
          responseSizeBytes,
          errorType,
          errorMessage,
          assertionResults,
          checkedAt: completedAt.toISOString(),
        };
      }

      await notify();
      await evaluateScheduledIncident(logId);
      await isolate(() => onCheck(logId));
    }
  } else if (source === 'manual' && !duplicate) {
    // Manual checks record separate latest manual fields AND update latest visual status
    // without modifying scheduled consecutive failure/recovery counters or uptime.
    resultingStatus = !success ? 'down' : degraded ? 'degraded' : 'operational';
    const applied = await MonitorModel.updateOne(
      {
        _id: monitor._id,
        configVersion: latest.configVersion,
        lastCheckedAt: latest.lastCheckedAt ?? null,
        deletedAt: null,
        isActive: true,
        status: { $ne: 'paused' },
      },
      {
        $set: {
          status: resultingStatus,
          lastCheckedAt: completedAt,
          lastResponseTimeMs: responseTimeMs,
          lastStatusCode: statusCode,
          lastErrorMessage: errorMessage,
          lastCheckSource: 'manual',
          lastManualCheckAt: completedAt,
          lastManualResponseTimeMs: responseTimeMs,
          lastManualStatusCode: statusCode,
          ...(success ? { lastSuccessfulCheckAt: completedAt } : {}),
        },
      },
    );
    if (applied.modifiedCount) await notify();
  }

  return {
    logId,
    executionId,
    monitorId: String(monitor._id),
    source,
    status: resultingStatus,
    success,
    degraded,
    duplicate,
    statusCode,
    responseTimeMs,
    workerProcessingDurationMs,
    queueDelayMs,
    responseSizeBytes,
    errorType,
    errorMessage,
    assertionResults,
    checkedAt: completedAt.toISOString(),
  };
}

/**
 * Backward-compatible Phase 5 entry point for manual REST checks.
 */
export async function executeManualHealthCheck(
  monitorId: string,
  workspaceId: string,
  options: CheckExecutionOptions = {},
): Promise<ManualCheckResult> {
  return executeHealthCheck(monitorId, workspaceId, {
    ...options,
    source: 'manual',
  });
}
