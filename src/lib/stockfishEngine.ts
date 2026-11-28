import { Chess } from 'chess.js';
import type { AnalysisDepth, EngineLine, PositionEval } from '../types/chess';
import { cpToWinPct, mateToCp } from './analysis';
import { extractPgnReplayData } from './pgn';

export interface EngineCapabilities {
  variant: 'lite-single' | 'lite-mt';
  threads: number;
  crossOriginIsolated: boolean;
}

export function detectEngineCapabilities(): EngineCapabilities {
  const isolated =
    typeof globalThis !== 'undefined' &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  if (isolated) {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    return {
      variant: 'lite-mt',
      threads: Math.min(4, Math.max(2, hw)),
      crossOriginIsolated: true,
    };
  }
  return {
    variant: 'lite-single',
    threads: 1,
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

export class StockfishAnalyzer {
  private worker: Worker | null = null;
  private ready = false;
  private searching = false;
  private currentRunId = 0;
  private initPromise: Promise<void> | null = null;
  private capabilities: EngineCapabilities;
  private lineListeners = new Set<(line: string) => void>();
  private activeRejects = new Set<(err: Error) => void>();
  private aborted = false;

  constructor() {
    this.capabilities = detectEngineCapabilities();
  }

  getCapabilities(): EngineCapabilities {
    return this.capabilities;
  }

  private getWorkerUrl(variant: 'lite-single' | 'lite-mt'): string {
    const base =
      (typeof import.meta !== 'undefined' &&
        (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
      '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    const file =
      variant === 'lite-mt' ? 'stockfish-19-lite.js' : 'stockfish-19-lite-single.js';
    return `${normalizedBase}stockfish/${file}`;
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

  private resetWorker(reason = 'Analysis aborted') {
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
    this.rejectActiveWaiters(new Error(reason));
  }

  private waitFor(
    predicate: (line: string) => boolean,
    timeoutMs = 30000,
    runId = this.currentRunId
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.aborted || runId !== this.currentRunId) {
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
        if (this.aborted || runId !== this.currentRunId) {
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

  private async initVariant(variant: 'lite-single' | 'lite-mt', runId: number): Promise<void> {
    const workerUrl = this.getWorkerUrl(variant);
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

    const uciPromise = this.waitFor((l) => l === 'uciok', 20000, runId);
    this.send('uci');
    await uciPromise;

    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

    this.send('setoption name MultiPV value 2');
    this.send('setoption name Hash value 32');
    if (variant === 'lite-mt') {
      this.send(`setoption name Threads value ${this.capabilities.threads}`);
    }

    const readyPromise = this.waitFor((l) => l === 'readyok', 20000, runId);
    this.send('isready');
    await readyPromise;

    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

    this.ready = true;
  }

  async init(runId = this.currentRunId): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    const task = (async () => {
      try {
        await this.initVariant(this.capabilities.variant, runId);
      } catch (err) {
        if (this.aborted || runId !== this.currentRunId) {
          throw err;
        }
        if (this.capabilities.variant === 'lite-mt') {
          console.warn('Multi-thread Stockfish failed to initialize; falling back to single-thread.', err);
          this.resetWorker('Fallback to single-thread');
          this.capabilities = {
            ...this.capabilities,
            variant: 'lite-single',
            threads: 1,
          };
          await this.initVariant('lite-single', runId);
        } else {
          throw err;
        }
      } finally {
        this.initPromise = null;
      }
    })();

    this.initPromise = task;
    await task;
  }

  abort() {
    this.aborted = true;
    this.currentRunId++;
    if (this.searching || this.initPromise || (this.worker && !this.ready)) {
      this.resetWorker('Analysis aborted');
    } else if (this.worker) {
      try {
        this.worker.postMessage('stop');
      } catch {
        // ignore
      }
      this.rejectActiveWaiters(new Error('Analysis aborted'));
    }
  }

  dispose() {
    this.aborted = true;
    this.currentRunId++;
    this.resetWorker('Analysis disposed');
  }

  async evaluatePosition(
    fen: string,
    depth: AnalysisDepth,
    runId = this.currentRunId
  ): Promise<PositionEval> {
    const chess = new Chess(fen);
    const turn = chess.turn();

    // Terminal positions do not need engine search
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

    await this.init(runId);
    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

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
          if (this.aborted || runId !== this.currentRunId) {
            cleanup();
            reject(new Error('Analysis aborted'));
            return;
          }
          const parsed = parseUciInfoLine(line);
          if (parsed) {
            const prev = bestByMultipv.get(parsed.multipv);
            if (
              !prev ||
              parsed.depth > prev.depth ||
              (parsed.depth === prev.depth && prev.isBound && !parsed.isBound)
            ) {
              bestByMultipv.set(parsed.multipv, parsed);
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

    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

    const lines: EngineLine[] = [];
    const l1 = bestByMultipv.get(1);
    const l2 = bestByMultipv.get(2);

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

  async analyzeGame(params: {
    pgn: string;
    depth: AnalysisDepth;
    onProgress: (completed: number, total: number, latestEval: PositionEval) => void;
  }): Promise<PositionEval[]> {
    // Ensure any previous in-flight search/init is cleanly terminated first
    if (this.searching || this.initPromise || (this.worker && !this.ready)) {
      this.resetWorker('Restarting analysis');
    }

    this.aborted = false;
    const runId = ++this.currentRunId;

    await this.init(runId);
    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

    this.send('ucinewgame');
    const readyPromise = this.waitFor((l) => l === 'readyok', 10000, runId);
    this.send('isready');
    await readyPromise;

    if (this.aborted || runId !== this.currentRunId) {
      throw new Error('Analysis aborted');
    }

    const { fens } = extractPgnReplayData(params.pgn);

    const results: PositionEval[] = [];
    for (let i = 0; i < fens.length; i++) {
      if (this.aborted || runId !== this.currentRunId) {
        throw new Error('Analysis aborted');
      }
      const posEval = await this.evaluatePosition(fens[i], params.depth, runId);
      if (this.aborted || runId !== this.currentRunId) {
        throw new Error('Analysis aborted');
      }
      results.push(posEval);
      params.onProgress(i + 1, fens.length, posEval);
    }

    return results;
  }
}
