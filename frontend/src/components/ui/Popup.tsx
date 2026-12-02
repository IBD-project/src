import { useEffect } from 'react';
import { Button } from './Button';

/**
 * Small non-modal pop-up anchored to its positioned parent (e.g. "Selected time slot not
 * available"). Closes after `autoHideMs`, on its close button, or on Escape.
 */
export function Popup({
  message,
  onClose,
  autoHideMs = 4000,
}: {
  message: string | null;
  onClose: () => void;
  autoHideMs?: number;
}) {
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(onClose, autoHideMs);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [message, onClose, autoHideMs]);

  if (!message) return null;
  return (
    <div className="popup" role="alert">
      <span>{message}</span>
      <Button variant="ghost" size="sm" aria-label="Close" onClick={onClose}>
        ✕
      </Button>
    </div>
  );
}
