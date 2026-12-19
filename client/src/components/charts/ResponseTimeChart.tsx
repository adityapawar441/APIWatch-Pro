import { Activity } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ResponseTimePoint } from '../../types/dashboard';
import { EmptyState } from '../ui/EmptyState';

interface ResponseTimeChartProps {
  data: ResponseTimePoint[];
}

export function ResponseTimeChart({ data }: ResponseTimeChartProps) {
  if (data.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Activity className="h-5 w-5" />}
        title="No response time data yet"
        description="Latency metrics will plot here once scheduled API monitoring checks run."
      />
    );
  }

  return (
    <div className="h-[240px] w-full" role="img" aria-label="API response time line chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
            unit="ms"
            width={54}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-default)',
              borderRadius: '10px',
              color: 'var(--text-primary)',
              fontSize: '12px',
            }}
            formatter={(value: unknown, name: unknown) => [`${String(value)} ms`, String(name)]}
          />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="avgMs"
            name="Avg latency"
            stroke="#6366F1"
            strokeWidth={2.25}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="p95Ms"
            name="p95 latency"
            stroke="#F59E0B"
            strokeWidth={2}
            strokeDasharray="4 4"
            dot={{ r: 2.5 }}
            activeDot={{ r: 4 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
