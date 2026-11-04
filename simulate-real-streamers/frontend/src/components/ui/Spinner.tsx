import React from 'react';
import { Loader2 } from 'lucide-react';

export interface SpinnerProps {
  size?: number;
  className?: string;
  label?: string;
}

export const Spinner: React.FC<SpinnerProps> = ({
  size = 24,
  className = '',
  label,
}) => {
  return (
    <div className={`spinner-wrapper ${className}`}>
      <Loader2 size={size} className="animate-spin text-cyan" />
      {label && <span className="spinner-label">{label}</span>}
    </div>
  );
};

