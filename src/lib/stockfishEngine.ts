import { Chess } from 'chess.js';
import type { AnalysisDepth, EngineLine, PositionEval } from '../types/chess';
import { cpToWinPct, mateToCp } from './analysis';

export interface EngineCapabilities {
  variant: 'lite-single' | 'lite-mt';
  threads: number;
  crossOriginIsolated: boolean;
}

export function detectEngineCapabilities(): EngineCapabilities {
  const isolated = typeof globalThis !== 'undefined' && Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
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
  private capabilities: EngineCapabilities;
  private lineListeners = new Set<(line: string) => void>();
  private aborted = false;

  constructor() {
    this.capabilities = detectEngineCapabilities();
  }

  getCapabilities(): EngineCapabilities {
    return this.capabilities;
  }

  private send(cmd: string) {
    if (!this.worker) throw new Error('Stockfish worker not initialized');
    this.worker.postMessage(cmd);
  }

  private waitFor(predicate: (line: string) => boolean, timeoutMs = 30000): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.lineListeners.delete(onLine);
        reject(new Error('Stockfish engine timed out'));
      }, timeoutMs);

      const onLine = (line: string) => {
        if (predicate(line)) {
          clearTimeout(timer);
          this.lineListeners.delete(onLine);
          resolve(line);
        }
      };
      this.lineListeners.add(onLine);
    });
  }

  async init(): Promise<void> {
    if (this.ready && this.worker) return;

    const workerUrl =
      this.capabilities.variant === 'lite-mt'
        ? '/stockfish/stockfish-19-lite.js'
        : '/stockfish/stockfish-19-lite-single.js';

    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (ev: MessageEvent<unknown>) => {
      const text = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
      for (const listener of this.lineListeners) {
        listener(text);
      }
    };
    this.worker.onerror = (err) => {
      console.error('Stockfish Worker error:', err);
    };

    const uciPromise = this.waitFor((l) => l === 'uciok', 20000);
    this.send('uci');
    await uciPromise;

    this.send('setoption name MultiPV value 2');
    this.send('setoption name Hash value 32');
    if (this.capabilities.variant === 'lite-mt') {
      this.send(`setoption name Threads value ${this.capabilities.threads}`);
    }

    const readyPromise = this.waitFor((l) => l === 'readyok', 20000);
    this.send('isready');
    await readyPromise;

    this.ready = true;
  }

  abort() {
    this.aborted = true;
    if (this.worker) {
      try {
        this.worker.postMessage('stop');
      } catch {
        // ignore
      }
    }
  }

  dispose() {
    this.abort();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.lineListeners.clear();
  }

  async evaluatePosition(fen: string, depth: AnalysisDepth): Promise<PositionEval> {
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

    await this.init();
    if (this.aborted) {
      throw new Error('Analysis aborted');
    }

    const bestByMultipv = new Map<1 | 2, ParsedInfoLine>();
    let bestMoveFromEngine: string | null = null;

    const donePromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.lineListeners.delete(onLine);
        this.send('stop');
        resolve();
      }, 45000);

      const onLine = (line: string) => {
        if (this.aborted) {
          clearTimeout(timer);
          this.lineListeners.delete(onLine);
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
          clearTimeout(timer);
          this.lineListeners.delete(onLine);
          resolve();
        }
      };

      this.lineListeners.add(onLine);
    });

    this.send(`position fen ${fen}`);
    this.send(`go depth ${depth}`);
    await donePromise;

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
    this.aborted = false;
    await this.init();
    this.send('ucinewgame');
    const readyPromise = this.waitFor((l) => l === 'readyok', 10000);
    this.send('isready');
    await readyPromise;

    const chess = new Chess();
    chess.loadPgn(params.pgn);
    const history = chess.history({ verbose: true });

    const replay = new Chess();
    const fens: string[] = [replay.fen()];
    for (const move of history) {
      replay.move(move);
      fens.push(replay.fen());
    }

    const results: PositionEval[] = [];
    for (let i = 0; i < fens.length; i++) {
      if (this.aborted) {
        throw new Error('Analysis aborted');
      }
      const posEval = await this.evaluatePosition(fens[i], params.depth);
      results.push(posEval);
      params.onProgress(i + 1, fens.length, posEval);
    }

    return results;
  }
}
