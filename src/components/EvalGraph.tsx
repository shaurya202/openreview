import React, { useMemo, useState } from 'react';
import type { AnalyzedMove, PositionEval } from '../types/chess';
import { CLASSIFICATION_META } from '../lib/classifications';
import { formatEvalShort } from '../lib/formatEval';

interface EvalGraphProps {
  positions: PositionEval[];
  moves: AnalyzedMove[];
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

const CHART_W = 560;
const CHART_H = 116;

export const EvalGraph: React.FC<EvalGraphProps> = ({
  positions,
  moves,
  currentPly,
  onSelectPly,
}) => {
  const [hoverPly, setHoverPly] = useState<number | null>(null);

  const totalPlies = Math.max(1, positions.length - 1);

  const points = useMemo(() => {
    return positions.map((pos, idx) => {
      const x = (idx / totalPlies) * CHART_W;
      // Map winPctWhite [0, 100] -> y [CHART_H, 0]
      const y = CHART_H - (pos.winPctWhite / 100) * CHART_H;
      return { x, y, pos, ply: idx };
    });
  }, [positions, totalPlies]);

  const areaPath = useMemo(() => {
    if (points.length === 0) return '';
    const lineParts = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    return `${lineParts.join(' ')} L ${CHART_W} ${CHART_H} L 0 ${CHART_H} Z`;
  }, [points]);

  const strokePath = useMemo(() => {
    if (points.length === 0) return '';
    return points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
  }, [points]);

  // Phase boundaries
  const phaseBoundaries = useMemo(() => {
    const firstMid = moves.find((m) => m.phase === 'middlegame')?.ply ?? null;
    const firstEnd = moves.find((m) => m.phase === 'endgame')?.ply ?? null;
    return { firstMid, firstEnd };
  }, [moves]);

  // Critical moments to mark with dots
  const markers = useMemo(() => {
    return moves
      .filter(
        (m) =>
          m.classification === 'brilliant' ||
          m.classification === 'great' ||
          m.classification === 'blunder' ||
          m.classification === 'miss' ||
          m.classification === 'mistake'
      )
      .map((m) => {
        const pt = points[m.ply];
        return pt
          ? {
              ply: m.ply,
              x: pt.x,
              y: pt.y,
              color: CLASSIFICATION_META[m.classification].color,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [moves, points]);

  const handlePointer = (e: React.MouseEvent<SVGSVGElement>, commit: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ply = Math.round(relX * totalPlies);
    setHoverPly(ply);
    if (commit) {
      onSelectPly(ply);
    }
  };

  const activePt = points[currentPly] ?? points[0];
  const inspectPly = hoverPly ?? currentPly;
  const inspectMove = inspectPly > 0 ? moves[inspectPly - 1] : null;
  const inspectPos = positions[inspectPly];

  return (
    <div className="bg-[#1e1d1a] border border-white/10 rounded-xl p-3">
      <div className="flex items-center justify-between text-[11px] text-[#a5a095] mb-2 px-0.5">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#e6e4de] tracking-tight">Evaluation</span>
          {inspectMove ? (
            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/5 text-[#d4d0c8]">
              {inspectMove.moveNumber}
              {inspectMove.color === 'w' ? '.' : '...'} {inspectMove.san}
            </span>
          ) : (
            <span className="font-mono text-[11px] text-[#8d887e]">Start</span>
          )}
        </div>
        {inspectPos && (
          <div className="flex items-center gap-2">
            {inspectMove && (
              <span
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
                style={{
                  color: CLASSIFICATION_META[inspectMove.classification].textColor,
                  backgroundColor: CLASSIFICATION_META[inspectMove.classification].bgTint,
                }}
              >
                {CLASSIFICATION_META[inspectMove.classification].shortLabel}
              </span>
            )}
            <span className="font-mono font-semibold text-[#e6e4de]">
              {formatEvalShort(inspectPos.evalWhiteCp, inspectPos.mateWhite)}
            </span>
          </div>
        )}
      </div>

      <div className="relative w-full h-[100px] sm:h-[110px] rounded-lg overflow-hidden bg-[#2b2926] border border-white/5">
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          preserveAspectRatio="none"
          className="w-full h-full cursor-pointer block"
          onClick={(e) => handlePointer(e, true)}
          onMouseMove={(e) => handlePointer(e, false)}
          onMouseLeave={() => setHoverPly(null)}
        >
          {/* Equal 50% baseline */}
          <line
            x1={0}
            y1={CHART_H / 2}
            x2={CHART_W}
            y2={CHART_H / 2}
            stroke="rgba(255,255,255,0.18)"
            strokeWidth={1}
          />

          {/* White advantage area fill */}
          {areaPath && <path d={areaPath} fill="#e8e6e0" fillOpacity={0.92} />}

          {/* Subtle top outline */}
          {strokePath && (
            <path d={strokePath} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1.5} />
          )}

          {/* Phase dividers */}
          {phaseBoundaries.firstMid && (
            <line
              x1={(phaseBoundaries.firstMid / totalPlies) * CHART_W}
              y1={0}
              x2={(phaseBoundaries.firstMid / totalPlies) * CHART_W}
              y2={CHART_H}
              stroke="rgba(255,255,255,0.22)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}
          {phaseBoundaries.firstEnd && (
            <line
              x1={(phaseBoundaries.firstEnd / totalPlies) * CHART_W}
              y1={0}
              x2={(phaseBoundaries.firstEnd / totalPlies) * CHART_W}
              y2={CHART_H}
              stroke="rgba(255,255,255,0.22)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}

          {/* Critical move dots */}
          {markers.map((m) => (
            <circle
              key={m.ply}
              cx={m.x}
              cy={m.y}
              r={3.4}
              fill={m.color}
              stroke="#161512"
              strokeWidth={1.2}
            />
          ))}

          {/* Hover cursor */}
          {hoverPly !== null && points[hoverPly] && (
            <line
              x1={points[hoverPly].x}
              y1={0}
              x2={points[hoverPly].x}
              y2={CHART_H}
              stroke="rgba(255,255,255,0.3)"
              strokeWidth={1.5}
            />
          )}

          {/* Active ply indicator */}
          {activePt && (
            <>
              <line
                x1={activePt.x}
                y1={0}
                x2={activePt.x}
                y2={CHART_H}
                stroke="#81b64c"
                strokeWidth={2}
              />
              <circle
                cx={activePt.x}
                cy={activePt.y}
                r={4.2}
                fill="#81b64c"
                stroke="#161512"
                strokeWidth={1.5}
              />
            </>
          )}
        </svg>

        {/* Phase Labels Overlay */}
        <div className="pointer-events-none absolute top-1 left-1.5 right-1.5 flex justify-between text-[9px] uppercase tracking-wider font-semibold text-[#9a9488] mix-blend-difference">
          <span>Opening</span>
          {phaseBoundaries.firstMid && <span>Middlegame</span>}
          {phaseBoundaries.firstEnd && <span>Endgame</span>}
        </div>
      </div>
    </div>
  );
};
