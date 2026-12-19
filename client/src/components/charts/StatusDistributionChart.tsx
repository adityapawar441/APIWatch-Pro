import { PieChart as PieIcon } from 'lucide-react';
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { StatusDistribution } from '../../types/dashboard';
import { EmptyState } from '../ui/EmptyState';

interface StatusDistributionChartProps {
  distribution: StatusDistribution;
}

const SEGMENTS: Array<{ key: keyof StatusDistribution; name: string; color: string }> = [
  { key: 'operational', name: 'Operational', color: '#22C55E' },
  { key: 'degraded', name: 'Degraded', color: '#F59E0B' },
  { key: 'down', name: 'Down', color: '#EF4444' },
  { key: 'pending', name: 'Pending', color: '#6366F1' },
  { key: 'paused', name: 'Paused', color: '#64748B' },
];

export function StatusDistributionChart({ distribution }: StatusDistributionChartProps) {
  const series = SEGMENTS.map((seg) => ({
    name: seg.name,
    value: distribution[seg.key],
    color: seg.color,
  })).filter((entry) => entry.value > 0);

  if (series.length === 0) {
    return (
      <EmptyState
        compact
        icon={<PieIcon className="h-5 w-5" />}
        title="No monitors registered"
        description="Status breakdown will display once monitors are added to this workspace."
      />
    );
  }

  return (
    <div
      className="h-[240px] w-full"
      role="img"
      aria-label="Monitor status distribution donut chart"
    >
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            isAnimationActive={false}
            data={series}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="46%"
            innerRadius={56}
            outerRadius={84}
            paddingAngle={2}
            stroke="var(--bg-card)"
            strokeWidth={2}
          >
            {series.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-default)',
              borderRadius: '10px',
              color: 'var(--text-primary)',
              fontSize: '12px',
            }}
            formatter={(value: unknown, name: unknown) => [
              `${String(value)} monitors`,
              String(name),
            ]}
          />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
