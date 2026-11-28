import { get, set, del } from 'idb-keyval';
import type { AnalysisDepth, CachedReviewSummary, GameReviewResult } from '../types/chess';

const REVIEW_PREFIX = 'openreview:review:';
const INDEX_KEY = 'openreview:index:v1';
const LATEST_DEPTH_PREFIX = 'openreview:latestDepth:';
const MAX_INDEX_ENTRIES = 60;

export function hashString(input: string): string {
  // Deterministic 64-bit-ish FNV-1a double hash for compact PGN keys
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

export function normalizePgnForKey(pgn: string): string {
  // Strip clock comments and whitespace noise so identical games share cache keys
  return pgn
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildReviewKey(gameId: string, depth: AnalysisDepth): string {
  return `${REVIEW_PREFIX}${gameId}:d${depth}`;
}

export async function getCachedReview(
  gameId: string,
  depth?: AnalysisDepth
): Promise<GameReviewResult | null> {
  try {
    let targetDepth = depth;
    if (!targetDepth) {
      targetDepth = await get<AnalysisDepth>(`${LATEST_DEPTH_PREFIX}${gameId}`);
    }
    if (targetDepth) {
      const hit = await get<GameReviewResult>(buildReviewKey(gameId, targetDepth));
      if (hit) return hit;
    }
    // Check fallback depths (prefer deepest available if requested depth omitted)
    for (const d of [18, 16, 14] as AnalysisDepth[]) {
      if (d === targetDepth) continue;
      const hit = await get<GameReviewResult>(buildReviewKey(gameId, d));
      if (hit) return hit;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveCachedReview(review: GameReviewResult): Promise<void> {
  try {
    await set(buildReviewKey(review.gameId, review.depth), review);
    await set(`${LATEST_DEPTH_PREFIX}${review.gameId}`, review.depth);

    const existing = (await get<CachedReviewSummary[]>(INDEX_KEY)) ?? [];
    const summary: CachedReviewSummary = {
      gameId: review.gameId,
      depth: review.depth,
      analyzedAt: review.analyzedAt,
      whiteUsername: review.game.white.username,
      blackUsername: review.game.black.username,
      whiteAccuracy: review.white.accuracy,
      blackAccuracy: review.black.accuracy,
      result: review.game.result,
      openingName: review.openingName ?? review.game.openingName,
      moveCount: review.game.moveCount,
      timeClass: review.game.timeClass,
      endTime: review.game.endTime,
    };

    const filtered = existing.filter((item) => item.gameId !== review.gameId);
    const updated = [summary, ...filtered].slice(0, MAX_INDEX_ENTRIES);
    await set(INDEX_KEY, updated);
  } catch {
    // IndexedDB quota or private browsing fallback: ignore silently
  }
}

export async function listCachedReviews(): Promise<CachedReviewSummary[]> {
  try {
    return (await get<CachedReviewSummary[]>(INDEX_KEY)) ?? [];
  } catch {
    return [];
  }
}

export async function deleteCachedReview(gameId: string): Promise<void> {
  try {
    for (const d of [14, 16, 18] as AnalysisDepth[]) {
      await del(buildReviewKey(gameId, d));
    }
    await del(`${LATEST_DEPTH_PREFIX}${gameId}`);
    const existing = (await get<CachedReviewSummary[]>(INDEX_KEY)) ?? [];
    await set(
      INDEX_KEY,
      existing.filter((item) => item.gameId !== gameId)
    );
  } catch {
    // Ignore silently
  }
}
