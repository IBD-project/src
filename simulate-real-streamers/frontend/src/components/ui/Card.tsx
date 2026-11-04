import React from 'react';

export interface CardProps {
  children: React.ReactNode;
  className?: string;
  highlight?: 'cyan' | 'violet' | 'green' | 'amber';
}

export const Card: React.FC<CardProps> = ({
  children,
  className = '',
  highlight,
}) => {
  const highlightClass = highlight ? `highlight-${highlight}` : '';
  return <div className={`card ${highlightClass} ${className}`}>{children}</div>;
};

