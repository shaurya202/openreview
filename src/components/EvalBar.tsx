import React from 'react';
import type { Color } from '../types/chess';
import { cpToWinPct } from '../lib/analysis';

interface EvalBarProps {
  evalWhiteCp: number;
  mateWhite: number | null;
  orientation: 'white' | 'black';
  isCheckmate?: boolean;
  turn?: Color;
}

export function formatEvalShort(
  evalWhiteCp: number,
  mateWhite: number | null,
  isCheckmate = false,
  turn?: Color
): string {
  if (isCheckmate) {
    return turn === 'w' ? '0-1' : '1-0';
  }
  if (mateWhite !== null && mateWhite !== 0) {
    return `M${Math.abs(mateWhite)}`;
  }
  if (Math.abs(evalWhiteCp) >= 9900) {
    const remaining = 10000 - Math.abs(evalWhiteCp);
    return remaining > 0 ? `M${remaining}` : '#';
  }
  const pawns = Math.abs(evalWhiteCp) / 100;
  if (pawns < 0.05) return '0.0';
  return `${evalWhiteCp >= 0 ? '+' : '-'}${pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1)}`;
}

export const EvalBar: React.FC<EvalBarProps> = ({
  evalWhiteCp,
  mateWhite,
  orientation,
  isCheckmate = false,
  turn,
}) => {
  // Smooth percentage of White height [4, 96] unless terminal mate
  let whitePct = cpToWinPct(evalWhiteCp);
  if (isCheckmate) {
    whitePct = turn === 'w' ? 0 : 100;
  } else if (mateWhite !== null && mateWhite !== 0) {
    whitePct = mateWhite > 0 ? 100 : 0;
  } else {
    whitePct = Math.max(4, Math.min(96, whitePct));
  }

  const label = formatEvalShort(evalWhiteCp, mateWhite, isCheckmate, turn);
  const whiteWinning = isCheckmate
    ? turn === 'b'
    : mateWhite !== null
      ? mateWhite > 0
      : evalWhiteCp >= 0;

  // When orientation is 'white', White is at the bottom.
  // When orientation is 'black', White is at the top.
  const whiteAtBottom = orientation === 'white';

  return (
    <div
      className="relative w-7 sm:w-8 h-full rounded-md overflow-hidden bg-[#2b2926] border border-white/10 select-none flex flex-col justify-between shrink-0"
      aria-label={`Evaluation ${label}`}
    >
      {/* White bar anchored to bottom (if whiteAtBottom) or top */}
      <div
        className={`absolute left-0 right-0 bg-[#edece8] transition-all duration-300 ease-out ${
          whiteAtBottom ? 'bottom-0' : 'top-0'
        }`}
        style={{ height: `${whitePct}%` }}
      />

      {/* Midpoint tick */}
      <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-white/15 z-10 pointer-events-none" />

      {/* Score label positioned on the winning side's end */}
      <span
        className={`relative z-20 w-full text-center font-mono text-[10px] font-bold leading-none px-0.5 py-1.5 ${
          whiteWinning
            ? whiteAtBottom
              ? 'mt-auto text-[#1c1b18]'
              : 'mb-auto text-[#1c1b18]'
            : whiteAtBottom
              ? 'mb-auto text-[#edece8]'
              : 'mt-auto text-[#edece8]'
        }`}
      >
        {label}
      </span>
    </div>
  );
};
