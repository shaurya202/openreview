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
  Plus,
  SkipForward,
  Volume2,
  VolumeX,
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
import { StockfishAnalyzer } from './lib/stockfishEngine';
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

const START_FEN = new Chess().fen();

export function App() {
  const [selectedDepth, setSelectedDepth] = useState<AnalysisDepth>(16);
  const [boardTheme, setBoardTheme] = useState<BoardThemeKey>('green');
  const [muted, setMuted] = useState(false);

  const [activeGame, setActiveGame] = useState<ImportedGame | null>(null);
  const [review, setReview] = useState<GameReviewResult | null>(null);
  const [livePositions, setLivePositions] = useState<(PositionEval | null)[]>([]);
  const [loadedFromCache, setLoadedFromCache] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
    workersUsed: number;
  }>({ done: 0, total: 0, workersUsed: 1 });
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
        initialFen: START_FEN,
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
      setLivePositions(new Array<PositionEval | null>(fens.length).fill(null));
      setLoadedFromCache(false);
      setIsAnalyzing(true);
      setProgress({
        done: 0,
        total: fens.length,
        workersUsed: analyzerRef.current?.getPoolSize() ?? 1,
      });

      if (!forceReanalyze) {
        const cached = await getCachedReview(game.id, depth);
        if (runId !== reviewRunIdRef.current) return;
        if (cached) {
          setReview(cached);
          setLivePositions(cached.positions);
          setLoadedFromCache(true);
          setIsAnalyzing(false);
          setProgress({
            done: cached.positions.length,
            total: cached.positions.length,
            workersUsed: 1,
          });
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
          onProgress: ({ done, total, index, latestEval, workersUsed }) => {
            if (runId !== reviewRunIdRef.current) return;
            setProgress({ done, total, workersUsed });
            setLivePositions((prev) => {
              const next = prev.length === total ? [...prev] : new Array<PositionEval | null>(total).fill(null);
              next[index] = latestEval;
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
    setProgress({ done: cached.positions.length, total: cached.positions.length, workersUsed: 1 });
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

  useEffect(() => {
    if (!autoPlay || currentPly >= totalPlies) return;
    const id = setTimeout(() => {
      jumpToPly(currentPly + 1, true);
    }, 950);
    return () => clearTimeout(id);
  }, [autoPlay, currentPly, totalPlies, jumpToPly]);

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
      label: 'Opponent Refutation',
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

  const handleStepVariation = useCallback((delta: number) => {
    setVariation((prev) => {
      if (!prev) return prev;
      const nextIdx = Math.max(0, Math.min(prev.pvUci.length, prev.stepIndex + delta));
      if (nextIdx !== prev.stepIndex) {
        soundEngine.play('move');
      }
      return { ...prev, stepIndex: nextIdx };
    });
  }, []);

  const handleStartRetry = useCallback(() => {
    if (!activeMove) return;
    setAutoPlay(false);
    setVariation(null);
    setSelectedRetrySquare(null);
    setRetry({
      active: true,
      targetPly: activeMove.ply,
      status: 'prompt',
      feedback: `What should ${activeMove.color === 'w' ? 'White' : 'Black'} play here instead of ${activeMove.san}?`,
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

  const boardDisplay = useMemo(() => {
    if (!activeGame) {
      return {
        fen: START_FEN,
        lastFrom: null as string | null,
        lastTo: null as string | null,
        arrows: [] as Arrow[],
        badgeSquare: null as string | null,
        badgeClassification: null as MoveClassification | null,
      };
    }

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
  }, [activeGame, variation, retry, activeMove, gameFens, currentPly]);

  const currentEval: PositionEval | null =
    review?.positions[currentPly] ?? livePositions[currentPly] ?? null;

  const livePrefix = useMemo(() => {
    const out: PositionEval[] = [];
    for (const p of livePositions) {
      if (!p) break;
      out.push(p);
    }
    return out;
  }, [livePositions]);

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
      activeGame && retry?.active && retry.status !== 'solved' && retry.status !== 'revealed'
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
        borderRadius: '3px',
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
    activeGame,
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
    <div className="min-h-screen flex flex-col bg-[#302e2b] text-[#f1f1ef]">
      {/* Slim Chess.com-style Top Navigation Bar */}
      <header className="h-12 border-b border-[#383531] bg-[#211f1c] shrink-0">
        <div className="max-w-[1320px] h-full mx-auto px-3 sm:px-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleReturnHome}
              title="Return to OpenReview Home"
              className="flex items-center gap-2 text-left cursor-pointer shrink-0"
            >
              <span className="w-7 h-7 rounded-[4px] bg-[#81b64c] text-[#1b1a17] flex items-center justify-center">
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
                  <path d="M19 22H5v-2h14v2M17.16 8.26A4.96 4.96 0 0 0 13 6V4h2V2H9v2h2v2a4.96 4.96 0 0 0-4.16 2.26L4.5 11.77l2.58 1.54L8.5 11h7l1.42 2.31 2.58-1.54-2.34-3.51M8 13l-1.5 5h11L16 13H8z" />
                </svg>
              </span>
              <span className="font-semibold text-[15px] tracking-tight text-[#f1f1ef]">
                OpenReview
              </span>
            </button>

            {activeGame && (
              <div className="hidden md:flex items-center gap-2 text-[12px] text-[#8b8780] truncate pl-2 border-l border-[#383531]">
                <span className="text-[#dcd9d2] font-medium truncate">
                  {activeGame.white.username} vs {activeGame.black.username}
                </span>
                {(review?.openingName ?? activeGame.openingName) && (
                  <span className="truncate">
                    · {review?.openingName ?? activeGame.openingName}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Board theme"
              value={boardTheme}
              onChange={(e) => setBoardTheme(e.target.value as BoardThemeKey)}
              className="text-xs px-2 py-1.5 rounded-[4px] bg-[#262421] border border-[#383531] text-[#dcd9d2] focus:outline-none cursor-pointer"
            >
              {Object.entries(BOARD_THEMES).map(([k, val]) => (
                <option key={k} value={k}>
                  {val.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              title={muted ? 'Unmute sounds' : 'Mute sounds'}
              className="p-1.5 rounded-[4px] bg-[#262421] hover:bg-[#2f2d29] border border-[#383531] text-[#dcd9d2] cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {activeGame && (
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-[4px] bg-[#81b64c] hover:bg-[#95c95e] border-b-2 border-[#5c8933] text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Review
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main 2-Column Chess.com Workspace */}
      <main className="flex-1 max-w-[1320px] w-full mx-auto px-3 sm:px-5 py-4">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_440px] xl:grid-cols-[minmax(0,1fr)_460px] gap-4 items-start">
          {/* LEFT: Board Stage (Eval Bar + Players + Board) */}
          <div className="flex flex-col items-center w-full">
            <div className="w-full max-w-[600px] space-y-1.5">
              <div className="pl-9">
                {activeGame && topPlayer ? (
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
                ) : (
                  <div className="flex items-center gap-2.5 py-1">
                    <div className="w-9 h-9 rounded-[4px] bg-[#211f1c] border border-[#383531] flex items-center justify-center text-xs font-semibold text-[#8b8780]">
                      B
                    </div>
                    <span className="text-sm font-medium text-[#b8b4ad]">Black</span>
                  </div>
                )}
              </div>

              <div className="flex items-stretch gap-2 w-full">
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

              <div className="pl-9">
                {activeGame && bottomPlayer ? (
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
                ) : (
                  <div className="flex items-center gap-2.5 py-1">
                    <div className="w-9 h-9 rounded-[4px] bg-[#e6e4de] flex items-center justify-center text-xs font-semibold text-[#262421]">
                      W
                    </div>
                    <span className="text-sm font-medium text-[#b8b4ad]">White</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT: Unified Chess.com Game Review Panel (#262421) */}
          <aside className="w-full bg-[#262421] border border-[#383531] rounded-[6px] overflow-hidden flex flex-col">
            {!activeGame ? (
              <ImporterPanel
                selectedDepth={selectedDepth}
                onSelectDepth={setSelectedDepth}
                onSelectGame={(g) => void startReview(g, selectedDepth)}
                onOpenCachedGame={(id) => void handleOpenCachedGame(id)}
              />
            ) : (
              <>
                {/* Panel Header: Tabs + Depth Selector */}
                <div className="flex items-center justify-between border-b border-[#383531] bg-[#211f1c] pr-3">
                  <div className="flex">
                    <button
                      type="button"
                      onClick={() => setActiveTab('report')}
                      className={`px-4 py-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer ${
                        activeTab === 'report'
                          ? 'border-[#81b64c] text-[#f1f1ef] bg-[#262421]'
                          : 'border-transparent text-[#8b8780] hover:text-[#dcd9d2]'
                      }`}
                    >
                      Report
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('moves')}
                      className={`px-4 py-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer ${
                        activeTab === 'moves'
                          ? 'border-[#81b64c] text-[#f1f1ef] bg-[#262421]'
                          : 'border-transparent text-[#8b8780] hover:text-[#dcd9d2]'
                      }`}
                    >
                      Move List ({Math.ceil(totalPlies)})
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#8b8780]">
                      {analysisError ? (
                        <span className="text-[#f27c79]">Analysis failed</span>
                      ) : loadedFromCache ? (
                        'Loaded from IndexedDB (0ms)'
                      ) : isAnalyzing ? (
                        `Analyzing · D${selectedDepth}`
                      ) : review ? (
                        `Depth ${review.depth}`
                      ) : (
                        'Stopped'
                      )}
                    </span>
                    <div className="inline-flex rounded-[3px] bg-[#302e2b] p-0.5">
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
                          className={`px-1.5 py-0.5 rounded-[2px] font-mono text-[11px] font-semibold cursor-pointer ${
                            activeDepth === d
                              ? 'bg-[#81b64c] text-white'
                              : 'text-[#8b8780] hover:text-[#f1f1ef]'
                          }`}
                        >
                          D{d}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Progress Bar (flat inline band during Stockfish analysis) */}
                {isAnalyzing && (
                  <div className="px-4 py-2.5 bg-[#211f1c] border-b border-[#383531] space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#dcd9d2]">
                        Analyzing position {progress.done} of {progress.total}
                        {progress.workersUsed > 1 && (
                          <span className="text-[#8b8780]"> · {progress.workersUsed} workers</span>
                        )}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums font-semibold text-[#81b64c]">
                          {progressPct}%
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            reviewRunIdRef.current++;
                            analyzerRef.current?.abort();
                            setIsAnalyzing(false);
                          }}
                          className="text-[11px] px-2 py-0.5 rounded-[3px] bg-[#302e2b] hover:bg-[#3a3733] text-[#dcd9d2] cursor-pointer"
                        >
                          Stop
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-[2px] bg-[#302e2b] overflow-hidden">
                      <div
                        className="h-full bg-[#81b64c] transition-all duration-150"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {analysisError && (
                  <div className="px-4 py-2.5 bg-[#ca3431]/15 border-b border-[#ca3431]/35 text-xs text-[#ffb0ae]">
                    {analysisError}
                  </div>
                )}

                {/* Coach Portrait + Speech Bubble */}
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

                {/* Evaluation Graph */}
                {(review?.positions.length || livePrefix.length > 1) && (
                  <EvalGraph
                    positions={review?.positions ?? livePrefix}
                    moves={review?.moves ?? []}
                    currentPly={currentPly}
                    onSelectPly={(ply) => jumpToPly(ply, false)}
                  />
                )}

                {/* Scrollable Body (Report or Move List, directly on #262421 surface) */}
                <div className="flex-1 max-h-[460px] overflow-y-auto">
                  {activeTab === 'report' ? (
                    review ? (
                      <ReportPanel
                        review={review}
                        onJumpToClassification={handleJumpToClassification}
                      />
                    ) : (
                      <div className="py-12 px-4 text-center text-xs text-[#8b8780]">
                        {isAnalyzing
                          ? 'Accuracy, move classifications, and game rating will appear once analysis finishes.'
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
                    <div className="divide-y divide-[#383531]/50">
                      {Array.from({ length: Math.ceil(gameFens.movesVerbose.length / 2) }).map(
                        (_, rowIdx) => {
                          const wPly = rowIdx * 2 + 1;
                          const bPly = rowIdx * 2 + 2;
                          const wMove = gameFens.movesVerbose[wPly - 1];
                          const bMove = gameFens.movesVerbose[bPly - 1];
                          return (
                            <div
                              key={rowIdx}
                              className="grid grid-cols-[44px_1fr_1fr] items-center text-[13px] odd:bg-[#211f1c]/45"
                            >
                              <span className="font-mono tabular-nums text-[12px] text-[#8b8780] px-3 py-1.5">
                                {rowIdx + 1}.
                              </span>
                              <button
                                type="button"
                                onClick={() => jumpToPly(wPly)}
                                className={`px-3 py-1.5 text-left font-mono cursor-pointer ${
                                  currentPly === wPly
                                    ? 'bg-[#81b64c]/25 text-white font-semibold'
                                    : 'hover:bg-[#2f2d29] text-[#dcd9d2]'
                                }`}
                              >
                                {wMove?.san}
                              </button>
                              {bMove ? (
                                <button
                                  type="button"
                                  onClick={() => jumpToPly(bPly)}
                                  className={`px-3 py-1.5 text-left font-mono cursor-pointer ${
                                    currentPly === bPly
                                      ? 'bg-[#81b64c]/25 text-white font-semibold'
                                      : 'hover:bg-[#2f2d29] text-[#dcd9d2]'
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

                {/* Sticky Bottom Transport Bar inside Panel */}
                <div className="border-t border-[#383531] bg-[#211f1c] px-3 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAutoPlay(false);
                        jumpToPly(0, false);
                      }}
                      disabled={currentPly === 0 && !variation?.active && !retry?.active}
                      title="Start (Up Arrow)"
                      className="p-2 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] disabled:opacity-35 text-[#f1f1ef] cursor-pointer disabled:cursor-not-allowed"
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
                      className="px-2.5 py-2 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] disabled:opacity-35 text-[#f1f1ef] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoPlay((p) => !p)}
                      title="Play / Pause (Space)"
                      className="p-2 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] text-[#f1f1ef] cursor-pointer"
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
                      className="px-2.5 py-2 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] disabled:opacity-35 text-[#f1f1ef] cursor-pointer disabled:cursor-not-allowed"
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
                      className="p-2 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] disabled:opacity-35 text-[#f1f1ef] cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLast className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {review && (
                      <button
                        type="button"
                        onClick={handleJumpToNextMistake}
                        title="Next Mistake (n)"
                        className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] text-[#f5a13b] cursor-pointer"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        <span>Next Mistake</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                      title="Flip Board (f)"
                      className="p-2 rounded-[4px] bg-[#2c2a27] hover:bg-[#383531] text-[#f1f1ef] cursor-pointer"
                    >
                      <FlipVertical2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </aside>
        </div>
      </main>

      {/* Import Modal when switching games */}
      {showImportModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={() => setShowImportModal(false)}
        >
          <div
            className="w-full max-w-xl bg-[#262421] border border-[#383531] rounded-[6px] overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#383531] bg-[#211f1c]">
              <h2 className="text-[14px] font-semibold text-[#f1f1ef]">Import Game</h2>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1 rounded-[3px] text-[#8b8780] hover:text-[#f1f1ef] hover:bg-[#302e2b] cursor-pointer"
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
