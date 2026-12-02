import { useState } from 'react'
import { Chess } from 'chess.js'
import SearchBox from '../components/SearchBox'
import { local } from '../lib/cache'
import type { GameSource } from './GameView'

export default function Home({ onSearch, onImport }: { onSearch: (u: string) => void; onImport: (g: GameSource) => void }) {
  const recent = local.get<string[]>('recent-players', [])
  const [pgn, setPgn] = useState('')
  const [err, setErr] = useState('')
  const [showImport, setShowImport] = useState(false)
  const [fen, setFen] = useState('')
  const [fenErr, setFenErr] = useState('')

  const newBoard = () => {
    const f = fen.trim()
    if (f) {
      try { new Chess(f) } catch { setFenErr('That FEN is not a valid position.'); return }
    }
    onImport({ id: 'board:' + Date.now().toString(36), pgn: '', fen: f || undefined, white: '', black: '', board: true })
  }

  const importPgn = () => {
    try {
      const c = new Chess()
      c.loadPgn(pgn.trim())
      if (!c.history().length) throw new Error()
      const h = c.getHeaders()
      onImport({ id: 'pgn:' + hash(pgn), pgn: pgn.trim(), white: h.White || 'White', black: h.Black || 'Black' })
    } catch {
      setErr('That PGN could not be read. Paste the full game text including the moves.')
    }
  }

  return (
    <section className="home">
      <div className="hero">
        <h1>Analyze any chess.com player's games</h1>
        <p>Search a profile, pick a game, and Stockfish analyzes it right here on your device. Nothing is uploaded anywhere.</p>
        <SearchBox onSearch={onSearch} autoFocus />
        {recent.length > 0 && (
          <div className="recent">
            <span>Recent</span>
            {recent.map((u) => (
              <button key={u} className="chip" onClick={() => onSearch(u)}>{u}</button>
            ))}
          </div>
        )}
      </div>

      <div className="board-start">
        <div>
          <b>Analysis board</b>
          <span className="muted small">Start from the initial position, or paste a FEN. The engine analyzes live and grades every move you play.</span>
        </div>
        <div className="board-start-row">
          <input value={fen} onChange={(e) => { setFen(e.target.value); setFenErr('') }} placeholder="FEN (optional)" spellCheck={false} aria-label="Starting position FEN" />
          <button className="primary" onClick={newBoard}>New analysis</button>
        </div>
        {fenErr && <p className="error">{fenErr}</p>}
      </div>

      <div className="home-grid">
        <div className="feature"><b>Move-by-move review</b><span>Every move graded from brilliant to blunder, with the better move shown on the board.</span></div>
        <div className="feature"><b>Accuracy and eval graph</b><span>See where the game turned and jump straight to the critical moments.</span></div>
        <div className="feature"><b>Explore lines</b><span>Drag pieces to try your own ideas; the engine follows along live.</span></div>
      </div>

      <div className="import">
        {!showImport ? (
          <button className="link" onClick={() => setShowImport(true)}>Or paste a PGN from anywhere</button>
        ) : (
          <>
            <textarea value={pgn} onChange={(e) => { setPgn(e.target.value); setErr('') }} placeholder="Paste PGN here" rows={6} />
            {err && <p className="error">{err}</p>}
            <button className="primary" onClick={importPgn} disabled={!pgn.trim()}>Analyze PGN</button>
          </>
        )}
      </div>
    </section>
  )
}

function hash(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
