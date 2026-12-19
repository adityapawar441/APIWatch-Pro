export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral';

interface StatusBadgeProps {
  label: string;
  tone: BadgeTone;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  success: 'bg-emerald-500/15 text-emerald-400 ring-1 ring-inset ring-emerald-500/25',
  warning: 'bg-orange-500/15 text-orange-400 ring-1 ring-inset ring-orange-500/25',
  danger: 'bg-rose-500/15 text-rose-400 ring-1 ring-inset ring-rose-500/25',
  neutral: 'bg-slate-700/40 text-slate-300 ring-1 ring-inset ring-slate-600/40',
};

export function StatusBadge({ label, tone }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium tracking-wide ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}
