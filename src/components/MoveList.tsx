import React, { useEffect, useRef } from 'react';
import type { AnalyzedMove } from '../types/chess';
import { ClassificationBadge } from './ClassificationBadge';

interface MoveListProps {
  moves: AnalyzedMove[];
  currentPly: number;
  openingEco?: string;
  openingName?: string;
  onSelectPly: (ply: number) => void;
}

export const MoveList: React.FC<MoveListProps> = ({
  moves,
  currentPly,
  openingEco,
  openingName,
  onSelectPly,
}) => {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentPly]);

  const rows: { moveNumber: number; white?: AnalyzedMove; black?: AnalyzedMove }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({
      moveNumber: moves[i].moveNumber,
      white: moves[i],
      black: moves[i + 1],
    });
  }

  return (
    <div className="flex flex-col">
      {openingName && (
        <div className="px-4 py-2.5 border-b border-[#383531] text-xs flex items-center gap-2 bg-[#211f1c]">
          {openingEco && (
            <span className="font-mono font-bold text-[#b8b4ad] shrink-0">
              {openingEco}
            </span>
          )}
          <span className="text-[#f1f1ef] font-medium truncate">{openingName}</span>
        </div>
      )}

      <div className="divide-y divide-[#383531]/50">
        {rows.map((row) => (
          <div
            key={row.moveNumber}
            className="grid grid-cols-[44px_1fr_1fr] items-center text-[13px] odd:bg-[#211f1c]/45"
          >
            <span className="font-mono tabular-nums text-[12px] text-[#8b8780] px-3 py-1.5">
              {row.moveNumber}.
            </span>

            {[row.white, row.black].map((m, idx) =>
              m ? (
                <button
                  key={m.ply}
                  ref={m.ply === currentPly ? activeRef : undefined}
                  type="button"
                  onClick={() => onSelectPly(m.ply)}
                  className={`flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors cursor-pointer ${
                    m.ply === currentPly
                      ? 'bg-[#81b64c]/25 text-[#ffffff] font-semibold'
                      : 'hover:bg-[#2f2d29] text-[#dcd9d2]'
                  }`}
                >
                  <span className="font-mono tabular-nums">{m.san}</span>
                  <ClassificationBadge classification={m.classification} size="xs" />
                </button>
              ) : (
                <span key={`empty-${row.moveNumber}-${idx}`} className="px-3 py-1.5" />
              )
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
