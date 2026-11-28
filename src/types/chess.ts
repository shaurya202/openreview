export type Color = 'w' | 'b';

export type AnalysisDepth = 14 | 16 | 18;

export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily' | 'classical' | 'unknown';

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export type TacticalMotif =
  | 'missed_mate'
  | 'allowed_mate'
  | 'back_rank_mate'
  | 'hanging_piece'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered_attack'
  | 'discovered_check'
  | 'early_queen'
  | 'lost_castling'
  | 'simplification'
  | 'king_activation'
  | 'book_theory'
  | 'brilliant_sacrifice'
  | 'only_move'
  | 'positional';

export interface PlayerInfo {
  username: string;
  rating?: number;
  avatar?: string;
  title?: string;
}

export interface ImportedGame {
  id: string; // canonical key for IndexedDB cache
  source: 'chesscom' | 'lichess' | 'pgn' | 'sample';
  url?: string;
  pgn: string;
  white: PlayerInfo;
  black: PlayerInfo;
  result: '1-0' | '0-1' | '1/2-1/2';
  termination?: string;
  timeClass: TimeClass;
  timeControl?: string;
  endTime: number; // unix ms
  moveCount: number;
  eco?: string;
  openingName?: string;
  userSide?: Color; // if looked up by username
}

export interface EngineLine {
  multipv: 1 | 2;
  depth: number;
  scoreCp: number; // from side-to-move's perspective; mate mapped to ±(10000 - N)
  mate: number | null; // positive = side-to-move mates in N, negative = gets mated in |N|
  pv: string[]; // UCI moves e.g. ["e2e4", "e7e5", ...]
}

export interface PositionEval {
  fen: string;
  depth: number;
  lines: EngineLine[]; // sorted by multipv 1, 2
  bestMoveUci: string | null;
  // White's perspective normalized centipawns and mate
  evalWhiteCp: number;
  mateWhite: number | null;
  // Side-to-move's perspective win% [0, 100]
  winPctMover: number;
  // White's perspective win% [0, 100]
  winPctWhite: number;
}

export interface CoachExplanation {
  headline: string;
  summary: string;
  motifs: TacticalMotif[];
  bestLineSan: string[];
  refutationLineSan: string[];
  hint: string; // Used in "Retry Mistake" mode
}

export interface AnalyzedMove {
  ply: number; // 1-indexed ply (1 = White move 1, 2 = Black move 1, ...)
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  flags: string;
  fenBefore: string;
  fenAfter: string;
  phase: GamePhase;
  classification: MoveClassification;
  moveAccuracy: number; // 0-100
  winPctBefore: number; // mover's perspective [0, 100]
  winPctAfter: number; // mover's perspective [0, 100]
  winDiff: number; // Math.max(0, winPctBefore - winPctAfter)
  evalWhiteBeforeCp: number;
  evalWhiteAfterCp: number;
  mateWhiteBefore: number | null;
  mateWhiteAfter: number | null;
  winPctWhiteBefore: number;
  winPctWhiteAfter: number;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  bestPvUci: string[];
  refutationPvUci: string[]; // opponent's best reply PV after the played move
  openingEco?: string;
  openingName?: string;
  coach: CoachExplanation;
}

export type ClassificationCounts = Record<MoveClassification, number>;

export interface PhaseAccuracy {
  opening: number | null;
  middlegame: number | null;
  endgame: number | null;
}

export interface SideSummary {
  accuracy: number;
  estimatedElo: number;
  counts: ClassificationCounts;
  phaseAccuracy: PhaseAccuracy;
}

export interface GameReviewResult {
  gameId: string;
  depth: AnalysisDepth;
  analyzedAt: number;
  game: ImportedGame;
  openingEco?: string;
  openingName?: string;
  moves: AnalyzedMove[];
  positions: PositionEval[]; // length = moves.length + 1 (index 0 = starting pos)
  white: SideSummary;
  black: SideSummary;
}

export interface CachedReviewSummary {
  gameId: string;
  depth: AnalysisDepth;
  analyzedAt: number;
  whiteUsername: string;
  blackUsername: string;
  whiteAccuracy: number;
  blackAccuracy: number;
  result: '1-0' | '0-1' | '1/2-1/2';
  openingName?: string;
  moveCount: number;
  timeClass: TimeClass;
  endTime: number;
}
