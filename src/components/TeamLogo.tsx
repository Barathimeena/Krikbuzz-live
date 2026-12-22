import { useState } from 'react';

interface TeamLogoProps {
  src: string;
  short: string;
  name: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizeMap = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

export function TeamLogo({ src, short, name, size = 'md', className = '' }: TeamLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`${sizeMap[size]} rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center font-display font-bold text-emerald-400 shrink-0 ${className}`}
        aria-label={name}
      >
        {short}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`${name} emblem`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeMap[size]} rounded-xl object-cover border border-slate-700/70 bg-[#0B1120] shrink-0 ${className}`}
    />
  );
}
