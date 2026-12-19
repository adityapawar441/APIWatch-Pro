import { SquareActivity } from 'lucide-react';

interface BrandMarkProps {
  variant?: 'solid' | 'outline';
  size?: 'sm' | 'md' | 'lg';
}

export function BrandMark({ variant = 'solid', size = 'sm' }: BrandMarkProps) {
  if (variant === 'outline') {
    const iconClass = size === 'lg' ? 'h-12 w-12' : size === 'md' ? 'h-9 w-9' : 'h-7 w-7';
    return <SquareActivity className={`${iconClass} text-indigo-400`} strokeWidth={1.9} />;
  }

  const boxClass =
    size === 'lg'
      ? 'h-12 w-12 rounded-2xl'
      : size === 'md'
        ? 'h-10 w-10 rounded-xl'
        : 'h-9 w-9 rounded-xl';
  const iconClass = size === 'lg' ? 'h-6 w-6' : 'h-5 w-5';

  return (
    <span
      className={`inline-flex items-center justify-center bg-indigo-500 text-white shadow-sm shadow-indigo-500/20 ${boxClass}`}
      aria-hidden="true"
    >
      <SquareActivity className={iconClass} strokeWidth={2} />
    </span>
  );
}
