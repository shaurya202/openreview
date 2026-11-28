import { Chess } from 'chess.js';
import type { Color, ImportedGame, PlayerInfo, TimeClass } from '../types/chess';
import { hashString, normalizePgnForKey } from './cache';
import { lookupOpening } from './eco';
import { extractPgnReplayData } from './pgn';

export function normalizeChessComUsername(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/chess\.com\/(?:member|players)\/([^/?#]+)/i);
  const raw = urlMatch ? decodeURIComponent(urlMatch[1]) : trimmed;
  return raw.replace(/^@+/, '').trim().toLowerCase();
}

export function normalizeLichessUsername(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/lichess\.org\/@\/([^/?#]+)/i);
  const raw = urlMatch ? decodeURIComponent(urlMatch[1]) : trimmed;
  return raw.replace(/^@+/, '').trim();
}

function normalizeTimeClass(raw?: string, timeControl?: string): TimeClass {
  const lower = (raw ?? '').toLowerCase();
  if (lower === 'bullet' || lower === 'ultrabullet') return 'bullet';
  if (lower === 'blitz') return 'blitz';
  if (lower === 'rapid') return 'rapid';
  if (lower === 'daily' || lower === 'correspondence') return 'daily';
  if (lower === 'classical') return 'classical';

  if (timeControl) {
    if (timeControl.includes('/')) return 'daily';
    const baseSec = Number(timeControl.split('+')[0]);
    if (!Number.isNaN(baseSec)) {
      if (baseSec < 180) return 'bullet';
      if (baseSec < 600) return 'blitz';
      if (baseSec < 1800) return 'rapid';
      return 'classical';
    }
  }
  return 'unknown';
}

function parseMoveCountFromPgn(pgn: string): number {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    return Math.ceil(chess.history().length / 2);
  } catch {
    return 0;
  }
}

function mapChessComResult(
  whiteRes: string,
  blackRes: string
): { result: '1-0' | '0-1' | '1/2-1/2'; termination: string } | null {
  if (whiteRes === 'win') {
    return { result: '1-0', termination: formatTermination(blackRes) };
  }
  if (blackRes === 'win') {
    return { result: '0-1', termination: formatTermination(whiteRes) };
  }
  const drawCodes = new Set([
    'agreed',
    'repetition',
    'stalemate',
    'insufficient',
    '50move',
    'timevsinsufficient',
  ]);
  if (drawCodes.has(whiteRes) || drawCodes.has(blackRes)) {
    const code = drawCodes.has(whiteRes) ? whiteRes : blackRes;
    return { result: '1/2-1/2', termination: formatTermination(code) };
  }
  return null;
}

function formatTermination(code?: string): string {
  switch (code) {
    case 'checkmated':
    case 'mate':
      return 'Checkmate';
    case 'resigned':
    case 'resign':
      return 'Resignation';
    case 'timeout':
    case 'outoftime':
      return 'Timeout';
    case 'abandoned':
      return 'Abandoned';
    case 'agreed':
      return 'Draw by agreement';
    case 'repetition':
      return 'Threefold repetition';
    case 'stalemate':
      return 'Stalemate';
    case 'insufficient':
      return 'Insufficient material';
    case '50move':
      return '50-move rule';
    case 'timevsinsufficient':
      return 'Timeout vs insufficient material';
    default:
      return code ? code[0].toUpperCase() + code.slice(1) : 'Finished';
  }
}

function detectOpeningFromPgn(pgn: string): { eco?: string; name?: string } {
  try {
    const { isStandardStart, fens } = extractPgnReplayData(pgn);
    if (!isStandardStart) return {};
    let lastMatch: { eco: string; name: string } | null = null;
    for (let i = 1; i < Math.min(fens.length, 31); i++) {
      const found = lookupOpening(fens[i]);
      if (found) lastMatch = found;
    }
    return lastMatch ? { eco: lastMatch.eco, name: lastMatch.name } : {};
  } catch {
    return {};
  }
}

// ---------- CHESS.COM SERIAL ARCHIVE IMPORTER ----------

interface ChessComPlayerResponse {
  username: string;
  avatar?: string;
  title?: string;
  name?: string;
  country?: string;
}

interface ChessComArchiveGame {
  url: string;
  pgn?: string;
  time_control: string;
  end_time: number;
  rated: boolean;
  time_class: string;
  rules: string;
  eco?: string;
  white: {
    rating: number;
    result: string;
    username: string;
  };
  black: {
    rating: number;
    result: string;
    username: string;
  };
}

export interface ChessComLookupResult {
  player: PlayerInfo;
  games: ImportedGame[];
  remainingArchiveUrls: string[];
}

const avatarCache = new Map<string, string | null>();

export async function fetchChessComAvatar(username: string): Promise<string | null> {
  const key = username.toLowerCase().trim();
  if (avatarCache.has(key)) {
    return avatarCache.get(key) ?? null;
  }
  try {
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(key)}`);
    if (!res.ok) {
      avatarCache.set(key, null);
      return null;
    }
    const data = (await res.json()) as ChessComPlayerResponse;
    const avatar = data.avatar ?? null;
    avatarCache.set(key, avatar);
    return avatar;
  } catch {
    return null;
  }
}

/**
 * Serially enriches opponent avatars to strictly avoid HTTP 429 rate limits on api.chess.com.
 */
export async function enrichChessComAvatarsSerially(
  usernames: string[],
  onAvatar: (username: string, avatar: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const unique = Array.from(new Set(usernames.map((u) => u.toLowerCase().trim()))).slice(0, 25);
  for (const name of unique) {
    if (signal?.aborted) return;
    if (avatarCache.has(name)) {
      const cached = avatarCache.get(name);
      if (cached) onAvatar(name, cached);
      continue;
    }
    const avatar = await fetchChessComAvatar(name);
    if (signal?.aborted) return;
    if (avatar) {
      onAvatar(name, avatar);
    }
    await new Promise((r) => setTimeout(r, 110));
  }
}

function parseChessComGame(g: ChessComArchiveGame, targetUsername?: string): ImportedGame | null {
  if (g.rules && g.rules !== 'chess') return null;
  if (!g.pgn) return null;

  const resInfo = mapChessComResult(g.white.result, g.black.result);
  if (!resInfo) return null; // skip unfinished/aborted/non-standard

  const moveCount = parseMoveCountFromPgn(g.pgn);
  if (moveCount === 0) return null;

  const opening = detectOpeningFromPgn(g.pgn);
  const lowerTarget = targetUsername?.toLowerCase();
  const userSide: Color | undefined = lowerTarget
    ? g.white.username.toLowerCase() === lowerTarget
      ? 'w'
      : g.black.username.toLowerCase() === lowerTarget
        ? 'b'
        : undefined
    : undefined;

  return {
    id: g.url || `chesscom:${hashString(normalizePgnForKey(g.pgn))}`,
    source: 'chesscom',
    url: g.url,
    pgn: g.pgn,
    white: {
      username: g.white.username,
      rating: g.white.rating,
      avatar: avatarCache.get(g.white.username.toLowerCase()) ?? undefined,
    },
    black: {
      username: g.black.username,
      rating: g.black.rating,
      avatar: avatarCache.get(g.black.username.toLowerCase()) ?? undefined,
    },
    result: resInfo.result,
    termination: resInfo.termination,
    timeClass: normalizeTimeClass(g.time_class, g.time_control),
    timeControl: g.time_control,
    endTime: g.end_time * 1000,
    moveCount,
    eco: opening.eco,
    openingName: opening.name,
    userSide,
  };
}

export async function fetchChessComPlayerAndGames(
  usernameInput: string,
  targetCount = 25
): Promise<ChessComLookupResult> {
  const username = normalizeChessComUsername(usernameInput);
  if (!username) throw new Error('Please enter a Chess.com username.');

  const profileRes = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}`);
  if (profileRes.status === 404) {
    throw new Error(`Chess.com player "${usernameInput}" was not found.`);
  }
  if (profileRes.status === 429) {
    throw new Error('Chess.com API rate limit reached. Please wait a few seconds and retry.');
  }
  if (!profileRes.ok) {
    throw new Error(`Chess.com profile request failed (HTTP ${profileRes.status}).`);
  }

  const profile = (await profileRes.json()) as ChessComPlayerResponse;
  if (profile.avatar) {
    avatarCache.set(username, profile.avatar);
  }

  const archivesRes = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`
  );
  if (!archivesRes.ok) {
    throw new Error(`Could not fetch Chess.com archives (HTTP ${archivesRes.status}).`);
  }
  const archivesData = (await archivesRes.json()) as { archives: string[] };
  const archiveUrls = [...(archivesData.archives ?? [])].reverse(); // newest first

  const games: ImportedGame[] = [];
  let index = 0;

  // Strictly serial monthly archive fetches (max 3 months initially)
  while (index < archiveUrls.length && games.length < targetCount && index < 3) {
    const url = archiveUrls[index];
    index++;
    const monthRes = await fetch(url);
    if (monthRes.status === 429) {
      throw new Error('Chess.com rate limited archive loading. Try again in a moment.');
    }
    if (!monthRes.ok) continue;
    const monthData = (await monthRes.json()) as { games: ChessComArchiveGame[] };
    const monthGames = [...(monthData.games ?? [])].reverse();
    for (const rawGame of monthGames) {
      const parsed = parseChessComGame(rawGame, username);
      if (parsed) {
        games.push(parsed);
      }
    }
  }

  return {
    player: {
      username: profile.username,
      avatar: profile.avatar,
      title: profile.title,
    },
    games,
    remainingArchiveUrls: archiveUrls.slice(index),
  };
}

export async function fetchNextChessComArchiveMonth(
  archiveUrl: string,
  username?: string
): Promise<ImportedGame[]> {
  const res = await fetch(archiveUrl);
  if (res.status === 429) {
    throw new Error('Chess.com rate limit reached. Please wait a few seconds.');
  }
  if (!res.ok) {
    throw new Error(`Archive fetch failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { games: ChessComArchiveGame[] };
  const out: ImportedGame[] = [];
  for (const raw of [...(data.games ?? [])].reverse()) {
    const parsed = parseChessComGame(raw, username);
    if (parsed) out.push(parsed);
  }
  return out;
}

// ---------- LICHESS IMPORTER ----------

interface LichessApiGame {
  id: string;
  rated?: boolean;
  variant?: string;
  speed?: string;
  perf?: string;
  createdAt?: number;
  lastMoveAt?: number;
  status: string;
  winner?: 'white' | 'black';
  players: {
    white: { user?: { name: string; title?: string }; rating?: number; aiLevel?: number };
    black: { user?: { name: string; title?: string }; rating?: number; aiLevel?: number };
  };
  opening?: { eco: string; name: string };
  clock?: { initial: number; increment: number };
  pgn?: string;
}

function parseLichessGame(g: LichessApiGame, targetUsername?: string): ImportedGame | null {
  if (g.variant && g.variant !== 'standard') return null;
  if (g.status === 'started' || g.status === 'created' || g.status === 'aborted') return null;
  if (!g.pgn) return null;

  let result: '1-0' | '0-1' | '1/2-1/2' = '1/2-1/2';
  if (g.winner === 'white') result = '1-0';
  else if (g.winner === 'black') result = '0-1';

  const moveCount = parseMoveCountFromPgn(g.pgn);
  if (moveCount === 0) return null;

  const whiteName =
    g.players.white.user?.name ??
    (g.players.white.aiLevel ? `Stockfish Lv.${g.players.white.aiLevel}` : 'White');
  const blackName =
    g.players.black.user?.name ??
    (g.players.black.aiLevel ? `Stockfish Lv.${g.players.black.aiLevel}` : 'Black');

  const lowerTarget = targetUsername?.toLowerCase();
  const userSide: Color | undefined = lowerTarget
    ? whiteName.toLowerCase() === lowerTarget
      ? 'w'
      : blackName.toLowerCase() === lowerTarget
        ? 'b'
        : undefined
    : undefined;

  const ecoInfo = g.opening ?? detectOpeningFromPgn(g.pgn);
  const timeControl = g.clock ? `${g.clock.initial}+${g.clock.increment}` : undefined;

  return {
    id: `https://lichess.org/${g.id}`,
    source: 'lichess',
    url: `https://lichess.org/${g.id}`,
    pgn: g.pgn,
    white: {
      username: whiteName,
      rating: g.players.white.rating,
      title: g.players.white.user?.title,
    },
    black: {
      username: blackName,
      rating: g.players.black.rating,
      title: g.players.black.user?.title,
    },
    result,
    termination: formatTermination(g.status),
    timeClass: normalizeTimeClass(g.speed, timeControl),
    timeControl,
    endTime: g.lastMoveAt ?? g.createdAt ?? Date.now(),
    moveCount,
    eco: ecoInfo.eco,
    openingName: ecoInfo.name,
    userSide,
  };
}

export async function fetchLichessUserGames(
  usernameInput: string,
  max = 25
): Promise<ImportedGame[]> {
  const username = normalizeLichessUsername(usernameInput);
  if (!username) throw new Error('Please enter a Lichess username.');

  const url = `https://lichess.org/api/games/user/${encodeURIComponent(
    username
  )}?max=${max}&pgnInJson=true&opening=true&clocks=false`;

  const res = await fetch(url, {
    headers: { Accept: 'application/x-ndjson' },
  });

  if (res.status === 404) {
    throw new Error(`Lichess player "${username}" was not found.`);
  }
  if (!res.ok) {
    throw new Error(`Lichess API error (HTTP ${res.status}).`);
  }

  const text = await res.text();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const games: ImportedGame[] = [];
  for (const line of lines) {
    try {
      const raw = JSON.parse(line) as LichessApiGame;
      const parsed = parseLichessGame(raw, username);
      if (parsed) games.push(parsed);
    } catch {
      // skip malformed line
    }
  }
  return games;
}

export function extractLichessGameId(input: string): string | null {
  const match = input.match(/lichess\.org\/(?:game\/export\/)?([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:[/?#]|$)/);
  return match ? match[1] : null;
}

export async function fetchLichessGameByUrl(urlInput: string): Promise<ImportedGame> {
  const gameId = extractLichessGameId(urlInput.trim());
  if (!gameId) {
    throw new Error('Could not recognize a valid Lichess game ID in that URL.');
  }

  const res = await fetch(
    `https://lichess.org/game/export/${gameId}?pgnInJson=true&opening=true`,
    { headers: { Accept: 'application/json' } }
  );

  if (res.status === 404) {
    throw new Error(`Lichess game "${gameId}" was not found.`);
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch Lichess game (HTTP ${res.status}).`);
  }

  const raw = (await res.json()) as LichessApiGame;
  if (raw.status === 'started' || raw.status === 'created') {
    throw new Error(
      'Fair-Play Protection: This Lichess game is still in progress. Only finished games can be reviewed.'
    );
  }
  const parsed = parseLichessGame(raw);
  if (!parsed) {
    throw new Error('This game could not be imported (variant or unfinished game).');
  }
  return parsed;
}

// ---------- PGN / URL PASTE PARSER ----------

export async function importFromPasteInput(rawInput: string): Promise<ImportedGame> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Paste a completed PGN or a Lichess game URL.');
  }

  // Check if input is a Lichess URL
  if (/^https?:\/\/(?:www\.)?lichess\.org\//i.test(trimmed)) {
    return fetchLichessGameByUrl(trimmed);
  }

  // Check if input is a Chess.com game URL
  if (/^https?:\/\/(?:www\.)?chess\.com\/game\//i.test(trimmed)) {
    throw new Error(
      'Chess.com game URLs cannot be fetched directly without a username due to Chess.com CORS & archive caching (~60s). Use the Chess.com Username tab, or click Share -> PGN on Chess.com and paste the PGN here for instant review!'
    );
  }

  return parseRawPgn(trimmed, 'pgn');
}

export function parseRawPgn(
  pgnText: string,
  source: 'pgn' | 'sample' = 'pgn',
  overrideId?: string
): ImportedGame {
  let replayData;
  try {
    replayData = extractPgnReplayData(pgnText);
  } catch {
    throw new Error('Invalid PGN format. Make sure all moves are legal standard chess moves.');
  }

  const { movesVerbose, headers, finalChess } = replayData;
  if (movesVerbose.length === 0) {
    throw new Error('This PGN contains no moves.');
  }

  const headerResult = headers.Result?.trim();

  let result: '1-0' | '0-1' | '1/2-1/2' | null = null;
  if (headerResult === '1-0' || headerResult === '0-1' || headerResult === '1/2-1/2') {
    result = headerResult;
  } else if (finalChess.isCheckmate()) {
    result = finalChess.turn() === 'b' ? '1-0' : '0-1';
  } else if (finalChess.isDraw()) {
    result = '1/2-1/2';
  }

  if (!result || headerResult === '*') {
    throw new Error(
      'Fair-Play Protection: Only finished games are supported. Include a completed Result header (1-0, 0-1, or 1/2-1/2) or checkmate/draw.'
    );
  }

  const whiteRating = headers.WhiteElo && !Number.isNaN(Number(headers.WhiteElo))
    ? Number(headers.WhiteElo)
    : undefined;
  const blackRating = headers.BlackElo && !Number.isNaN(Number(headers.BlackElo))
    ? Number(headers.BlackElo)
    : undefined;

  const opening = detectOpeningFromPgn(pgnText);
  const url =
    headers.Link && headers.Link.startsWith('http')
      ? headers.Link
      : headers.Site && headers.Site.startsWith('http')
        ? headers.Site
        : undefined;

  const normalizedKey = hashString(normalizePgnForKey(pgnText));
  const id = overrideId ?? url ?? `pgn:${normalizedKey}`;

  let endTime = Date.now();
  if (headers.UTCDate || headers.Date) {
    const rawDate = (headers.UTCDate || headers.Date || '').replace(/\./g, '-');
    const rawTime = headers.UTCTime || '12:00:00';
    const parsed = Date.parse(`${rawDate}T${rawTime}Z`);
    if (!Number.isNaN(parsed)) {
      endTime = parsed;
    }
  }

  return {
    id,
    source,
    url,
    pgn: pgnText,
    white: {
      username: headers.White && headers.White !== '?' ? headers.White : 'White',
      rating: whiteRating,
    },
    black: {
      username: headers.Black && headers.Black !== '?' ? headers.Black : 'Black',
      rating: blackRating,
    },
    result,
    termination: headers.Termination || (finalChess.isCheckmate() ? 'Checkmate' : 'Finished'),
    timeClass: normalizeTimeClass(undefined, headers.TimeControl),
    timeControl: headers.TimeControl,
    endTime,
    moveCount: Math.ceil(movesVerbose.length / 2),
    eco: opening.eco ?? headers.ECO,
    openingName: opening.name ?? headers.Opening,
  };
}

// ---------- BUILT-IN ICONIC SAMPLE GAMES ----------

const OPERA_PGN = `[Event "Paris Opera"]
[Site "Paris FRA"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]
[WhiteElo "2550"]
[BlackElo "1800"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const FISCHER_CENTURY_PGN = `[Event "Third Rosenwald Trophy"]
[Site "New York, NY USA"]
[Date "1956.10.17"]
[White "Donald Byrne"]
[Black "Robert James Fischer"]
[Result "0-1"]
[WhiteElo "2450"]
[BlackElo "2400"]

1. Nf3 Nf6 2. c4 g6 3. Nc3 Bg7 4. d4 O-O 5. Bf4 d5 6. Qb3 dxc4 7. Qxc4 c6 8. e4 Nbd7 9. Rd1 Nb6 10. Qc5 Bg4 11. Bg5 Na4 12. Qa3 Nxc3 13. bxc3 Nxe4 14. Bxe7 Qb6 15. Bc4 Nxc3 16. Bc5 Rfe8+ 17. Kf1 Be6 18. Bxb6 Bxc4+ 19. Kg1 Ne2+ 20. Kf1 Nxd4+ 21. Kg1 Ne2+ 22. Kf1 Nc3+ 23. Kg1 axb6 24. Qb4 Ra4 25. Qxb6 Nxd1 26. h3 Rxa2 27. Kh2 Nxf2 28. Re1 Rxe1 29. Qd8+ Bf8 30. Nxe1 Bd5 31. Nf3 Ne4 32. Qb8 b5 33. h4 h5 34. Ne5 Kg7 35. Kg1 Bc5+ 36. Kf1 Ng3+ 37. Ke1 Bb4+ 38. Kd1 Bb3+ 39. Kc1 Ne2+ 40. Kb1 Nc3+ 41. Kc1 Rc2# 0-1`;

const EVANS_CLUB_PGN = `[Event "OpenReview Rapid Showcase"]
[Site "OpenReview Club"]
[Date "2026.11.20"]
[White "TacticalFox"]
[Black "SolidKnight"]
[Result "0-1"]
[WhiteElo "1480"]
[BlackElo "1510"]
[TimeControl "600+0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O Nf6 8. cxd4 Nxe4 9. d5 Ne7 10. Qd4 Nf6 11. d6 cxd6 12. Ba3 Bc7 13. Nc3 O-O 14. Rfe1 Nc6 15. Qh4 Ba5 16. Bxd6 Bxc3 17. Ng5 Bxa1 18. Rxa1 h6 19. Nxf7 Rxf7 20. Bxf7+ Kxf7 21. Qc4+ Kg6 22. Re1 Qa5 23. Re3 Qd5 24. Qc2+ Kf7 25. Bg3 Kg8 26. h3 d6 27. Rd3 Qe4 28. Rxd6 Qxc2 0-1`;

export const SAMPLE_GAMES: ImportedGame[] = [
  parseRawPgn(OPERA_PGN, 'sample', 'sample:morphy-opera-1858'),
  parseRawPgn(FISCHER_CENTURY_PGN, 'sample', 'sample:byrne-fischer-1956'),
  parseRawPgn(EVANS_CLUB_PGN, 'sample', 'sample:evans-gambit-thriller'),
];
