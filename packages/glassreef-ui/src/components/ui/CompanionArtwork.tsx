import { useState } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

const GRADIENT_PALETTES: readonly [string, string, string][] = [
  ['#6d28d9', '#8b5cf6', '#312e81'],
  ['#1f4e79', '#3a7ca5', '#1e3a5f'],
  ['#a69a6b', '#8d7b4a', '#4f462d'],
  ['#b45309', '#f59e0b', '#78350f'],
  ['#0f766e', '#14b8a6', '#134e4a'],
  ['#9d174d', '#ec4899', '#500724'],
  ['#4338ca', '#6366f1', '#1e1b4b'],
  ['#15803d', '#10b981', '#064e3b'],
  ['#c2410c', '#fb923c', '#7c2d12'],
  ['#5b21b6', '#a855f7', '#2e1065'],
];

export function djb2Hash(input: string): number {
  let hash = 5381;
  for (let i = 0; i < input.length; i += 1) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function companionGradientCss(seed: string): string {
  const index = djb2Hash(seed.toLowerCase()) % GRADIENT_PALETTES.length;
  const stops = GRADIENT_PALETTES[index] ?? GRADIENT_PALETTES[0]!;
  return `linear-gradient(135deg, ${stops[0]} 0%, ${stops[1]} 52%, ${stops[2]} 100%)`;
}

export function companionInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return 'H';
  }
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export type CompanionArtworkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'portrait';

const SIZE_CLASSES: Record<CompanionArtworkSize, string> = {
  xs: 'h-6 w-6 rounded-full text-[10px]',
  sm: 'h-8 w-8 rounded-full text-xs',
  md: 'h-10 w-10 rounded-full text-sm',
  lg: 'h-14 w-14 rounded-2xl text-base',
  xl: 'h-24 w-24 rounded-3xl text-2xl',
  portrait: 'h-[200px] w-[150px] rounded-[var(--muse-radius-card)] text-3xl',
};

export interface CompanionArtworkProps {
  name: string;
  seed?: string;
  src?: string | null;
  size?: CompanionArtworkSize;
  isWorking?: boolean;
  className?: string;
}

export function CompanionArtwork({
  name,
  seed,
  src,
  size = 'md',
  isWorking = false,
  className,
}: CompanionArtworkProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(src && src !== failedSrc);
  const gradient = companionGradientCss(seed ?? name);
  const initials = companionInitials(name);

  return (
    <div
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-[var(--muse-border)]/70 font-semibold text-white select-none',
        SIZE_CLASSES[size],
        className,
      )}
      style={showImage ? undefined : { backgroundImage: gradient }}
      aria-label={name}
    >
      {showImage && src ? (
        <img
          src={src}
          alt={name}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span aria-hidden="true" className="tracking-tight drop-shadow-sm">
          {initials}
        </span>
      )}
      {isWorking ? (
        <span
          aria-label={`${name} is working`}
          className="absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full border-2 border-[var(--muse-bg)] bg-[var(--status-green-500)]"
        />
      ) : null}
    </div>
  );
}
