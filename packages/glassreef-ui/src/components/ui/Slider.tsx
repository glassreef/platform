import { Slider as RadixSlider } from 'radix-ui';
import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

export interface SliderProps extends ComponentPropsWithoutRef<typeof RadixSlider.Root> {}

export function Slider({ className, ...props }: SliderProps) {
  return (
    <RadixSlider.Root
      className={cn(
        'relative flex min-h-11 w-full touch-none select-none items-center cursor-pointer',
        'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45',
        className,
      )}
      {...props}
    >
      <RadixSlider.Track className="relative h-2 w-full grow overflow-hidden rounded-full bg-[var(--muse-pill-solid)]">
        <RadixSlider.Range className="absolute h-full bg-[var(--brand-violet-500)]" />
      </RadixSlider.Track>
      <RadixSlider.Thumb
        className={cn(
          'block h-6 w-6 rounded-full border-2 border-[var(--brand-violet-500)] bg-white shadow-md transition-transform',
          'hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)]',
        )}
      />
    </RadixSlider.Root>
  );
}
