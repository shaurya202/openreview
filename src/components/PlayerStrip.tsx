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
    <div className="flex items-center justify-between gap-3 px-2 py-1.5 rounded-lg bg-[#1e1d1a]/80 border border-white/5">
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`relative w-8 h-8 rounded-md overflow-hidden shrink-0 flex items-center justify-center font-bold text-xs border ${
            color === 'w'
              ? 'bg-[#e8e5dc] text-[#1f1e1b] border-white/30'
              : 'bg-[#2c2a26] text-[#e8e5dc] border-white/15'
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
          {isActiveTurn && (
            <span className="absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full bg-[#81b64c] ring-1 ring-[#161512]" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {player.title && (
              <span className="text-[10px] font-extrabold px-1 py-0.2 rounded bg-[#8b2c2a] text-white leading-tight">
                {player.title}
              </span>
            )}
            <span className="font-semibold text-sm text-[#f2f0ec] truncate">
              {player.username}
            </span>
            {player.rating && (
              <span className="text-xs font-mono text-[#9c968b] shrink-0">
                ({player.rating})
              </span>
            )}
            {isWinner && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#81b64c]/20 text-[#a6d156] border border-[#81b64c]/30">
                WIN
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-h-[16px] text-xs text-[#9c968b]">
            {captured.length > 0 && (
              <span className="tracking-tighter leading-none text-[#b5b0a6]">
                {captured.map((t, i) => (
                  <span key={`${t}-${i}`}>{PIECE_GLYPHS[t]}</span>
                ))}
              </span>
            )}
            {advantage > 0 && (
              <span className="font-mono text-[11px] font-semibold text-[#c9c4ba]">
                +{advantage}
              </span>
            )}
          </div>
        </div>
      </div>

      {accuracy !== undefined && (
        <div
          className={`px-2.5 py-1 rounded-md font-mono text-xs font-bold border shrink-0 ${
            color === 'w'
              ? 'bg-[#edece8] text-[#1b1a17] border-white/40'
              : 'bg-[#2b2926] text-[#f0eee9] border-white/15'
          }`}
          title="Game Accuracy"
        >
          {accuracy.toFixed(1)}%
        </div>
      )}
    </div>
  );
};
