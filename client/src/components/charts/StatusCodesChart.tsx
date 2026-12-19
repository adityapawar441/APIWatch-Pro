import { BarChart3 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StatusCodeBucket } from '../../types/dashboard';
import { EmptyState } from '../ui/EmptyState';

interface StatusCodesChartProps {
  data: StatusCodeBucket[];
}

const TONE_COLOR = {
  success: '#22C55E',
  neutral: '#6366F1',
  warning: '#F59E0B',
  danger: '#EF4444',
} as const;

export function StatusCodesChart({ data }: StatusCodesChartProps) {
  if (data.length === 0) {
    return (
      <EmptyState
        compact
        icon={<BarChart3 className="h-5 w-5" />}
        title="No HTTP responses recorded"
        description="Distribution of 2xx, 3xx, 4xx, and 5xx response codes will appear after checks execute."
      />
    );
  }

  return (
    <div className="h-[240px] w-full" role="img" aria-label="HTTP response code bar chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="code"
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            allowDecimals={false}
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-default)',
              borderRadius: '10px',
              color: 'var(--text-primary)',
              fontSize: '12px',
            }}
            formatter={(value: unknown) => [Number(value).toLocaleString(), 'Responses']}
          />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          <Bar
            fill="#6366F1"
            isAnimationActive={false}
            dataKey="count"
            name="Response count"
            radius={[6, 6, 0, 0]}
            maxBarSize={56}
          >
            {data.map((entry) => (
              <Cell key={entry.code} fill={TONE_COLOR[entry.tone]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
