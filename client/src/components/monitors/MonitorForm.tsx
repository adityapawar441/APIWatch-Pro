import { AlertTriangle, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  HTTP_METHOD_OPTIONS,
  MONITOR_INTERVAL_OPTIONS,
  type ApiKeyLocation,
  type AssertionType,
  type HttpMethod,
  type MonitorAssertion,
  type MonitorAuthType,
  type MonitorDTO,
  type MonitorMutationPayload,
} from '../../types/monitor';
import { Badge, Button, Card, ConfirmDialog, Input, Select } from '../ui';

interface MonitorFormProps {
  mode: 'create' | 'edit';
  initialData?: MonitorDTO;
  workspaceId?: string;
  submitting?: boolean;
  serverError?: string | null;
  onSubmit: (payload: MonitorMutationPayload) => void;
  onCancel: () => void;
}

type FormTab = 'general' | 'request' | 'auth' | 'assertions' | 'settings';

const NON_READ_ONLY = new Set<HttpMethod>(['POST', 'PUT', 'PATCH', 'DELETE']);

const TABS: Array<{ id: FormTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'request', label: 'Request' },
  { id: 'auth', label: 'Authentication' },
  { id: 'assertions', label: 'Assertions' },
  { id: 'settings', label: 'Monitoring' },
];

export function MonitorForm({
  mode,
  initialData,
  workspaceId,
  submitting = false,
  serverError,
  onSubmit,
  onCancel,
}: MonitorFormProps) {
  const [activeTab, setActiveTab] = useState<FormTab>('general');
  const [dirty, setDirty] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // General fields
  const [name, setName] = useState(initialData?.name ?? '');
  const [description, setDescription] = useState(initialData?.description ?? '');
  const [url, setUrl] = useState(initialData?.url ?? '');
  const [tagsInput, setTagsInput] = useState((initialData?.tags ?? []).join(', '));

  // Request fields
  const [method, setMethod] = useState<HttpMethod>(initialData?.method ?? 'GET');
  const [headers, setHeaders] = useState<Array<{ key: string; value: string }>>(
    initialData?.headers.filter((h) => !h.redacted).map((h) => ({ key: h.key, value: h.value })) ??
      [],
  );
  const [body, setBody] = useState(initialData?.body ?? '');
  const [authorizationConfirmed, setAuthorizationConfirmed] = useState(
    initialData?.authorizationConfirmed ?? false,
  );
  const [allowScheduledExecution, setAllowScheduledExecution] = useState(
    initialData?.allowScheduledExecution ?? false,
  );

  // Auth fields (never pre-fill plaintext secrets!)
  const [authType, setAuthType] = useState<MonitorAuthType>(initialData?.auth.type ?? 'none');
  const [authUsername, setAuthUsername] = useState(initialData?.auth.username ?? '');
  const [apiKeyName, setApiKeyName] = useState(initialData?.auth.apiKeyName ?? 'X-API-Key');
  const [apiKeyLocation, setApiKeyLocation] = useState<ApiKeyLocation>(
    initialData?.auth.apiKeyLocation ?? 'header',
  );
  const [authSecret, setAuthSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);

  // Assertions
  const [assertions, setAssertions] = useState<MonitorAssertion[]>(initialData?.assertions ?? []);

  // Monitoring settings
  const [intervalSeconds, setIntervalSeconds] = useState(initialData?.intervalSeconds ?? 60);
  const [timeoutMs, setTimeoutMs] = useState(initialData?.timeoutMs ?? 10000);
  const [expectedCodesInput, setExpectedCodesInput] = useState(
    (initialData?.expectedStatusCodes ?? [200]).join(', '),
  );
  const [responseTimeThresholdMs, setResponseTimeThresholdMs] = useState(
    initialData?.responseTimeThresholdMs ?? 1500,
  );
  const [importance, setImportance] = useState(initialData?.importance ?? 'normal');
  const [performanceIncidents, setPerformanceIncidents] = useState(
    initialData?.performanceIncidents ?? false,
  );
  const [anomalyThreshold, setAnomalyThreshold] = useState(initialData?.anomalyThreshold ?? 4);
  const [consecutiveFailureThreshold, setConsecutiveFailureThreshold] = useState(
    initialData?.consecutiveFailureThreshold ?? 3,
  );
  const [consecutiveRecoveryThreshold, setConsecutiveRecoveryThreshold] = useState(
    initialData?.consecutiveRecoveryThreshold ?? 2,
  );
  const [followRedirects, setFollowRedirects] = useState(initialData?.followRedirects ?? false);
  const [maxRedirects, setMaxRedirects] = useState(initialData?.maxRedirects ?? 3);

  const markDirty = () => {
    if (!dirty) setDirty(true);
  };

  const isNonReadOnly = NON_READ_ONLY.has(method);
  const existingHasSecret = Boolean(initialData?.auth.hasSecret);

  const handleCancelClick = () => {
    if (dirty) {
      setConfirmLeaveOpen(true);
      return;
    }
    onCancel();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (name.trim().length < 2) {
      setActiveTab('general');
      setValidationError('Monitor name must be at least 2 characters.');
      return;
    }

    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Only HTTP and HTTPS URLs are allowed.');
      }
      if (parsed.username || parsed.password) {
        throw new Error('Do not embed credentials in the URL. Use the Authentication tab.');
      }
    } catch (err) {
      setActiveTab('general');
      setValidationError(err instanceof Error ? err.message : 'Enter a valid HTTP/HTTPS URL.');
      return;
    }

    if (isNonReadOnly && !authorizationConfirmed) {
      setActiveTab('request');
      setValidationError(
        'Please confirm ownership or explicit authorization for non-read-only HTTP methods.',
      );
      return;
    }

    if (body.trim() && method !== 'GET' && method !== 'HEAD') {
      try {
        JSON.parse(body);
      } catch {
        setActiveTab('request');
        setValidationError('Request body must be valid JSON.');
        return;
      }
    }

    if (authType !== 'none' && mode === 'create' && !authSecret.trim()) {
      setActiveTab('auth');
      setValidationError('Enter a credential secret for the selected authentication method.');
      return;
    }

    const expectedStatusCodes = expectedCodesInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 100 && n <= 599);

    if (expectedStatusCodes.length === 0) {
      setActiveTab('settings');
      setValidationError('Provide at least one valid HTTP status code (100–599).');
      return;
    }

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 10);

    const payload: MonitorMutationPayload = {
      ...(mode === 'create' && workspaceId ? { workspaceId } : {}),
      name: name.trim(),
      description: description.trim(),
      url: url.trim(),
      tags,
      method,
      headers: headers.filter((h) => h.key.trim().length > 0),
      body: body.trim() ? body : null,
      auth: {
        type: authType,
        username: authType === 'basic' ? authUsername.trim() : null,
        apiKeyName: authType === 'api_key' ? apiKeyName.trim() : null,
        apiKeyLocation: authType === 'api_key' ? apiKeyLocation : undefined,
        ...(authSecret.trim() ? { secret: authSecret.trim() } : {}),
        ...(clearSecret ? { clearSecret: true } : {}),
      },
      authorizationConfirmed,
      allowScheduledExecution: isNonReadOnly ? allowScheduledExecution : true,
      intervalSeconds,
      timeoutMs,
      expectedStatusCodes,
      responseTimeThresholdMs,
      importance,
      performanceIncidents,
      anomalyThreshold,
      consecutiveFailureThreshold,
      consecutiveRecoveryThreshold,
      followRedirects,
      maxRedirects,
      assertions,
    };

    onSubmit(payload);
  };

  return (
    <>
      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-12" noValidate>
        <div className="space-y-5 lg:col-span-8">
          {/* Tab Bar */}
          <div
            role="tablist"
            aria-label="Monitor configuration sections"
            className="flex flex-wrap gap-1 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-1"
          >
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {(validationError || serverError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-600 dark:text-rose-300"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{validationError ?? serverError}</span>
            </div>
          )}

          <Card padding="lg" className="space-y-4">
            {activeTab === 'general' && (
              <>
                <Input
                  id="monitor-name"
                  label="Monitor name"
                  placeholder="Production Auth API Health"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    markDirty();
                  }}
                />
                <Input
                  id="monitor-url"
                  label="Target URL"
                  placeholder="https://api.example.com/health"
                  hint="Only public HTTP/HTTPS endpoints are permitted. Private, localhost, and metadata IPs are blocked."
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    markDirty();
                  }}
                />
                <div>
                  <label
                    htmlFor="monitor-description"
                    className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                  >
                    Description <span className="text-[var(--text-muted)]">(optional)</span>
                  </label>
                  <textarea
                    id="monitor-description"
                    rows={3}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      markDirty();
                    }}
                    placeholder="What service or SLA does this monitor verify?"
                    className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-main)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </div>
                <Input
                  id="monitor-tags"
                  label="Tags"
                  placeholder="production, auth, critical"
                  hint="Comma-separated tags (up to 10)."
                  value={tagsInput}
                  onChange={(e) => {
                    setTagsInput(e.target.value);
                    markDirty();
                  }}
                />
              </>
            )}

            {activeTab === 'request' && (
              <>
                <div>
                  <p className="mb-2 text-sm font-medium text-[var(--text-primary)]">HTTP method</p>
                  <div className="flex flex-wrap gap-2">
                    {HTTP_METHOD_OPTIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setMethod(m);
                          markDirty();
                        }}
                        className={`rounded-lg border px-3.5 py-2 font-mono text-xs font-semibold transition-colors cursor-pointer ${
                          method === m
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                            : 'border-[var(--border-default)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {isNonReadOnly && (
                  <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300">
                    <p className="font-semibold">Non-read-only HTTP method selected ({method})</p>
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        checked={authorizationConfirmed}
                        onChange={(e) => {
                          setAuthorizationConfirmed(e.target.checked);
                          markDirty();
                        }}
                        className="mt-0.5"
                      />
                      <span>
                        I confirm that I own this endpoint or have explicit authorization to send{' '}
                        {method} health-check requests safely.
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        checked={allowScheduledExecution}
                        onChange={(e) => {
                          setAllowScheduledExecution(e.target.checked);
                          markDirty();
                        }}
                        className="mt-0.5"
                      />
                      <span>
                        Allow repeated scheduled execution once background scheduling is enabled
                        (disabled by default for safety).
                      </span>
                    </label>
                  </div>
                )}

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-medium text-[var(--text-primary)]">Custom headers</p>
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                      onClick={() => {
                        setHeaders((prev) => [...prev, { key: '', value: '' }]);
                        markDirty();
                      }}
                    >
                      Add header
                    </Button>
                  </div>
                  <div className="space-y-2">
                    {headers.length === 0 ? (
                      <p className="text-xs text-[var(--text-secondary)]">
                        No custom headers configured. Restricted headers (Host, proxy headers) are
                        blocked automatically.
                      </p>
                    ) : (
                      headers.map((header, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <Input
                            placeholder="Header name"
                            value={header.key}
                            onChange={(e) => {
                              const next = [...headers];
                              next[idx] = { ...header, key: e.target.value };
                              setHeaders(next);
                              markDirty();
                            }}
                          />
                          <Input
                            placeholder="Header value"
                            value={header.value}
                            onChange={(e) => {
                              const next = [...headers];
                              next[idx] = { ...header, value: e.target.value };
                              setHeaders(next);
                              markDirty();
                            }}
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Remove header"
                            onClick={() => {
                              setHeaders((prev) => prev.filter((_, i) => i !== idx));
                              markDirty();
                            }}
                          >
                            <Trash2 className="h-4 w-4 text-rose-500" />
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {method !== 'GET' && method !== 'HEAD' && (
                  <div>
                    <label
                      htmlFor="monitor-body"
                      className="mb-1.5 block text-sm font-medium text-[var(--text-primary)]"
                    >
                      JSON request body <span className="text-[var(--text-muted)]">(optional)</span>
                    </label>
                    <textarea
                      id="monitor-body"
                      rows={5}
                      value={body}
                      onChange={(e) => {
                        setBody(e.target.value);
                        markDirty();
                      }}
                      placeholder='{"ping": true}'
                      className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-main)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                )}
              </>
            )}

            {activeTab === 'auth' && (
              <>
                <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>
                    Credentials are encrypted at rest with AES-256-GCM and never returned in API
                    responses.
                  </span>
                </div>

                <Select
                  id="monitor-auth-type"
                  label="Authentication type"
                  value={authType}
                  onChange={(e) => {
                    setAuthType(e.target.value as MonitorAuthType);
                    setClearSecret(false);
                    markDirty();
                  }}
                  options={[
                    { value: 'none', label: 'No authentication' },
                    { value: 'bearer', label: 'Bearer token' },
                    { value: 'basic', label: 'Basic authentication' },
                    { value: 'api_key', label: 'API key' },
                  ]}
                />

                {mode === 'edit' && existingHasSecret && authType !== 'none' && !clearSecret && (
                  <div className="flex items-center justify-between rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-600 dark:text-indigo-300">
                    <span>An encrypted credential is already stored for this monitor.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setClearSecret(true);
                        markDirty();
                      }}
                      className="font-semibold underline cursor-pointer"
                    >
                      Remove secret
                    </button>
                  </div>
                )}

                {authType === 'basic' && (
                  <Input
                    id="monitor-auth-username"
                    label="Username"
                    value={authUsername}
                    onChange={(e) => {
                      setAuthUsername(e.target.value);
                      markDirty();
                    }}
                  />
                )}

                {authType === 'api_key' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      id="monitor-apikey-name"
                      label="Key name"
                      placeholder="X-API-Key"
                      value={apiKeyName}
                      onChange={(e) => {
                        setApiKeyName(e.target.value);
                        markDirty();
                      }}
                    />
                    <Select
                      id="monitor-apikey-location"
                      label="Location"
                      value={apiKeyLocation}
                      onChange={(e) => {
                        setApiKeyLocation(e.target.value as ApiKeyLocation);
                        markDirty();
                      }}
                      options={[
                        { value: 'header', label: 'HTTP Header' },
                        { value: 'query', label: 'Query parameter' },
                      ]}
                    />
                  </div>
                )}

                {authType !== 'none' && (
                  <Input
                    id="monitor-auth-secret"
                    type="password"
                    autoComplete="new-password"
                    label={
                      mode === 'edit' && existingHasSecret
                        ? 'Replace secret (leave blank to keep existing)'
                        : authType === 'bearer'
                          ? 'Bearer token'
                          : authType === 'basic'
                            ? 'Password'
                            : 'API key value'
                    }
                    value={authSecret}
                    onChange={(e) => {
                      setAuthSecret(e.target.value);
                      setClearSecret(false);
                      markDirty();
                    }}
                    placeholder={
                      mode === 'edit' && existingHasSecret ? '••••••••••••' : 'Enter secret value'
                    }
                  />
                )}
              </>
            )}

            {activeTab === 'assertions' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      Response assertions
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Safe declarative checks (no arbitrary JavaScript is executed).
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setAssertions((prev) => [
                        ...prev,
                        { type: 'body_contains', expectedValue: '' },
                      ]);
                      markDirty();
                    }}
                  >
                    Add assertion
                  </Button>
                </div>

                {assertions.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[var(--border-default)] p-5 text-center text-xs text-[var(--text-secondary)]">
                    No extra assertions configured. Expected HTTP status code is always checked.
                  </p>
                ) : (
                  assertions.map((assertion, idx) => (
                    <div
                      key={idx}
                      className="grid gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-main)] p-3 sm:grid-cols-12"
                    >
                      <div className="sm:col-span-4">
                        <Select
                          value={assertion.type}
                          onChange={(e) => {
                            const next = [...assertions];
                            next[idx] = {
                              type: e.target.value as AssertionType,
                              path: '',
                              expectedValue: '',
                            };
                            setAssertions(next);
                            markDirty();
                          }}
                          options={[
                            { value: 'status_code', label: 'Status code equals' },
                            { value: 'response_time_lt', label: 'Response time < ms' },
                            { value: 'body_contains', label: 'Body contains text' },
                            { value: 'json_field_exists', label: 'JSON field exists' },
                            { value: 'json_field_equals', label: 'JSON field equals' },
                          ]}
                        />
                      </div>

                      {(assertion.type === 'json_field_exists' ||
                        assertion.type === 'json_field_equals') && (
                        <div className="sm:col-span-3">
                          <Input
                            placeholder="data.status"
                            value={assertion.path ?? ''}
                            onChange={(e) => {
                              const next = [...assertions];
                              next[idx] = { ...assertion, path: e.target.value };
                              setAssertions(next);
                              markDirty();
                            }}
                          />
                        </div>
                      )}

                      {assertion.type !== 'json_field_exists' && (
                        <div
                          className={
                            assertion.type === 'json_field_equals'
                              ? 'sm:col-span-4'
                              : 'sm:col-span-7'
                          }
                        >
                          <Input
                            placeholder="Expected value"
                            value={
                              assertion.expectedValue === null ||
                              assertion.expectedValue === undefined
                                ? ''
                                : String(assertion.expectedValue)
                            }
                            onChange={(e) => {
                              const next = [...assertions];
                              next[idx] = { ...assertion, expectedValue: e.target.value };
                              setAssertions(next);
                              markDirty();
                            }}
                          />
                        </div>
                      )}

                      <div className="flex items-center justify-end sm:col-span-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remove assertion"
                          onClick={() => {
                            setAssertions((prev) => prev.filter((_, i) => i !== idx));
                            markDirty();
                          }}
                        >
                          <Trash2 className="h-4 w-4 text-rose-500" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'settings' && (
              <div className="space-y-4">
                <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-600 dark:text-indigo-300">
                  Active monitors are automatically scheduled via Redis/BullMQ when the monitoring
                  engine is running. Manual checks remain available anytime.
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    id="monitor-interval"
                    label="Monitoring interval"
                    value={String(intervalSeconds)}
                    onChange={(e) => {
                      setIntervalSeconds(Number(e.target.value));
                      markDirty();
                    }}
                    options={MONITOR_INTERVAL_OPTIONS.map((o) => ({
                      value: String(o.value),
                      label: o.label,
                    }))}
                  />
                  <Input
                    id="monitor-timeout"
                    type="number"
                    min={1000}
                    max={30000}
                    label="Request timeout (ms)"
                    value={timeoutMs}
                    onChange={(e) => {
                      setTimeoutMs(Number(e.target.value));
                      markDirty();
                    }}
                  />
                  <Input
                    id="monitor-expected-codes"
                    label="Expected HTTP status codes"
                    placeholder="200, 204"
                    hint="Comma-separated codes (100–599)."
                    value={expectedCodesInput}
                    onChange={(e) => {
                      setExpectedCodesInput(e.target.value);
                      markDirty();
                    }}
                  />
                  <Input
                    id="monitor-slow-threshold"
                    type="number"
                    min={50}
                    max={60000}
                    label="Slow response threshold (ms)"
                    value={responseTimeThresholdMs}
                    onChange={(e) => {
                      setResponseTimeThresholdMs(Number(e.target.value));
                      markDirty();
                    }}
                  />
                  <label className="grid gap-2 text-xs">
                    Monitor importance
                    <select
                      className="rounded-lg border border-line bg-card p-2"
                      value={importance}
                      onChange={(e) => setImportance(e.target.value as typeof importance)}
                    >
                      {['low', 'normal', 'high', 'critical'].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={performanceIncidents}
                      onChange={(e) => setPerformanceIncidents(e.target.checked)}
                    />
                    Open incidents for sustained latency anomalies
                  </label>
                  {performanceIncidents && (
                    <Input
                      id="monitor-anomaly"
                      type="number"
                      min={2}
                      max={12}
                      label="Consecutive anomalies (2-12)"
                      value={anomalyThreshold}
                      onChange={(e) => setAnomalyThreshold(Number(e.target.value))}
                    />
                  )}
                  <Input
                    id="monitor-fail-threshold"
                    type="number"
                    min={1}
                    max={20}
                    label="Consecutive failure threshold"
                    value={consecutiveFailureThreshold}
                    onChange={(e) => {
                      setConsecutiveFailureThreshold(Number(e.target.value));
                      markDirty();
                    }}
                  />
                  <Input
                    id="monitor-recovery-threshold"
                    type="number"
                    min={1}
                    max={20}
                    label="Consecutive recovery threshold"
                    value={consecutiveRecoveryThreshold}
                    onChange={(e) => {
                      setConsecutiveRecoveryThreshold(Number(e.target.value));
                      markDirty();
                    }}
                  />
                </div>

                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={followRedirects}
                      onChange={(e) => {
                        setFollowRedirects(e.target.checked);
                        markDirty();
                      }}
                    />
                    <span>
                      Follow redirects (disabled by default; every hop is revalidated against SSRF
                      rules and secrets are stripped cross-origin)
                    </span>
                  </label>
                  {followRedirects && (
                    <div className="max-w-[180px] pl-5">
                      <Input
                        id="monitor-max-redirects"
                        type="number"
                        min={1}
                        max={5}
                        label="Max redirects"
                        value={maxRedirects}
                        onChange={(e) => {
                          setMaxRedirects(Number(e.target.value));
                          markDirty();
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </Card>

          <div className="flex items-center justify-end gap-3">
            <Button variant="outline" onClick={handleCancelClick} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              {mode === 'create' ? 'Create Monitor' : 'Save Changes'}
            </Button>
          </div>
        </div>

        {/* Live configuration summary panel */}
        <aside className="lg:col-span-4">
          <Card padding="md" className="sticky top-22 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Configuration summary
              </h2>
              <Badge tone="info" className="font-mono">
                {method}
              </Badge>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Interval</dt>
                <dd className="font-medium text-[var(--text-primary)]">{intervalSeconds}s</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Timeout</dt>
                <dd className="font-medium text-[var(--text-primary)]">{timeoutMs} ms</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Expected status</dt>
                <dd className="font-mono font-medium text-[var(--text-primary)]">
                  {expectedCodesInput || '200'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Slow threshold</dt>
                <dd className="font-medium text-[var(--text-primary)]">
                  {responseTimeThresholdMs} ms
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Authentication</dt>
                <dd className="capitalize font-medium text-[var(--text-primary)]">{authType}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Assertions</dt>
                <dd className="font-medium text-[var(--text-primary)]">{assertions.length}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Redirects</dt>
                <dd className="font-medium text-[var(--text-primary)]">
                  {followRedirects ? `Up to ${maxRedirects}` : 'Disabled'}
                </dd>
              </div>
            </dl>
          </Card>
        </aside>
      </form>

      <ConfirmDialog
        open={confirmLeaveOpen}
        onClose={() => setConfirmLeaveOpen(false)}
        onConfirm={() => {
          setConfirmLeaveOpen(false);
          onCancel();
        }}
        title="Discard unsaved changes?"
        description="You have unsaved edits to this monitor configuration. Leaving now will discard them."
        confirmLabel="Discard"
        tone="danger"
      />
    </>
  );
}
