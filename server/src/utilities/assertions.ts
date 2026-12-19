import type { IAssertionResult, IMonitorAssertion } from '../models/index.js';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PATH_DEPTH = 6;

/**
 * Safely traverses a parsed JSON object using a dot-separated path (e.g. `data.status`).
 * Blocks prototype-pollution keys and never executes dynamic code or expressions.
 */
export function getSafeJsonPath(root: unknown, path: string): { found: boolean; value: unknown } {
  const segments = path
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0 || segments.length > MAX_PATH_DEPTH) {
    return { found: false, value: undefined };
  }

  let current: unknown = root;
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      return { found: false, value: undefined };
    }

    if (current === null || current === undefined || typeof current !== 'object') {
      return { found: false, value: undefined };
    }

    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[idx];
    } else if (Object.prototype.hasOwnProperty.call(current, segment)) {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return { found: false, value: undefined };
    }
  }

  return { found: true, value: current };
}

export interface EvaluateAssertionsInput {
  statusCode: number;
  expectedStatusCodes: number[];
  responseTimeMs: number;
  bodyText: string;
  assertions: IMonitorAssertion[];
}

export function evaluateAssertions(input: EvaluateAssertionsInput): IAssertionResult[] {
  const results: IAssertionResult[] = [];

  // Always check configured expected HTTP status codes first.
  const statusOk = input.expectedStatusCodes.includes(input.statusCode);
  results.push({
    type: 'status_code',
    path: null,
    passed: statusOk,
    message: statusOk
      ? `Status ${input.statusCode} matched expected [${input.expectedStatusCodes.join(', ')}]`
      : `Status ${input.statusCode} did not match expected [${input.expectedStatusCodes.join(', ')}]`,
  });

  let parsedJson: unknown = undefined;
  let jsonAttempted = false;

  const ensureJsonParsed = (): { ok: boolean; value: unknown } => {
    if (!jsonAttempted) {
      jsonAttempted = true;
      try {
        parsedJson = JSON.parse(input.bodyText);
      } catch {
        parsedJson = undefined;
      }
    }
    return { ok: parsedJson !== undefined, value: parsedJson };
  };

  for (const assertion of input.assertions) {
    if (assertion.type === 'status_code') {
      const expected = Number(assertion.expectedValue);
      const passed = Number.isInteger(expected) && input.statusCode === expected;
      results.push({
        type: 'status_code',
        path: null,
        passed,
        message: passed
          ? `Status code equals ${expected}`
          : `Expected status code ${String(assertion.expectedValue)}, received ${input.statusCode}`,
      });
      continue;
    }

    if (assertion.type === 'response_time_lt') {
      const limit = Number(assertion.expectedValue);
      const passed = Number.isFinite(limit) && input.responseTimeMs < limit;
      results.push({
        type: 'response_time_lt',
        path: null,
        passed,
        message: passed
          ? `Response time ${input.responseTimeMs}ms < ${limit}ms`
          : `Response time ${input.responseTimeMs}ms exceeded limit ${limit}ms`,
      });
      continue;
    }

    if (assertion.type === 'body_contains') {
      const needle = String(assertion.expectedValue ?? '');
      const passed = needle.length > 0 && input.bodyText.includes(needle);
      results.push({
        type: 'body_contains',
        path: null,
        passed,
        message: passed
          ? 'Response body contains expected text'
          : 'Response body did not contain expected text',
      });
      continue;
    }

    if (assertion.type === 'json_field_exists') {
      const path = (assertion.path ?? '').trim();
      const parsed = ensureJsonParsed();
      if (!parsed.ok) {
        results.push({
          type: 'json_field_exists',
          path,
          passed: false,
          message: 'Response body is not valid JSON',
        });
        continue;
      }
      const lookup = getSafeJsonPath(parsed.value, path);
      results.push({
        type: 'json_field_exists',
        path,
        passed: lookup.found,
        message: lookup.found
          ? `JSON field "${path}" exists`
          : `JSON field "${path}" was not found`,
      });
      continue;
    }

    if (assertion.type === 'json_field_equals') {
      const path = (assertion.path ?? '').trim();
      const parsed = ensureJsonParsed();
      if (!parsed.ok) {
        results.push({
          type: 'json_field_equals',
          path,
          passed: false,
          message: 'Response body is not valid JSON',
        });
        continue;
      }
      const lookup = getSafeJsonPath(parsed.value, path);
      if (!lookup.found) {
        results.push({
          type: 'json_field_equals',
          path,
          passed: false,
          message: `JSON field "${path}" was not found`,
        });
        continue;
      }

      const expected = assertion.expectedValue;
      const passed = String(lookup.value) === String(expected);
      results.push({
        type: 'json_field_equals',
        path,
        passed,
        message: passed
          ? `JSON field "${path}" matched expected value`
          : `JSON field "${path}" did not match expected value`,
      });
    }
  }

  return results;
}
