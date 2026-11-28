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
    <div className="space-y-3.5 text-sm">
      {/* Accuracy & Game Rating Comparison */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-[#1a1916] border border-white/8 rounded-xl p-3">
        <div className="text-center">
          <div className="text-[11px] text-[#9c968b] truncate mb-1">{game.white.username}</div>
          <div className="inline-flex items-center justify-center px-3 py-1 rounded-lg bg-[#edece8] text-[#171614] font-mono text-lg font-extrabold">
            {white.accuracy.toFixed(1)}%
          </div>
          <div className="mt-1.5 text-[11px] text-[#a5a095]">
            Game Rating{' '}
            <span className="font-mono font-bold text-[#f2f0ec]">{white.estimatedElo}</span>
          </div>
        </div>

        <div className="text-[11px] font-bold uppercase tracking-wider text-[#7c776d] px-1">
          VS
        </div>

        <div className="text-center">
          <div className="text-[11px] text-[#9c968b] truncate mb-1">{game.black.username}</div>
          <div className="inline-flex items-center justify-center px-3 py-1 rounded-lg bg-[#2b2926] text-[#f2f0ec] border border-white/15 font-mono text-lg font-extrabold">
            {black.accuracy.toFixed(1)}%
          </div>
          <div className="mt-1.5 text-[11px] text-[#a5a095]">
            Game Rating{' '}
            <span className="font-mono font-bold text-[#f2f0ec]">{black.estimatedElo}</span>
          </div>
        </div>
      </div>

      {/* Phase Accuracy Breakdown */}
      <div className="bg-[#1a1916] border border-white/8 rounded-xl p-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[#9c968b] mb-2">
          Phase Breakdown
        </div>
        <div className="space-y-2">
          {phases.map(({ key, label }) => {
            const wVal = white.phaseAccuracy[key];
            const bVal = black.phaseAccuracy[key];
            return (
              <div key={key} className="grid grid-cols-[56px_1fr_56px] items-center gap-2 text-xs">
                <span className="font-mono font-semibold text-left text-[#e6e4de]">
                  {wVal !== null ? `${wVal.toFixed(0)}%` : '—'}
                </span>
                <div className="text-center">
                  <div className="text-[11px] text-[#a5a095] mb-1">{label}</div>
                  <div className="h-1.5 w-full rounded-full bg-[#2c2a26] overflow-hidden flex">
                    <div
                      className="h-full bg-[#e8e6e0] transition-all"
                      style={{ width: `${wVal !== null ? wVal / 2 : 0}%` }}
                    />
                    <div
                      className="h-full bg-[#81b64c] ml-auto transition-all"
                      style={{ width: `${bVal !== null ? bVal / 2 : 0}%` }}
                    />
                  </div>
                </div>
                <span className="font-mono font-semibold text-right text-[#e6e4de]">
                  {bVal !== null ? `${bVal.toFixed(0)}%` : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Move Classifications Table */}
      <div className="bg-[#1a1916] border border-white/8 rounded-xl p-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[#9c968b] mb-2">
          Move Classifications
        </div>
        <div className="divide-y divide-white/5">
          {CLASSIFICATION_ORDER.map((cls) => {
            const meta = CLASSIFICATION_META[cls];
            const wCount = white.counts[cls];
            const bCount = black.counts[cls];
            return (
              <div
                key={cls}
                className="grid grid-cols-[44px_1fr_44px] items-center py-1.5 text-xs"
              >
                <button
                  type="button"
                  disabled={wCount === 0}
                  onClick={() => onJumpToClassification('w', cls)}
                  className="font-mono font-bold text-left px-1.5 py-0.5 rounded hover:bg-white/8 disabled:opacity-35 text-[#f0eee9] cursor-pointer disabled:cursor-default"
                >
                  {wCount}
                </button>
                <div className="flex items-center justify-center gap-2">
                  <ClassificationBadge classification={cls} size="sm" />
                  <span className="font-medium text-[#d8d4cc]">{meta.shortLabel}</span>
                </div>
                <button
                  type="button"
                  disabled={bCount === 0}
                  onClick={() => onJumpToClassification('b', cls)}
                  className="font-mono font-bold text-right px-1.5 py-0.5 rounded hover:bg-white/8 disabled:opacity-35 text-[#f0eee9] cursor-pointer disabled:cursor-default"
                >
                  {bCount}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
