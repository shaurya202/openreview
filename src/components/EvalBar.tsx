import React from 'react';
import type { Color } from '../types/chess';
import { cpToWinPct } from '../lib/analysis';
import { formatEvalShort } from '../lib/formatEval';

interface EvalBarProps {
  evalWhiteCp: number;
  mateWhite: number | null;
  orientation: 'white' | 'black';
  isCheckmate?: boolean;
  turn?: Color;
}

export const EvalBar: React.FC<EvalBarProps> = ({
  evalWhiteCp,
  mateWhite,
  orientation,
  isCheckmate = false,
  turn,
}) => {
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

  const whiteAtBottom = orientation === 'white';

  return (
    <div
      className="relative w-7 h-full rounded-[3px] overflow-hidden bg-[#403d39] select-none flex flex-col justify-between shrink-0"
      aria-label={`Evaluation ${label}`}
    >
      <div
        className={`absolute left-0 right-0 bg-[#ffffff] transition-all duration-300 ease-out ${
          whiteAtBottom ? 'bottom-0' : 'top-0'
        }`}
        style={{ height: `${whitePct}%` }}
      />

      <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-[#262421]/30 z-10 pointer-events-none" />

      <span
        className={`relative z-20 w-full text-center font-mono tabular-nums text-[10px] font-bold leading-none px-0.5 py-1.5 ${
          whiteWinning
            ? whiteAtBottom
              ? 'mt-auto text-[#262421]'
              : 'mb-auto text-[#262421]'
            : whiteAtBottom
              ? 'mb-auto text-[#f1f1ef]'
              : 'mt-auto text-[#f1f1ef]'
        }`}
      >
        {label}
      </span>
    </div>
  );
};
