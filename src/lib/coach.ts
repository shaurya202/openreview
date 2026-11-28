import { Chess, type Square, type PieceSymbol } from 'chess.js';
import type {
  CoachExplanation,
  Color,
  GamePhase,
  MoveClassification,
  TacticalMotif,
} from '../types/chess';
import { CLASSIFICATION_META } from './classifications';

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3.1,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

const ORTHOGONAL_DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const DIAGONAL_DIRS: [number, number][] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function squareToCoords(sq: string): [number, number] {
  const file = sq.charCodeAt(0) - 97; // a=0..h=7
  const rank = Number(sq[1]) - 1; // 1=0..8=7
  return [file, rank];
}

function coordsToSquare(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${String.fromCharCode(97 + file)}${rank + 1}` as Square;
}

export function oppositeColor(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

export function uciToMoveObj(uci: string): {
  from: Square;
  to: Square;
  promotion?: 'q' | 'r' | 'b' | 'n';
} {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: uci.length > 4 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
  };
}

/**
 * Converts a UCI PV array into formatted SAN strings with move numbers, e.g. ["14... Qxd1+", "15. Rxd1"].
 */
export function formatPvWithNumbers(
  startFen: string,
  pvUci: string[],
  maxPlies = 4
): { sanMoves: string[]; numberedText: string } {
  const chess = new Chess(startFen);
  const sanMoves: string[] = [];
  const numberedParts: string[] = [];

  for (let i = 0; i < Math.min(pvUci.length, maxPlies); i++) {
    const uci = pvUci[i];
    if (!uci || uci.length < 4) break;
    try {
      const turn = chess.turn();
      const moveNum = chess.moveNumber();
      const move = chess.move(uciToMoveObj(uci));
      if (!move) break;
      sanMoves.push(move.san);
      if (turn === 'w') {
        numberedParts.push(`${moveNum}. ${move.san}`);
      } else if (i === 0) {
        numberedParts.push(`${moveNum}... ${move.san}`);
      } else {
        numberedParts.push(move.san);
      }
    } catch {
      break;
    }
  }

  return {
    sanMoves,
    numberedText: numberedParts.join(' '),
  };
}

/**
 * Checks if a checkmate position is a classic back-rank mate.
 */
function isBackRankMate(chess: Chess): boolean {
  if (!chess.isCheckmate()) return false;
  const loser = chess.turn();
  const kingSquares = chess.findPiece({ type: 'k', color: loser });
  if (kingSquares.length === 0) return false;
  const kingSq = kingSquares[0];
  const [kf, kr] = squareToCoords(kingSq);
  const backRank = loser === 'w' ? 0 : 7;
  if (kr !== backRank) return false;

  const pawnRank = loser === 'w' ? 1 : 6;
  let ownPawnsBlocking = 0;
  for (let df = -1; df <= 1; df++) {
    const frontSq = coordsToSquare(kf + df, pawnRank);
    if (!frontSq) continue;
    const p = chess.get(frontSq);
    if (p && p.color === loser && p.type === 'p') {
      ownPawnsBlocking++;
    }
  }
  return ownPawnsBlocking >= 2;
}

/**
 * Checks whether a PV leads to checkmate within maxPlies and detects back-rank mate.
 */
function inspectMateInPv(startFen: string, pvUci: string[]): { found: boolean; backRank: boolean } {
  const chess = new Chess(startFen);
  for (let i = 0; i < Math.min(pvUci.length, 8); i++) {
    try {
      const move = chess.move(uciToMoveObj(pvUci[i]));
      if (!move) break;
      if (chess.isCheckmate()) {
        return { found: true, backRank: isBackRankMate(chess) };
      }
    } catch {
      break;
    }
  }
  return { found: false, backRank: false };
}

interface HangingTarget {
  square: Square;
  piece: PieceSymbol;
  attackerSquare?: Square;
}

/**
 * Finds the highest-value piece belonging to `victimColor` that is attacked and undefended (or attacked by a lower-value piece).
 */
function findHangingPieces(chess: Chess, victimColor: Color): HangingTarget[] {
  const attackerColor = oppositeColor(victimColor);
  const results: HangingTarget[] = [];
  const board = chess.board();

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell || cell.color !== victimColor || cell.type === 'k' || cell.type === 'p') {
        continue;
      }
      const sq = cell.square;
      const attackers = chess.attackers(sq, attackerColor);
      if (attackers.length === 0) continue;

      const defenders = chess.attackers(sq, victimColor);
      if (defenders.length === 0) {
        results.push({ square: sq, piece: cell.type, attackerSquare: attackers[0] });
        continue;
      }

      // Attacked by strictly lower-value piece (e.g., pawn attacking knight, knight attacking rook)
      let minAttackerVal = 999;
      let minAttackerSq: Square | undefined;
      for (const aSq of attackers) {
        const aPiece = chess.get(aSq);
        if (aPiece && PIECE_VALUES[aPiece.type] < minAttackerVal) {
          minAttackerVal = PIECE_VALUES[aPiece.type];
          minAttackerSq = aSq;
        }
      }
      if (minAttackerVal < PIECE_VALUES[cell.type] - 0.5) {
        results.push({ square: sq, piece: cell.type, attackerSquare: minAttackerSq });
      }
    }
  }

  results.sort((a, b) => PIECE_VALUES[b.piece] - PIECE_VALUES[a.piece]);
  return results;
}

interface ForkDetection {
  forkingPiece: PieceSymbol;
  forkSquare: Square;
  targets: { square: Square; piece: PieceSymbol }[];
}

/**
 * Detects if a piece on `toSquare` forks 2+ valuable or undefended enemy pieces.
 */
function detectForkOnSquare(
  chess: Chess,
  attackerColor: Color,
  toSquare: Square
): ForkDetection | null {
  const moverPiece = chess.get(toSquare);
  if (!moverPiece || moverPiece.color !== attackerColor) return null;

  const defenderColor = oppositeColor(attackerColor);
  const moverVal = PIECE_VALUES[moverPiece.type];
  const targets: { square: Square; piece: PieceSymbol }[] = [];
  const board = chess.board();

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell || cell.color !== defenderColor || cell.type === 'p') continue;

      const attackers = chess.attackers(cell.square, attackerColor);
      if (!attackers.includes(toSquare)) continue;

      const targetVal = PIECE_VALUES[cell.type];
      const isUndefended = chess.attackers(cell.square, defenderColor).length === 0;
      if (cell.type === 'k' || targetVal > moverVal + 0.5 || isUndefended || targetVal >= 5) {
        targets.push({ square: cell.square, piece: cell.type });
      }
    }
  }

  if (targets.length >= 2) {
    targets.sort((a, b) => PIECE_VALUES[b.piece] - PIECE_VALUES[a.piece]);
    return {
      forkingPiece: moverPiece.type,
      forkSquare: toSquare,
      targets: targets.slice(0, 2),
    };
  }
  return null;
}

interface RayTactic {
  type: 'pin' | 'skewer';
  sliderPiece: PieceSymbol;
  sliderSquare: Square;
  frontSquare: Square;
  frontPiece: PieceSymbol;
  backSquare: Square;
  backPiece: PieceSymbol;
}

/**
 * Detects Pins or Skewers created by a sliding piece on `sliderSquare`.
 */
function detectPinOrSkewer(
  chess: Chess,
  attackerColor: Color,
  sliderSquare: Square
): RayTactic | null {
  const slider = chess.get(sliderSquare);
  if (!slider || slider.color !== attackerColor) return null;
  if (slider.type !== 'b' && slider.type !== 'r' && slider.type !== 'q') return null;

  const dirs =
    slider.type === 'b'
      ? DIAGONAL_DIRS
      : slider.type === 'r'
        ? ORTHOGONAL_DIRS
        : [...ORTHOGONAL_DIRS, ...DIAGONAL_DIRS];

  const [sf, sr] = squareToCoords(sliderSquare);
  const enemy = oppositeColor(attackerColor);

  for (const [df, dr] of dirs) {
    let f = sf + df;
    let r = sr + dr;
    let first: { sq: Square; piece: PieceSymbol; color: Color } | null = null;

    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      const sq = coordsToSquare(f, r)!;
      const p = chess.get(sq);
      if (p) {
        if (!first) {
          if (p.color !== enemy) break; // blocked by own piece
          first = { sq, piece: p.type, color: p.color };
        } else {
          if (p.color === enemy) {
            const v1 = PIECE_VALUES[first.piece];
            const v2 = PIECE_VALUES[p.type];
            // Absolute or relative pin: back piece is King or strictly higher value than front piece
            if ((p.type === 'k' || v2 > v1 + 0.8) && first.piece !== 'p') {
              return {
                type: 'pin',
                sliderPiece: slider.type,
                sliderSquare,
                frontSquare: first.sq,
                frontPiece: first.piece,
                backSquare: sq,
                backPiece: p.type,
              };
            }
            // Skewer: front piece is King or Queen/Rook and strictly higher value than back piece (or back is valuable >= 3)
            if ((first.piece === 'k' || first.piece === 'q') && v2 >= 3 && v1 > v2) {
              return {
                type: 'skewer',
                sliderPiece: slider.type,
                sliderSquare,
                frontSquare: first.sq,
                frontPiece: first.piece,
                backSquare: sq,
                backPiece: p.type,
              };
            }
          }
          break;
        }
      }
      f += df;
      r += dr;
    }
  }
  return null;
}

interface DiscoveredTactic {
  isCheck: boolean;
  sliderPiece: PieceSymbol;
  sliderSquare: Square;
  targetSquare: Square;
  targetPiece: PieceSymbol;
}

/**
 * Checks if moving a piece away from `vacatedSquare` unmasked a friendly sliding attack.
 */
function detectDiscoveredAttack(
  fenBefore: string,
  fenAfter: string,
  moverColor: Color,
  vacatedSquare: Square
): DiscoveredTactic | null {
  const before = new Chess(fenBefore);
  const after = new Chess(fenAfter);
  const enemy = oppositeColor(moverColor);
  const [vf, vr] = squareToCoords(vacatedSquare);

  const allDirs = [...ORTHOGONAL_DIRS, ...DIAGONAL_DIRS];
  for (const [df, dr] of allDirs) {
    const isDiag = df !== 0 && dr !== 0;
    // Look backwards from vacatedSquare to find a friendly slider
    let bf = vf - df;
    let br = vr - dr;
    let sliderFound: { sq: Square; piece: PieceSymbol } | null = null;
    while (bf >= 0 && bf <= 7 && br >= 0 && br <= 7) {
      const sq = coordsToSquare(bf, br)!;
      const p = after.get(sq);
      if (p) {
        if (
          p.color === moverColor &&
          (p.type === 'q' || (isDiag && p.type === 'b') || (!isDiag && p.type === 'r'))
        ) {
          sliderFound = { sq, piece: p.type };
        }
        break;
      }
      bf -= df;
      br -= dr;
    }
    if (!sliderFound) continue;

    // Look forwards from vacatedSquare to find an enemy King or high-value target
    let ff = vf + df;
    let fr = vr + dr;
    while (ff >= 0 && ff <= 7 && fr >= 0 && fr <= 7) {
      const sq = coordsToSquare(ff, fr)!;
      const p = after.get(sq);
      if (p) {
        if (p.color === enemy) {
          const wasBlockedBefore = Boolean(before.get(vacatedSquare));
          if (wasBlockedBefore && (p.type === 'k' || PIECE_VALUES[p.type] >= 3)) {
            return {
              isCheck: p.type === 'k',
              sliderPiece: sliderFound.piece,
              sliderSquare: sliderFound.sq,
              targetSquare: sq,
              targetPiece: p.type,
            };
          }
        }
        break;
      }
      ff += df;
      fr += dr;
    }
  }
  return null;
}

/**
 * Inspects up to 3 plies of a PV line for concrete tactical motifs (Fork, Pin, Skewer, Material Win).
 */
function inspectPvTactics(
  startFen: string,
  pvUci: string[],
  beneficiaryColor: Color
): {
  fork: ForkDetection | null;
  ray: RayTactic | null;
  capturedTarget: { square: Square; piece: PieceSymbol } | null;
} {
  const chess = new Chess(startFen);
  let fork: ForkDetection | null = null;
  let ray: RayTactic | null = null;
  let capturedTarget: { square: Square; piece: PieceSymbol } | null = null;

  for (let i = 0; i < Math.min(pvUci.length, 4); i++) {
    const uci = pvUci[i];
    if (!uci || uci.length < 4) break;
    try {
      const turn = chess.turn();
      const move = chess.move(uciToMoveObj(uci));
      if (!move) break;
      if (turn === beneficiaryColor) {
        if (move.captured && (!capturedTarget || PIECE_VALUES[move.captured] > PIECE_VALUES[capturedTarget.piece])) {
          if (PIECE_VALUES[move.captured] >= 3) {
            capturedTarget = { square: move.to, piece: move.captured };
          }
        }
        if (!fork) {
          fork = detectForkOnSquare(chess, beneficiaryColor, move.to);
        }
        if (!ray) {
          ray = detectPinOrSkewer(chess, beneficiaryColor, move.to);
        }
      }
    } catch {
      break;
    }
  }

  return { fork, ray, capturedTarget };
}

export interface CoachInput {
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: Square;
  to: Square;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  flags: string;
  fenBefore: string;
  fenAfter: string;
  phase: GamePhase;
  classification: MoveClassification;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  bestPvUci: string[];
  refutationPvUci: string[];
  mateWhiteBefore: number | null;
  mateWhiteAfter: number | null;
  winPctBefore: number;
  winPctAfter: number;
  openingEco?: string;
  openingName?: string;
}

export function generateCoachExplanation(input: CoachInput): CoachExplanation {
  const {
    moveNumber,
    color,
    san,
    from,
    to,
    piece,
    captured,
    flags,
    fenBefore,
    fenAfter,
    phase,
    classification,
    bestMoveSan,
    bestPvUci,
    refutationPvUci,
    mateWhiteBefore,
    mateWhiteAfter,
    winPctBefore,
    winPctAfter,
    openingEco,
    openingName,
  } = input;

  const meta = CLASSIFICATION_META[classification];
  const opponent = oppositeColor(color);
  const moveLabel = color === 'w' ? `${moveNumber}. ${san}` : `${moveNumber}... ${san}`;
  const bestLabel = bestMoveSan
    ? color === 'w'
      ? `${moveNumber}. ${bestMoveSan}`
      : `${moveNumber}... ${bestMoveSan}`
    : null;

  const bestPvFmt = formatPvWithNumbers(fenBefore, bestPvUci, 4);
  const refutationFmt = formatPvWithNumbers(fenAfter, refutationPvUci, 4);

  const motifs: TacticalMotif[] = [];

  // 1. Book move
  if (classification === 'book') {
    motifs.push('book_theory');
    return {
      headline: `${san} is a book move`,
      summary: openingName
        ? `Theory in the ${openingName}${openingEco ? ` (${openingEco})` : ''}. Both sides follow well-established opening principles.`
        : `Standard opening theory, developing pieces and contesting the center.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint: `Follow main-line opening theory.`,
    };
  }

  const chessBefore = new Chess(fenBefore);
  const chessAfter = new Chess(fenAfter);

  const moverMateBefore =
    mateWhiteBefore !== null ? (color === 'w' ? mateWhiteBefore : -mateWhiteBefore) : null;
  const moverMateAfter =
    mateWhiteAfter !== null ? (color === 'w' ? mateWhiteAfter : -mateWhiteAfter) : null;

  const isNegative =
    classification === 'blunder' ||
    classification === 'mistake' ||
    classification === 'miss' ||
    classification === 'inaccuracy';

  // Build hint for Retry Mistake
  let hint = 'Look closely for checks, captures, and forcing threats.';
  if (bestMoveSan) {
    if (bestMoveSan.endsWith('#')) {
      hint = 'There is a forced checkmate available—look for a forcing check!';
    } else if (bestMoveSan.endsWith('+')) {
      hint = 'Look for a strong forcing check that seizes the initiative.';
    } else if (bestMoveSan.includes('x')) {
      hint = 'Look for an undefended piece or a sharp tactical capture.';
    } else if (bestMoveSan.startsWith('O-O')) {
      hint = 'Prioritize king safety and connect your rooks.';
    } else {
      const bestPieceChar = bestMoveSan[0];
      if (['N', 'B', 'R', 'Q', 'K'].includes(bestPieceChar)) {
        const pieceWord = PIECE_NAMES[bestPieceChar.toLowerCase() as PieceSymbol];
        hint = `Consider activating or repositioning your ${pieceWord} to a stronger square.`;
      } else {
        hint = 'Consider a pawn break or advancing a pawn to gain space or defend.';
      }
    }
  }

  // 2. Negative classifications: analyze WHY the played move failed and WHAT the best move achieved
  if (isNegative) {
    // Check A: Allowed forced mate
    if (moverMateAfter !== null && moverMateAfter < 0) {
      const mateIn = Math.abs(moverMateAfter);
      const mateCheck = inspectMateInPv(fenAfter, refutationPvUci);
      if (mateCheck.backRank) {
        motifs.push('back_rank_mate');
        return {
          headline: `${meta.label} (${meta.symbol}): Allows Back-Rank Mate`,
          summary: `${moveLabel} leaves your King trapped behind its own pawns on the back rank, allowing mate in ${mateIn}${refutationFmt.numberedText ? ` after ${refutationFmt.numberedText}` : ''}.${bestLabel ? ` Play ${bestLabel} instead.` : ''}`,
          motifs,
          bestLineSan: bestPvFmt.sanMoves,
          refutationLineSan: refutationFmt.sanMoves,
          hint,
        };
      }
      motifs.push('allowed_mate');
      return {
        headline: `${meta.label} (${meta.symbol}): Allows Mate in ${mateIn}`,
        summary: `${moveLabel} walks into a forced checkmate in ${mateIn}${refutationFmt.numberedText ? ` (${refutationFmt.numberedText})` : ''}.${bestLabel ? ` ${bestLabel} keeps you in the game.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    // Check B: Missed forced mate
    if (moverMateBefore !== null && moverMateBefore > 0 && (moverMateAfter === null || moverMateAfter <= 0)) {
      const mateCheck = inspectMateInPv(fenBefore, bestPvUci);
      if (mateCheck.backRank) {
        motifs.push('back_rank_mate');
      }
      motifs.push('missed_mate');
      return {
        headline: `${meta.label} (${meta.symbol}): Missed Mate in ${moverMateBefore}`,
        summary: `${moveLabel} lets a forced mate-in-${moverMateBefore} slip away${mateCheck.backRank ? ' on the back rank' : ''}.${bestPvFmt.numberedText ? ` ${bestPvFmt.numberedText} finishes the game cleanly.` : bestLabel ? ` ${bestLabel} was winning.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint: 'Look for a forcing check that leads to checkmate!',
      };
    }

    // Check C: Refutation PV tactics (Fork / Pin / Skewer / Hanging piece)
    const refTactics = inspectPvTactics(fenAfter, refutationPvUci, opponent);
    const hangingAfter = findHangingPieces(chessAfter, color);
    const movedPieceHanging = hangingAfter.find((h) => h.square === to);
    const otherHanging = hangingAfter.find((h) => h.square !== to);

    if (movedPieceHanging) {
      motifs.push('hanging_piece');
      return {
        headline: `${meta.label} (${meta.symbol}): Hangs the ${PIECE_NAMES[piece]}`,
        summary: `${moveLabel} places your ${PIECE_NAMES[piece]} on an unsafe square ${to}${refutationFmt.numberedText ? `, losing material after ${refutationFmt.numberedText}` : ''}.${bestLabel ? ` ${bestLabel} was much stronger.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    if (refTactics.fork) {
      motifs.push('fork');
      const tNames = refTactics.fork.targets.map((t) => `${PIECE_NAMES[t.piece]} (${t.square})`).join(' and ');
      return {
        headline: `${meta.label} (${meta.symbol}): Walks into a Fork`,
        summary: `${moveLabel} allows a ${PIECE_NAMES[refTactics.fork.forkingPiece]} fork on ${refTactics.fork.forkSquare} attacking your ${tNames}${refutationFmt.numberedText ? ` (${refutationFmt.numberedText})` : ''}.${bestLabel ? ` ${bestLabel} avoids the tactic.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    if (otherHanging) {
      motifs.push('hanging_piece');
      return {
        headline: `${meta.label} (${meta.symbol}): Leaves ${PIECE_NAMES[otherHanging.piece]} on ${otherHanging.square} Undefended`,
        summary: `${moveLabel} leaves your ${PIECE_NAMES[otherHanging.piece]} on ${otherHanging.square} vulnerable${refutationFmt.numberedText ? `. Opponent capitalizes with ${refutationFmt.numberedText}` : ''}${bestLabel ? ` instead of ${bestLabel} (Best)` : ''}.`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    if (refTactics.ray) {
      motifs.push(refTactics.ray.type);
      return {
        headline: `${meta.label} (${meta.symbol}): Allows a ${refTactics.ray.type === 'pin' ? 'Pin' : 'Skewer'}`,
        summary: `${moveLabel} allows opponent's ${PIECE_NAMES[refTactics.ray.sliderPiece]} on ${refTactics.ray.sliderSquare} to ${refTactics.ray.type} your ${PIECE_NAMES[refTactics.ray.frontPiece]} against your ${PIECE_NAMES[refTactics.ray.backPiece]}${refutationFmt.numberedText ? ` (${refutationFmt.numberedText})` : ''}.${bestLabel ? ` ${bestLabel} was best.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    // Check D: Best move itself had a fork / pin / discovered attack we missed!
    const bestTactics = inspectPvTactics(fenBefore, bestPvUci, color);
    if (bestTactics.fork) {
      motifs.push('fork');
      const tNames = bestTactics.fork.targets.map((t) => `${PIECE_NAMES[t.piece]} on ${t.square}`).join(' and ');
      return {
        headline: `${meta.label} (${meta.symbol}): Missed a ${PIECE_NAMES[bestTactics.fork.forkingPiece]} Fork`,
        summary: `${moveLabel} misses a tactical shot. ${bestPvFmt.numberedText || bestLabel} forks the ${tNames} to seize a decisive advantage.`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint: `Look for a ${PIECE_NAMES[bestTactics.fork.forkingPiece]} fork hitting two targets at once.`,
      };
    }

    if (bestTactics.ray) {
      motifs.push(bestTactics.ray.type);
      return {
        headline: `${meta.label} (${meta.symbol}): Missed a ${bestTactics.ray.type === 'pin' ? 'Pin' : 'Skewer'}`,
        summary: `${moveLabel} overlooks ${bestPvFmt.numberedText || bestLabel}, which creates a dangerous ${bestTactics.ray.type} along the line against ${PIECE_NAMES[bestTactics.ray.backPiece]} on ${bestTactics.ray.backSquare}.`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint: `Check long-range diagonals and files for a ${bestTactics.ray.type}.`,
      };
    }

    if (refTactics.capturedTarget) {
      motifs.push('hanging_piece');
      return {
        headline: `${meta.label} (${meta.symbol}): Drops Material`,
        summary: `${moveLabel} loses material after ${refutationFmt.numberedText}, dropping a ${PIECE_NAMES[refTactics.capturedTarget.piece]}.${bestLabel ? ` ${bestLabel} kept the balance.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    // Positional fallbacks for negative moves
    if (piece === 'q' && moveNumber <= 8 && !captured) {
      motifs.push('early_queen');
      return {
        headline: `${meta.label} (${meta.symbol}): Early Queen Exposure`,
        summary: `Bringing the Queen out early with ${moveLabel} loses tempo as opponent develops with attacks${bestLabel ? `. Prefer developing with ${bestLabel}` : ''}.`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    const castlingBefore = chessBefore.getCastlingRights(color);
    const castlingAfter = chessAfter.getCastlingRights(color);
    if (
      (castlingBefore.k || castlingBefore.q) &&
      !castlingAfter.k &&
      !castlingAfter.q &&
      !flags.includes('k') &&
      !flags.includes('q')
    ) {
      motifs.push('lost_castling');
      return {
        headline: `${meta.label} (${meta.symbol}): Forfeits Castling Rights`,
        summary: `${moveLabel} gives up castling rights, leaving your King stranded in the center.${bestLabel ? ` ${bestLabel} preserves king safety.` : ''}`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: refutationFmt.sanMoves,
        hint,
      };
    }

    motifs.push('positional');
    return {
      headline: `${meta.label} (${meta.symbol}): ${classification === 'miss' ? 'Missed Golden Opportunity' : 'Inaccurate Continuation'}`,
      summary: `${moveLabel} concedes initiative${refutationFmt.numberedText ? ` against ${refutationFmt.numberedText}` : ''}.${bestLabel ? ` ${bestPvFmt.numberedText || bestLabel} maintains far better prospects.` : ''}`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: refutationFmt.sanMoves,
      hint,
    };
  }

  // 3. Positive classifications: Brilliant, Great, Best, Excellent, Good
  const disc = detectDiscoveredAttack(fenBefore, fenAfter, color, from);
  const playedFork = detectForkOnSquare(chessAfter, color, to);
  const playedRay = detectPinOrSkewer(chessAfter, color, to);

  if (classification === 'brilliant') {
    motifs.push('brilliant_sacrifice');
    if (playedFork) motifs.push('fork');
    if (disc) motifs.push(disc.isCheck ? 'discovered_check' : 'discovered_attack');
    const hangingAfter = findHangingPieces(chessAfter, color);
    const movedHanging = hangingAfter.find((h) => h.square === to);
    const highestHanging = hangingAfter[0];
    const primarySac =
      highestHanging &&
      (highestHanging.square === to ||
        PIECE_VALUES[highestHanging.piece] > PIECE_VALUES[piece])
        ? highestHanging
        : movedHanging ?? highestHanging;
    const sacPieceName = primarySac ? PIECE_NAMES[primarySac.piece] : PIECE_NAMES[piece];
    const sacSquare = primarySac ? primarySac.square : to;

    return {
      headline: `Brilliant Move (!!): ${san}`,
      summary: `${moveLabel} is a stunning sacrifice! Offering the ${sacPieceName} on ${sacSquare} cannot be safely accepted${bestPvFmt.numberedText ? `, as ${bestPvFmt.numberedText} creates overwhelming tactical threats` : ''}.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  if (classification === 'great') {
    motifs.push('only_move');
    if (moverMateAfter !== null && moverMateAfter > 0) {
      return {
        headline: `Great Move (!): Finds Mate in ${moverMateAfter}`,
        summary: `${moveLabel} was the only winning continuation, initiating a forced checkmate in ${moverMateAfter}.`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: [],
        hint,
      };
    }
    if (playedFork) {
      motifs.push('fork');
      return {
        headline: `Great Move (!): Crucial Fork`,
        summary: `${moveLabel} is the only move that keeps the advantage, forking ${playedFork.targets.map((t) => `${PIECE_NAMES[t.piece]} (${t.square})`).join(' & ')}.`,
        motifs,
        bestLineSan: bestPvFmt.sanMoves,
        refutationLineSan: [],
        hint,
      };
    }
    return {
      headline: `Great Move (!): Only Resource`,
      summary: `${moveLabel} finds the single critical move in a razor-sharp position—every alternative drops significant ground.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  // Check if Best/Excellent executed a concrete tactic
  if (san.endsWith('#')) {
    const backRank = isBackRankMate(chessAfter);
    if (backRank) motifs.push('back_rank_mate');
    return {
      headline: backRank ? `Checkmate! Back-Rank Finish` : `Checkmate!`,
      summary: `${moveLabel} delivers checkmate${backRank ? ' on the trapped back rank' : ''} and ends the game.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  if (disc) {
    motifs.push(disc.isCheck ? 'discovered_check' : 'discovered_attack');
    return {
      headline: `${meta.label}: ${disc.isCheck ? 'Discovered Check' : 'Discovered Attack'}`,
      summary: `${moveLabel} moves the ${PIECE_NAMES[piece]} away from ${from}, unmasking your ${PIECE_NAMES[disc.sliderPiece]} on ${disc.sliderSquare} against the enemy ${PIECE_NAMES[disc.targetPiece]} on ${disc.targetSquare}.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  if (playedFork) {
    motifs.push('fork');
    return {
      headline: `${meta.label}: Double Attack`,
      summary: `${moveLabel} lands on ${to} attacking both ${playedFork.targets.map((t) => `${PIECE_NAMES[t.piece]} on ${t.square}`).join(' and ')}.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  if (playedRay) {
    motifs.push(playedRay.type);
    return {
      headline: `${meta.label}: ${playedRay.type === 'pin' ? 'Tactical Pin' : 'Skewer'}`,
      summary: `${moveLabel} creates a strong ${playedRay.type} on the enemy ${PIECE_NAMES[playedRay.frontPiece]} (${playedRay.frontSquare}) lined up with the ${PIECE_NAMES[playedRay.backPiece]} (${playedRay.backSquare}).`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  // Positional positive commentary
  if (flags.includes('k') || flags.includes('q')) {
    motifs.push('positional');
    return {
      headline: `${meta.label}: Secures King Safety`,
      summary: `${moveLabel} castles the King to safety and activates the Rook toward the center.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  if (captured && winPctBefore > 62) {
    motifs.push('simplification');
    return {
      headline: `${meta.label}: Clean Simplification`,
      summary: `${moveLabel} trades material from a position of strength, reducing your opponent's counterplay.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  if (phase === 'endgame' && piece === 'k') {
    motifs.push('king_activation');
    return {
      headline: `${meta.label}: Endgame King Activity`,
      summary: `${moveLabel} activates your King for the endgame, helping control key squares and support passed pawns.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  motifs.push('positional');
  if (classification === 'best') {
    return {
      headline: `Best Move: ${san}`,
      summary:
        winPctAfter >= 65
          ? `${moveLabel} is the top engine choice, keeping maximum pressure on the position.`
          : `${moveLabel} is the most accurate continuation in the position.`,
      motifs,
      bestLineSan: bestPvFmt.sanMoves,
      refutationLineSan: [],
      hint,
    };
  }

  return {
    headline: `${meta.label}: ${san}`,
    summary: `${moveLabel} is a solid practical choice${bestLabel && bestLabel !== moveLabel ? `, closely matching the top move ${bestLabel}` : ''}.`,
    motifs,
    bestLineSan: bestPvFmt.sanMoves,
    refutationLineSan: [],
    hint,
  };
}
