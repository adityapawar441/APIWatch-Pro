import { Calendar } from 'lucide-react';
import type { DateRangeOption } from '../../types/dashboard';

export interface DateRangeSelectorProps {
  value: DateRangeOption;
  onChange: (value: DateRangeOption) => void;
  className?: string;
}

const OPTIONS: Array<{ value: DateRangeOption; label: string }> = [
  { value: '1h', label: 'Last 1h' },
  { value: '24h', label: 'Last 24h' },
  { value: '7d', label: 'Last 7d' },
  { value: '30d', label: 'Last 30d' },
];

export function DateRangeSelector({ value, onChange, className = '' }: DateRangeSelectorProps) {
  return (
    <div
      role="group"
      aria-label="Select date range"
      className={`inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] p-0.5 ${className}`}
    >
      <span className="hidden pl-2 pr-1 text-[var(--text-muted)] sm:inline-flex" aria-hidden="true">
        <Calendar className="h-3.5 w-3.5" />
      </span>
      {OPTIONS.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              active
                ? 'bg-[var(--accent-primary)] text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
