/** Stroke icons, 24x24 viewBox, colour from `currentColor`. Decorative: aria-hidden. */

export const WaveIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4" />
  </svg>
);

export const StreamsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4" />
  </svg>
);

export const PlayIcon = () => (
  <svg className="solid" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4l13 8-13 8z" />
  </svg>
);

export const PauseIcon = () => (
  <svg className="solid" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
  </svg>
);
