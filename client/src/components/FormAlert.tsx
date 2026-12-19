import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

interface FormAlertProps {
  tone: 'error' | 'success' | 'info';
  message: string;
}

const STYLES = {
  error: {
    container: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
    icon: AlertCircle,
    iconColor: 'text-rose-400',
  },
  success: {
    container: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    icon: CheckCircle2,
    iconColor: 'text-emerald-400',
  },
  info: {
    container: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200',
    icon: Info,
    iconColor: 'text-indigo-400',
  },
} as const;

export function FormAlert({ tone, message }: FormAlertProps) {
  const style = STYLES[tone];
  const Icon = style.icon;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${style.container}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.iconColor}`} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
