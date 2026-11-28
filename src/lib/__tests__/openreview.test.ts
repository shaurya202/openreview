import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  buildGameReview,
  classifyMove,
  computeEstimatedElo,
  cpToWinPct,
  isBrilliantSacrifice,
  mateToCp,
  winDiffToAccuracy,
} from '../analysis';
import { generateCoachExplanation } from '../coach';
import { ECO_ENTRY_COUNT, lookupOpening } from '../eco';
import { formatEvalShort } from '../formatEval';
import {
  extractLichessGameId,
  normalizeChessComUsername,
  normalizeLichessUsername,
  parseRawPgn,
  SAMPLE_GAMES,
} from '../importers';
import { extractPgnReplayData } from '../pgn';
import {
  detectPoolSize,
  evaluateTerminalPosition,
  parseUciInfoLine,
  planGamePass1,
  StockfishAnalyzer,
} from '../stockfishEngine';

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

  it('normalizes Chess.com and Lichess usernames from handles and profile URLs', () => {
    expect(normalizeChessComUsername('@Hikaru')).toBe('hikaru');
    expect(normalizeChessComUsername('https://www.chess.com/member/MagnusCarlsen?tab=stats')).toBe(
      'magnuscarlsen'
    );
    expect(normalizeLichessUsername('@DrNykterstein')).toBe('DrNykterstein');
    expect(normalizeLichessUsername('https://lichess.org/@/DrNykterstein/all')).toBe(
      'DrNykterstein'
    );
  });
});

describe('Brilliant Precision, Check Fallback, Custom FEN & Eval Formatting', () => {
  it("recognizes Legal's Mate 5. Nxe5!! off-square Queen sacrifice and names the Queen", () => {
    const before = new Chess();
    before.loadPgn('1. e4 e5 2. Nf3 Nc6 3. Bc4 d6 4. Nc3 Bg4');
    const after = new Chess(before.fen());
    const move = after.move('Nxe5');

    expect(
      isBrilliantSacrifice({
        chessBefore: before,
        chessAfter: after,
        color: 'w',
        from: move.from,
        to: move.to,
        piece: move.piece,
        captured: move.captured,
        isTopOrNearBest: true,
        winPctBefore: 56,
        winPctAfter: 82,
      })
    ).toBe(true);

    const coach = generateCoachExplanation({
      moveNumber: 5,
      color: 'w',
      san: move.san,
      uci: 'f3e5',
      from: move.from,
      to: move.to,
      piece: move.piece,
      captured: move.captured,
      flags: move.flags,
      fenBefore: before.fen(),
      fenAfter: after.fen(),
      phase: 'opening',
      classification: 'brilliant',
      bestMoveUci: 'f3e5',
      bestMoveSan: 'Nxe5',
      bestPvUci: ['f3e5', 'g4d1', 'c4f7', 'e8e7'],
      refutationPvUci: [],
      mateWhiteBefore: null,
      mateWhiteAfter: 3,
      winPctBefore: 56,
      winPctAfter: 82,
    });
    expect(coach.summary).toContain('Queen on d1');
  });

  it('never marks escaping check with a pre-existing hanging piece as Brilliant (!!)', () => {
    // White King on g1 is in check from Black Queen on b6, and White Knight on c3 is already attacked by Bb4
    const beforeFen = '4k3/8/1q6/8/1b6/2N5/8/6K1 w - - 0 30';
    const before = new Chess(beforeFen);
    expect(before.inCheck()).toBe(true);
    const after = new Chess(beforeFen);
    const move = after.move('Kh1');

    expect(
      isBrilliantSacrifice({
        chessBefore: before,
        chessAfter: after,
        color: 'w',
        from: move.from,
        to: move.to,
        piece: move.piece,
        captured: move.captured,
        isTopOrNearBest: true,
        winPctBefore: 55,
        winPctAfter: 55,
      })
    ).toBe(false);
  });

  it('does not tag Great move finding mate with missed_mate motif', () => {
    const fenBefore = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30';
    const chess = new Chess(fenBefore);
    const m = chess.move('Re8#');
    const coach = generateCoachExplanation({
      moveNumber: 30,
      color: 'w',
      san: m.san,
      uci: 'e1e8',
      from: m.from,
      to: m.to,
      piece: m.piece,
      flags: m.flags,
      fenBefore,
      fenAfter: chess.fen(),
      phase: 'endgame',
      classification: 'great',
      bestMoveUci: 'e1e8',
      bestMoveSan: 'Re8#',
      bestPvUci: ['e1e8'],
      refutationPvUci: [],
      mateWhiteBefore: 1,
      mateWhiteAfter: 1,
      winPctBefore: 100,
      winPctAfter: 100,
    });
    expect(coach.motifs).toContain('only_move');
    expect(coach.motifs).not.toContain('missed_mate');
  });

  it('supports custom [FEN] PGNs across replay, importer, and buildGameReview', () => {
    const customPgn = `[Event "Custom Endgame"]
[SetUp "1"]
[FEN "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30"]
[Result "1-0"]

30. Re8# 1-0`;

    const replay = extractPgnReplayData(customPgn);
    expect(replay.isStandardStart).toBe(false);
    expect(replay.fens.length).toBe(2);

    const game = parseRawPgn(customPgn);
    expect(game.result).toBe('1-0');
    expect(game.openingName).toBeUndefined();

    const review = buildGameReview({
      game,
      depth: 14,
      positions: [
        {
          fen: replay.fens[0],
          depth: 14,
          lines: [{ multipv: 1, depth: 14, scoreCp: 9999, mate: 1, pv: ['e1e8'] }],
          bestMoveUci: 'e1e8',
          evalWhiteCp: 9999,
          mateWhite: 1,
          winPctMover: 100,
          winPctWhite: 100,
        },
        {
          fen: replay.fens[1],
          depth: 14,
          lines: [],
          bestMoveUci: null,
          evalWhiteCp: 10000,
          mateWhite: null,
          winPctMover: 0,
          winPctWhite: 100,
        },
      ],
    });
    expect(review.moves[0].san).toBe('Re8#');
    expect(review.moves[0].classification).not.toBe('book');
  });

  it('formats evaluation strings cleanly', () => {
    expect(formatEvalShort(0, null)).toBe('0.0');
    expect(formatEvalShort(150, null)).toBe('+1.5');
    expect(formatEvalShort(-230, null)).toBe('-2.3');
    expect(formatEvalShort(9997, 3)).toBe('M3');
    expect(formatEvalShort(10000, null, true, 'b')).toBe('1-0');
  });
});

describe('Parallel Stockfish Pool & Smart Planning', () => {
  it('scales worker pool size sensibly with CPU cores and memory', () => {
    expect(detectPoolSize(1, 8)).toBe(1);
    expect(detectPoolSize(2, 8)).toBe(2);
    expect(detectPoolSize(4, 8)).toBe(3);
    expect(detectPoolSize(8, 16)).toBe(6);
    expect(detectPoolSize(8, 4)).toBe(3);
  });

  it('fast-tracks book positions while preserving full depth for first non-book evalBefore and terminal shortcuts', () => {
    const pgn = `[White "A"]
[Black "B"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 h6 4. Bxf7+ Kxf7 1-0`;
    const plan = planGamePass1(pgn, 16);
    // 1. e4 (0), 1...e5 (1), 2. Nf3 (2), 2...Nc6 (3), 3. Bc4 (4) are in eco.json -> bookEndIdx >= 5
    expect(plan.bookEndIdx).toBeGreaterThanOrEqual(5);
    expect(plan.pass1Depths[0]).toBe(10);
    expect(plan.pass1Depths[plan.bookEndIdx - 1]).toBe(10);
    // Position at bookEndIdx is evalBefore of the first non-book move -> full depth 16
    expect(plan.pass1Depths[plan.bookEndIdx]).toBe(16);

    // Scholar's mate ending is detected as terminal without engine work
    const matePgn = `[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;
    const matePlan = planGamePass1(matePgn, 16);
    expect(matePlan.terminalEvals[matePlan.fens.length - 1]?.evalWhiteCp).toBe(10000);
    expect(evaluateTerminalPosition(matePlan.fens[0], 16)).toBeNull();
  });

  it('runs parallel workers, deduplicates repeated FENs, and triggers selective MultiPV 2 cleanly', async () => {
    const origWorker = globalThis.Worker;
    const origNav = globalThis.navigator;

    const searches: Array<{ fen: string; depth: number; multipv: number; workerId: number }> = [];
    let workerSeq = 0;

    class MockWorker {
      id = ++workerSeq;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: ((err: { message?: string }) => void) | null = null;
      multipv = 2;
      currentFen = '';

      postMessage(cmd: string) {
        if (cmd === 'uci') {
          queueMicrotask(() => this.onmessage?.({ data: 'uciok' }));
        } else if (cmd.startsWith('setoption name MultiPV value ')) {
          this.multipv = Number(cmd.split(' ').pop());
        } else if (cmd === 'isready') {
          queueMicrotask(() => this.onmessage?.({ data: 'readyok' }));
        } else if (cmd.startsWith('position fen ')) {
          this.currentFen = cmd.slice('position fen '.length);
        } else if (cmd.startsWith('go depth ')) {
          const depth = Number(cmd.slice('go depth '.length));
          const fen = this.currentFen;
          const multipv = this.multipv;
          searches.push({ fen, depth, multipv, workerId: this.id });

          setTimeout(() => {
            const c = new Chess(fen);
            const moves = c.moves({ verbose: true });
            const best = moves[0] ? `${moves[0].from}${moves[0].to}${moves[0].promotion ?? ''}` : 'a2a3';
            const second = moves[1] ? `${moves[1].from}${moves[1].to}${moves[1].promotion ?? ''}` : best;

            // Make ply after 4. Rg1 return a worse score to simulate a mistake triggering MultiPV 2 on move 4
            const cp1 = fen.includes('6R1') || fen.includes('5R2') ? -300 : 35;
            this.onmessage?.({
              data: `info depth ${depth} multipv 1 score cp ${cp1} nodes 500 pv ${best}`,
            });
            if (multipv === 2) {
              this.onmessage?.({
                data: `info depth ${depth} multipv 2 score cp ${cp1 - 200} nodes 500 pv ${second}`,
              });
            }
            this.onmessage?.({ data: `bestmove ${best}` });
          }, 5);
        }
      }

      terminate() {
        // no-op
      }
    }

    Object.defineProperty(globalThis, 'Worker', { value: MockWorker, configurable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: { hardwareConcurrency: 6 },
      configurable: true,
    });

    try {
      // Custom FEN endgame with a repetition so identical FENs appear twice
      const pgn = `[SetUp "1"]
[FEN "4k3/8/8/8/8/8/R7/4K3 w - - 0 1"]
[Result "1/2-1/2"]

1. Rf2 Ke7 2. Ra2 Ke8 3. Rf2 1/2-1/2`;

      const analyzer = new StockfishAnalyzer();
      const updates: number[] = [];
      const evals = await analyzer.analyzeGame({
        pgn,
        depth: 16,
        onProgress: ({ done, total, index, workersUsed }) => {
          expect(workersUsed).toBeGreaterThan(1);
          expect(done).toBeLessThanOrEqual(total);
          updates.push(done);
          void index;
        },
      });

      expect(evals).toHaveLength(6);
      expect(updates[updates.length - 1]).toBe(6);

      // Verify progress never goes backwards
      for (let i = 1; i < updates.length; i++) {
        expect(updates[i]).toBeGreaterThanOrEqual(updates[i - 1]);
      }

      // Unique FENs in the 6-position repetition game < 6, so Pass 1 deduplicates FENs
      const pass1Count = searches.filter((s) => s.multipv === 1).length;
      expect(pass1Count).toBeLessThan(6);
      // Multiple workers picked up tasks concurrently
      expect(new Set(searches.map((s) => s.workerId)).size).toBeGreaterThan(1);
      // Verify at least one candidate triggered MultiPV 2 (e.g., top move on move 1 with winPct < 92)
      const pass2Count = searches.filter((s) => s.multipv === 2).length;
      expect(pass2Count).toBeGreaterThan(0);
      expect(pass2Count).toBeLessThan(6);

      analyzer.dispose();
    } finally {
      Object.defineProperty(globalThis, 'Worker', { value: origWorker, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true });
    }
  });
});


