/** Original, purely decorative flourishes; no external image assets or guest data. */
export function CornerOrnament({ className = '', variant = 'classic', style }: { className?: string; variant?: 'classic' | 'simple'; style?: import('react').CSSProperties }) {
  if (variant === 'simple') return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 120 120" fill="none" style={style} className={`pointer-events-none ${className}`}>
      <path d="M6 86V6h80M6 46c4-17 17-28 34-28M18 6c0 7-5 12-12 12" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="6" cy="6" r="2" fill="currentColor" />
    </svg>
  );
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 120 120" fill="none" style={style} className={`pointer-events-none ${className}`}>
      <g stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 86V6h80M6 53c4-21 17-32 37-32 17 0 24 10 18 19-5 7-17 5-16-3 1-5 7-7 10-3" />
        <path d="M6 53c4 13 14 18 24 13 7-4 7-13 2-16-4-3-10 0-8 5M43 21c7-10 18-13 29-9M20 39c-4-9-2-16 6-20-1 9-3 16-6 20ZM34 27c-1-8 3-13 10-14-3 7-6 11-10 14Z" />
        <path d="M6 75c4 3 8 3 12-1M75 6c3 4 3 8-1 12" />
      </g>
      <circle cx="6" cy="6" r="2" fill="currentColor" />
    </svg>
  );
}

export function Flourish({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 140 24" fill="none" className={`pointer-events-none ${className}`}>
      <g stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 12h38c10 0 13-8 8-9-6-1-7 7 4 9 7 1 12 0 18-5 6 5 11 6 18 5 11-2 10-10 4-9-5 1-2 9 8 9h38M48 12c8 0 11 8 17 8 2 0 4-2 5-4 1 2 3 4 5 4 6 0 9-8 17-8" />
        <path d="M24 12c3-4 7-5 10-4-2 3-5 4-10 4ZM116 12c-3-4-7-5-10-4 2 3 5 4 10 4Z" />
      </g>
      <circle cx="70" cy="7" r="1.7" fill="currentColor" />
    </svg>
  );
}
