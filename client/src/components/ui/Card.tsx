import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PADDING_CLASSES = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
} as const;

export function Card({ children, padding = 'md', className = '', ...props }: CardProps) {
  return (
    <div className={`surface-card rounded-xl ${PADDING_CLASSES[padding]} ${className}`} {...props}>
      {children}
    </div>
  );
}
