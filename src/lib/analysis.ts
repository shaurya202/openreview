import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type {
  AnalysisDepth,
  AnalyzedMove,
  ClassificationCounts,
  Color,
  GamePhase,
  GameReviewResult,
  ImportedGame,
  MoveClassification,
  PhaseAccuracy,
  PositionEval,
  SideSummary,
} from '../types/chess';
import { lookupOpening } from './eco';
import { generateCoachExplanation, oppositeColor, uciToMoveObj } from './coach';
import { extractPgnReplayData } from './pgn';

const MAT_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const ATTACK_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

export function mateToCp(mate: number): number {
  if (mate === 0) return -10000;
  return mate > 0 ? 10000 - mate : -10000 - mate;
}

export function cpToWinPct(cp: number): number {
  const clamped = Math.max(-10000, Math.min(10000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function winDiffToAccuracy(winDiff: number): number {
  const d = Math.max(0, winDiff);
  const raw = 103.1668 * Math.exp(-0.04354 * d) - 3.1669;
  return Math.min(100, Math.max(0, raw));
}

export function emptyClassificationCounts(): ClassificationCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

function getSideMaterial(chess: Chess, color: Color): number {
  let sum = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const p = board[r][f];
      if (p && p.color === color) {
        sum += MAT_VALUE[p.type];
      }
    }
  }
  return sum;
}

function getNonKingPieceCount(chess: Chess): number {
  let count = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const p = board[r][f];
      if (p && p.type !== 'k' && p.type !== 'p') {
        count += MAT_VALUE[p.type];
      }
    }
  }
  return count;
}

export function detectPhase(chess: Chess, ply: number): GamePhase {
  const majorMinorMat = getNonKingPieceCount(chess);
  if (majorMinorMat <= 24) return 'endgame';
  if (ply <= 20 && majorMinorMat >= 48) return 'opening';
  return 'middlegame';
}

function flipTurnFen(fen: string): string {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  return parts.join(' ');
}

function maxImmediateLossBySquare(chessPos: Chess, defenderColor: Color): Map<Square, number> {
  const enemy = oppositeColor(defenderColor);
  const netMatBefore = getSideMaterial(chessPos, defenderColor) - getSideMaterial(chessPos, enemy);
  const lossBySquare = new Map<Square, number>();

  try {
    const flipped = flipTurnFen(chessPos.fen());
    const simBase = new Chess(flipped);
    const enemyMoves = simBase.moves({ verbose: true });

    for (const em of enemyMoves) {
      if (!em.captured) continue;
      const sim = new Chess(simBase.fen());
      sim.move(em);
      const netAfterEnemyCap = getSideMaterial(sim, defenderColor) - getSideMaterial(sim, enemy);
      const dropAfterEnemyCap = netMatBefore - netAfterEnemyCap;

      let bestRecaptureGain = 0;
      for (const r of sim.moves({ verbose: true })) {
        if (r.to === em.to && r.captured) {
          bestRecaptureGain = Math.max(bestRecaptureGain, MAT_VALUE[r.captured]);
        }
      }

      const netExchangeLoss = dropAfterEnemyCap - bestRecaptureGain;
      if (netExchangeLoss > (lossBySquare.get(em.to) ?? 0)) {
        lossBySquare.set(em.to, netExchangeLoss);
      }
    }
    return lossBySquare;
  } catch {
    // Flipping turn throws when defenderColor is currently in check; fall back to attacker/defender scan
    const board = chessPos.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = board[r][f];
        if (!cell || cell.color !== defenderColor || cell.type === 'k') continue;
        const sq = cell.square;
        const attackers = chessPos.attackers(sq, enemy);
        if (attackers.length === 0) continue;

        const defenders = chessPos.attackers(sq, defenderColor);
        if (defenders.length === 0) {
          lossBySquare.set(sq, MAT_VALUE[cell.type]);
          continue;
        }

        let minAttackerVal = 999;
        for (const aSq of attackers) {
          const aPiece = chessPos.get(aSq);
          if (aPiece && ATTACK_VALUE[aPiece.type] < minAttackerVal) {
            minAttackerVal = ATTACK_VALUE[aPiece.type];
          }
        }
        if (minAttackerVal < MAT_VALUE[cell.type]) {
          lossBySquare.set(sq, MAT_VALUE[cell.type] - minAttackerVal);
        }
      }
    }
    return lossBySquare;
  }
}

/**
 * Checks whether a move is a genuine Brilliant (!!) sacrifice:
 * - Played move is MultiPV 1 or within 1.5% winPct of best
 * - Position before isn't already completely won (winPctBefore < 92)
 * - Position after stays winning/equal (winPctAfter >= 48)
 * - Intentionally leaves a piece en prise or sacrifices >= 2 points of static material
 *   not immediately recouped via a simple equal trade, and not merely a pre-existing hanging piece.
 */
export function isBrilliantSacrifice(params: {
  chessBefore: Chess;
  chessAfter: Chess;
  color: Color;
  from: Square;
  to: Square;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  isTopOrNearBest: boolean;
  winPctBefore: number;
  winPctAfter: number;
  prevMove?: { to: string; captured?: string };
}): boolean {
  const {
    chessBefore,
    chessAfter,
    color,
    to,
    piece,
    captured,
    isTopOrNearBest,
    winPctBefore,
    winPctAfter,
    prevMove,
  } = params;

  if (!isTopOrNearBest) return false;
  if (winPctBefore >= 92 || winPctAfter < 48) return false;
  if (chessAfter.isCheckmate()) return false;

  // Exclude immediate recapture of equal/higher material
  if (prevMove && prevMove.to === to && prevMove.captured && captured) {
    if (MAT_VALUE[captured] >= MAT_VALUE[piece]) return false;
  }

  const isEqualOrWinningCaptureOnTo = Boolean(
    captured && MAT_VALUE[captured] >= MAT_VALUE[piece]
  );

  const enemy = oppositeColor(color);
  const netMatBefore = getSideMaterial(chessBefore, color) - getSideMaterial(chessBefore, enemy);
  const lossBySquareBefore = maxImmediateLossBySquare(chessBefore, color);

  // Simulate any immediate legal capture by enemy on `to` or on an off-square >= 3pt hanging piece
  const enemyMoves = chessAfter.moves({ verbose: true });
  let bestEnemyImmediateGain = 0;

  for (const em of enemyMoves) {
    if (!em.captured) continue;

    if (em.to === to && isEqualOrWinningCaptureOnTo) {
      continue;
    }

    const sim = new Chess(chessAfter.fen());
    sim.move(em);
    const netAfterEnemyCap = getSideMaterial(sim, color) - getSideMaterial(sim, enemy);
    const dropAfterEnemyCap = netMatBefore - netAfterEnemyCap;

    // If enemy captured our piece, check our best immediate recapture value
    let bestRecaptureGain = 0;
    const ourReplies = sim.moves({ verbose: true });
    for (const r of ourReplies) {
      if (r.to === em.to && r.captured) {
        bestRecaptureGain = Math.max(bestRecaptureGain, MAT_VALUE[r.captured]);
      }
    }

    const netExchangeLoss = dropAfterEnemyCap - bestRecaptureGain;

    if (em.to === to) {
      if (netExchangeLoss >= 2) {
        bestEnemyImmediateGain = Math.max(bestEnemyImmediateGain, netExchangeLoss);
      }
    } else {
      // Off-square hanging piece must be >= 3pt (minor/major) and newly created/worsened
      if (MAT_VALUE[em.captured] < 3) continue;
      const lossBefore = lossBySquareBefore.get(em.to) ?? 0;
      if (netExchangeLoss > lossBefore + 1.5 && netExchangeLoss >= 2) {
        bestEnemyImmediateGain = Math.max(bestEnemyImmediateGain, netExchangeLoss);
      }
    }
  }

  if (captured && MAT_VALUE[piece] - MAT_VALUE[captured] >= 2) {
    if (chessAfter.isAttacked(to, enemy) && bestEnemyImmediateGain >= 2) {
      return true;
    }
  }

  return bestEnemyImmediateGain >= 2;
}

export function classifyMove(params: {
  inBook: boolean;
  isTopMove: boolean;
  winPctBefore: number;
  winPctAfter: number;
  winDiff: number;
  pvGapPct: number | null; // winPct(pv1) - winPct(pv2)
  mateAfterMover: number | null;
  prevMove?: { to: string; captured?: string; winPctSwingForNextMover: number };
  isRecapture: boolean;
  brilliant: boolean;
}): MoveClassification {
  const {
    inBook,
    isTopMove,
    winPctBefore,
    winPctAfter,
    winDiff,
    pvGapPct,
    mateAfterMover,
    prevMove,
    isRecapture,
    brilliant,
  } = params;

  if (inBook) return 'book';
  if (brilliant) return 'brilliant';

  // Great (!): top move, beats MultiPV 2 by >= 15% winPct, excluding obvious recaptures
  if (isTopMove && pvGapPct !== null && pvGapPct >= 15 && !isRecapture) {
    return 'great';
  }

  if (isTopMove || winDiff <= 1.5) {
    return 'best';
  }

  // Blunder check for allowing forced mate from non-losing position
  if (mateAfterMover !== null && mateAfterMover < 0 && winPctBefore >= 30) {
    return 'blunder';
  }

  // Miss (×): Opponent just blundered / allowed a forced tactic or mate (winPctBefore >= 70% after big jump),
  // and player missed the punishing MultiPV 1 continuation (winDiff > 12%) without throwing into a lost position.
  const opponentJustBlundered =
    winPctBefore >= 70 &&
    prevMove !== undefined &&
    prevMove.winPctSwingForNextMover >= 15;

  if (opponentJustBlundered && winDiff > 12 && winPctAfter >= 40) {
    return 'miss';
  }

  if (winDiff > 25) return 'blunder';
  if (winDiff > 15) return 'mistake';
  if (winDiff > 9) return 'inaccuracy';
  if (winDiff > 4.5) return 'good';
  return 'excellent';
}

/**
 * Lichess volatility-weighted arithmetic + harmonic mean accuracy.
 */
export function computeSideAccuracy(
  moves: AnalyzedMove[],
  winPctWhiteSeries: number[],
  color: Color
): number {
  const sideMoves = moves.filter((m) => m.color === color);
  if (sideMoves.length === 0) return 100;

  const totalPlies = moves.length;
  const windowSize = Math.min(Math.max(Math.floor(totalPlies / 10), 2), 8);

  let weightedSum = 0;
  let weightTotal = 0;
  let harmonicDenom = 0;

  for (const m of sideMoves) {
    const idx = m.ply; // 1..N
    const half = Math.floor(windowSize / 2);
    const start = Math.max(0, idx - 1 - half);
    const end = Math.min(winPctWhiteSeries.length, start + windowSize);
    const slice = winPctWhiteSeries.slice(start, end);

    let stdDev = 0.5;
    if (slice.length > 1) {
      const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
      const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
      stdDev = Math.sqrt(variance);
    }
    const weight = Math.min(12, Math.max(0.5, stdDev));

    weightedSum += weight * m.moveAccuracy;
    weightTotal += weight;
    harmonicDenom += 1 / Math.max(1, m.moveAccuracy);
  }

  const weightedMean = weightTotal > 0 ? weightedSum / weightTotal : 100;
  const harmonicMean = harmonicDenom > 0 ? sideMoves.length / harmonicDenom : 100;
  const combined = (weightedMean + harmonicMean) / 2;
  return Math.round(combined * 10) / 10;
}

function computePhaseAccuracy(moves: AnalyzedMove[], color: Color, phase: GamePhase): number | null {
  const phaseMoves = moves.filter((m) => m.color === color && m.phase === phase);
  if (phaseMoves.length === 0) return null;
  const avg = phaseMoves.reduce((sum, m) => sum + m.moveAccuracy, 0) / phaseMoves.length;
  return Math.round(avg * 10) / 10;
}

export function computeEstimatedElo(params: {
  accuracy: number;
  playerRating?: number;
  opponentRating?: number;
  resultScore: 1 | 0.5 | 0; // 1 = win, 0.5 = draw, 0 = loss
}): number {
  const { accuracy, playerRating, opponentRating, resultScore } = params;
  const baseRating = playerRating ?? opponentRating ?? 1500;
  const oppBaseline = opponentRating ?? baseRating;
  const anchor = (baseRating + oppBaseline) / 2;

  // Expected accuracy scales smoothly from ~60% (600) to ~86% (2600)
  const expectedAcc = 55 + 32 / (1 + Math.exp(-(anchor - 1200) / 450));
  const deltaAcc = accuracy - expectedAcc;
  const resultBonus = (resultScore - 0.5) * 90;

  // Non-linear surge at very high accuracy (>= 92%)
  const highAccBonus = accuracy > 92 ? (accuracy - 92) * 35 : 0;
  const raw = anchor + deltaAcc * 26 + resultBonus + highAccBonus;

  const clamped = Math.min(3200, Math.max(150, raw));
  return Math.round(clamped / 50) * 50;
}

export function buildGameReview(params: {
  game: ImportedGame;
  depth: AnalysisDepth;
  positions: PositionEval[];
}): GameReviewResult {
  const { game, depth, positions } = params;
  const { initialFen, isStandardStart, movesVerbose: history } = extractPgnReplayData(game.pgn);

  const replay = new Chess(initialFen);
  const analyzedMoves: AnalyzedMove[] = [];
  let stillInBook = isStandardStart;
  let lastOpeningEco = game.eco;
  let lastOpeningName = game.openingName;

  for (let i = 0; i < history.length; i++) {
    const move = history[i];
    const ply = i + 1;
    const color = move.color;
    const fenBefore = replay.fen();
    const phase = detectPhase(replay, ply);
    const moveNumber = replay.moveNumber();

    replay.move(move);
    const fenAfter = replay.fen();

    const evalBefore = positions[i];
    const evalAfter = positions[i + 1];

    // Mover's perspective before and after
    const cpBeforeMover = color === 'w' ? evalBefore.evalWhiteCp : -evalBefore.evalWhiteCp;
    const cpAfterMover = color === 'w' ? evalAfter.evalWhiteCp : -evalAfter.evalWhiteCp;

    const winPctBefore = cpToWinPct(cpBeforeMover);
    const winPctAfter = cpToWinPct(cpAfterMover);
    const winDiff = Math.max(0, winPctBefore - winPctAfter);
    const moveAccuracy = Math.round(winDiffToAccuracy(winDiff) * 10) / 10;

    const bestLine = evalBefore.lines[0] ?? null;
    const secondLine = evalBefore.lines[1] ?? null;

    const bestMoveUci = evalBefore.bestMoveUci;
    const playedUci = `${move.from}${move.to}${move.promotion ?? ''}`;
    const isTopMove = bestMoveUci !== null && playedUci === bestMoveUci;

    let bestMoveSan: string | null = null;
    if (bestMoveUci) {
      try {
        const tmp = new Chess(fenBefore);
        const m = tmp.move(uciToMoveObj(bestMoveUci));
        bestMoveSan = m?.san ?? null;
      } catch {
        bestMoveSan = null;
      }
    }

    let pvGapPct: number | null = null;
    if (bestLine && secondLine) {
      pvGapPct = cpToWinPct(bestLine.scoreCp) - cpToWinPct(secondLine.scoreCp);
    }

    // Opening book check
    let moveEco: string | undefined;
    let moveOpeningName: string | undefined;
    if (stillInBook && ply <= 30) {
      const found = lookupOpening(fenAfter);
      if (found) {
        moveEco = found.eco;
        moveOpeningName = found.name;
        lastOpeningEco = found.eco;
        lastOpeningName = found.name;
      } else {
        stillInBook = false;
      }
    }

    const prevAnalyzed = analyzedMoves[analyzedMoves.length - 1];
    const prevMoveInfo = prevAnalyzed
      ? {
          to: prevAnalyzed.to,
          captured: prevAnalyzed.captured,
          // How much did opponent's previous move swing winPct in CURRENT mover's favor?
          winPctSwingForNextMover:
            color === 'w'
              ? evalBefore.winPctWhite - prevAnalyzed.winPctWhiteBefore
              : (100 - evalBefore.winPctWhite) - (100 - prevAnalyzed.winPctWhiteBefore),
        }
      : undefined;

    const isRecapture = Boolean(
      prevAnalyzed &&
        prevAnalyzed.to === move.to &&
        prevAnalyzed.captured &&
        move.captured
    );

    const chessBeforeMove = new Chess(fenBefore);
    const chessAfterMove = new Chess(fenAfter);

    const brilliant =
      !stillInBook &&
      isBrilliantSacrifice({
        chessBefore: chessBeforeMove,
        chessAfter: chessAfterMove,
        color,
        from: move.from,
        to: move.to,
        piece: move.piece,
        captured: move.captured,
        isTopOrNearBest: isTopMove || winDiff <= 1.5,
        winPctBefore,
        winPctAfter,
        prevMove: prevMoveInfo,
      });

    const mateAfterMover =
      evalAfter.mateWhite !== null
        ? color === 'w'
          ? evalAfter.mateWhite
          : -evalAfter.mateWhite
        : null;

    const classification = classifyMove({
      inBook: stillInBook,
      isTopMove,
      winPctBefore,
      winPctAfter,
      winDiff,
      pvGapPct,
      mateAfterMover,
      prevMove: prevMoveInfo,
      isRecapture,
      brilliant,
    });

    const bestPvUci = bestLine?.pv ?? [];
    const refutationPvUci = evalAfter.lines[0]?.pv ?? [];

    const coach = generateCoachExplanation({
      moveNumber,
      color,
      san: move.san,
      uci: playedUci,
      from: move.from,
      to: move.to,
      piece: move.piece,
      captured: move.captured,
      flags: move.flags,
      fenBefore,
      fenAfter,
      phase,
      classification: stillInBook ? 'book' : classification,
      bestMoveUci,
      bestMoveSan,
      bestPvUci,
      refutationPvUci,
      mateWhiteBefore: evalBefore.mateWhite,
      mateWhiteAfter: evalAfter.mateWhite,
      winPctBefore,
      winPctAfter,
      openingEco: moveEco,
      openingName: moveOpeningName,
    });

    analyzedMoves.push({
      ply,
      moveNumber,
      color,
      san: move.san,
      uci: playedUci,
      from: move.from,
      to: move.to,
      piece: move.piece,
      captured: move.captured,
      promotion: move.promotion,
      flags: move.flags,
      fenBefore,
      fenAfter,
      phase,
      classification: stillInBook ? 'book' : classification,
      moveAccuracy: stillInBook ? 100 : moveAccuracy,
      winPctBefore,
      winPctAfter,
      winDiff: stillInBook ? 0 : winDiff,
      evalWhiteBeforeCp: evalBefore.evalWhiteCp,
      evalWhiteAfterCp: evalAfter.evalWhiteCp,
      mateWhiteBefore: evalBefore.mateWhite,
      mateWhiteAfter: evalAfter.mateWhite,
      winPctWhiteBefore: evalBefore.winPctWhite,
      winPctWhiteAfter: evalAfter.winPctWhite,
      bestMoveUci,
      bestMoveSan,
      bestPvUci,
      refutationPvUci,
      openingEco: moveEco,
      openingName: moveOpeningName,
      coach,
    });
  }

  const winPctWhiteSeries = positions.map((p) => p.winPctWhite);

  const buildSideSummary = (color: Color): SideSummary => {
    const counts = emptyClassificationCounts();
    for (const m of analyzedMoves) {
      if (m.color === color) {
        counts[m.classification]++;
      }
    }

    const accuracy = computeSideAccuracy(analyzedMoves, winPctWhiteSeries, color);
    const phaseAccuracy: PhaseAccuracy = {
      opening: computePhaseAccuracy(analyzedMoves, color, 'opening'),
      middlegame: computePhaseAccuracy(analyzedMoves, color, 'middlegame'),
      endgame: computePhaseAccuracy(analyzedMoves, color, 'endgame'),
    };

    const resultScore: 1 | 0.5 | 0 =
      game.result === '1/2-1/2'
        ? 0.5
        : (game.result === '1-0' && color === 'w') || (game.result === '0-1' && color === 'b')
          ? 1
          : 0;

    const estimatedElo = computeEstimatedElo({
      accuracy,
      playerRating: color === 'w' ? game.white.rating : game.black.rating,
      opponentRating: color === 'w' ? game.black.rating : game.white.rating,
      resultScore,
    });

    return {
      accuracy,
      estimatedElo,
      counts,
      phaseAccuracy,
    };
  };

  return {
    gameId: game.id,
    depth,
    analyzedAt: Date.now(),
    game,
    openingEco: lastOpeningEco,
    openingName: lastOpeningName,
    moves: analyzedMoves,
    positions,
    white: buildSideSummary('w'),
    black: buildSideSummary('b'),
  };
}
