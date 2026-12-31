import React from 'react';
import { cn } from '@/lib/utils';
import { isParentHost, PARENT_BRAND } from '@/config/brand';

/** The mark: a miniature circuit breaker, handle switched ON. */
export const LogoMark: React.FC<{ className?: string; inverted?: boolean }> = ({ className, inverted }) => (
  <svg viewBox="0 0 64 64" className={cn('h-8 w-8 shrink-0', className)} aria-hidden="true" focusable="false">
    <rect width="64" height="64" rx="14" fill={inverted ? '#FFFFFF' : '#172138'} />
    <rect x="18" y="7" width="28" height="50" rx="5" fill={inverted ? '#172138' : '#FFFFFF'} />
    <rect x="25" y="13" width="14" height="24" rx="3" fill={inverted ? '#FFFFFF' : '#172138'} />
    <rect x="27" y="15" width="10" height="11" rx="2" fill="#E8A317" />
    <circle cx="26" cy="47" r="3.2" fill={inverted ? '#FFFFFF' : '#172138'} />
    <circle cx="38" cy="47" r="3.2" fill={inverted ? '#FFFFFF' : '#172138'} />
  </svg>
);

/** Buildora mark: a B built from blocks (column, base slab) with the amber "now" circle as its upper bowl. */
export const BuildoraMark: React.FC<{ className?: string; inverted?: boolean }> = ({ className, inverted }) => {
  const block = inverted ? '#3FBF8F' : '#1F7A5C';
  return (
    <svg viewBox="0 0 120 150" className={cn('h-8 w-auto shrink-0', className)} aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="30" height="150" rx="5" fill={block} />
      <circle cx="71" cy="33" r="33" fill="#F2A93B" />
      <rect x="38" y="74" width="82" height="76" rx="5" fill={block} />
    </svg>
  );
};

/** Mark + wordmark. `inverted` for dark backgrounds (footer). */
const Logo: React.FC<{ className?: string; inverted?: boolean }> = ({ className, inverted }) => isParentHost() ? (
  <span className={cn('inline-flex items-center gap-2.5', className)}>
    <BuildoraMark inverted={inverted} className="h-7" />
    <span className={cn('font-display text-xl font-extrabold tracking-tight leading-none', inverted ? 'text-white' : 'text-[#14231C]')}>{PARENT_BRAND.name}</span>
  </span>
) : (
  <span className={cn('inline-flex items-center gap-2', className)}>
    <LogoMark inverted={inverted} />
    <span className="font-display text-xl font-bold tracking-tight leading-none">
      SwitchgearShop<span className={inverted ? 'text-primary-foreground/60' : 'text-muted-foreground'}>.in</span>
    </span>
  </span>
);

export default Logo;
