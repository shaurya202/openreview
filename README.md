# OpenReview

**OpenReview** is a 100% client-side Chess.com & Lichess Game Review and Tactical Coach web app built with React, TypeScript, Vite, Tailwind CSS, `chess.js`, `react-chessboard`, `idb-keyval`, and **Stockfish 19 Lite NNUE WASM**—with zero LLM API calls, zero backend servers, and \$0.00 ongoing cost.

## Features

- **Avatar-Safe Stockfish 19 WASM (`MultiPV 2`):** Runs single-threaded Lite NNUE (~1.8 MB WASM) in a Web Worker with zero COOP/COEP header requirements so external Chess.com avatars load cleanly (and progressively enables multi-threading when `crossOriginIsolated` is true).
- **Zero-Cost Game Import:** Serial Chess.com Public API archive lookup (`api.chess.com/pub/`), Lichess user/game URL import, instant PGN paste (finished games only for fair-play compliance), and built-in sample games.
- **Lichess Win-Probability Accuracy & Move Classifications:** Computes per-move & game accuracy (volatility-weighted arithmetic + harmonic mean), phase breakdown (Opening / Middlegame / Endgame), Estimated Game Rating, and all 10 move badges (`!!` Brilliant, `!` Great, Best, Excellent, Good, Book via bundled 3,865-line `eco.json`, `?!` Inaccuracy, `?` Mistake, `×` Miss, `??` Blunder).
- **Deterministic Tactical Coach:** Analyzes refutation and best-move lines in `chess.js` to explain Back-Rank Mates, Hanging Pieces, Forks, Pins, Skewers, Discovered Checks/Attacks, and positional concepts—plus **Show Why / Play Best Line** and interactive **Retry Mistake** mode.
- **0ms IndexedDB Caching & Keyboard/Audio UX:** Cached reviews reopen instantaneously; includes arrow-key navigation, `n` (next mistake), `f` (flip board), and synthesized Web Audio API chess sounds.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```
