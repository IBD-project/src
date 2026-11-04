import React from 'react';

export interface BadgeProps {
  variant?: 'active' | 'pending' | 'offline' | 'revoked' | 'default' | 'cyan' | 'violet';
  children: React.ReactNode;
  icon?: React.ReactNode;
  pulse?: boolean;
}

export const Badge: React.FC<BadgeProps> = ({
  variant = 'default',
  children,
  icon,
  pulse = false,
}) => {
  return (
    <span className={`badge badge-${variant}`}>
      {pulse && <span className="pulse-dot" />}
      {icon && <span className="badge-icon">{icon}</span>}
      {children}
    </span>
  );
};

