import { Chess } from 'chess.js';
import type { AnalysisDepth, EngineLine, PositionEval } from '../types/chess';
import { cpToWinPct, mateToCp } from './analysis';
import { lookupOpening } from './eco';
import { extractPgnReplayData } from './pgn';

export interface EngineCapabilities {
  variant: 'lite-single' | 'lite-mt';
  threads: number;
  poolSize: number;
  crossOriginIsolated: boolean;
}

export function detectPoolSize(
  hardwareConcurrency?: number,
  deviceMemory?: number
): number {
  const hw =
    hardwareConcurrency ??
    (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4);
  const mem =
    deviceMemory ??
    (typeof navigator !== 'undefined'
      ? (navigator as { deviceMemory?: number }).deviceMemory
      : undefined);

  if (hw <= 1) return 1;
  if (hw === 2) return 2;

  const maxCap = mem !== undefined && mem <= 4 ? 3 : 6;
  return Math.min(maxCap, Math.max(2, hw - 1));
}

export function detectEngineCapabilities(): EngineCapabilities {
  const isolated =
    typeof globalThis !== 'undefined' &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const poolSize = detectPoolSize();
  if (isolated) {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    return {
      variant: 'lite-mt',
      threads: Math.min(4, Math.max(2, hw)),
      poolSize,
      crossOriginIsolated: true,
    };
  }
  return {
    variant: 'lite-single',
    threads: 1,
    poolSize,
    crossOriginIsolated: false,
  };
}

interface ParsedInfoLine {
  depth: number;
  multipv: 1 | 2;
  scoreCp: number;
  mate: number | null;
  pv: string[];
  isBound: boolean;
}

export function parseUciInfoLine(line: string): ParsedInfoLine | null {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;

  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  if (!depthMatch) return null;
  const depth = Number(depthMatch[1]);

  const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
  const multipvRaw = multipvMatch ? Number(multipvMatch[1]) : 1;
  if (multipvRaw !== 1 && multipvRaw !== 2) return null;

  const isBound = line.includes('upperbound') || line.includes('lowerbound');

  let scoreCp = 0;
  let mate: number | null = null;
  const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
  const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);

  if (mateMatch) {
    mate = Number(mateMatch[1]);
    scoreCp = mateToCp(mate);
  } else if (cpMatch) {
    scoreCp = Number(cpMatch[1]);
  } else {
    return null;
  }

  const pvIdx = line.indexOf(' pv ');
  if (pvIdx === -1) return null;
  const pv = line
    .slice(pvIdx + 4)
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (pv.length === 0) return null;

  return {
    depth,
    multipv: multipvRaw,
    scoreCp,
    mate,
    pv,
    isBound,
  };
}

export function evaluateTerminalPosition(fen: string, depth: number): PositionEval | null {
  const chess = new Chess(fen);
  const turn = chess.turn();

  if (chess.isCheckmate()) {
    const evalWhiteCp = turn === 'w' ? -10000 : 10000;
    return {
      fen,
      depth,
      lines: [],
      bestMoveUci: null,
      evalWhiteCp,
      mateWhite: null,
      winPctMover: 0,
      winPctWhite: turn === 'w' ? 0 : 100,
    };
  }

  if (chess.isDraw()) {
    return {
      fen,
      depth,
      lines: [],
      bestMoveUci: null,
      evalWhiteCp: 0,
      mateWhite: null,
      winPctMover: 50,
      winPctWhite: 50,
    };
  }

  return null;
}

export interface PlannedGamePass1 {
  fens: string[];
  bookEndIdx: number;
  pass1Depths: number[];
  legalMoveCounts: number[];
  playedUcis: string[];
  isRecaptures: boolean[];
  turns: ('w' | 'b')[];
  terminalEvals: (PositionEval | null)[];
}

export function planGamePass1(pgn: string, targetDepth: AnalysisDepth): PlannedGamePass1 {
  const { isStandardStart, movesVerbose, fens } = extractPgnReplayData(pgn);
  const bookDepth = Math.min(targetDepth, 10);

  // Mirror buildGameReview's opening book tracking so book positions fast-track
  // while keeping fens[bookEndIdx] (evalBefore for the first non-book move) at full targetDepth.
  let stillInBook = isStandardStart;
  let bookEndIdx = 0;

  for (let i = 0; i < movesVerbose.length; i++) {
    const ply = i + 1;
    if (stillInBook && ply <= 30 && lookupOpening(fens[i + 1])) {
      bookEndIdx = i + 1;
    } else {
      stillInBook = false;
      break;
    }
  }

  const pass1Depths: number[] = [];
  const legalMoveCounts: number[] = [];
  const turns: ('w' | 'b')[] = [];
  const terminalEvals: (PositionEval | null)[] = [];
  const playedUcis: string[] = [];
  const isRecaptures: boolean[] = [];

  for (let i = 0; i < fens.length; i++) {
    const fen = fens[i];
    const d = i < bookEndIdx ? bookDepth : targetDepth;
    pass1Depths.push(d);

    const chess = new Chess(fen);
    turns.push(chess.turn());
    legalMoveCounts.push(chess.moves().length);
    terminalEvals.push(evaluateTerminalPosition(fen, d));
  }

  for (let i = 0; i < movesVerbose.length; i++) {
    const m = movesVerbose[i];
    const prev = i > 0 ? movesVerbose[i - 1] : null;
    playedUcis.push(`${m.from}${m.to}${m.promotion ?? ''}`);
    isRecaptures.push(Boolean(prev && prev.to === m.to && prev.captured && m.captured));
  }

  return {
    fens,
    bookEndIdx,
    pass1Depths,
    legalMoveCounts,
    playedUcis,
    isRecaptures,
    turns,
    terminalEvals,
  };
}

class StockfishWorkerSlot {
  private worker: Worker | null = null;
  private ready = false;
  private searching = false;
  private initPromise: Promise<void> | null = null;
  private lineListeners = new Set<(line: string) => void>();
  private activeRejects = new Set<(err: Error) => void>();
  private configuredMultiPv: 1 | 2 = 2;
  private aborted = false;
  private runId = 0;
  private hashMb: number;

  constructor(hashMb = 16) {
    this.hashMb = hashMb;
  }

  private getWorkerUrl(): string {
    const base =
      (typeof import.meta !== 'undefined' &&
        (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
      '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}stockfish/stockfish-19-lite-single.js`;
  }

  private send(cmd: string) {
    if (!this.worker) throw new Error('Stockfish worker not initialized');
    this.worker.postMessage(cmd);
  }

  private rejectActiveWaiters(err: Error) {
    for (const rej of Array.from(this.activeRejects)) {
      rej(err);
    }
    this.activeRejects.clear();
    this.lineListeners.clear();
  }

  resetWorker(reason = 'Analysis aborted') {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    this.ready = false;
    this.searching = false;
    this.initPromise = null;
    this.configuredMultiPv = 2;
    this.rejectActiveWaiters(new Error(reason));
  }

  private waitFor(
    predicate: (line: string) => boolean,
    timeoutMs: number,
    expectedRunId: number
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.aborted || expectedRunId !== this.runId) {
        reject(new Error('Analysis aborted'));
        return;
      }

      const cleanup = () => {
        clearTimeout(timer);
        this.lineListeners.delete(onLine);
        this.activeRejects.delete(onAbort);
      };

      const onAbort = (err: Error) => {
        cleanup();
        reject(err);
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Stockfish engine timed out'));
      }, timeoutMs);

      const onLine = (line: string) => {
        if (this.aborted || expectedRunId !== this.runId) {
          cleanup();
          reject(new Error('Analysis aborted'));
          return;
        }
        if (predicate(line)) {
          cleanup();
          resolve(line);
        }
      };

      this.activeRejects.add(onAbort);
      this.lineListeners.add(onLine);
    });
  }

  private async initWorker(expectedRunId: number): Promise<void> {
    const workerUrl = this.getWorkerUrl();
    const worker = new Worker(workerUrl);
    this.worker = worker;

    worker.onmessage = (ev: MessageEvent<unknown>) => {
      const text = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
      for (const listener of Array.from(this.lineListeners)) {
        listener(text);
      }
    };

    worker.onerror = (err) => {
      const message = err?.message || 'Stockfish worker failed to load';
      console.error('Stockfish Worker error:', err);
      if (this.worker === worker) {
        this.resetWorker(message);
      }
    };

    const uciPromise = this.waitFor((l) => l === 'uciok', 20000, expectedRunId);
    this.send('uci');
    await uciPromise;

    if (this.aborted || expectedRunId !== this.runId) {
      throw new Error('Analysis aborted');
    }

    this.configuredMultiPv = 2;
    this.send('setoption name MultiPV value 2');
    this.send(`setoption name Hash value ${this.hashMb}`);

    const readyPromise = this.waitFor((l) => l === 'readyok', 20000, expectedRunId);
    this.send('isready');
    await readyPromise;

    if (this.aborted || expectedRunId !== this.runId) {
      throw new Error('Analysis aborted');
    }

    this.ready = true;
  }

  async init(expectedRunId: number): Promise<void> {
    this.aborted = false;
    this.runId = expectedRunId;
    if (this.ready && this.worker) return;
    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    const task = (async () => {
      try {
        await this.initWorker(expectedRunId);
      } finally {
        this.initPromise = null;
      }
    })();

    this.initPromise = task;
    await task;
  }

  async prepareNewGame(expectedRunId: number): Promise<void> {
    await this.init(expectedRunId);
    if (this.aborted || expectedRunId !== this.runId) {
      throw new Error('Analysis aborted');
    }
    this.send('ucinewgame');
    const readyPromise = this.waitFor((l) => l === 'readyok', 10000, expectedRunId);
    this.send('isready');
    await readyPromise;
  }

  async evaluate(
    fen: string,
    depth: number,
    multipv: 1 | 2,
    expectedRunId: number
  ): Promise<PositionEval> {
    const terminal = evaluateTerminalPosition(fen, depth);
    if (terminal) return terminal;

    await this.init(expectedRunId);
    if (this.aborted || expectedRunId !== this.runId) {
      throw new Error('Analysis aborted');
    }

    if (this.configuredMultiPv !== multipv) {
      this.send(`setoption name MultiPV value ${multipv}`);
      const readyPromise = this.waitFor((l) => l === 'readyok', 10000, expectedRunId);
      this.send('isready');
      await readyPromise;
      this.configuredMultiPv = multipv;
    }

    if (this.aborted || expectedRunId !== this.runId) {
      throw new Error('Analysis aborted');
    }

    const turn = new Chess(fen).turn();
    const bestByMultipv = new Map<1 | 2, ParsedInfoLine>();
    let bestMoveFromEngine: string | null = null;
    this.searching = true;

    try {
      const donePromise = new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          this.lineListeners.delete(onLine);
          this.activeRejects.delete(onAbort);
        };

        const onAbort = (err: Error) => {
          cleanup();
          reject(err);
        };

        const timer = setTimeout(() => {
          cleanup();
          if (this.worker) {
            try {
              this.send('stop');
            } catch {
              // ignore
            }
          }
          resolve();
        }, 45000);

        const onLine = (line: string) => {
          if (this.aborted || expectedRunId !== this.runId) {
            cleanup();
            reject(new Error('Analysis aborted'));
            return;
          }
          const parsed = parseUciInfoLine(line);
          if (parsed) {
            if (parsed.multipv <= multipv) {
              const prev = bestByMultipv.get(parsed.multipv);
              if (
                !prev ||
                parsed.depth > prev.depth ||
                (parsed.depth === prev.depth && prev.isBound && !parsed.isBound)
              ) {
                bestByMultipv.set(parsed.multipv, parsed);
              }
            }
            return;
          }
          if (line.startsWith('bestmove ')) {
            const parts = line.split(/\s+/);
            bestMoveFromEngine = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
            cleanup();
            resolve();
          }
        };

        this.activeRejects.add(onAbort);
        this.lineListeners.add(onLine);
      });

      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth}`);
      await donePromise;
    } finally {
      this.searching = false;
    }

    if (this.aborted || expectedRunId !== this.runId) {
      throw new Error('Analysis aborted');
    }

    const lines: EngineLine[] = [];
    const l1 = bestByMultipv.get(1);
    const l2 = multipv === 2 ? bestByMultipv.get(2) : undefined;

    if (l1) {
      lines.push({
        multipv: 1,
        depth: l1.depth,
        scoreCp: l1.scoreCp,
        mate: l1.mate,
        pv: l1.pv,
      });
    }
    if (l2) {
      lines.push({
        multipv: 2,
        depth: l2.depth,
        scoreCp: l2.scoreCp,
        mate: l2.mate,
        pv: l2.pv,
      });
    }

    const topScoreCp = l1 ? l1.scoreCp : 0;
    const topMate = l1 ? l1.mate : null;

    const evalWhiteCp = turn === 'w' ? topScoreCp : -topScoreCp;
    const mateWhite = topMate !== null ? (turn === 'w' ? topMate : -topMate) : null;
    const winPctMover = cpToWinPct(topScoreCp);
    const winPctWhite = cpToWinPct(evalWhiteCp);

    return {
      fen,
      depth: l1?.depth ?? depth,
      lines,
      bestMoveUci: l1?.pv[0] ?? bestMoveFromEngine,
      evalWhiteCp,
      mateWhite,
      winPctMover,
      winPctWhite,
    };
  }

  abort(reason = 'Analysis aborted') {
    this.aborted = true;
    this.runId++;
    if (this.searching || this.initPromise || (this.worker && !this.ready)) {
      this.resetWorker(reason);
    } else if (this.worker) {
      try {
        this.worker.postMessage('stop');
      } catch {
        // ignore
      }
      this.rejectActiveWaiters(new Error(reason));
    }
  }

  dispose() {
    this.aborted = true;
    this.runId++;
    this.resetWorker('Analysis disposed');
  }
}

export interface AnalysisProgressUpdate {
  done: number;
  total: number;
  index: number;
  latestEval: PositionEval;
  workersUsed: number;
}

function fenDedupKey(fen: string): string {
  const parts = fen.split(' ');
  const halfmove = Number(parts[4] ?? 0);
  if (halfmove >= 80) return fen;
  return parts.slice(0, 4).join(' ');
}

interface PoolTask {
  type: 'pass1' | 'pass2';
  key: string;
  fen: string;
  depth: number;
  multipv: 1 | 2;
  indices: number[];
}

export class StockfishAnalyzer {
  private pool: StockfishWorkerSlot[] = [];
  private capabilities: EngineCapabilities;
  private currentRunId = 0;
  private aborted = false;

  constructor() {
    this.capabilities = detectEngineCapabilities();
  }

  getCapabilities(): EngineCapabilities {
    return this.capabilities;
  }

  getPoolSize(): number {
    return this.capabilities.poolSize;
  }

  private getOrCreateSlot(index: number, hashMb: number): StockfishWorkerSlot {
    while (this.pool.length <= index) {
      this.pool.push(new StockfishWorkerSlot(hashMb));
    }
    return this.pool[index];
  }

  abort(reason = 'Analysis aborted') {
    this.aborted = true;
    this.currentRunId++;
    for (const slot of this.pool) {
      slot.abort(reason);
    }
  }

  dispose() {
    this.aborted = true;
    this.currentRunId++;
    for (const slot of this.pool) {
      slot.dispose();
    }
    this.pool = [];
  }

  async evaluatePosition(
    fen: string,
    depth: AnalysisDepth,
    runId = this.currentRunId,
    multipv: 1 | 2 = 2
  ): Promise<PositionEval> {
    const terminal = evaluateTerminalPosition(fen, depth);
    if (terminal) return terminal;
    const slot = this.getOrCreateSlot(0, 16);
    return slot.evaluate(fen, depth, multipv, runId);
  }

  async analyzeGame(params: {
    pgn: string;
    depth: AnalysisDepth;
    onProgress: (update: AnalysisProgressUpdate) => void;
  }): Promise<PositionEval[]> {
    this.abort('Restarting analysis');
    this.aborted = false;
    const runId = ++this.currentRunId;

    const plan = planGamePass1(params.pgn, params.depth);
    const totalPositions = plan.fens.length;
    if (totalPositions === 0) return [];

    const pass1Results: (PositionEval | null)[] = new Array(totalPositions).fill(null);
    const finalResults: (PositionEval | null)[] = new Array(totalPositions).fill(null);
    const finalized: boolean[] = new Array(totalPositions).fill(false);
    let finalizedCount = 0;

    // Group non-terminal FENs for Pass 1 (deduplicated across repetitions/transpositions)
    const pass1ByKey = new Map<string, { fen: string; depth: number; indices: number[] }>();
    for (let i = 0; i < totalPositions; i++) {
      const term = plan.terminalEvals[i];
      if (term) {
        pass1Results[i] = term;
        continue;
      }
      const fen = plan.fens[i];
      const key = fenDedupKey(fen);
      const existing = pass1ByKey.get(key);
      if (existing) {
        existing.depth = Math.max(existing.depth, plan.pass1Depths[i]);
        existing.indices.push(i);
      } else {
        pass1ByKey.set(key, {
          fen,
          depth: plan.pass1Depths[i],
          indices: [i],
        });
      }
    }

    const pass1Tasks: PoolTask[] = Array.from(pass1ByKey.entries()).map(([key, info]) => ({
      type: 'pass1',
      key,
      fen: info.fen,
      depth: info.depth,
      multipv: 1,
      indices: info.indices,
    }));

    const workersUsed = Math.max(
      1,
      Math.min(this.capabilities.poolSize, pass1Tasks.length || 1)
    );
    const hashPerWorker = workersUsed >= 4 ? 16 : 24;

    const queue: PoolTask[] = [...pass1Tasks];
    const pass2Cache = new Map<string, PositionEval>();
    const pass2Pending = new Map<string, PoolTask>();
    const pass2ScheduledIdx = new Set<number>();

    const finalizeIndex = (idx: number, evalRes: PositionEval) => {
      if (finalized[idx]) return;
      finalized[idx] = true;
      const scopedEval =
        evalRes.fen === plan.fens[idx] ? evalRes : { ...evalRes, fen: plan.fens[idx] };
      finalResults[idx] = scopedEval;
      finalizedCount++;
      params.onProgress({
        done: finalizedCount,
        total: totalPositions,
        index: idx,
        latestEval: scopedEval,
        workersUsed,
      });
    };

    const schedulePass2 = (idx: number) => {
      if (finalized[idx] || pass2ScheduledIdx.has(idx)) return;
      pass2ScheduledIdx.add(idx);

      const fen = plan.fens[idx];
      const key = fenDedupKey(fen);
      const cached = pass2Cache.get(key);
      if (cached) {
        finalizeIndex(idx, cached);
        return;
      }

      const pending = pass2Pending.get(key);
      if (pending) {
        pending.indices.push(idx);
        return;
      }

      const task: PoolTask = {
        type: 'pass2',
        key,
        fen,
        depth: params.depth,
        multipv: 2,
        indices: [idx],
      };
      pass2Pending.set(key, task);
      queue.push(task);
    };

    const evaluateCompletion = (idx: number) => {
      if (idx < 0 || idx >= totalPositions || finalized[idx]) return;
      const eval1 = pass1Results[idx];
      if (!eval1) return;

      // Terminal, book, last FEN, or single-legal-move positions never need MultiPV 2
      if (
        plan.terminalEvals[idx] !== null ||
        idx < plan.bookEndIdx ||
        idx >= plan.playedUcis.length ||
        plan.legalMoveCounts[idx] <= 1
      ) {
        finalizeIndex(idx, eval1);
        return;
      }

      const isTopMove =
        eval1.bestMoveUci !== null && eval1.bestMoveUci === plan.playedUcis[idx];

      if (isTopMove) {
        // Great (!) only triggers when winPctBefore < 92 and not a recapture
        if (eval1.winPctMover < 92 && !plan.isRecaptures[idx]) {
          schedulePass2(idx);
        } else {
          finalizeIndex(idx, eval1);
        }
        return;
      }

      // Non-top move: need evalAfter (pass1Results[idx + 1]) to see if move was retryable (winDiff > 9)
      const evalAfter = pass1Results[idx + 1];
      if (!evalAfter) return;

      const color = plan.turns[idx];
      const cpBeforeMover = color === 'w' ? eval1.evalWhiteCp : -eval1.evalWhiteCp;
      const cpAfterMover = color === 'w' ? evalAfter.evalWhiteCp : -evalAfter.evalWhiteCp;
      const winDiff = Math.max(0, cpToWinPct(cpBeforeMover) - cpToWinPct(cpAfterMover));

      if (winDiff > 9) {
        schedulePass2(idx);
      } else {
        finalizeIndex(idx, eval1);
      }
    };

    // Resolve any synchronous terminal positions first
    for (let i = 0; i < totalPositions; i++) {
      if (plan.terminalEvals[i] !== null) {
        evaluateCompletion(i);
        if (i > 0) evaluateCompletion(i - 1);
      }
    }

    if (queue.length === 0) {
      return finalResults as PositionEval[];
    }

    let inFlight = 0;
    let firstError: Error | null = null;
    const queueWaiters = new Set<() => void>();

    const notifyQueue = () => {
      if (queueWaiters.size === 0) return;
      for (const fn of Array.from(queueWaiters)) {
        fn();
      }
      queueWaiters.clear();
    };

    const waitForQueueWork = (): Promise<void> =>
      new Promise((resolve) => {
        queueWaiters.add(resolve);
      });

    const workerLoop = async (slotIndex: number) => {
      const slot = this.getOrCreateSlot(slotIndex, hashPerWorker);
      await slot.prepareNewGame(runId);

      while (!firstError && !this.aborted && runId === this.currentRunId) {
        const task = queue.shift();
        if (!task) {
          if (inFlight === 0) break;
          await waitForQueueWork();
          continue;
        }

        inFlight++;
        try {
          const evalRes = await slot.evaluate(task.fen, task.depth, task.multipv, runId);
          if (this.aborted || runId !== this.currentRunId || firstError) {
            return;
          }

          if (task.type === 'pass1') {
            for (const idx of task.indices) {
              pass1Results[idx] =
                evalRes.fen === plan.fens[idx] ? evalRes : { ...evalRes, fen: plan.fens[idx] };
            }
            for (const idx of task.indices) {
              evaluateCompletion(idx);
              if (idx > 0) evaluateCompletion(idx - 1);
            }
            for (const idx of task.indices) {
              if (!finalized[idx]) {
                // Emit intermediate position so EvalGraph stays responsive before Pass 2
                params.onProgress({
                  done: finalizedCount,
                  total: totalPositions,
                  index: idx,
                  latestEval: pass1Results[idx] ?? evalRes,
                  workersUsed,
                });
              }
            }
          } else {
            pass2Cache.set(task.key, evalRes);
            pass2Pending.delete(task.key);
            for (const idx of task.indices) {
              finalizeIndex(idx, evalRes);
            }
          }
        } catch (err) {
          const errObj = err instanceof Error ? err : new Error(String(err));
          if (!firstError && errObj.message !== 'Analysis aborted') {
            firstError = errObj;
          }
          throw errObj;
        } finally {
          inFlight--;
          notifyQueue();
        }
      }
    };

    try {
      await Promise.all(
        Array.from({ length: workersUsed }, (_, idx) => workerLoop(idx))
      );
    } catch (err) {
      this.abort(err instanceof Error ? err.message : 'Analysis aborted');
      throw firstError ?? err;
    }

    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

    return finalResults as PositionEval[];
  }
}
