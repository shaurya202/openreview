import React from 'react';
import type { MoveClassification } from '../types/chess';
import { CLASSIFICATION_META } from '../lib/classifications';

interface BadgeProps {
  classification: MoveClassification;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

export const ClassificationBadge: React.FC<BadgeProps> = ({
  classification,
  size = 'sm',
  className = '',
}) => {
  const meta = CLASSIFICATION_META[classification];
  const dims =
    size === 'xs'
      ? 'w-4 h-4 text-[9px]'
      : size === 'sm'
        ? 'w-5 h-5 text-[10px]'
        : size === 'md'
          ? 'w-6 h-6 text-[11px]'
          : 'w-8 h-8 text-xs';

  const renderGlyph = () => {
    switch (classification) {
      case 'best':
        return (
          <svg viewBox="0 0 16 16" className="w-[62%] h-[62%] fill-current">
            <path d="M8 1.5l1.95 4.1 4.55.6-3.32 3.16.82 4.52L8 11.7l-4 2.18.82-4.52L1.5 6.2l4.55-.6L8 1.5z" />
          </svg>
        );
      case 'excellent':
        return (
          <svg viewBox="0 0 16 16" className="w-[58%] h-[58%] fill-current">
            <path d="M5.5 7.2V13H3a1 1 0 0 1-1-1V8.2a1 1 0 0 1 1-1h2.5zm1.5 5.8h4.2a1.4 1.4 0 0 0 1.36-1.08l.85-3.4A1.2 1.2 0 0 0 12.25 7H9.6l.45-2.35A1.2 1.2 0 0 0 8.87 3.2h-.35L6.7 6.85V13h.3z" />
          </svg>
        );
      case 'good':
        return (
          <svg viewBox="0 0 16 16" className="w-[60%] h-[60%] stroke-current fill-none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8.5l3 3 6-6.5" />
          </svg>
        );
      case 'book':
        return (
          <svg viewBox="0 0 16 16" className="w-[58%] h-[58%] fill-current">
            <path d="M2.5 3.2A1.7 1.7 0 0 1 4.2 1.5H7.5v11.7a2 2 0 0 0-1.4-.5H3.5a1 1 0 0 1-1-1V3.2zm6-1.7h3.3a1.7 1.7 0 0 1 1.7 1.7v8.5a1 1 0 0 1-1 1H9.9a2 2 0 0 0-1.4.5V1.5z" />
          </svg>
        );
      case 'miss':
        return (
          <svg viewBox="0 0 16 16" className="w-[56%] h-[56%] stroke-current fill-none" strokeWidth="2.5" strokeLinecap="round">
            <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" />
          </svg>
        );
      default:
        return (
          <span className="font-extrabold leading-none tracking-tighter">
            {meta.symbol}
          </span>
        );
    }
  };

  return (
    <span
      title={meta.label}
      style={{ backgroundColor: meta.color }}
      className={`inline-flex items-center justify-center rounded-full text-white shadow-sm ring-1 ring-black/30 select-none shrink-0 ${dims} ${className}`}
    >
      {renderGlyph()}
    </span>
  );
};
