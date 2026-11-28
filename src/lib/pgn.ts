import { Chess, type Move } from 'chess.js';
import { normalizeFen4 } from './eco';

export interface PgnReplayData {
  initialFen: string;
  isStandardStart: boolean;
  fens: string[];
  movesVerbose: Move[];
  headers: Record<string, string>;
  finalChess: Chess;
}

const STANDARD_START_FEN4 = normalizeFen4(new Chess().fen());

export function extractPgnReplayData(pgn: string): PgnReplayData {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.getHeaders();
  const movesVerbose = chess.history({ verbose: true });

  const customFenHeader = headers.FEN || headers.Fen;
  const replay = customFenHeader ? new Chess(customFenHeader) : new Chess();
  const initialFen = replay.fen();
  const isStandardStart = normalizeFen4(initialFen) === STANDARD_START_FEN4;

  const fens: string[] = [initialFen];
  for (const move of movesVerbose) {
    replay.move(move);
    fens.push(replay.fen());
  }

  return {
    initialFen,
    isStandardStart,
    fens,
    movesVerbose,
    headers,
    finalChess: chess,
  };
}
