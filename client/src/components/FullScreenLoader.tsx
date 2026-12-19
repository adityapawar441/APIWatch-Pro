import { Loader2 } from 'lucide-react';
import { BrandMark } from './BrandMark';

interface FullScreenLoaderProps {
  label?: string;
}

export function FullScreenLoader({ label = 'Loading APIWatch Pro...' }: FullScreenLoaderProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#070b14] text-slate-300">
      <BrandMark variant="solid" size="md" />
      <div className="flex items-center gap-2 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" aria-hidden="true" />
        <span>{label}</span>
      </div>
    </div>
  );
}
