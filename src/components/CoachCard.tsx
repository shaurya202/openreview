import React from 'react';
import { Play, RotateCcw, SkipBack, SkipForward, X, CheckCircle2, HelpCircle } from 'lucide-react';
import type { AnalyzedMove, PositionEval } from '../types/chess';
import { CLASSIFICATION_META } from '../lib/classifications';
import { ClassificationBadge } from './ClassificationBadge';
import { formatEvalShort } from '../lib/formatEval';

export interface VariationState {
  active: boolean;
  label: string;
  baseFen: string;
  pvUci: string[];
  stepIndex: number;
  sanMoves: string[];
}

export interface RetryState {
  active: boolean;
  targetPly: number;
  status: 'prompt' | 'wrong' | 'solved' | 'revealed';
  feedback: string;
  attempts: number;
  solvedMoveUci?: string;
}

interface CoachCardProps {
  move: AnalyzedMove | null;
  positionEval: PositionEval | null;
  openingName?: string;
  openingEco?: string;
  variation: VariationState | null;
  retry: RetryState | null;
  isAnalyzing: boolean;
  onShowRefutation: () => void;
  onPlayBestLine: () => void;
  onExitVariation: () => void;
  onStepVariation: (delta: number) => void;
  onStartRetry: () => void;
  onCancelRetry: () => void;
  onRevealRetry: () => void;
  onNextMistake: () => void;
}

export const CoachCard: React.FC<CoachCardProps> = ({
  move,
  positionEval,
  openingName,
  openingEco,
  variation,
  retry,
  isAnalyzing,
  onShowRefutation,
  onPlayBestLine,
  onExitVariation,
  onStepVariation,
  onStartRetry,
  onCancelRetry,
  onRevealRetry,
  onNextMistake,
}) => {
  // Retry Mode inside Coach speech bubble
  if (retry?.active && move) {
    return (
      <div className="px-4 py-3.5 border-b border-[#383531]">
        <div className="flex items-start gap-3">
          <CoachPortrait />
          <div className="relative flex-1 min-w-0 bg-[#f4f3ef] text-[#262421] rounded-[6px] px-3.5 py-3">
            {/* Speech bubble pointer */}
            <span
              className="absolute -left-1.5 top-4 w-3 h-3 bg-[#f4f3ef] rotate-45"
              aria-hidden="true"
            />
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="text-[13px] font-semibold text-[#262421]">
                  Retry Move {move.moveNumber}
                  {move.color === 'w' ? '.' : '...'} (played {move.san})
                </div>
                <button
                  type="button"
                  onClick={onCancelRetry}
                  className="text-xs font-medium px-2 py-0.5 rounded-[3px] bg-[#e2e0d8] hover:bg-[#d5d2c8] text-[#262421] cursor-pointer"
                >
                  Exit Retry
                </button>
              </div>

              <div
                className={`rounded-[4px] px-2.5 py-2 text-[13px] mb-2.5 flex items-start gap-2 ${
                  retry.status === 'solved'
                    ? 'bg-[#dff0cf] text-[#2c5112]'
                    : retry.status === 'wrong'
                      ? 'bg-[#fbe6cc] text-[#6d3e07]'
                      : 'bg-[#e9e7e0] text-[#35322e]'
                }`}
              >
                {retry.status === 'solved' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#55842c] mt-0.5 shrink-0" />
                ) : (
                  <HelpCircle className="w-4 h-4 text-[#4a6f8f] mt-0.5 shrink-0" />
                )}
                <p className="leading-snug">{retry.feedback}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {retry.status !== 'solved' && retry.status !== 'revealed' && (
                  <button
                    type="button"
                    onClick={onRevealRetry}
                    className="text-xs font-semibold px-3 py-1.5 rounded-[4px] bg-[#e2e0d8] hover:bg-[#d5d2c8] text-[#262421] cursor-pointer"
                  >
                    Show Best Move
                  </button>
                )}
                {(retry.status === 'solved' || retry.status === 'revealed') && (
                  <>
                    <button
                      type="button"
                      onClick={onPlayBestLine}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] border-b-2 border-[#5c8933] text-white cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Play Best Line
                    </button>
                    <button
                      type="button"
                      onClick={onNextMistake}
                      className="text-xs font-semibold px-3 py-1.5 rounded-[4px] bg-[#e2e0d8] hover:bg-[#d5d2c8] text-[#262421] cursor-pointer"
                    >
                      Next Mistake (n)
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Variation Playback Mode
  if (variation?.active) {
    return (
      <div className="px-4 py-3.5 border-b border-[#383531]">
        <div className="flex items-start gap-3">
          <CoachPortrait />
          <div className="relative flex-1 min-w-0 bg-[#f4f3ef] text-[#262421] rounded-[6px] px-3.5 py-3">
            <span
              className="absolute -left-1.5 top-4 w-3 h-3 bg-[#f4f3ef] rotate-45"
              aria-hidden="true"
            />
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-[#262421] truncate">
                    {variation.label}
                  </span>
                  <span className="text-xs text-[#6e6a63] font-mono tabular-nums shrink-0">
                    {variation.stepIndex}/{variation.pvUci.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onExitVariation}
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-[4px] bg-[#f8d7d6] hover:bg-[#f2c2c0] text-[#8d2220] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  Exit Variation
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5 mb-2.5">
                {variation.sanMoves.map((san, idx) => {
                  const active = idx + 1 === variation.stepIndex;
                  return (
                    <button
                      key={`${san}-${idx}`}
                      type="button"
                      onClick={() => onStepVariation(idx + 1 - variation.stepIndex)}
                      className={`font-mono text-xs px-2 py-1 rounded-[3px] cursor-pointer ${
                        active
                          ? 'bg-[#81b64c] text-white font-semibold'
                          : idx + 1 < variation.stepIndex
                            ? 'bg-[#dedcd4] text-[#262421]'
                            : 'bg-[#e9e7e0] text-[#5e5a53] hover:bg-[#dedcd4]'
                      }`}
                    >
                      {san}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={variation.stepIndex <= 0}
                  onClick={() => onStepVariation(-1)}
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-[4px] bg-[#e2e0d8] hover:bg-[#d5d2c8] disabled:opacity-40 text-[#262421] cursor-pointer disabled:cursor-not-allowed"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={variation.stepIndex >= variation.pvUci.length}
                  onClick={() => onStepVariation(1)}
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] disabled:opacity-40 text-white cursor-pointer disabled:cursor-not-allowed"
                >
                  Next
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Starting position (ply 0)
  if (!move) {
    return (
      <div className="px-4 py-3.5 border-b border-[#383531]">
        <div className="flex items-start gap-3">
          <CoachPortrait />
          <div className="relative flex-1 min-w-0 bg-[#f4f3ef] text-[#262421] rounded-[6px] px-3.5 py-3">
            <span
              className="absolute -left-1.5 top-4 w-3 h-3 bg-[#f4f3ef] rotate-45"
              aria-hidden="true"
            />
            <div className="relative z-10">
              <div className="text-[14px] font-semibold text-[#262421]">
                {isAnalyzing ? 'Reviewing game with Stockfish...' : 'Game Review ready'}
              </div>
              <p className="text-[13px] text-[#4c4943] mt-0.5 leading-snug">
                {openingName
                  ? `${openingEco ? `${openingEco} · ` : ''}${openingName}`
                  : 'Step through moves with arrow keys or click a turning point on the evaluation graph.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const meta = CLASSIFICATION_META[move.classification];
  const isRetryable =
    move.classification === 'blunder' ||
    move.classification === 'mistake' ||
    move.classification === 'miss' ||
    move.classification === 'inaccuracy';

  const hasRefutation = isRetryable && move.refutationPvUci.length > 0;
  const hasPlayBest = move.bestPvUci.length > 0;

  return (
    <div className="px-4 py-3.5 border-b border-[#383531]">
      <div className="flex items-start gap-3">
        <CoachPortrait accentColor={meta.color} />

        <div className="relative flex-1 min-w-0 bg-[#f4f3ef] text-[#262421] rounded-[6px] px-3.5 py-3">
          <span
            className="absolute -left-1.5 top-4 w-3 h-3 bg-[#f4f3ef] rotate-45"
            aria-hidden="true"
          />

          <div className="relative z-10">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ClassificationBadge classification={move.classification} size="sm" />
                <h3 className="font-semibold text-[14px] text-[#262421] truncate">
                  {move.coach.headline}
                </h3>
              </div>
              {positionEval && (
                <span className="font-mono tabular-nums text-xs font-bold px-1.5 py-0.5 rounded-[3px] bg-[#e4e2da] text-[#262421] shrink-0">
                  {formatEvalShort(positionEval.evalWhiteCp, positionEval.mateWhite)}
                </span>
              )}
            </div>

            <p className="text-[13px] leading-relaxed text-[#3b3834] mt-1.5">
              {move.coach.summary}
            </p>

            {(hasRefutation || hasPlayBest || isRetryable) && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                {isRetryable && (
                  <button
                    type="button"
                    onClick={onStartRetry}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] border-b-2 border-[#5c8933] text-white transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retry Mistake
                  </button>
                )}

                {hasRefutation && (
                  <button
                    type="button"
                    onClick={onShowRefutation}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-[4px] bg-[#e4e2da] hover:bg-[#d8d5cc] text-[#262421] transition-colors cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    Show Why
                  </button>
                )}

                {hasPlayBest && (
                  <button
                    type="button"
                    onClick={onPlayBestLine}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-[4px] bg-[#e4e2da] hover:bg-[#d8d5cc] text-[#262421] transition-colors cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    {isRetryable ? 'Best Line' : 'Play Engine Line'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const CoachPortrait: React.FC<{ accentColor?: string }> = ({ accentColor = '#81b64c' }) => (
  <div
    className="w-12 h-12 rounded-[6px] flex items-center justify-center shrink-0 bg-[#302e2b] border border-[#3d3a36] overflow-hidden"
    aria-hidden="true"
  >
    <svg viewBox="0 0 48 48" className="w-12 h-12">
      <rect width="48" height="48" fill="#302e2b" />
      {/* Jacket & tie */}
      <path d="M8 48c1-9 7-13 16-13s15 4 16 13H8z" fill="#46433e" />
      <path d="M21 35l3 8 3-8h-6z" fill={accentColor} />
      {/* Head & glasses */}
      <circle cx="24" cy="21" r="9.5" fill="#e6c4a0" />
      <path d="M14.5 19c.5-5.5 4.5-9 9.5-9s9 3.5 9.5 9c-2.5-2-6-2.5-9.5-2.5S17 17 14.5 19z" fill="#6b665e" />
      <rect x="16.5" y="19" width="6" height="4" rx="1" fill="none" stroke="#262421" strokeWidth="1.4" />
      <rect x="25.5" y="19" width="6" height="4" rx="1" fill="none" stroke="#262421" strokeWidth="1.4" />
      <line x1="22.5" y1="21" x2="25.5" y2="21" stroke="#262421" strokeWidth="1.4" />
      {/* Friendly mustache */}
      <path d="M19.5 26.5c1.5-1 3-.8 4.5 0 1.5-.8 3-1 4.5 0" stroke="#6b665e" strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </svg>
  </div>
);
