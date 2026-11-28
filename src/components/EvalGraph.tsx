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
const CHART_H = 92;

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

  const phaseBoundaries = useMemo(() => {
    const firstMid = moves.find((m) => m.phase === 'middlegame')?.ply ?? null;
    const firstEnd = moves.find((m) => m.phase === 'endgame')?.ply ?? null;
    return { firstMid, firstEnd };
  }, [moves]);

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
    <div className="bg-[#211f1c] border-b border-[#383531]">
      <div className="relative w-full h-[88px] overflow-hidden">
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          preserveAspectRatio="none"
          className="w-full h-full cursor-pointer block"
          onClick={(e) => handlePointer(e, true)}
          onMouseMove={(e) => handlePointer(e, false)}
          onMouseLeave={() => setHoverPly(null)}
        >
          <line
            x1={0}
            y1={CHART_H / 2}
            x2={CHART_W}
            y2={CHART_H / 2}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth={1}
          />

          {areaPath && <path d={areaPath} fill="#f1f1ef" fillOpacity={0.94} />}

          {strokePath && (
            <path d={strokePath} fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth={1.2} />
          )}

          {phaseBoundaries.firstMid && (
            <line
              x1={(phaseBoundaries.firstMid / totalPlies) * CHART_W}
              y1={0}
              x2={(phaseBoundaries.firstMid / totalPlies) * CHART_W}
              y2={CHART_H}
              stroke="rgba(180,176,168,0.28)"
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
              stroke="rgba(180,176,168,0.28)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}

          {markers.map((m) => (
            <circle
              key={m.ply}
              cx={m.x}
              cy={m.y}
              r={3.2}
              fill={m.color}
              stroke="#211f1c"
              strokeWidth={1.1}
            />
          ))}

          {hoverPly !== null && points[hoverPly] && (
            <line
              x1={points[hoverPly].x}
              y1={0}
              x2={points[hoverPly].x}
              y2={CHART_H}
              stroke="rgba(255,255,255,0.35)"
              strokeWidth={1.5}
            />
          )}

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
                r={3.8}
                fill="#81b64c"
                stroke="#211f1c"
                strokeWidth={1.5}
              />
            </>
          )}
        </svg>

        {/* Quiet inline move/eval badge at top-right */}
        {inspectPos && (
          <div className="pointer-events-none absolute top-1.5 right-2 flex items-center gap-1.5 bg-[#211f1c]/85 px-1.5 py-0.5 rounded-[3px] text-[11px] font-mono tabular-nums text-[#f1f1ef]">
            {inspectMove && (
              <span className="text-[#b8b4ad]">
                {inspectMove.moveNumber}
                {inspectMove.color === 'w' ? '.' : '...'} {inspectMove.san}
              </span>
            )}
            <span className="font-bold">
              {formatEvalShort(inspectPos.evalWhiteCp, inspectPos.mateWhite)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
