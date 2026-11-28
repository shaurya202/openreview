import React, { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import type { Color, PlayerInfo } from '../types/chess';

interface PlayerStripProps {
  player: PlayerInfo;
  color: Color;
  fen: string;
  accuracy?: number;
  isActiveTurn?: boolean;
  isWinner?: boolean;
}

const STARTING_COUNTS: Record<'p' | 'n' | 'b' | 'r' | 'q', number> = {
  q: 1,
  r: 2,
  b: 2,
  n: 2,
  p: 8,
};

const PIECE_VALUES = { q: 9, r: 5, b: 3, n: 3, p: 1 } as const;

const PIECE_GLYPHS: Record<'q' | 'r' | 'b' | 'n' | 'p', string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

function computeCapturesAndAdvantage(fen: string, color: Color) {
  const chess = new Chess(fen);
  const board = chess.board();
  const counts: Record<Color, Record<'p' | 'n' | 'b' | 'r' | 'q', number>> = {
    w: { q: 0, r: 0, b: 0, n: 0, p: 0 },
    b: { q: 0, r: 0, b: 0, n: 0, p: 0 },
  };

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (cell && cell.type !== 'k') {
        counts[cell.color][cell.type]++;
      }
    }
  }

  const opp: Color = color === 'w' ? 'b' : 'w';
  const captured: ('q' | 'r' | 'b' | 'n' | 'p')[] = [];
  for (const type of ['q', 'r', 'b', 'n', 'p'] as const) {
    const missing = Math.max(0, STARTING_COUNTS[type] - counts[opp][type]);
    for (let i = 0; i < missing; i++) {
      captured.push(type);
    }
  }

  const myMat = (['q', 'r', 'b', 'n', 'p'] as const).reduce(
    (s, t) => s + counts[color][t] * PIECE_VALUES[t],
    0
  );
  const oppMat = (['q', 'r', 'b', 'n', 'p'] as const).reduce(
    (s, t) => s + counts[opp][t] * PIECE_VALUES[t],
    0
  );

  return {
    captured,
    advantage: myMat - oppMat,
  };
}

export const PlayerStrip: React.FC<PlayerStripProps> = ({
  player,
  color,
  fen,
  accuracy,
  isActiveTurn,
  isWinner,
}) => {
  const [imgError, setImgError] = useState(false);

  const { captured, advantage } = useMemo(
    () => computeCapturesAndAdvantage(fen, color),
    [fen, color]
  );

  const initial = (player.username || '?')[0].toUpperCase();

  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`w-9 h-9 rounded-[4px] overflow-hidden shrink-0 flex items-center justify-center font-semibold text-sm ${
            color === 'w'
              ? 'bg-[#e6e4de] text-[#262421]'
              : 'bg-[#211f1c] text-[#f1f1ef] border border-[#383531]'
          }`}
        >
          {player.avatar && !imgError ? (
            <img
              src={player.avatar}
              alt={`${player.username} avatar`}
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <span>{initial}</span>
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {player.title && (
              <span className="text-[10px] font-bold px-1 py-0.5 rounded-[2px] bg-[#9b2c2c] text-white leading-none">
                {player.title}
              </span>
            )}
            <span
              className={`text-sm font-semibold truncate ${
                isActiveTurn ? 'text-[#ffffff]' : 'text-[#dcd9d2]'
              }`}
            >
              {player.username}
            </span>
            {player.rating && (
              <span className="text-[13px] tabular-nums text-[#b8b4ad] shrink-0">
                ({player.rating})
              </span>
            )}
            {isWinner && (
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-[3px] bg-[#81b64c]/20 text-[#98cc64]">
                Won
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-h-[16px] text-xs text-[#b8b4ad]">
            {captured.length > 0 && (
              <span className="tracking-tight leading-none text-[#b8b4ad]">
                {captured.map((t, i) => (
                  <span key={`${t}-${i}`}>{PIECE_GLYPHS[t]}</span>
                ))}
              </span>
            )}
            {advantage > 0 && (
              <span className="font-mono tabular-nums text-[11px] font-medium text-[#b8b4ad]">
                +{advantage}
              </span>
            )}
          </div>
        </div>
      </div>

      {accuracy !== undefined && (
        <div
          className={`px-2.5 py-1 rounded-[4px] font-mono tabular-nums text-xs font-bold shrink-0 ${
            color === 'w'
              ? 'bg-[#f1f1ef] text-[#262421]'
              : 'bg-[#211f1c] text-[#f1f1ef] border border-[#383531]'
          }`}
          title="Game Accuracy"
        >
          {accuracy.toFixed(1)}%
        </div>
      )}
    </div>
  );
};
