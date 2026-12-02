# Chess Analyzer

Search any chess.com player, browse their games, and analyze them with Stockfish 19 running in your own browser (WebAssembly). There's no backend: game data comes straight from the public chess.com API, and analyses are cached in your browser (IndexedDB).

## Run it

You need Node.js 20 or newer.

```bash
npm install
npm run dev        # open the printed http://localhost:5173 link
```

`npm run dev` also prints a network URL, so you can open the site on your phone over the same Wi-Fi.

Production build:

```bash
npm run build      # outputs dist/
npm run preview    # serves dist/ at http://localhost:4173
```

## Features

- Search chess.com players and filter their games
- Full game review: move grades (book to blunder), accuracy, eval graph, key moments
- Opening book (Lichess chess-openings, public domain): book moves and opening names
- Branches: try your own moves anywhere; they're kept in the move list and saved per game
- Live review: every move, including the ones in branches, is graded as the engine sees it; any line can get a full review
- Analysis board from the starting position or any FEN
- Player avatars, titles and country flags

To rebuild the opening book: `node scripts/build-book.mjs scripts/openings public/book.json`

## Engine

- `public/engine/stockfish-19-lite.*` is multi-threaded. It is used automatically when the page is cross-origin isolated. The dev/preview servers, Netlify/Cloudflare (`public/_headers`) and Vercel (`vercel.json`) send the required headers.
- `public/engine/stockfish-19-lite-single.*` is the single-threaded fallback for hosts that can't set headers (e.g. GitHub Pages).
- Analysis depth: Fast d12 / Normal d16 / Deep d20.

## Project map

- `src/lib/chesscom.ts`: chess.com API client (profile, stats, monthly archives)
- `src/lib/engine.ts`: Stockfish worker wrapper (UCI, queued searches, MultiPV)
- `src/lib/analysis.ts`: full-game analysis, move classification, accuracy (Lichess win% model)
- `src/lib/cache.ts`: IndexedDB and localStorage helpers
- `src/views/`: Home, PlayerView, GameView
- `src/components/`: SearchBox, EvalGraph

## Keyboard shortcuts

← → step through moves, ↑ ↓ jump to start/end, F flips the board, Esc leaves a variation.

## Next steps

- Phase 2: a pattern report across many games, opening stats, and puzzles built from your own mistakes
- APK: wrap with Capacitor (`npm i @capacitor/core @capacitor/cli @capacitor/android`, `npx cap init`, `npx cap add android`)
