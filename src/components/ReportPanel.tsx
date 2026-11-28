import React from 'react';
import type { Color, GameReviewResult, MoveClassification } from '../types/chess';
import { CLASSIFICATION_META, CLASSIFICATION_ORDER } from '../lib/classifications';
import { ClassificationBadge } from './ClassificationBadge';

interface ReportPanelProps {
  review: GameReviewResult;
  onJumpToClassification: (color: Color, classification: MoveClassification) => void;
}

export const ReportPanel: React.FC<ReportPanelProps> = ({
  review,
  onJumpToClassification,
}) => {
  const { white, black, game } = review;

  const phases = [
    { key: 'opening', label: 'Opening' },
    { key: 'middlegame', label: 'Middlegame' },
    { key: 'endgame', label: 'Endgame' },
  ] as const;

  return (
    <div className="text-[13px]">
      {/* Players + Chess.com-style Accuracy Tiles */}
      <div className="px-4 py-2.5 border-b border-[#383531]">
        <div className="grid grid-cols-[1fr_72px_72px] items-center gap-2">
          <div className="text-[12px] font-medium text-[#b8b4ad]">Players</div>
          <div className="text-center text-[12px] font-medium text-[#f1f1ef] truncate">
            {game.white.username}
          </div>
          <div className="text-center text-[12px] font-medium text-[#f1f1ef] truncate">
            {game.black.username}
          </div>
        </div>

        <div className="grid grid-cols-[1fr_72px_72px] items-center gap-2 mt-1.5">
          <div className="text-[13px] font-semibold text-[#f1f1ef]">Accuracy</div>
          <div className="py-1 rounded-[4px] bg-[#f1f1ef] text-[#262421] text-center font-mono tabular-nums text-[15px] font-bold">
            {white.accuracy.toFixed(1)}
          </div>
          <div className="py-1 rounded-[4px] bg-[#383531] text-[#f1f1ef] text-center font-mono tabular-nums text-[15px] font-bold">
            {black.accuracy.toFixed(1)}
          </div>
        </div>
      </div>

      {/* Move Classifications Table (flat rows directly on panel surface) */}
      <div className="px-4 py-1.5 border-b border-[#383531]">
        {CLASSIFICATION_ORDER.map((cls) => {
          const meta = CLASSIFICATION_META[cls];
          const wCount = white.counts[cls];
          const bCount = black.counts[cls];
          return (
            <div
              key={cls}
              className="grid grid-cols-[1fr_72px_72px] items-center gap-2 py-1 rounded-[3px] hover:bg-[#2f2d29] transition-colors"
            >
              <div className="flex items-center gap-2 pl-1">
                <ClassificationBadge classification={cls} size="xs" />
                <span className="text-[13px] font-medium text-[#dcd9d2]">
                  {meta.shortLabel}
                </span>
              </div>

              <button
                type="button"
                disabled={wCount === 0}
                onClick={() => onJumpToClassification('w', cls)}
                style={wCount > 0 ? { color: meta.textColor } : undefined}
                className="font-mono tabular-nums font-bold text-center py-0.5 rounded-[3px] hover:bg-[#383531] disabled:opacity-35 disabled:text-[#8b8780] cursor-pointer disabled:cursor-default"
              >
                {wCount}
              </button>

              <button
                type="button"
                disabled={bCount === 0}
                onClick={() => onJumpToClassification('b', cls)}
                style={bCount > 0 ? { color: meta.textColor } : undefined}
                className="font-mono tabular-nums font-bold text-center py-0.5 rounded-[3px] hover:bg-[#383531] disabled:opacity-35 disabled:text-[#8b8780] cursor-pointer disabled:cursor-default"
              >
                {bCount}
              </button>
            </div>
          );
        })}
      </div>

      {/* Game Rating */}
      <div className="px-4 py-2.5 border-b border-[#383531]">
        <div className="grid grid-cols-[1fr_72px_72px] items-center gap-2">
          <div className="text-[13px] font-semibold text-[#f1f1ef]">Game Rating</div>
          <div className="py-1 rounded-[4px] bg-[#f1f1ef] text-[#262421] text-center font-mono tabular-nums text-[14px] font-bold">
            {white.estimatedElo}
          </div>
          <div className="py-1 rounded-[4px] bg-[#383531] text-[#f1f1ef] text-center font-mono tabular-nums text-[14px] font-bold">
            {black.estimatedElo}
          </div>
        </div>
      </div>

      {/* Phase Breakdown */}
      <div className="px-4 py-2.5 space-y-1.5">
        {phases.map(({ key, label }) => {
          const wVal = white.phaseAccuracy[key];
          const bVal = black.phaseAccuracy[key];
          return (
            <div key={key} className="grid grid-cols-[1fr_72px_72px] items-center gap-2 text-[12px]">
              <span className="text-[#b8b4ad]">{label}</span>
              <span className="font-mono tabular-nums font-semibold text-center text-[#f1f1ef]">
                {wVal !== null ? `${wVal.toFixed(0)}%` : '—'}
              </span>
              <span className="font-mono tabular-nums font-semibold text-center text-[#f1f1ef]">
                {bVal !== null ? `${bVal.toFixed(0)}%` : '—'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
