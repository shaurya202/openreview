import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  classifyMove,
  computeEstimatedElo,
  cpToWinPct,
  isBrilliantSacrifice,
  mateToCp,
  winDiffToAccuracy,
} from '../analysis';
import { generateCoachExplanation } from '../coach';
import { ECO_ENTRY_COUNT, lookupOpening } from '../eco';
import { extractLichessGameId, parseRawPgn, SAMPLE_GAMES } from '../importers';
import { parseUciInfoLine } from '../stockfishEngine';

describe('ECO Opening Book', () => {
  it('bundles 3,000+ opening lines including Evans Gambit', () => {
    expect(ECO_ENTRY_COUNT).toBeGreaterThan(3000);
    const chess = new Chess();
    chess.loadPgn('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4');
    const found = lookupOpening(chess.fen());
    expect(found).toEqual({ eco: 'C51', name: 'Italian Game: Evans Gambit' });
  });
});

describe('Win Probability & Accuracy Math', () => {
  it('maps centipawns to Lichess winPct curve accurately', () => {
    expect(cpToWinPct(0)).toBeCloseTo(50, 4);
    expect(cpToWinPct(1000)).toBeGreaterThan(95);
    expect(cpToWinPct(-1000)).toBeLessThan(5);
    expect(cpToWinPct(mateToCp(3))).toBeCloseTo(100, 3);
    expect(cpToWinPct(mateToCp(-3))).toBeCloseTo(0, 3);
  });

  it('computes per-move accuracy bounded within [0, 100]', () => {
    expect(winDiffToAccuracy(0)).toBeCloseTo(100, 2);
    expect(winDiffToAccuracy(10)).toBeGreaterThan(60);
    expect(winDiffToAccuracy(10)).toBeLessThan(70);
    expect(winDiffToAccuracy(100)).toBe(0);
  });

  it('classifies all move tiers cleanly', () => {
    expect(
      classifyMove({
        inBook: true,
        isTopMove: true,
        winPctBefore: 52,
        winPctAfter: 52,
        winDiff: 0,
        pvGapPct: 1,
        mateAfterMover: null,
        isRecapture: false,
        brilliant: false,
      })
    ).toBe('book');

    expect(
      classifyMove({
        inBook: false,
        isTopMove: true,
        winPctBefore: 60,
        winPctAfter: 60,
        winDiff: 0,
        pvGapPct: 22,
        mateAfterMover: null,
        isRecapture: false,
        brilliant: false,
      })
    ).toBe('great');

    expect(
      classifyMove({
        inBook: false,
        isTopMove: false,
        winPctBefore: 82,
        winPctAfter: 58,
        winDiff: 24,
        pvGapPct: 5,
        mateAfterMover: null,
        prevMove: { to: 'd5', winPctSwingForNextMover: 28 },
        isRecapture: false,
        brilliant: false,
      })
    ).toBe('miss');

    expect(
      classifyMove({
        inBook: false,
        isTopMove: false,
        winPctBefore: 55,
        winPctAfter: 25,
        winDiff: 30,
        pvGapPct: 5,
        mateAfterMover: null,
        isRecapture: false,
        brilliant: false,
      })
    ).toBe('blunder');
  });

  it('detects genuine piece sacrifice for Brilliant (!!) and ignores equal trades', () => {
    // Classic Greek Gift Bishop sacrifice: Bxh7+
    const beforeGift = new Chess('r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 8');
    // Simulate O-O already played and Black castled, e.g. bishop takes h7
    const giftBefore = new Chess('r1bq1rk1/ppp2ppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 9');
    const giftAfter = new Chess(giftBefore.fen());
    const move = giftAfter.move('Bxh7+');
    expect(
      isBrilliantSacrifice({
        chessBefore: giftBefore,
        chessAfter: giftAfter,
        color: 'w',
        from: move.from,
        to: move.to,
        piece: move.piece,
        captured: move.captured,
        isTopOrNearBest: true,
        winPctBefore: 68,
        winPctAfter: 74,
      })
    ).toBe(true);

    // Equal trade: Qxd8+ with Kxd8 recapture should NOT be Brilliant
    const tradeBefore = new Chess('3q1rk1/ppp2ppp/8/8/8/8/PPP2PPP/3Q1RK1 w - - 0 1');
    const tradeAfter = new Chess(tradeBefore.fen());
    const tMove = tradeAfter.move('Qxd8');
    expect(
      isBrilliantSacrifice({
        chessBefore: tradeBefore,
        chessAfter: tradeAfter,
        color: 'w',
        from: tMove.from,
        to: tMove.to,
        piece: tMove.piece,
        captured: tMove.captured,
        isTopOrNearBest: true,
        winPctBefore: 55,
        winPctAfter: 55,
      })
    ).toBe(false);
    void beforeGift;
  });

  it('estimates realistic Game Elo from accuracy and player ratings', () => {
    const highElo = computeEstimatedElo({
      accuracy: 95,
      playerRating: 1600,
      opponentRating: 1600,
      resultScore: 1,
    });
    const lowElo = computeEstimatedElo({
      accuracy: 52,
      playerRating: 1600,
      opponentRating: 1600,
      resultScore: 0,
    });
    expect(highElo).toBeGreaterThan(2100);
    expect(lowElo).toBeLessThan(1200);
  });
});

describe('Deterministic Tactical Coach', () => {
  it('detects Back-Rank Mate allowed by a blunder', () => {
    // White has pawn on a2,b2,c2? Let's craft g2,h2,f2 pawns, Kg1, and White moves Rd1->c1 allowing ...Rd1#
    const fenBefore = '3r2k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30';
    const chess = new Chess(fenBefore);
    const m = chess.move('Ra4');
    const coach = generateCoachExplanation({
      moveNumber: 30,
      color: 'w',
      san: m.san,
      uci: 'a1a4',
      from: m.from,
      to: m.to,
      piece: m.piece,
      flags: m.flags,
      fenBefore,
      fenAfter: chess.fen(),
      phase: 'endgame',
      classification: 'blunder',
      bestMoveUci: 'h2h3',
      bestMoveSan: 'h3',
      bestPvUci: ['h2h3'],
      refutationPvUci: ['d8d1'],
      mateWhiteBefore: null,
      mateWhiteAfter: -1,
      winPctBefore: 50,
      winPctAfter: 0,
    });
    expect(coach.motifs).toContain('back_rank_mate');
    expect(coach.headline).toContain('Back-Rank Mate');
  });

  it('detects Knight Fork in best continuation when missed', () => {
    // White has a Knight on d5 ready to play Nc7+ forking King on e8 and Rook on a8
    const fenBefore = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 20';
    const chess = new Chess(fenBefore);
    const m = chess.move('Ke2');
    const coach = generateCoachExplanation({
      moveNumber: 20,
      color: 'w',
      san: m.san,
      uci: 'e1e2',
      from: m.from,
      to: m.to,
      piece: m.piece,
      flags: m.flags,
      fenBefore,
      fenAfter: chess.fen(),
      phase: 'endgame',
      classification: 'miss',
      bestMoveUci: 'd5c7',
      bestMoveSan: 'Nc7+',
      bestPvUci: ['d5c7', 'e8d8', 'c7a8'],
      refutationPvUci: ['a8c8'],
      mateWhiteBefore: null,
      mateWhiteAfter: null,
      winPctBefore: 92,
      winPctAfter: 55,
    });
    expect(coach.motifs).toContain('fork');
    expect(coach.summary).toContain('Nc7+');
  });

  it('detects Discovered Check when moving a blocking piece', () => {
    // White Rook on e1, White Knight on e4, Black King on e8
    const fenBefore = '4k3/8/8/8/4N3/8/8/4R2K w - - 0 25';
    const chess = new Chess(fenBefore);
    const m = chess.move('Nf6+');
    const coach = generateCoachExplanation({
      moveNumber: 25,
      color: 'w',
      san: m.san,
      uci: 'e4f6',
      from: m.from,
      to: m.to,
      piece: m.piece,
      flags: m.flags,
      fenBefore,
      fenAfter: chess.fen(),
      phase: 'endgame',
      classification: 'best',
      bestMoveUci: 'e4f6',
      bestMoveSan: 'Nf6+',
      bestPvUci: ['e4f6'],
      refutationPvUci: [],
      mateWhiteBefore: null,
      mateWhiteAfter: null,
      winPctBefore: 85,
      winPctAfter: 88,
    });
    expect(coach.motifs).toContain('discovered_check');
  });
});

describe('Importers & UCI Parser', () => {
  it('parses UCI info lines with cp, mate, and multipv', () => {
    const line =
      'info depth 16 seldepth 22 multipv 2 score cp -145 nodes 12345 pv e7e5 g1f3 b8c6';
    const parsed = parseUciInfoLine(line);
    expect(parsed).toEqual({
      depth: 16,
      multipv: 2,
      scoreCp: -145,
      mate: null,
      pv: ['e7e5', 'g1f3', 'b8c6'],
      isBound: false,
    });

    const mateLine = 'info depth 18 multipv 1 score mate 3 nodes 999 pv d1h5 g7g6 h5e5';
    const parsedMate = parseUciInfoLine(mateLine);
    expect(parsedMate?.mate).toBe(3);
    expect(parsedMate?.scoreCp).toBe(9997);
  });

  it('rejects unfinished games for fair-play compliance', () => {
    const ongoingPgn = `[Event "Live Game"]
[White "Alice"]
[Black "Bob"]
[Result "*"]

1. e4 e5 2. Nf3 *`;
    expect(() => parseRawPgn(ongoingPgn)).toThrow(/Only finished games/);
  });

  it('loads all built-in sample games and extracts Lichess IDs', () => {
    expect(SAMPLE_GAMES.length).toBe(3);
    expect(extractLichessGameId('https://lichess.org/AbCdEfGh/black#12')).toBe('AbCdEfGh');
    expect(extractLichessGameId('https://lichess.org/game/export/XyZ12345')).toBe('XyZ12345');
  });
});
