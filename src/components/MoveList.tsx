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
    <div className="flex flex-col h-full">
      {openingName && (
        <div className="px-3 py-2 mb-2 rounded-lg bg-[#1a1916] border border-white/8 text-xs flex items-center gap-2">
          {openingEco && (
            <span className="font-mono font-bold px-1.5 py-0.5 rounded bg-[#a88865]/20 text-[#cfa97e] shrink-0">
              {openingEco}
            </span>
          )}
          <span className="text-[#d8d4cc] font-medium truncate">{openingName}</span>
        </div>
      )}

      <div className="bg-[#1a1916] border border-white/8 rounded-xl overflow-hidden flex-1">
        <div className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.04]">
          {rows.map((row) => (
            <div
              key={row.moveNumber}
              className="grid grid-cols-[40px_1fr_1fr] items-center text-xs"
            >
              <span className="font-mono text-[11px] text-[#7c776d] px-2.5 py-1.5 bg-black/15">
                {row.moveNumber}.
              </span>

              {[row.white, row.black].map((m, idx) =>
                m ? (
                  <button
                    key={m.ply}
                    ref={m.ply === currentPly ? activeRef : undefined}
                    type="button"
                    onClick={() => onSelectPly(m.ply)}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                      m.ply === currentPly
                        ? 'bg-[#81b64c]/25 text-white font-bold'
                        : 'hover:bg-white/5 text-[#dedbd4]'
                    }`}
                  >
                    <span className="font-mono">{m.san}</span>
                    <ClassificationBadge classification={m.classification} size="xs" />
                  </button>
                ) : (
                  <span key={`empty-${row.moveNumber}-${idx}`} className="px-2.5 py-1.5" />
                )
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
