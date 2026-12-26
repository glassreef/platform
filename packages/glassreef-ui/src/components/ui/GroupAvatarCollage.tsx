import { cn } from '@glassreef/core/lib/utils/cn';

import { CompanionArtwork } from './CompanionArtwork';

export interface GroupAvatarMember {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface GroupAvatarCollageProps {
  members: readonly GroupAvatarMember[];
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const CONTAINER_SIZES: Record<NonNullable<GroupAvatarCollageProps['size']>, string> = {
  sm: 'h-9 w-9',
  md: 'h-11 w-11',
  lg: 'h-14 w-14',
};

export function GroupAvatarCollage({
  members,
  size = 'md',
  className,
}: GroupAvatarCollageProps) {
  const visible = members.slice(0, 4);
  const overflow = Math.max(0, members.length - 4);

  if (visible.length === 0) {
    return (
      <div
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-2xl border border-[var(--muse-border)] bg-[var(--muse-card)] text-xs font-semibold text-[var(--muse-text-secondary)]',
          CONTAINER_SIZES[size],
          className,
        )}
      >
        GR
      </div>
    );
  }

  if (visible.length === 1) {
    const only = visible[0]!;
    return (
      <CompanionArtwork
        name={only.name}
        seed={only.id}
        src={only.avatarUrl}
        size={size === 'lg' ? 'lg' : 'md'}
        className={className}
      />
    );
  }

  if (visible.length === 2) {
    const [first, second] = visible;
    return (
      <div className={cn('relative shrink-0', CONTAINER_SIZES[size], className)}>
        <CompanionArtwork
          name={first!.name}
          seed={first!.id}
          src={first!.avatarUrl}
          size="sm"
          className="absolute left-0 top-0 h-[68%] w-[68%] ring-2 ring-[var(--muse-surface)]"
        />
        <CompanionArtwork
          name={second!.name}
          seed={second!.id}
          src={second!.avatarUrl}
          size="sm"
          className="absolute bottom-0 right-0 h-[68%] w-[68%] ring-2 ring-[var(--muse-surface)]"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'grid shrink-0 grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-2xl border border-[var(--muse-border)] bg-[var(--muse-card)] p-0.5',
        CONTAINER_SIZES[size],
        className,
      )}
    >
      {visible.map((member, index) => {
        if (overflow > 0 && index === 3) {
          return (
            <div
              key="overflow"
              className="flex h-full w-full items-center justify-center rounded-sm bg-[var(--muse-pill-solid)] text-[10px] font-semibold text-[var(--muse-text-primary)] tabular-nums"
            >
              +{overflow + 1}
            </div>
          );
        }
        return (
          <CompanionArtwork
            key={member.id}
            name={member.name}
            seed={member.id}
            src={member.avatarUrl}
            size="xs"
            className="h-full w-full rounded-sm border-0 text-[9px]"
          />
        );
      })}
    </div>
  );
}
