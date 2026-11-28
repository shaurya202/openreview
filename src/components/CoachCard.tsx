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
  stepIndex: number; // 0..pvUci.length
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
  // Retry Mode Banner takes priority when active
  if (retry?.active && move) {
    return (
      <div className="rounded-xl bg-[#1e1d1a] border border-white/15 p-3.5 shadow-lg">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-full bg-[#5c8bb0]/20 border border-[#5c8bb0]/40 text-[#7cb8e8] flex items-center justify-center">
              <RotateCcw className="w-3.5 h-3.5" />
            </span>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#7cb8e8]">
                Retry Mistake · Move {move.moveNumber}
                {move.color === 'w' ? '.' : '...'}
              </div>
              <div className="text-xs text-[#9c968b]">
                Find a better move than <span className="font-mono text-[#e8e5dc]">{move.san}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancelRetry}
            className="text-xs px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-[#c9c4ba] transition-colors cursor-pointer"
          >
            Exit Retry
          </button>
        </div>

        <div
          className={`rounded-lg px-3 py-2.5 text-sm border mb-3 ${
            retry.status === 'solved'
              ? 'bg-[#81b64c]/15 border-[#81b64c]/40 text-[#bce394]'
              : retry.status === 'wrong'
                ? 'bg-[#e58f2a]/15 border-[#e58f2a]/40 text-[#ffd29b]'
                : retry.status === 'revealed'
                  ? 'bg-white/5 border-white/15 text-[#e6e4de]'
                  : 'bg-[#262420] border-white/10 text-[#e6e4de]'
          }`}
        >
          <div className="flex items-start gap-2">
            {retry.status === 'solved' ? (
              <CheckCircle2 className="w-4 h-4 text-[#a6d156] mt-0.5 shrink-0" />
            ) : (
              <HelpCircle className="w-4 h-4 text-[#7cb8e8] mt-0.5 shrink-0" />
            )}
            <p className="leading-snug">{retry.feedback}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {retry.status !== 'solved' && retry.status !== 'revealed' && (
            <button
              type="button"
              onClick={onRevealRetry}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-[#e6e4de] transition-colors cursor-pointer"
            >
              Show Best Move
            </button>
          )}
          {(retry.status === 'solved' || retry.status === 'revealed') && (
            <>
              <button
                type="button"
                onClick={onPlayBestLine}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] text-[#141411] transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Play Best Line
              </button>
              <button
                type="button"
                onClick={onNextMistake}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-[#e6e4de] transition-colors cursor-pointer"
              >
                Next Mistake (n)
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // Variation Playback Mode
  if (variation?.active) {
    return (
      <div className="rounded-xl bg-[#1e1d1a] border border-[#81b64c]/40 p-3.5 shadow-lg">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#81b64c]/20 text-[#a6d156]">
              {variation.label}
            </span>
            <span className="text-xs text-[#9c968b] font-mono">
              Step {variation.stepIndex}/{variation.pvUci.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onExitVariation}
            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-[#ca3431]/20 hover:bg-[#ca3431]/30 text-[#ff8e8b] border border-[#ca3431]/40 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Exit Variation
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-3">
          {variation.sanMoves.map((san, idx) => {
            const active = idx + 1 === variation.stepIndex;
            return (
              <button
                key={`${san}-${idx}`}
                type="button"
                onClick={() => onStepVariation(idx + 1 - variation.stepIndex)}
                className={`font-mono text-xs px-2 py-1 rounded transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#81b64c] text-[#151512] font-bold'
                    : idx + 1 < variation.stepIndex
                      ? 'bg-white/10 text-[#e6e4de]'
                      : 'bg-white/5 text-[#9c968b] hover:bg-white/10'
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
            className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 disabled:opacity-35 text-[#e6e4de] transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <SkipBack className="w-3.5 h-3.5" />
            Prev
          </button>
          <button
            type="button"
            disabled={variation.stepIndex >= variation.pvUci.length}
            onClick={() => onStepVariation(1)}
            className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] disabled:opacity-35 text-[#141411] transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            Next
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // Starting position (ply 0)
  if (!move) {
    return (
      <div className="rounded-xl bg-[#1e1d1a] border border-white/10 p-3.5">
        <div className="flex items-center gap-3">
          <CoachAvatar />
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#f2f0ec]">
              {isAnalyzing ? 'Analyzing Game with Stockfish WASM...' : 'Ready for Game Review'}
            </div>
            <p className="text-xs text-[#a5a095] mt-0.5">
              {openingName
                ? `${openingEco ? `${openingEco} · ` : ''}${openingName}`
                : 'Step through moves with arrow keys or click any spike on the evaluation graph.'}
            </p>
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
    <div
      className="rounded-xl bg-[#1e1d1a] border p-3.5 transition-colors"
      style={{ borderColor: meta.borderTint }}
    >
      <div className="flex items-start gap-3">
        <CoachAvatar accentColor={meta.color} />

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <ClassificationBadge classification={move.classification} size="sm" />
              <h3 className="font-bold text-sm text-[#f4f2ee] truncate">
                {move.coach.headline}
              </h3>
            </div>
            {positionEval && (
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-white/8 text-[#e6e4de] shrink-0">
                {formatEvalShort(positionEval.evalWhiteCp, positionEval.mateWhite)}
              </span>
            )}
          </div>

          <p className="text-[13px] leading-relaxed text-[#cfcbc2] mt-1.5">
            {move.coach.summary}
          </p>

          {(hasRefutation || hasPlayBest || isRetryable) && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {isRetryable && (
                <button
                  type="button"
                  onClick={onStartRetry}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] text-[#141411] transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry Mistake
                </button>
              )}

              {hasRefutation && (
                <button
                  type="button"
                  onClick={onShowRefutation}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#e05a47]/18 hover:bg-[#e05a47]/28 text-[#ff9d91] border border-[#e05a47]/35 transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Show Why
                </button>
              )}

              {hasPlayBest && (
                <button
                  type="button"
                  onClick={onPlayBestLine}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-[#eae8e4] border border-white/10 transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {isRetryable ? 'Best Line' : 'Play Engine Line'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const CoachAvatar: React.FC<{ accentColor?: string }> = ({ accentColor = '#81b64c' }) => (
  <div
    className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 bg-[#292723] border"
    style={{ borderColor: accentColor }}
    aria-hidden="true"
  >
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
      <path
        d="M12 3a4.2 4.2 0 0 0-4.2 4.2c0 1.45.75 2.75 1.88 3.5l-.95 5.3h6.54l-.95-5.3A4.2 4.2 0 0 0 12 3z"
        fill={accentColor}
        fillOpacity="0.9"
      />
      <rect x="6.5" y="17.5" width="11" height="2.6" rx="1.2" fill="#e6e4de" />
    </svg>
  </div>
);
