const ASSET_BASE = import.meta.env.BASE_URL || './';

export function TataBrandLogo({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  const imgClass = size === 'lg' ? 'h-10 w-auto' : 'h-7 w-auto';
  return (
    <img
      src={`${ASSET_BASE}assets/aistudio/image_3a2f61e9.png`}
      alt="TATA Logo"
      referrerPolicy="no-referrer"
      className={`${imgClass} object-contain brightness-125 contrast-110 shrink-0 select-none`}
    />
  );
}

export function TataWordmark({
  size = 'sm',
  onLight = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  onLight?: boolean;
}) {
  const imgClass =
    size === 'lg' ? 'h-5 w-auto' : size === 'md' ? 'h-[18px] w-auto' : 'h-3.5 w-auto';
  const gapClass = size === 'lg' ? 'gap-2.5' : size === 'md' ? 'gap-2' : 'gap-1.5';
  const filterClass = onLight ? '' : 'brightness-125 contrast-110';
  const mmColorClass = onLight ? 'text-slate-900' : 'text-white';

  return (
    <span className={`inline-flex items-center ${gapClass} shrink-0 select-none`}>
      <img
        src={`${ASSET_BASE}assets/aistudio/image_6418b47e.png`}
        alt="TATA"
        referrerPolicy="no-referrer"
        className={`${imgClass} object-contain shrink-0 ${filterClass}`}
      />
      <svg
        viewBox="0 0 282 106"
        className={`${imgClass} shrink-0 ${mmColorClass}`}
        aria-label="MM"
        role="img"
      >
        <path
          fill="currentColor"
          d="M 0 3 L 34 3 L 66 59 L 98 3 L 132 3 L 132 102 L 99 102 L 99 58 L 74 102 L 58 102 L 33 58 L 33 102 L 0 102 Z"
        />
        <path
          fill="currentColor"
          d="M 150 3 L 184 3 L 216 59 L 248 3 L 282 3 L 282 102 L 249 102 L 249 58 L 224 102 L 208 102 L 183 58 L 183 102 L 150 102 Z"
        />
      </svg>
    </span>
  );
}
