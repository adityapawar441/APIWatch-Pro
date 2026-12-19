import { memo, useState } from 'react';
import { Activity } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ReferenceDot,
  Legend,
} from 'recharts';
import type { Analytics } from '../../types/analytics';
import { ChartCard, EmptyState } from '../ui';

const curves = {
  Latency: [
    ['avgMs', 'Average', '#818cf8'],
    ['baseline', 'Baseline', '#10b981'],
    ['threshold', 'Threshold', '#f59e0b'],
  ],
  Percentiles: [
    ['p50Ms', 'P50', '#14b8a6'],
    ['p95Ms', 'P95', '#818cf8'],
    ['p99Ms', 'P99', '#fb7185'],
  ],
  Availability: [
    ['uptime', 'Uptime', '#10b981'],
    ['errorRate', 'Error rate', '#f87171'],
  ],
} as const;
type Mode = keyof typeof curves;
export const PerformanceChart = memo(function PerformanceChart({
  data,
  loading,
  manual,
}: {
  data?: Analytics;
  loading: boolean;
  manual: boolean;
}) {
  const [mode, setMode] = useState<Mode>('Latency');
  const percent = mode === 'Availability';
  const points = data?.responseTimeSeries ?? [];
  const samples = data?.samples ?? [];
  const raw = mode === 'Latency' && samples.length > 0;
  const first = raw ? samples[0].at : (data?.start ?? 0);
  const last = raw ? samples[samples.length - 1].at : (data?.end ?? 0);
  const padding = raw ? Math.max(1000, (last - first) * 0.04) : 0;
  const start = first - padding,
    end = last + padding;
  const readings = samples.flatMap((sample, i) => {
    const point = { ...sample, avgMs: sample.ms };
    return sample.gap ? [{ at: (samples[i - 1].at + sample.at) / 2 }, point] : [point];
  });
  const byTime = new Map(points.map((p) => [p.at, p]));
  const rows = data
    ? Array.from({ length: 60 }, (_, i) => {
        const at = data.start + i * data.bucketMs;
        return byTime.get(at) ?? { at };
      })
    : [];
  const markers = data?.anomalies.filter((a) => percent === (a.type === 'error_rate_surge')) ?? [];
  const showBaseline = (raw ? samples : points).some((p) => p.baseline !== null);
  const shortTime = (at: number) =>
    new Date(at).toLocaleString(
      [],
      end - start >= 86400000
        ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
        : {
            hour: '2-digit',
            minute: '2-digit',
            second: end - start < 600000 ? '2-digit' : undefined,
          },
    );
  return (
    <ChartCard
      title={
        percent
          ? manual
            ? 'Manual success and error rates'
            : 'Observed availability'
          : 'Latency and anomaly detection'
      }
      loading={loading}
      subtitle={
        raw && manual
          ? 'Individual manual checks in the selected window.'
          : raw
            ? 'Individual check times in the selected window. Red dots mark unusual latency.'
            : manual
              ? 'Manual checks only'
              : mode === 'Latency' && !showBaseline
                ? 'Select one monitor with enough history to see its baseline.'
                : 'Red markers show detected events. Gaps indicate missing observations.'
      }
      actions={
        <div className="mt-2 flex rounded-lg border border-line p-1 text-xs">
          {(Object.keys(curves) as Mode[]).map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={m === mode}
              onClick={() => setMode(m)}
              className="cursor-pointer rounded-md px-2 py-1.5 text-fg-secondary aria-pressed:bg-accent aria-pressed:text-white"
            >
              {m}
            </button>
          ))}
        </div>
      }
    >
      {!data || !points.length ? (
        <EmptyState
          compact
          title="No measurements in this window"
          description="Choose a longer range or a different check source."
          icon={<Activity className="size-5" />}
        />
      ) : (
        <div className="h-72 min-w-0 text-xs" role="img" aria-label={mode + ' over time'}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={raw ? readings : rows}
              margin={{ top: 12, right: 28, left: 0, bottom: 0 }}
            >
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="4 4" vertical={false} />
              <XAxis
                dataKey="at"
                type="number"
                domain={[start, end]}
                ticks={
                  raw && samples.length < 6
                    ? samples.map((p) => p.at)
                    : [0, 1, 2, 3, 4, 5].map((i) => start + ((end - start) * i) / 5)
                }
                tickFormatter={shortTime}
                minTickGap={20}
                stroke="var(--chart-axis)"
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                unit={percent ? '%' : ' ms'}
                domain={percent ? [0, 100] : [0, 'auto']}
                width={66}
                stroke="var(--chart-axis)"
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                labelFormatter={(v) => new Date(Number(v)).toLocaleString()}
                contentStyle={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 10,
                }}
              />
              <Legend wrapperStyle={{ paddingTop: 10 }} />
              {curves[mode].map(([key, name, color], i) =>
                mode === 'Latency' && i && !showBaseline ? null : (
                  <Line
                    key={key}
                    dataKey={key}
                    name={raw && i === 0 ? 'Response time' : name}
                    stroke={color}
                    strokeDasharray={mode === 'Latency' && i ? '6 4' : undefined}
                    unit={percent ? '%' : ' ms'}
                    strokeWidth={i ? 2 : 2.6}
                    dot={{ r: raw ? 3.5 : 2.4, strokeWidth: 1 }}
                    isAnimationActive={false}
                  />
                ),
              )}
              {markers.map((a) => (
                <ReferenceDot
                  key={a.id}
                  x={a.at}
                  y={a.observedValue}
                  r={5}
                  fill="#ef4444"
                  stroke="white"
                  ifOverflow="extendDomain"
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
});
