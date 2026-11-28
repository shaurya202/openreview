import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Flame,
  Zap,
  CalendarDays,
  Search,
  FileText,
  Sparkles,
  History,
  Trash2,
  Loader2,
  ShieldCheck,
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
      return <Zap className="w-3.5 h-3.5 text-[#e58f2a]" aria-label="Bullet" />;
    case 'blitz':
      return <Flame className="w-3.5 h-3.5 text-[#f0c15c]" aria-label="Blitz" />;
    case 'rapid':
      return <Clock className="w-3.5 h-3.5 text-[#81b64c]" aria-label="Rapid" />;
    case 'daily':
    case 'classical':
      return <CalendarDays className="w-3.5 h-3.5 text-[#7cb8e8]" aria-label="Daily/Classical" />;
    default:
      return <Clock className="w-3.5 h-3.5 text-[#9c968b]" />;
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

const AvatarCircle: React.FC<{ username: string; avatar?: string }> = ({ username, avatar }) => {
  const [err, setErr] = useState(false);
  const initial = (username || '?')[0].toUpperCase();
  return (
    <div className="w-9 h-9 rounded-lg bg-[#2b2926] border border-white/10 overflow-hidden flex items-center justify-center text-xs font-bold text-[#d8d4cc] shrink-0">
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

      // Lazily enrich opponent avatars strictly serially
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
    <div className={compact ? 'space-y-4' : 'max-w-5xl mx-auto w-full space-y-6'}>
      {/* Hero Banner when on home view */}
      {!compact && (
        <div className="rounded-2xl bg-[#1e1d1a] border border-white/10 p-5 sm:p-7">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#f5f3ef]">
                Diamond-Grade Chess Review, 100% In Your Browser
              </h1>
              <p className="text-sm text-[#a5a095] mt-1.5 max-w-2xl">
                Powered by Stockfish 19 Lite NNUE WASM, Lichess win-probability accuracy, and a
                deterministic tactical Coach—zero servers, zero LLM calls, $0.00 forever.
              </p>
            </div>

            <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9c968b]">
                Analysis Depth
              </span>
              <div className="inline-flex rounded-lg bg-[#141311] p-1 border border-white/10">
                {([
                  { depth: 14 as AnalysisDepth, label: 'Fast · 14' },
                  { depth: 16 as AnalysisDepth, label: 'Standard · 16' },
                  { depth: 18 as AnalysisDepth, label: 'Deep · 18' },
                ]).map((opt) => (
                  <button
                    key={opt.depth}
                    type="button"
                    onClick={() => onSelectDepth(opt.depth)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      selectedDepth === opt.depth
                        ? 'bg-[#81b64c] text-[#141411]'
                        : 'text-[#b5b0a6] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Importer Card */}
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/10 overflow-hidden">
        {/* Tabs */}
        <div className="flex border-b border-white/10 bg-[#181714]">
          {[
            { id: 'chesscom' as ImportTab, label: 'Chess.com Username' },
            { id: 'lichess' as ImportTab, label: 'Lichess User / URL' },
            { id: 'paste' as ImportTab, label: 'Paste PGN / URL' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setError(null);
              }}
              className={`flex-1 px-3 py-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                tab === item.id
                  ? 'border-[#81b64c] text-white bg-[#1e1d1a]'
                  : 'border-transparent text-[#9c968b] hover:text-[#e6e4de]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {tab === 'chesscom' && (
            <div className="space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runChessComLookup();
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8d887e] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={chessComUser}
                    onChange={(e) => setChessComUser(e.target.value)}
                    placeholder="Enter Chess.com username (e.g. Hikaru, MagnusCarlsen)..."
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#141311] border border-white/12 text-sm text-white placeholder-[#736e65] focus:outline-none focus:border-[#81b64c]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2.5 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] disabled:opacity-50 text-[#141411] font-bold text-sm transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Fetch Games
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9c968b]">
                <span>Quick lookup:</span>
                {['Hikaru', 'MagnusCarlsen', 'GothamChess', 'DanielNaroditsky'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void runChessComLookup(preset)}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/12 text-[#d8d4cc] transition-colors cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'lichess' && (
            <div className="space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runLichessLookup();
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8d887e] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={lichessInput}
                    onChange={(e) => setLichessInput(e.target.value)}
                    placeholder="Lichess username (e.g. DrNykterstein) or game URL (https://lichess.org/...)"
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#141311] border border-white/12 text-sm text-white placeholder-[#736e65] focus:outline-none focus:border-[#81b64c]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2.5 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] disabled:opacity-50 text-[#141411] font-bold text-sm transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Import
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9c968b]">
                <span>Quick lookup:</span>
                {['DrNykterstein', 'penguingim1', 'EricRosen'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void runLichessLookup(preset)}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/12 text-[#d8d4cc] transition-colors cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'paste' && (
            <form onSubmit={handlePasteImport} className="space-y-3">
              <textarea
                rows={5}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={`Paste completed PGN or a Lichess game URL (e.g. https://lichess.org/AbCdEfGh)...\nIdeal for games finished seconds ago before Chess.com archive caches update!`}
                className="w-full p-3 rounded-lg bg-[#141311] border border-white/12 font-mono text-xs text-[#eceae4] placeholder-[#736e65] focus:outline-none focus:border-[#81b64c]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[#9c968b]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#81b64c]" />
                  Fair-play compliant: only completed games are accepted.
                </span>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] disabled:opacity-50 text-[#141411] font-bold text-sm transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <FileText className="w-4 h-4" />
                  Review PGN / URL
                </button>
              </div>
            </form>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-[#ca3431]/15 border border-[#ca3431]/40 px-3 py-2.5 text-xs text-[#ffb0ae]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Chess.com Profile Banner + Recent Games Browser */}
          {games.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-white/10">
              {chessComProfile && (
                <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#161512] border border-white/8">
                  <div className="flex items-center gap-2.5">
                    <AvatarCircle
                      username={chessComProfile.username}
                      avatar={chessComProfile.avatar}
                    />
                    <div>
                      <div className="flex items-center gap-1.5">
                        {chessComProfile.title && (
                          <span className="text-[10px] font-extrabold px-1 rounded bg-[#8b2c2a] text-white">
                            {chessComProfile.title}
                          </span>
                        )}
                        <span className="font-bold text-sm text-white">
                          {chessComProfile.username}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#9c968b]">
                        Showing {games.length} recent finished games (serial archive fetch)
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="max-h-[340px] overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/8 bg-[#161512]">
                {games.map((g) => {
                  const userIsWhite = g.userSide !== 'b';
                  const opponent = userIsWhite ? g.black : g.white;
                  const player = userIsWhite ? g.white : g.black;
                  const won =
                    (userIsWhite && g.result === '1-0') ||
                    (!userIsWhite && g.result === '0-1');
                  const draw = g.result === '1/2-1/2';
                  const isCached = cachedIdSet.has(g.id);

                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => onSelectGame(g)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-white/[0.04] transition-colors text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TimeControlIcon timeClass={g.timeClass} />
                        <AvatarCircle username={opponent.username} avatar={opponent.avatar} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-2.5 h-2.5 rounded-xs shrink-0 border ${
                                userIsWhite
                                  ? 'bg-[#edece8] border-white/40'
                                  : 'bg-[#2b2926] border-white/30'
                              }`}
                              title={userIsWhite ? 'Played White' : 'Played Black'}
                            />
                            <span className="text-sm font-semibold text-[#f2f0ec] truncate">
                              vs {opponent.username}
                            </span>
                            {opponent.rating && (
                              <span className="text-xs font-mono text-[#9c968b]">
                                ({opponent.rating})
                              </span>
                            )}
                            {isCached && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#1baca6]/20 text-[#2ee5dc] border border-[#1baca6]/40">
                                0ms Cached
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#8d887e] truncate mt-0.5">
                            {g.openingName ? `${g.openingName} · ` : ''}
                            {g.moveCount} moves · {formatRelativeDate(g.endTime)}
                            {player.rating ? ` · You (${player.rating})` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                            draw
                              ? 'bg-white/10 text-[#d4d0c8]'
                              : won
                                ? 'bg-[#81b64c]/20 text-[#a6d156]'
                                : 'bg-[#ca3431]/20 text-[#ff8e8b]'
                          }`}
                        >
                          {g.userSide ? (draw ? 'Draw' : won ? 'Won' : 'Lost') : g.result}
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#7c776d]" />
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
                  className="w-full py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#d4d0c8] transition-colors cursor-pointer"
                >
                  {loadingOlder ? 'Loading older month...' : 'Load Older Month'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Cached Reviews & Sample Games Grid */}
      <div className={`grid gap-4 ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
        {/* Iconic Sample Games */}
        <div className="rounded-2xl bg-[#1e1d1a] border border-white/10 p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#9c968b] mb-3">
            <Sparkles className="w-3.5 h-3.5 text-[#1baca6]" />
            Instant Sample Games
          </div>
          <div className="space-y-2">
            {SAMPLE_GAMES.map((sg) => (
              <button
                key={sg.id}
                type="button"
                onClick={() => onSelectGame(sg)}
                className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#161512] hover:bg-white/[0.04] border border-white/6 transition-colors text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#f2f0ec] truncate">
                    {sg.white.username} vs {sg.black.username}
                  </div>
                  <div className="text-[11px] text-[#9c968b] truncate mt-0.5">
                    {sg.openingName} · {sg.moveCount} moves · {sg.result}
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#a6d156] shrink-0">
                  {cachedIdSet.has(sg.id) ? '0ms Open →' : 'Review →'}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Cached Reviews in IndexedDB */}
        <div className="rounded-2xl bg-[#1e1d1a] border border-white/10 p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#9c968b]">
              <History className="w-3.5 h-3.5 text-[#81b64c]" />
              Saved Reviews (IndexedDB · 0ms)
            </div>
          </div>

          {cachedReviews.length === 0 ? (
            <div className="text-xs text-[#8d887e] py-6 text-center rounded-xl bg-[#161512] border border-white/5">
              Completed game reviews are automatically saved here for instant 0ms reloading.
            </div>
          ) : (
            <div className="space-y-2 max-h-[210px] overflow-y-auto">
              {cachedReviews.map((c) => (
                <div
                  key={c.gameId}
                  onClick={() => onOpenCachedGame(c.gameId)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onOpenCachedGame(c.gameId);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#161512] hover:bg-white/[0.04] border border-white/6 transition-colors text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#f2f0ec] truncate">
                      {c.whiteUsername} ({c.whiteAccuracy.toFixed(1)}%) vs {c.blackUsername} (
                      {c.blackAccuracy.toFixed(1)}%)
                    </div>
                    <div className="text-[11px] text-[#8d887e] truncate mt-0.5">
                      Depth {c.depth} · {c.openingName ?? `${c.moveCount} moves`} · {c.result}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => void handleDeleteCached(e, c.gameId)}
                    title="Remove from cache"
                    className="p-1.5 rounded-md text-[#7c776d] hover:text-[#ff8e8b] hover:bg-white/5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
