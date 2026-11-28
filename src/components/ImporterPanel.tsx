import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Flame,
  Zap,
  CalendarDays,
  Search,
  Trash2,
  Loader2,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';
import type {
  AnalysisDepth,
  CachedReviewSummary,
  ImportedGame,
  PlayerInfo,
  TimeClass,
} from '../types/chess';
import {
  enrichChessComAvatarsSerially,
  fetchChessComPlayerAndGames,
  fetchLichessUserGames,
  fetchNextChessComArchiveMonth,
  importFromPasteInput,
  SAMPLE_GAMES,
} from '../lib/importers';
import { deleteCachedReview, listCachedReviews } from '../lib/cache';

interface ImporterPanelProps {
  selectedDepth: AnalysisDepth;
  onSelectDepth: (d: AnalysisDepth) => void;
  onSelectGame: (game: ImportedGame) => void;
  onOpenCachedGame: (gameId: string) => void;
  compact?: boolean;
}

type ImportTab = 'chesscom' | 'lichess' | 'paste';

function TimeControlIcon({ timeClass }: { timeClass: TimeClass }) {
  switch (timeClass) {
    case 'bullet':
      return <Zap className="w-3.5 h-3.5 text-[#e58f2a] shrink-0" aria-label="Bullet" />;
    case 'blitz':
      return <Flame className="w-3.5 h-3.5 text-[#f0c15c] shrink-0" aria-label="Blitz" />;
    case 'rapid':
      return <Clock className="w-3.5 h-3.5 text-[#81b64c] shrink-0" aria-label="Rapid" />;
    case 'daily':
    case 'classical':
      return <CalendarDays className="w-3.5 h-3.5 text-[#5c8bb0] shrink-0" aria-label="Daily/Classical" />;
    default:
      return <Clock className="w-3.5 h-3.5 text-[#8b8780] shrink-0" />;
  }
}

function formatRelativeDate(ms: number): string {
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const AvatarSquare: React.FC<{ username: string; avatar?: string }> = ({ username, avatar }) => {
  const [err, setErr] = useState(false);
  const initial = (username || '?')[0].toUpperCase();
  return (
    <div className="w-7 h-7 rounded-[3px] bg-[#302e2b] overflow-hidden flex items-center justify-center text-[11px] font-semibold text-[#dcd9d2] shrink-0">
      {avatar && !err ? (
        <img
          src={avatar}
          alt={username}
          onError={() => setErr(true)}
          className="w-full h-full object-cover"
          loading="lazy"
        />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
};

export const ImporterPanel: React.FC<ImporterPanelProps> = ({
  selectedDepth,
  onSelectDepth,
  onSelectGame,
  onOpenCachedGame,
  compact = false,
}) => {
  const [tab, setTab] = useState<ImportTab>('chesscom');
  const [chessComUser, setChessComUser] = useState('');
  const [lichessInput, setLichessInput] = useState('');
  const [pasteText, setPasteText] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [chessComProfile, setChessComProfile] = useState<PlayerInfo | null>(null);
  const [games, setGames] = useState<ImportedGame[]>([]);
  const [remainingArchives, setRemainingArchives] = useState<string[]>([]);
  const [cachedReviews, setCachedReviews] = useState<CachedReviewSummary[]>([]);

  const avatarAbortRef = useRef<AbortController | null>(null);

  const refreshCachedList = async () => {
    const items = await listCachedReviews();
    setCachedReviews(items);
  };

  useEffect(() => {
    let cancelled = false;
    void listCachedReviews().then((items) => {
      if (!cancelled) {
        setCachedReviews(items);
      }
    });
    return () => {
      cancelled = true;
      avatarAbortRef.current?.abort();
    };
  }, []);

  const cachedIdSet = new Set(cachedReviews.map((c) => c.gameId));

  const runChessComLookup = async (overrideUser?: string) => {
    const query = (overrideUser ?? chessComUser).trim();
    if (!query) return;
    if (overrideUser) setChessComUser(overrideUser);

    avatarAbortRef.current?.abort();
    setError(null);
    setLoading(true);
    setGames([]);
    setChessComProfile(null);

    try {
      const res = await fetchChessComPlayerAndGames(query, 25);
      setChessComProfile(res.player);
      setGames(res.games);
      setRemainingArchives(res.remainingArchiveUrls);

      const opponentNames = res.games.map((g) =>
        g.userSide === 'w' ? g.black.username : g.white.username
      );
      const ctrl = new AbortController();
      avatarAbortRef.current = ctrl;
      void enrichChessComAvatarsSerially(
        opponentNames,
        (uname, avatarUrl) => {
          setGames((prev) =>
            prev.map((g) => ({
              ...g,
              white:
                g.white.username.toLowerCase() === uname
                  ? { ...g.white, avatar: avatarUrl }
                  : g.white,
              black:
                g.black.username.toLowerCase() === uname
                  ? { ...g.black, avatar: avatarUrl }
                  : g.black,
            }))
          );
        },
        ctrl.signal
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Chess.com games.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoadOlderMonth = async () => {
    if (remainingArchives.length === 0 || loadingOlder) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const [nextUrl, ...rest] = remainingArchives;
      const olderGames = await fetchNextChessComArchiveMonth(nextUrl, chessComProfile?.username);
      setGames((prev) => [...prev, ...olderGames]);
      setRemainingArchives(rest);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load older archive.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const runLichessLookup = async (overrideInput?: string) => {
    const query = (overrideInput ?? lichessInput).trim();
    if (!query) return;
    if (overrideInput) setLichessInput(overrideInput);

    setError(null);
    setLoading(true);
    setGames([]);
    setChessComProfile(null);

    try {
      const isProfileUrl = /lichess\.org\/@\//i.test(query);
      if (!isProfileUrl && /lichess\.org\//i.test(query)) {
        const single = await importFromPasteInput(query);
        onSelectGame(single);
        return;
      }
      const list = await fetchLichessUserGames(query, 25);
      if (list.length === 0) {
        setError(`No finished standard games found for "${query}".`);
      }
      setGames(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Lichess games.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasteImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const game = await importFromPasteInput(pasteText);
      onSelectGame(game);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse PGN or URL.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteCached = async (e: React.MouseEvent, gameId: string) => {
    e.stopPropagation();
    await deleteCachedReview(gameId);
    await refreshCachedList();
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header + Engine Depth */}
      {!compact && (
        <div className="px-4 py-3 border-b border-[#383531] bg-[#211f1c] flex items-center justify-between gap-2">
          <h1 className="text-[15px] font-semibold text-[#f1f1ef]">Game Review</h1>
          <div className="inline-flex rounded-[4px] bg-[#302e2b] p-0.5">
            {([
              { depth: 14 as AnalysisDepth, label: 'Fast · 14' },
              { depth: 16 as AnalysisDepth, label: 'Std · 16' },
              { depth: 18 as AnalysisDepth, label: 'Deep · 18' },
            ]).map((opt) => (
              <button
                key={opt.depth}
                type="button"
                onClick={() => onSelectDepth(opt.depth)}
                className={`px-2 py-1 rounded-[3px] text-[11px] font-semibold transition-colors cursor-pointer ${
                  selectedDepth === opt.depth
                    ? 'bg-[#81b64c] text-white'
                    : 'text-[#b8b4ad] hover:text-[#f1f1ef]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Source Tabs */}
      <div className="grid grid-cols-3 border-b border-[#383531] bg-[#211f1c]">
        {[
          { id: 'chesscom' as ImportTab, label: 'Chess.com' },
          { id: 'lichess' as ImportTab, label: 'Lichess' },
          { id: 'paste' as ImportTab, label: 'PGN / URL' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setError(null);
            }}
            className={`py-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer ${
              tab === item.id
                ? 'border-[#81b64c] text-[#f1f1ef] bg-[#262421]'
                : 'border-transparent text-[#8b8780] hover:text-[#dcd9d2]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Input Area */}
      <div className="p-4 border-b border-[#383531] space-y-3">
        {tab === 'chesscom' && (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runChessComLookup();
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#8b8780] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={chessComUser}
                  onChange={(e) => setChessComUser(e.target.value)}
                  placeholder="Chess.com username or profile URL"
                  className="w-full pl-8 pr-3 py-2 rounded-[4px] bg-[#211f1c] border border-[#383531] text-[13px] text-[#f1f1ef] placeholder-[#8b8780] focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="px-3.5 py-2 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] border-b-2 border-[#5c8933] disabled:opacity-50 text-white font-semibold text-[13px] cursor-pointer shrink-0 inline-flex items-center gap-1.5"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#8b8780]">
              <span>Players:</span>
              {['Hikaru', 'MagnusCarlsen', 'GothamChess', 'DanielNaroditsky'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void runChessComLookup(preset)}
                  className="text-[#b8b4ad] hover:text-[#f1f1ef] underline decoration-[#45423d] underline-offset-2 cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </>
        )}

        {tab === 'lichess' && (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runLichessLookup();
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#8b8780] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={lichessInput}
                  onChange={(e) => setLichessInput(e.target.value)}
                  placeholder="Lichess username or game URL"
                  className="w-full pl-8 pr-3 py-2 rounded-[4px] bg-[#211f1c] border border-[#383531] text-[13px] text-[#f1f1ef] placeholder-[#8b8780] focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="px-3.5 py-2 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] border-b-2 border-[#5c8933] disabled:opacity-50 text-white font-semibold text-[13px] cursor-pointer shrink-0 inline-flex items-center gap-1.5"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#8b8780]">
              <span>Players:</span>
              {['DrNykterstein', 'penguingim1', 'EricRosen'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void runLichessLookup(preset)}
                  className="text-[#b8b4ad] hover:text-[#f1f1ef] underline decoration-[#45423d] underline-offset-2 cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </>
        )}

        {tab === 'paste' && (
          <form onSubmit={handlePasteImport} className="space-y-2.5">
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste finished PGN or a Lichess game URL..."
              className="w-full p-2.5 rounded-[4px] bg-[#211f1c] border border-[#383531] font-mono text-xs text-[#f1f1ef] placeholder-[#8b8780] focus:outline-none focus:border-[#81b64c]"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#8b8780]">
                Completed games only
              </span>
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] border-b-2 border-[#5c8933] disabled:opacity-50 text-white font-semibold text-[13px] cursor-pointer"
              >
                Start Review
              </button>
            </div>
          </form>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-[4px] bg-[#ca3431]/15 border border-[#ca3431]/35 px-3 py-2 text-xs text-[#ffb0ae]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Loaded Games List (if searched) */}
      {games.length > 0 && (
        <div className="border-b border-[#383531]">
          {chessComProfile && (
            <div className="px-4 py-2 bg-[#211f1c] border-b border-[#383531] flex items-center gap-2.5">
              <AvatarSquare username={chessComProfile.username} avatar={chessComProfile.avatar} />
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[#f1f1ef] truncate">
                  {chessComProfile.title ? `${chessComProfile.title} ` : ''}
                  {chessComProfile.username}
                </div>
                <div className="text-[11px] text-[#8b8780]">
                  {games.length} recent games
                </div>
              </div>
            </div>
          )}

          <div className="max-h-[260px] overflow-y-auto divide-y divide-[#383531]/60">
            {games.map((g) => {
              const userIsWhite = g.userSide !== 'b';
              const opponent = userIsWhite ? g.black : g.white;
              const won =
                (userIsWhite && g.result === '1-0') || (!userIsWhite && g.result === '0-1');
              const draw = g.result === '1/2-1/2';
              const isCached = cachedIdSet.has(g.id);

              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onSelectGame(g)}
                  className="w-full flex items-center justify-between gap-2.5 px-4 py-2 hover:bg-[#2f2d29] transition-colors text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <TimeControlIcon timeClass={g.timeClass} />
                    <span
                      className={`w-2.5 h-2.5 rounded-[2px] shrink-0 ${
                        userIsWhite
                          ? 'bg-[#f1f1ef]'
                          : 'bg-[#211f1c] border border-[#5c5851]'
                      }`}
                      title={userIsWhite ? 'White' : 'Black'}
                    />
                    <AvatarSquare username={opponent.username} avatar={opponent.avatar} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[13px]">
                        <span className="font-medium text-[#f1f1ef] truncate">
                          {opponent.username}
                        </span>
                        {opponent.rating && (
                          <span className="tabular-nums text-[12px] text-[#8b8780]">
                            ({opponent.rating})
                          </span>
                        )}
                        {isCached && (
                          <span className="text-[11px] text-[#81b64c]">· Saved</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#8b8780] truncate">
                        {g.moveCount} moves · {formatRelativeDate(g.endTime)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-[3px] tabular-nums ${
                        draw
                          ? 'bg-[#383531] text-[#dcd9d2]'
                          : won
                            ? 'bg-[#81b64c]/20 text-[#98cc64]'
                            : 'bg-[#ca3431]/20 text-[#f27c79]'
                      }`}
                    >
                      {g.userSide ? (draw ? '½' : won ? 'Win' : 'Loss') : g.result}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#8b8780]" />
                  </div>
                </button>
              );
            })}
          </div>

          {remainingArchives.length > 0 && (
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => void handleLoadOlderMonth()}
              className="w-full py-2 border-t border-[#383531] bg-[#211f1c] hover:bg-[#2f2d29] text-xs font-medium text-[#b8b4ad] cursor-pointer"
            >
              {loadingOlder ? 'Loading...' : 'Load older month'}
            </button>
          )}
        </div>
      )}

      {/* Sample Games */}
      <div className="border-b border-[#383531]">
        <div className="px-4 py-2 bg-[#211f1c] border-b border-[#383531] text-[12px] font-semibold text-[#b8b4ad]">
          Sample Games
        </div>
        <div className="divide-y divide-[#383531]/60">
          {SAMPLE_GAMES.map((sg) => (
            <button
              key={sg.id}
              type="button"
              onClick={() => onSelectGame(sg)}
              className="w-full flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-[#2f2d29] transition-colors text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#f1f1ef] truncate">
                  {sg.white.username} vs {sg.black.username}
                </div>
                <div className="text-[11px] text-[#8b8780] truncate">
                  {sg.openingName} · {sg.moveCount} moves · {sg.result}
                </div>
              </div>
              <span className="text-xs font-semibold text-[#81b64c] shrink-0">
                {cachedIdSet.has(sg.id) ? 'Open' : 'Review'}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Saved Reviews (IndexedDB) */}
      {cachedReviews.length > 0 && (
        <div>
          <div className="px-4 py-2 bg-[#211f1c] border-b border-[#383531] text-[12px] font-semibold text-[#b8b4ad]">
            Recent Reviews
          </div>
          <div className="max-h-[180px] overflow-y-auto divide-y divide-[#383531]/60">
            {cachedReviews.map((c) => (
              <div
                key={c.gameId}
                onClick={() => onOpenCachedGame(c.gameId)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') onOpenCachedGame(c.gameId);
                }}
                className="w-full flex items-center justify-between gap-2 px-4 py-2 hover:bg-[#2f2d29] transition-colors text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#f1f1ef] truncate tabular-nums">
                    {c.whiteUsername} ({c.whiteAccuracy.toFixed(1)}%) vs {c.blackUsername} (
                    {c.blackAccuracy.toFixed(1)}%)
                  </div>
                  <div className="text-[11px] text-[#8b8780] truncate">
                    Depth {c.depth} · {c.openingName ?? `${c.moveCount} moves`} · {c.result}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => void handleDeleteCached(e, c.gameId)}
                  title="Remove from saved reviews"
                  className="p-1 rounded-[3px] text-[#8b8780] hover:text-[#f27c79] hover:bg-[#383531] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
