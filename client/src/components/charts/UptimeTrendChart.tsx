import { TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { UptimeTrendPoint } from '../../types/dashboard';
import { EmptyState } from '../ui/EmptyState';

interface UptimeTrendChartProps {
  data: UptimeTrendPoint[];
}

export function UptimeTrendChart({ data }: UptimeTrendChartProps) {
  if (data.length === 0) {
    return (
      <EmptyState
        compact
        icon={<TrendingUp className="h-5 w-5" />}
        title="No uptime trend yet"
        description="Availability percentages over your selected time window will appear here."
      />
    );
  }

  return (
    <div className="h-[240px] w-full" role="img" aria-label="API uptime trend chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
          <defs>
            <linearGradient id="uptimeFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#22C55E" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#22C55E" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            domain={[99, 100]}
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
            unit="%"
            width={50}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-default)',
              borderRadius: '10px',
              color: 'var(--text-primary)',
              fontSize: '12px',
            }}
            formatter={(value: unknown) => [`${Number(value).toFixed(2)}%`, 'Uptime']}
          />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          <Area
            type="monotone"
            dataKey="uptime"
            name="Availability"
            stroke="#22C55E"
            strokeWidth={2.25}
            fill="url(#uptimeFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
