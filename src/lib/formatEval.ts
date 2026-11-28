import type { Color } from '../types/chess';

export function formatEvalShort(
  evalWhiteCp: number,
  mateWhite: number | null,
  isCheckmate = false,
  turn?: Color
): string {
  if (isCheckmate) {
    return turn === 'w' ? '0-1' : '1-0';
  }
  if (mateWhite !== null && mateWhite !== 0) {
    return `M${Math.abs(mateWhite)}`;
  }
  if (Math.abs(evalWhiteCp) >= 9900) {
    const remaining = 10000 - Math.abs(evalWhiteCp);
    return remaining > 0 ? `M${remaining}` : '#';
  }
  const pawns = Math.abs(evalWhiteCp) / 100;
  if (pawns < 0.05) return '0.0';
  return `${evalWhiteCp >= 0 ? '+' : '-'}${pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1)}`;
}
