import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { Chessboard, type ChessboardOptions, type Arrow } from 'react-chessboard';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  FlipVertical2,
  Pause,
  Play,
  PlusCircle,
  SkipForward,
  Volume2,
  VolumeX,
  Cpu,
  Zap,
  X,
} from 'lucide-react';
import type {
  AnalysisDepth,
  AnalyzedMove,
  Color,
  GameReviewResult,
  ImportedGame,
  MoveClassification,
  PositionEval,
} from './types/chess';
import { StockfishAnalyzer, detectEngineCapabilities } from './lib/stockfishEngine';
import { buildGameReview } from './lib/analysis';
import { getCachedReview, saveCachedReview } from './lib/cache';
import { formatPvWithNumbers, uciToMoveObj } from './lib/coach';
import { extractPgnReplayData } from './lib/pgn';
import { soundEngine, soundForSan } from './lib/sound';
import { EvalBar } from './components/EvalBar';
import { EvalGraph } from './components/EvalGraph';
import { PlayerStrip } from './components/PlayerStrip';
import { CoachCard, type RetryState, type VariationState } from './components/CoachCard';
import { ReportPanel } from './components/ReportPanel';
import { MoveList } from './components/MoveList';
import { ImporterPanel } from './components/ImporterPanel';
import { ClassificationBadge } from './components/ClassificationBadge';

type BoardThemeKey = 'green' | 'walnut' | 'slate';

const BOARD_THEMES: Record<
  BoardThemeKey,
  { name: string; light: string; dark: string; highlight: string }
> = {
  green: {
    name: 'Tournament',
    light: '#eeeed2',
    dark: '#769656',
    highlight: 'rgba(246, 246, 105, 0.48)',
  },
  walnut: {
    name: 'Walnut',
    light: '#f0d9b5',
    dark: '#b58863',
    highlight: 'rgba(255, 215, 70, 0.45)',
  },
  slate: {
    name: 'Slate',
    light: '#dee3e6',
    dark: '#788a99',
    highlight: 'rgba(130, 195, 236, 0.45)',
  },
};

export function App() {
  const [selectedDepth, setSelectedDepth] = useState<AnalysisDepth>(16);
  const [boardTheme, setBoardTheme] = useState<BoardThemeKey>('green');
  const [muted, setMuted] = useState(false);

  const [activeGame, setActiveGame] = useState<ImportedGame | null>(null);
  const [review, setReview] = useState<GameReviewResult | null>(null);
  const [livePositions, setLivePositions] = useState<PositionEval[]>([]);
  const [loadedFromCache, setLoadedFromCache] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [currentPly, setCurrentPly] = useState(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [activeTab, setActiveTab] = useState<'report' | 'moves'>('report');
  const [autoPlay, setAutoPlay] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  const [variation, setVariation] = useState<VariationState | null>(null);
  const [retry, setRetry] = useState<RetryState | null>(null);
  const [selectedRetrySquare, setSelectedRetrySquare] = useState<Square | null>(null);

  const analyzerRef = useRef<StockfishAnalyzer | null>(null);
  const reviewRunIdRef = useRef(0);
  const capabilities = useMemo(() => detectEngineCapabilities(), []);

  useEffect(() => {
    soundEngine.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    return () => {
      analyzerRef.current?.dispose();
    };
  }, []);

  const gameFens = useMemo(() => {
    if (!activeGame) {
      return {
        initialFen: new Chess().fen(),
        fens: [] as string[],
        movesVerbose: [] as Move[],
      };
    }
    const data = extractPgnReplayData(activeGame.pgn);
    return {
      initialFen: data.initialFen,
      fens: data.fens,
      movesVerbose: data.movesVerbose,
    };
  }, [activeGame]);

  const startReview = useCallback(
    async (game: ImportedGame, depth: AnalysisDepth, forceReanalyze = false) => {
      const runId = ++reviewRunIdRef.current;
      analyzerRef.current?.abort();
      setAutoPlay(false);
      setVariation(null);
      setRetry(null);
      setSelectedRetrySquare(null);
      setAnalysisError(null);
      setShowImportModal(false);

      const { fens } = extractPgnReplayData(game.pgn);
      setActiveGame(game);
      setOrientation(game.userSide === 'b' ? 'black' : 'white');
      setCurrentPly(0);
      setReview(null);
      setLivePositions([]);
      setLoadedFromCache(false);
      setIsAnalyzing(true);
      setProgress({ done: 0, total: fens.length });

      if (!forceReanalyze) {
        const cached = await getCachedReview(game.id, depth);
        if (runId !== reviewRunIdRef.current) return;
        if (cached) {
          setReview(cached);
          setLivePositions(cached.positions);
          setLoadedFromCache(true);
          setIsAnalyzing(false);
          setProgress({ done: cached.positions.length, total: cached.positions.length });
          return;
        }
      }

      if (!analyzerRef.current) {
        analyzerRef.current = new StockfishAnalyzer();
      }

      try {
        const positions = await analyzerRef.current.analyzeGame({
          pgn: game.pgn,
          depth,
          onProgress: (done, total, latestEval) => {
            if (runId !== reviewRunIdRef.current) return;
            setProgress({ done, total });
            setLivePositions((prev) => {
              const next = [...prev];
              next[done - 1] = latestEval;
              return next;
            });
          },
        });

        if (runId !== reviewRunIdRef.current) return;
        const built = buildGameReview({ game, depth, positions });
        setReview(built);
        setLivePositions(positions);
        setIsAnalyzing(false);
        await saveCachedReview(built);
      } catch (err) {
        if (runId !== reviewRunIdRef.current) return;
        if (err instanceof Error && err.message === 'Analysis aborted') {
          return;
        }
        setIsAnalyzing(false);
        setAnalysisError(
          err instanceof Error ? err.message : 'Stockfish analysis encountered an error.'
        );
      }
    },
    []
  );

  const handleOpenCachedGame = useCallback(async (gameId: string) => {
    const runId = ++reviewRunIdRef.current;
    analyzerRef.current?.abort();
    const cached = await getCachedReview(gameId);
    if (runId !== reviewRunIdRef.current || !cached) return;

    setAutoPlay(false);
    setVariation(null);
    setRetry(null);
    setSelectedRetrySquare(null);
    setAnalysisError(null);
    setShowImportModal(false);

    setActiveGame(cached.game);
    setSelectedDepth(cached.depth);
    setOrientation(cached.game.userSide === 'b' ? 'black' : 'white');
    setReview(cached);
    setLivePositions(cached.positions);
    setLoadedFromCache(true);
    setIsAnalyzing(false);
    setProgress({ done: cached.positions.length, total: cached.positions.length });
    setCurrentPly(0);
  }, []);

  const handleReturnHome = useCallback(() => {
    reviewRunIdRef.current++;
    analyzerRef.current?.abort();
    setAutoPlay(false);
    setVariation(null);
    setRetry(null);
    setSelectedRetrySquare(null);
    setAnalysisError(null);
    setShowImportModal(false);
    setIsAnalyzing(false);
    setLoadedFromCache(false);
    setReview(null);
    setLivePositions([]);
    setActiveGame(null);
    setCurrentPly(0);
  }, []);

  const totalPlies = gameFens.fens.length > 0 ? gameFens.fens.length - 1 : 0;

  const jumpToPly = useCallback(
    (nextPly: number, playAudio = true) => {
      const clamped = Math.max(0, Math.min(totalPlies, nextPly));
      setVariation(null);
      setRetry(null);
      setSelectedRetrySquare(null);
      setCurrentPly(clamped);
      if (clamped >= totalPlies) {
        setAutoPlay(false);
      }

      if (playAudio && clamped > 0) {
        const analyzed = review?.moves[clamped - 1];
        if (analyzed) {
          if (analyzed.classification === 'brilliant') {
            soundEngine.play('brilliant');
          } else if (analyzed.classification === 'blunder') {
            soundEngine.play('blunder');
          } else {
            soundEngine.play(
              soundForSan(
                analyzed.san,
                Boolean(analyzed.captured),
                analyzed.flags.includes('k') || analyzed.flags.includes('q')
              )
            );
          }
        } else {
          soundEngine.play('move');
        }
      }
    },
    [totalPlies, review]
  );

  const handleJumpToNextMistake = useCallback(() => {
    if (!review) return;
    const isCritical = (c: MoveClassification) =>
      c === 'blunder' || c === 'mistake' || c === 'miss';
    const next = review.moves.find((m) => m.ply > currentPly && isCritical(m.classification));
    const target = next ?? review.moves.find((m) => isCritical(m.classification));
    if (target) {
      jumpToPly(target.ply);
    }
  }, [review, currentPly, jumpToPly]);

  const handleJumpToClassification = useCallback(
    (color: Color, classification: MoveClassification) => {
      if (!review) return;
      const next = review.moves.find(
        (m) => m.ply > currentPly && m.color === color && m.classification === classification
      );
      const fallback = review.moves.find(
        (m) => m.color === color && m.classification === classification
      );
      const target = next ?? fallback;
      if (target) {
        jumpToPly(target.ply);
      }
    },
    [review, currentPly, jumpToPly]
  );

  // Auto-play timer
  useEffect(() => {
    if (!autoPlay || currentPly >= totalPlies) return;
    const id = setTimeout(() => {
      jumpToPly(currentPly + 1, true);
    }, 950);
    return () => clearTimeout(id);
  }, [autoPlay, currentPly, totalPlies, jumpToPly]);

  // Variation helpers
  const activeMove: AnalyzedMove | null =
    review && currentPly > 0 ? review.moves[currentPly - 1] ?? null : null;

  const handleShowRefutation = useCallback(() => {
    if (!activeMove) return;
    setAutoPlay(false);
    setRetry(null);

    const pv = activeMove.refutationPvUci.slice(0, 4);
    const baseFen = activeMove.fenAfter;
    if (pv.length === 0) return;

    const fmt = formatPvWithNumbers(baseFen, pv, 4);
    setVariation({
      active: true,
      label: 'Why It Fails · Opponent Refutation',
      baseFen,
      pvUci: pv,
      stepIndex: 1,
      sanMoves: fmt.sanMoves,
    });
    soundEngine.play('move');
  }, [activeMove]);

  const handlePlayBestLine = useCallback(() => {
    if (!activeMove) return;
    setAutoPlay(false);
    setRetry(null);

    const pv = activeMove.bestPvUci.slice(0, 4);
    const baseFen = activeMove.fenBefore;
    if (pv.length === 0) return;

    const fmt = formatPvWithNumbers(baseFen, pv, 4);
    setVariation({
      active: true,
      label: 'Best Engine Line',
      baseFen,
      pvUci: pv,
      stepIndex: 1,
      sanMoves: fmt.sanMoves,
    });
    soundEngine.play('move');
  }, [activeMove]);

  const handleStepVariation = useCallback(
    (delta: number) => {
      setVariation((prev) => {
        if (!prev) return prev;
        const nextIdx = Math.max(0, Math.min(prev.pvUci.length, prev.stepIndex + delta));
        if (nextIdx !== prev.stepIndex) {
          soundEngine.play('move');
        }
        return { ...prev, stepIndex: nextIdx };
      });
    },
    []
  );

  // Retry Mistake helpers
  const handleStartRetry = useCallback(() => {
    if (!activeMove) return;
    setAutoPlay(false);
    setVariation(null);
    setSelectedRetrySquare(null);
    setRetry({
      active: true,
      targetPly: activeMove.ply,
      status: 'prompt',
      feedback: `What should ${activeMove.color === 'w' ? 'White' : 'Black'} play here instead of ${activeMove.san}? Drag or click a piece to move.`,
      attempts: 0,
    });
  }, [activeMove]);

  const attemptRetryMove = useCallback(
    (sourceSquare: string, targetSquare: string): boolean => {
      if (!retry?.active || !activeMove || retry.status === 'solved' || retry.status === 'revealed') {
        return false;
      }

      const evalBefore = review?.positions[activeMove.ply - 1];
      const acceptedMoves = new Set<string>();
      if (activeMove.bestMoveUci) acceptedMoves.add(activeMove.bestMoveUci);

      // Also accept MultiPV 2 if practically equivalent (within 1.5% win probability)
      if (evalBefore && evalBefore.lines.length >= 2) {
        const l1 = evalBefore.lines[0];
        const l2 = evalBefore.lines[1];
        if (Math.abs(l1.scoreCp - l2.scoreCp) <= 35 && l2.pv[0]) {
          acceptedMoves.add(l2.pv[0]);
        }
      }

      const chess = new Chess(activeMove.fenBefore);
      const candidates = chess
        .moves({ verbose: true })
        .filter((m) => m.from === sourceSquare && m.to === targetSquare);
      if (candidates.length === 0) return false;

      const matchedCandidate = candidates.find((m) =>
        acceptedMoves.has(`${m.from}${m.to}${m.promotion ?? ''}`)
      );
      const chosen =
        matchedCandidate ??
        candidates.find((m) => !m.promotion || m.promotion === 'q') ??
        candidates[0];

      const playedMove = chess.move(chosen);
      if (!playedMove) return false;

      const playedUci = `${playedMove.from}${playedMove.to}${playedMove.promotion ?? ''}`;

      if (acceptedMoves.has(playedUci) || playedUci === activeMove.bestMoveUci) {
        soundEngine.play('success');
        setRetry({
          ...retry,
          status: 'solved',
          feedback: `Spot on! ${playedMove.san} is the best move in this position.`,
          attempts: retry.attempts + 1,
          solvedMoveUci: playedUci,
        });
        setSelectedRetrySquare(null);
        return true;
      }

      soundEngine.play('blunder');
      setRetry({
        ...retry,
        status: 'wrong',
        feedback: `Not quite (${playedMove.san})—${activeMove.coach.hint}`,
        attempts: retry.attempts + 1,
      });
      setSelectedRetrySquare(null);
      return false;
    },
    [retry, activeMove, review]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!activeGame) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setAutoPlay(false);
        if (variation?.active) {
          handleStepVariation(-1);
        } else {
          jumpToPly(currentPly - 1);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setAutoPlay(false);
        if (variation?.active) {
          handleStepVariation(1);
        } else {
          jumpToPly(currentPly + 1);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAutoPlay(false);
        jumpToPly(0, false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAutoPlay(false);
        jumpToPly(totalPlies, false);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleJumpToNextMistake();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (variation?.active) {
          handleStepVariation(1);
        } else {
          setAutoPlay((p) => !p);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeGame,
    currentPly,
    totalPlies,
    variation,
    jumpToPly,
    handleStepVariation,
    handleJumpToNextMistake,
  ]);

  // Compute displayed FEN, last-move squares, arrows, and destination badge
  const boardDisplay = useMemo(() => {
    // 1. Variation playback board state
    if (variation?.active) {
      const c = new Chess(variation.baseFen);
      let lastFrom: string | null = null;
      let lastTo: string | null = null;
      for (let i = 0; i < variation.stepIndex; i++) {
        const uci = variation.pvUci[i];
        if (!uci) break;
        const m = c.move(uciToMoveObj(uci));
        if (m) {
          lastFrom = m.from;
          lastTo = m.to;
        }
      }
      const nextUci = variation.pvUci[variation.stepIndex];
      const arrows: Arrow[] =
        nextUci && nextUci.length >= 4
          ? [
              {
                startSquare: nextUci.slice(0, 2),
                endSquare: nextUci.slice(2, 4),
                color: 'rgba(129, 182, 76, 0.85)',
              },
            ]
          : [];

      return {
        fen: c.fen(),
        lastFrom,
        lastTo,
        arrows,
        badgeSquare: null as string | null,
        badgeClassification: null as MoveClassification | null,
      };
    }

    // 2. Retry Mistake board state
    if (retry?.active && activeMove) {
      let fen = activeMove.fenBefore;
      const arrows: Arrow[] = [];

      const displayMoveUci =
        retry.status === 'solved'
          ? (retry.solvedMoveUci ?? activeMove.bestMoveUci)
          : retry.status === 'revealed'
            ? activeMove.bestMoveUci
            : null;

      if (displayMoveUci && displayMoveUci.length >= 4) {
        const c = new Chess(activeMove.fenBefore);
        const m = c.move(uciToMoveObj(displayMoveUci));
        if (m) {
          fen = c.fen();
        }
        arrows.push({
          startSquare: displayMoveUci.slice(0, 2),
          endSquare: displayMoveUci.slice(2, 4),
          color: 'rgba(129, 182, 76, 0.9)',
        });
      }

      return {
        fen,
        lastFrom: null,
        lastTo: null,
        arrows,
        badgeSquare: null as string | null,
        badgeClassification: null as MoveClassification | null,
      };
    }

    // 3. Normal game review state
    const fen = gameFens.fens[currentPly] ?? gameFens.initialFen;
    const moveObj = currentPly > 0 ? gameFens.movesVerbose[currentPly - 1] : null;
    const lastFrom = moveObj ? moveObj.from : null;
    const lastTo = moveObj ? moveObj.to : null;

    const arrows: Arrow[] = [];
    if (activeMove) {
      if (activeMove.bestMoveUci && activeMove.bestMoveUci.length >= 4) {
        arrows.push({
          startSquare: activeMove.bestMoveUci.slice(0, 2),
          endSquare: activeMove.bestMoveUci.slice(2, 4),
          color: 'rgba(129, 182, 76, 0.88)',
        });
      }

      const isBadMove =
        activeMove.classification === 'blunder' ||
        activeMove.classification === 'mistake' ||
        activeMove.classification === 'miss' ||
        activeMove.classification === 'inaccuracy';

      if (isBadMove && activeMove.refutationPvUci[0] && activeMove.refutationPvUci[0].length >= 4) {
        arrows.push({
          startSquare: activeMove.refutationPvUci[0].slice(0, 2),
          endSquare: activeMove.refutationPvUci[0].slice(2, 4),
          color:
            activeMove.classification === 'inaccuracy'
              ? 'rgba(240, 193, 92, 0.85)'
              : 'rgba(224, 90, 71, 0.88)',
        });
      }
    }

    return {
      fen,
      lastFrom,
      lastTo,
      arrows,
      badgeSquare: activeMove ? activeMove.to : null,
      badgeClassification: activeMove ? activeMove.classification : null,
    };
  }, [variation, retry, activeMove, gameFens, currentPly]);

  const currentEval: PositionEval | null =
    review?.positions[currentPly] ?? livePositions[currentPly] ?? null;

  const boardChess = useMemo(() => new Chess(boardDisplay.fen), [boardDisplay.fen]);
  const theme = BOARD_THEMES[boardTheme];

  const retryLegalTargets = useMemo(() => {
    const map = new Map<string, boolean>();
    if (!retry?.active || retry.status === 'solved' || retry.status === 'revealed') {
      return map;
    }
    if (!selectedRetrySquare) return map;
    const moves = boardChess.moves({ square: selectedRetrySquare, verbose: true });
    for (const m of moves) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [retry, selectedRetrySquare, boardChess]);

  const chessboardOptions: ChessboardOptions = useMemo(() => {
    const canInteract = Boolean(
      retry?.active && retry.status !== 'solved' && retry.status !== 'revealed'
    );

    return {
      id: 'openreview-board',
      position: boardDisplay.fen,
      boardOrientation: orientation,
      animationDurationInMs: 180,
      showAnimations: true,
      allowDragging: canInteract,
      arrows: boardDisplay.arrows,
      lightSquareStyle: { backgroundColor: theme.light },
      darkSquareStyle: { backgroundColor: theme.dark },
      boardStyle: {
        borderRadius: '6px',
        boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
      },
      onPieceDrop: ({ sourceSquare, targetSquare }) => {
        if (!targetSquare) return false;
        return attemptRetryMove(sourceSquare, targetSquare);
      },
      onSquareClick: ({ square }) => {
        if (!canInteract) return;
        if (selectedRetrySquare) {
          if (selectedRetrySquare === square) {
            setSelectedRetrySquare(null);
            return;
          }
          const moved = attemptRetryMove(selectedRetrySquare, square);
          if (!moved) {
            const p = boardChess.get(square as Square);
            if (p && p.color === boardChess.turn()) {
              setSelectedRetrySquare(square as Square);
            } else {
              setSelectedRetrySquare(null);
            }
          }
        } else {
          const p = boardChess.get(square as Square);
          if (p && p.color === boardChess.turn()) {
            setSelectedRetrySquare(square as Square);
          }
        }
      },
      squareRenderer: ({ square, children }) => {
        const isLastHighlight =
          square === boardDisplay.lastFrom || square === boardDisplay.lastTo;
        const isRetrySelected = canInteract && square === selectedRetrySquare;
        const hasLegalTarget = canInteract && retryLegalTargets.has(square);
        const isCaptureTarget = retryLegalTargets.get(square) === true;
        const showBadge =
          square === boardDisplay.badgeSquare && boardDisplay.badgeClassification;

        return (
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '100%',
              backgroundColor: isRetrySelected
                ? 'rgba(129, 182, 76, 0.5)'
                : isLastHighlight
                  ? theme.highlight
                  : undefined,
            }}
          >
            {children}
            {hasLegalTarget && (
              <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                {isCaptureTarget ? (
                  <span className="w-[84%] h-[84%] rounded-full border-[4px] border-black/25" />
                ) : (
                  <span className="w-[28%] h-[28%] rounded-full bg-black/25" />
                )}
              </div>
            )}
            {showBadge && boardDisplay.badgeClassification && (
              <div className="pointer-events-none absolute top-[2px] right-[2px] z-30">
                <ClassificationBadge
                  classification={boardDisplay.badgeClassification}
                  size="sm"
                />
              </div>
            )}
          </div>
        );
      },
    };
  }, [
    boardDisplay,
    orientation,
    theme,
    retry,
    selectedRetrySquare,
    retryLegalTargets,
    boardChess,
    attemptRetryMove,
  ]);

  const topPlayer =
    activeGame && (orientation === 'white' ? activeGame.black : activeGame.white);
  const bottomPlayer =
    activeGame && (orientation === 'white' ? activeGame.white : activeGame.black);
  const topColor: Color = orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = orientation === 'white' ? 'w' : 'b';

  const progressPct =
    progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const activeDepth = isAnalyzing ? selectedDepth : review?.depth;

  return (
    <div className="min-h-screen flex flex-col bg-[#161512] text-[#eae8e4]">
      {/* Top Studio Navbar */}
      <header className="border-b border-white/8 bg-[#1b1a17]/95 backdrop-blur sticky top-0 z-40">
        <div className="max-w-[1360px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleReturnHome}
              title="Return to OpenReview Home"
              className="flex items-center gap-2.5 text-left cursor-pointer"
            >
              <span className="w-8 h-8 rounded-lg bg-[#81b64c] text-[#141411] flex items-center justify-center shadow-sm">
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                  <path d="M19 22H5v-2h14v2M17.16 8.26A4.96 4.96 0 0 0 13 6V4h2V2H9v2h2v2a4.96 4.96 0 0 0-4.16 2.26L4.5 11.77l2.58 1.54L8.5 11h7l1.42 2.31 2.58-1.54-2.34-3.51M8 13l-1.5 5h11L16 13H8z" />
                </svg>
              </span>
              <div>
                <span className="font-extrabold text-base tracking-tight text-white">
                  OpenReview
                </span>
                <span className="hidden sm:inline-block ml-2 text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/6 text-[#a5a095]">
                  $0 · Client-Side
                </span>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Engine capability indicator */}
            <div
              className="hidden md:inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-white/5 border border-white/8 text-[#a5a095]"
              title={
                capabilities.crossOriginIsolated
                  ? 'Cross-origin isolated: Stockfish Multi-Thread active'
                  : 'Single-thread Lite NNUE WASM: zero COEP headers so Chess.com avatars always load'
              }
            >
              <Cpu className="w-3.5 h-3.5 text-[#81b64c]" />
              <span>
                SF19 Lite ·{' '}
                {capabilities.variant === 'lite-mt'
                  ? `${capabilities.threads} Threads`
                  : '1T Avatar-Safe'}
              </span>
            </div>

            {/* Board Theme Selector */}
            <select
              aria-label="Board theme"
              value={boardTheme}
              onChange={(e) => setBoardTheme(e.target.value as BoardThemeKey)}
              className="text-xs px-2 py-1.5 rounded-lg bg-[#25231f] border border-white/10 text-[#dcd9d0] focus:outline-none cursor-pointer"
            >
              {Object.entries(BOARD_THEMES).map(([k, val]) => (
                <option key={k} value={k}>
                  {val.name}
                </option>
              ))}
            </select>

            {/* Mute Toggle */}
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              title={muted ? 'Unmute sounds' : 'Mute sounds'}
              className="p-2 rounded-lg bg-[#25231f] hover:bg-[#302d28] border border-white/10 text-[#dcd9d0] transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {activeGame && (
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg bg-[#81b64c] hover:bg-[#91c75b] text-[#141411] transition-colors cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Import Game
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Body */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-3 sm:px-5 py-4 sm:py-6">
        {!activeGame ? (
          <ImporterPanel
            selectedDepth={selectedDepth}
            onSelectDepth={setSelectedDepth}
            onSelectGame={(g) => void startReview(g, selectedDepth)}
            onOpenCachedGame={(id) => void handleOpenCachedGame(id)}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_430px] xl:grid-cols-[minmax(0,1fr)_470px] gap-5 items-start">
            {/* LEFT: Players, Eval Bar, Board, Transport Controls */}
            <div className="flex flex-col items-center w-full">
              <div className="w-full max-w-[600px] space-y-2">
                {topPlayer && (
                  <PlayerStrip
                    player={topPlayer}
                    color={topColor}
                    fen={boardDisplay.fen}
                    accuracy={
                      review
                        ? topColor === 'w'
                          ? review.white.accuracy
                          : review.black.accuracy
                        : undefined
                    }
                    isActiveTurn={boardChess.turn() === topColor}
                    isWinner={
                      (topColor === 'w' && activeGame.result === '1-0') ||
                      (topColor === 'b' && activeGame.result === '0-1')
                    }
                  />
                )}

                {/* Eval Bar + Chessboard */}
                <div className="flex items-stretch gap-2.5 w-full">
                  <div className="flex shrink-0">
                    <EvalBar
                      evalWhiteCp={currentEval?.evalWhiteCp ?? 0}
                      mateWhite={currentEval?.mateWhite ?? null}
                      orientation={orientation}
                      isCheckmate={boardChess.isCheckmate()}
                      turn={boardChess.turn()}
                    />
                  </div>
                  <div className="flex-1 aspect-square min-w-0">
                    <Chessboard options={chessboardOptions} />
                  </div>
                </div>

                {bottomPlayer && (
                  <PlayerStrip
                    player={bottomPlayer}
                    color={bottomColor}
                    fen={boardDisplay.fen}
                    accuracy={
                      review
                        ? bottomColor === 'w'
                          ? review.white.accuracy
                          : review.black.accuracy
                        : undefined
                    }
                    isActiveTurn={boardChess.turn() === bottomColor}
                    isWinner={
                      (bottomColor === 'w' && activeGame.result === '1-0') ||
                      (bottomColor === 'b' && activeGame.result === '0-1')
                    }
                  />
                )}

                {/* Navigation Controls Bar */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAutoPlay(false);
                        jumpToPly(0, false);
                      }}
                      disabled={currentPly === 0 && !variation?.active && !retry?.active}
                      title="Start (Up Arrow)"
                      className="p-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] disabled:opacity-35 border border-white/8 text-[#e6e4de] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronFirst className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoPlay(false);
                        if (variation?.active) handleStepVariation(-1);
                        else jumpToPly(currentPly - 1);
                      }}
                      disabled={currentPly === 0 && !variation?.active}
                      title="Previous Move (Left Arrow)"
                      className="px-3 py-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] disabled:opacity-35 border border-white/8 text-[#e6e4de] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoPlay((p) => !p)}
                      title="Play / Pause (Space)"
                      className="p-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] border border-white/8 text-[#e6e4de] cursor-pointer"
                    >
                      {autoPlay ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoPlay(false);
                        if (variation?.active) handleStepVariation(1);
                        else jumpToPly(currentPly + 1);
                      }}
                      disabled={currentPly >= totalPlies && !variation?.active}
                      title="Next Move (Right Arrow)"
                      className="px-3 py-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] disabled:opacity-35 border border-white/8 text-[#e6e4de] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoPlay(false);
                        jumpToPly(totalPlies, false);
                      }}
                      disabled={currentPly === totalPlies}
                      title="End (Down Arrow)"
                      className="p-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] disabled:opacity-35 border border-white/8 text-[#e6e4de] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLast className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {review && (
                      <button
                        type="button"
                        onClick={handleJumpToNextMistake}
                        title="Jump to next Mistake/Blunder (n)"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] border border-white/8 text-[#f5a13b] cursor-pointer"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Next Mistake</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                      title="Flip Board (f)"
                      className="p-2 rounded-lg bg-[#22201d] hover:bg-[#2d2b27] border border-white/8 text-[#e6e4de] cursor-pointer"
                    >
                      <FlipVertical2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT: Progress, Coach Card, Eval Graph, Report / Moves Tabs */}
            <div className="space-y-3">
              {/* Analysis Depth & Cache Status Strip */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#1e1d1a] border border-white/10 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {analysisError ? (
                    <span className="font-semibold text-[#ff8e8b]">
                      Analysis failed
                    </span>
                  ) : loadedFromCache ? (
                    <span className="inline-flex items-center gap-1 font-bold text-[#2ee5dc]">
                      <Zap className="w-3.5 h-3.5" />
                      Loaded from IndexedDB (0ms)
                    </span>
                  ) : isAnalyzing ? (
                    <span className="font-semibold text-[#a6d156]">
                      Analyzing · Depth {selectedDepth}
                    </span>
                  ) : review ? (
                    <span className="font-semibold text-[#cfcbc2]">
                      Reviewed · Depth {review.depth}
                    </span>
                  ) : (
                    <span className="font-semibold text-[#9c968b]">
                      Analysis stopped
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {([14, 16, 18] as AnalysisDepth[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setSelectedDepth(d);
                        if (activeGame && (review?.depth !== d || !isAnalyzing)) {
                          void startReview(activeGame, d);
                        }
                      }}
                      className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                        activeDepth === d
                          ? 'bg-[#81b64c] text-[#141411]'
                          : 'bg-white/5 text-[#9c968b] hover:text-white'
                      }`}
                    >
                      D{d}
                    </button>
                  ))}
                </div>
              </div>

              {/* Real-Time Stockfish Progress Bar */}
              {isAnalyzing && (
                <div className="rounded-xl bg-[#1e1d1a] border border-[#81b64c]/30 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#e6e4de]">
                      Evaluating position {progress.done} / {progress.total}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#a6d156]">{progressPct}%</span>
                      <button
                        type="button"
                        onClick={() => {
                          reviewRunIdRef.current++;
                          analyzerRef.current?.abort();
                          setIsAnalyzing(false);
                        }}
                        className="text-[11px] px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[#d4d0c8] cursor-pointer"
                      >
                        Stop
                      </button>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#141311] overflow-hidden">
                    <div
                      className="h-full bg-[#81b64c] transition-all duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {analysisError && (
                <div className="rounded-xl bg-[#ca3431]/15 border border-[#ca3431]/40 p-3 text-xs text-[#ffb0ae]">
                  {analysisError}
                </div>
              )}

              {/* Coach Explanation Card */}
              <CoachCard
                move={activeMove}
                positionEval={currentEval}
                openingName={review?.openingName ?? activeGame.openingName}
                openingEco={review?.openingEco ?? activeGame.eco}
                variation={variation}
                retry={retry}
                isAnalyzing={isAnalyzing}
                onShowRefutation={handleShowRefutation}
                onPlayBestLine={handlePlayBestLine}
                onExitVariation={() => setVariation(null)}
                onStepVariation={handleStepVariation}
                onStartRetry={handleStartRetry}
                onCancelRetry={() => {
                  setRetry(null);
                  setSelectedRetrySquare(null);
                }}
                onRevealRetry={() => {
                  if (!retry || !activeMove) return;
                  setRetry({
                    ...retry,
                    status: 'revealed',
                    feedback: `Best move was ${activeMove.bestMoveSan ?? activeMove.bestMoveUci}. ${activeMove.coach.summary}`,
                  });
                }}
                onNextMistake={handleJumpToNextMistake}
              />

              {/* Evaluation Area Graph */}
              {(review?.positions.length || livePositions.length > 1) && (
                <EvalGraph
                  positions={
                    review?.positions ??
                    livePositions.map(
                      (p, i) =>
                        p ?? {
                          fen: gameFens.fens[i] ?? '',
                          depth: selectedDepth,
                          lines: [],
                          bestMoveUci: null,
                          evalWhiteCp: 0,
                          mateWhite: null,
                          winPctMover: 50,
                          winPctWhite: 50,
                        }
                    )
                  }
                  moves={review?.moves ?? []}
                  currentPly={currentPly}
                  onSelectPly={(ply) => jumpToPly(ply, false)}
                />
              )}

              {/* Report / Move List Switcher */}
              <div className="rounded-xl bg-[#1e1d1a] border border-white/10 overflow-hidden">
                <div className="grid grid-cols-2 border-b border-white/10 bg-[#181714]">
                  <button
                    type="button"
                    onClick={() => setActiveTab('report')}
                    className={`py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                      activeTab === 'report'
                        ? 'border-[#81b64c] text-white bg-[#1e1d1a]'
                        : 'border-transparent text-[#9c968b] hover:text-white'
                    }`}
                  >
                    Game Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('moves')}
                    className={`py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                      activeTab === 'moves'
                        ? 'border-[#81b64c] text-white bg-[#1e1d1a]'
                        : 'border-transparent text-[#9c968b] hover:text-white'
                    }`}
                  >
                    Move List ({Math.ceil(totalPlies)})
                  </button>
                </div>

                <div className="p-3">
                  {activeTab === 'report' ? (
                    review ? (
                      <ReportPanel
                        review={review}
                        onJumpToClassification={handleJumpToClassification}
                      />
                    ) : (
                      <div className="py-10 text-center text-xs text-[#9c968b]">
                        {isAnalyzing
                          ? 'Full accuracy & classification breakdown will appear once analysis completes.'
                          : 'Select a depth above to run Stockfish analysis.'}
                      </div>
                    )
                  ) : review ? (
                    <MoveList
                      moves={review.moves}
                      currentPly={currentPly}
                      openingEco={review.openingEco}
                      openingName={review.openingName}
                      onSelectPly={(ply) => jumpToPly(ply)}
                    />
                  ) : (
                    /* Pre-analysis clickable move list */
                    <div className="max-h-[340px] overflow-y-auto divide-y divide-white/5 rounded-xl bg-[#1a1916] border border-white/8">
                      {Array.from({ length: Math.ceil(gameFens.movesVerbose.length / 2) }).map(
                        (_, rowIdx) => {
                          const wPly = rowIdx * 2 + 1;
                          const bPly = rowIdx * 2 + 2;
                          const wMove = gameFens.movesVerbose[wPly - 1] as
                            | { san: string }
                            | undefined;
                          const bMove = gameFens.movesVerbose[bPly - 1] as
                            | { san: string }
                            | undefined;
                          return (
                            <div
                              key={rowIdx}
                              className="grid grid-cols-[40px_1fr_1fr] items-center text-xs"
                            >
                              <span className="font-mono text-[11px] text-[#7c776d] px-2.5 py-1.5 bg-black/15">
                                {rowIdx + 1}.
                              </span>
                              <button
                                type="button"
                                onClick={() => jumpToPly(wPly)}
                                className={`px-2.5 py-1.5 text-left font-mono cursor-pointer ${
                                  currentPly === wPly
                                    ? 'bg-[#81b64c]/25 text-white font-bold'
                                    : 'hover:bg-white/5 text-[#dedbd4]'
                                }`}
                              >
                                {wMove?.san}
                              </button>
                              {bMove ? (
                                <button
                                  type="button"
                                  onClick={() => jumpToPly(bPly)}
                                  className={`px-2.5 py-1.5 text-left font-mono cursor-pointer ${
                                    currentPly === bPly
                                      ? 'bg-[#81b64c]/25 text-white font-bold'
                                      : 'hover:bg-white/5 text-[#dedbd4]'
                                  }`}
                                >
                                  {bMove.san}
                                </button>
                              ) : (
                                <span />
                              )}
                            </div>
                          );
                        }
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Keyboard shortcut legend */}
              <div className="hidden sm:flex items-center justify-center gap-3 text-[11px] text-[#7c776d]">
                <span>←/→ Step</span>
                <span>·</span>
                <span>↑/↓ Start/End</span>
                <span>·</span>
                <span>n Next Mistake</span>
                <span>·</span>
                <span>f Flip</span>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Import Modal when switching games */}
      {showImportModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={() => setShowImportModal(false)}
        >
          <div
            className="w-full max-w-3xl bg-[#181714] border border-white/15 rounded-2xl p-4 sm:p-5 shadow-2xl my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-white">Import Another Game</h2>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[#c9c4ba] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ImporterPanel
              compact
              selectedDepth={selectedDepth}
              onSelectDepth={setSelectedDepth}
              onSelectGame={(g) => void startReview(g, selectedDepth)}
              onOpenCachedGame={(id) => void handleOpenCachedGame(id)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
