import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chessboard } from 'react-chessboard'
import { Chess, type Square } from 'chess.js'
import { getEngine, formatScore, type SearchResult, type Score } from '../lib/engine'
import {
  parseGame, analyzeGame, uciToSan, winPercent, CLASS_META, CLASS_ORDER,
  type GameAnalysis, type MoveClass,
} from '../lib/analysis'
import { cacheGet, cacheSet, local } from '../lib/cache'
import EvalGraph from '../components/EvalGraph'

export type GameSource = { id: string; pgn: string; white: string; black: string; url?: string; perspective?: 'white' | 'black' }

type Variation = { base: number; fens: string[]; sans: string[]; ucis: string[]; idx: number }
const BAD: MoveClass[] = ['inaccuracy', 'mistake', 'miss', 'blunder']
const DEPTHS = [{ v: 12, l: 'Fast' }, { v: 16, l: 'Normal' }, { v: 20, l: 'Deep' }]

export default function GameView({ source, onBack, onPlayer }: { source: GameSource; onBack: () => void; onPlayer: (u: string) => void }) {
  const game = useMemo(() => parseGame(source.pgn), [source.pgn])
  const n = game.moves.length
  const [ply, setPly] = useState(n)
  const [orientation, setOrientation] = useState<'white' | 'black'>(source.perspective ?? 'white')
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(null)
  const [progress, setProgress] = useState<[number, number] | null>(null)
  const [depth, setDepth] = useState<number>(() => local.get('depth', 16))
  const [liveOn, setLiveOn] = useState<boolean>(() => local.get('live-engine', true))
  const [live, setLive] = useState<SearchResult | null>(null)
  const [variation, setVariation] = useState<Variation | null>(null)
  const [engineName, setEngineName] = useState('Stockfish')
  const signal = useRef({ cancelled: false })
  const moveListRef = useRef<HTMLDivElement>(null)

  const analyzing = progress !== null
  const fen = variation ? variation.fens[variation.idx] : game.fens[ply]

  // load cached analysis
  useEffect(() => {
    let alive = true
    setAnalysis(null)
    cacheGet<GameAnalysis>(`a:${source.id}`).then((a) => alive && a && setAnalysis(a))
    getEngine().ready.then((i) => alive && setEngineName(`${i.name.replace(/ by.*$/, '').replace(/\s*(WASM|Multithreaded|Single[- ]?threaded)/gi, '')} · ${i.threads} thread${i.threads > 1 ? 's' : ''}`))
    return () => { alive = false; signal.current.cancelled = true }
  }, [source.id])

  // live engine on the current position
  useEffect(() => {
    setLive(null)
    if (!liveOn || analyzing) return
    const c = new Chess(fen)
    if (c.isGameOver()) return
    const job = getEngine().search({ fen, depth: 22, multipv: 3, onUpdate: setLive })
    job.promise.then((r) => r && setLive(r))
    return () => job.cancel()
  }, [fen, liveOn, analyzing])

  const runAnalysis = async () => {
    signal.current = { cancelled: false }
    setProgress([0, game.fens.length])
    const res = await analyzeGame(game, depth, (d, t) => setProgress([d, t]), signal.current)
    setProgress(null)
    if (!res) return
    setAnalysis(res)
    cacheSet(`a:${source.id}`, res)
    const sums = local.get<Record<string, { w: number; b: number }>>('acc-summaries', {})
    sums[source.id] = res.accuracy
    local.set('acc-summaries', sums)
  }

  // navigation
  const goto = useCallback((p: number) => { setVariation(null); setPly(Math.max(0, Math.min(n, p))) }, [n])
  const step = useCallback((d: number) => {
    if (variation) {
      const idx = variation.idx + d
      if (idx < 0) return goto(variation.base)
      if (idx >= variation.fens.length) return
      if (idx === 0) return goto(variation.base)
      setVariation({ ...variation, idx })
    } else setPly((p) => Math.max(0, Math.min(n, p + d)))
  }, [variation, n, goto])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return
      if (e.key === 'ArrowLeft') { step(-1); e.preventDefault() }
      else if (e.key === 'ArrowRight') { step(1); e.preventDefault() }
      else if (e.key === 'ArrowUp' || e.key === 'Home') { goto(0); e.preventDefault() }
      else if (e.key === 'ArrowDown' || e.key === 'End') { goto(n); e.preventDefault() }
      else if (e.key === 'f') setOrientation((o) => (o === 'white' ? 'black' : 'white'))
      else if (e.key === 'Escape' && variation) goto(variation.base)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [step, goto, n, variation])

  // keep current move visible in the list
  useEffect(() => {
    const el = moveListRef.current?.querySelector('.mv.cur') as HTMLElement | null
    if (el && moveListRef.current) {
      const box = moveListRef.current
      const top = el.offsetTop - box.offsetTop
      if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = top - box.clientHeight / 2
    }
  }, [ply])

  const onDrop = ({ sourceSquare, targetSquare }: { sourceSquare: string; targetSquare: string | null }) => {
    if (!targetSquare) return false
    const c = new Chess(fen)
    let m
    try { m = c.move({ from: sourceSquare, to: targetSquare, promotion: 'q' }) } catch { return false }
    const uci = m.from + m.to + (m.promotion || '')
    if (!variation && ply < n && game.moves[ply].uci === uci) { setPly(ply + 1); return true }
    if (variation) {
      const k = variation.idx + 1
      setVariation({
        ...variation,
        fens: [...variation.fens.slice(0, k), c.fen()],
        sans: [...variation.sans.slice(0, k - 1), m.san],
        ucis: [...variation.ucis.slice(0, k - 1), uci],
        idx: k,
      })
    } else {
      setVariation({ base: ply, fens: [fen, c.fen()], sans: [m.san], ucis: [uci], idx: 1 })
    }
    return true
  }

  // what to show for the current position
  const cachedEval: Score | undefined = !variation && analysis ? analysis.evals[ply] : undefined
  const liveTop = live?.lines[0]
  const shownEval: Score | undefined = liveTop && (!cachedEval || (live?.depth ?? 0) >= (analysis?.depth ?? 0)) ? liveTop : cachedEval
  const curMove = !variation && ply > 0 ? analysis?.moves[ply - 1] : undefined
  const lastUci = variation ? (variation.idx > 0 ? variation.ucis[variation.idx - 1] : null) : ply > 0 ? game.moves[ply - 1].uci : null

  const arrows = []
  if (curMove && BAD.includes(curMove.cls) && curMove.bestUci) {
    arrows.push({ startSquare: curMove.bestUci.slice(0, 2), endSquare: curMove.bestUci.slice(2, 4), color: 'rgba(129,182,76,0.85)' })
  }
  if (liveOn && liveTop?.pv[0]) {
    const u = liveTop.pv[0]
    if (!arrows.some((a) => a.startSquare === u.slice(0, 2) && a.endSquare === u.slice(2, 4)))
      arrows.push({ startSquare: u.slice(0, 2), endSquare: u.slice(2, 4), color: 'rgba(80,140,220,0.75)' })
  }

  const squareStyles: Record<string, React.CSSProperties> = {}
  if (lastUci) {
    const tint = curMove ? CLASS_META[curMove.cls].color + '88' : 'rgba(255,214,79,0.45)'
    squareStyles[lastUci.slice(0, 2)] = { background: curMove ? CLASS_META[curMove.cls].color + '55' : tint }
    squareStyles[lastUci.slice(2, 4)] = { background: tint }
  }
  const check = new Chess(fen)
  if (check.inCheck()) {
    const k = findKing(check, check.turn())
    if (k) squareStyles[k] = { ...(squareStyles[k] || {}), background: 'radial-gradient(circle, rgba(255,40,40,.85) 0%, rgba(255,40,40,0) 75%)' }
  }

  // clocks
  const clockFor = (color: 'w' | 'b') => {
    for (let i = Math.min(ply, n) - 1; i >= 0; i--) if (game.moves[i].color === color) return game.clocks[i]
    return null
  }
  const top = orientation === 'white' ? 'b' : 'w'
  const bottom = top === 'w' ? 'b' : 'w'
  const nameOf = (c: 'w' | 'b') => (c === 'w' ? source.white : source.black)
  const ratingOf = (c: 'w' | 'b') => game.headers[c === 'w' ? 'WhiteElo' : 'BlackElo']

  const keyMoments = analysis
    ? analysis.moves.map((m, i) => ({ m, i })).filter(({ m }) => BAD.includes(m.cls) && m.wpLoss >= 10).sort((a, b) => b.m.wpLoss - a.m.wpLoss).slice(0, 5)
    : []

  const PlayerBar = ({ c }: { c: 'w' | 'b' }) => (
    <div className="pbar">
      <i className={`dot ${c === 'w' ? 'white' : 'black'}`} />
      <button className="link pname" onClick={() => source.url && onPlayer(nameOf(c))}>{nameOf(c)}</button>
      {ratingOf(c) && <span className="muted">({ratingOf(c)})</span>}
      {analysis && <span className="acc-pill">{analysis.accuracy[c].toFixed(1)}</span>}
      <span className="clock">{clockFor(c) ?? ''}</span>
    </div>
  )

  return (
    <section className="gameview">
      <div className="gv-top">
        <button className="link" onClick={onBack}>← Back</button>
        <span className="muted small">{[game.headers.Event, game.headers.Date?.replace(/\./g, '-'), game.headers.Termination].filter(Boolean).join(' · ')}</span>
      </div>

      <div className="gv-grid">
        <div className="board-col">
          <PlayerBar c={top} />
          <div className="board-wrap">
            <EvalBar score={shownEval} orientation={orientation} />
            <div className="board">
              <Chessboard
                options={{
                  id: 'analysis',
                  position: fen,
                  boardOrientation: orientation,
                  arrows,
                  squareStyles,
                  onPieceDrop: onDrop,
                  allowDrawingArrows: true,
                  clearArrowsOnPositionChange: true,
                  animationDurationInMs: 160,
                  darkSquareStyle: { backgroundColor: '#769656' },
                  lightSquareStyle: { backgroundColor: '#eeeed2' },
                }}
              />
              {lastUci && curMove && <Badge square={lastUci.slice(2, 4)} orientation={orientation} cls={curMove.cls} />}
            </div>
          </div>
          <PlayerBar c={bottom} />
          <div className="controls">
            <button onClick={() => goto(0)} aria-label="Start">⏮</button>
            <button onClick={() => step(-1)} aria-label="Previous">◀</button>
            <button onClick={() => step(1)} aria-label="Next">▶</button>
            <button onClick={() => goto(n)} aria-label="End">⏭</button>
            <button onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))} aria-label="Flip board">⇅</button>
          </div>
        </div>

        <div className="side-col">
          <div className="panel">
            {!analysis && !analyzing && (
              <div className="analyze-box">
                <div className="seg">
                  {DEPTHS.map((d) => (
                    <button key={d.v} className={depth === d.v ? 'on' : ''} onClick={() => { setDepth(d.v); local.set('depth', d.v) }}>
                      {d.l} <span className="muted small">d{d.v}</span>
                    </button>
                  ))}
                </div>
                <button className="primary big" onClick={runAnalysis}>Analyze game</button>
              </div>
            )}
            {analyzing && progress && (
              <div className="progress">
                <div className="progress-label">
                  <span>Analyzing move {Math.ceil(progress[0] / 2)} of {Math.ceil(progress[1] / 2)}</span>
                  <button className="link" onClick={() => { signal.current.cancelled = true }}>Cancel</button>
                </div>
                <div className="bar"><div style={{ width: `${(progress[0] / progress[1]) * 100}%` }} /></div>
              </div>
            )}
            {analysis && (
              <>
                <div className="report">
                  <div className="report-head">
                    <span />
                    <span className="rh-name">{source.white}</span>
                    <span className="rh-name">{source.black}</span>
                  </div>
                  <div className="report-row acc-row">
                    <span>Accuracy</span>
                    <b className="acc-box w">{analysis.accuracy.w.toFixed(1)}</b>
                    <b className="acc-box b">{analysis.accuracy.b.toFixed(1)}</b>
                  </div>
                  {CLASS_ORDER.filter((k) => k !== 'book').map((k) => (
                    <div key={k} className="report-row">
                      <span><Glyph cls={k} /> {CLASS_META[k].label}</span>
                      <b style={{ color: analysis.counts.w[k] ? CLASS_META[k].color : undefined }}>{analysis.counts.w[k]}</b>
                      <b style={{ color: analysis.counts.b[k] ? CLASS_META[k].color : undefined }}>{analysis.counts.b[k]}</b>
                    </div>
                  ))}
                </div>
                <EvalGraph evals={analysis.evals} moves={analysis.moves} ply={variation ? variation.base : ply} onSelect={goto} />
                <div className="muted small re">
                  Depth {analysis.depth} ·{' '}
                  <button className="link small" onClick={() => { setAnalysis(null) }}>Re-analyze</button>
                </div>
              </>
            )}
          </div>

          {curMove && (
            <div className="panel verdict" style={{ borderColor: CLASS_META[curMove.cls].color }}>
              <Glyph cls={curMove.cls} />
              <div>
                <b>{game.moves[ply - 1].san} {VERDICT[curMove.cls]}</b>
                {curMove.cls !== 'best' && curMove.bestSan && curMove.bestUci !== game.moves[ply - 1].uci && (
                  <div className="muted small">Best was <b className="best-san">{curMove.bestSan}</b> · {curMove.bestLine.slice(0, 6).join(' ')}</div>
                )}
              </div>
              <span className="verdict-eval">{formatScore(analysis!.evals[ply])}</span>
            </div>
          )}

          {variation && (
            <div className="panel var">
              <span>Exploring: {variation.sans.slice(0, variation.idx).join(' ')}</span>
              <button className="link" onClick={() => goto(variation.base)}>Back to game</button>
            </div>
          )}

          <div className="panel engine">
            <div className="engine-head">
              <label className="toggle">
                <input type="checkbox" checked={liveOn} onChange={(e) => { setLiveOn(e.target.checked); local.set('live-engine', e.target.checked) }} />
                <span />
              </label>
              <span className="small">{engineName}</span>
              <span className="muted small">{liveOn && live ? `depth ${live.depth}` : analyzing ? 'busy analyzing' : liveOn ? 'thinking…' : 'off'}</span>
            </div>
            {liveOn && live?.lines.map((l) => (
              <div key={l.multipv} className="eline">
                <span className={`score ${winPercent(l) >= 50 ? 'pos' : 'neg'}`}>{formatScore(l)}</span>
                <span className="pv">{uciToSan(fen, l.pv, 10).join(' ')}</span>
              </div>
            ))}
          </div>

          <div className="panel moves" ref={moveListRef}>
            {pairs(game.moves.length).map((i) => (
              <div key={i} className="mrow">
                <span className="mnum">{i / 2 + 1}.</span>
                {[i, i + 1].map((k) => k < n ? (
                  <button key={k} className={`mv ${!variation && ply === k + 1 ? 'cur' : ''}`} onClick={() => goto(k + 1)}>
                    {analysis && <Glyph cls={analysis.moves[k].cls} small />}
                    {game.moves[k].san}
                    {game.clocks[k] && <span className="mclk">{game.clocks[k]}</span>}
                  </button>
                ) : <span key={k} />)}
              </div>
            ))}
            {game.headers.Result && <div className="result-line">{game.headers.Result}{game.headers.Termination ? ` · ${game.headers.Termination}` : ''}</div>}
          </div>

          {keyMoments.length > 0 && (
            <div className="panel moments">
              <h3>Key moments</h3>
              {keyMoments.map(({ m, i }) => (
                <button key={i} className="moment" onClick={() => goto(i + 1)}>
                  <Glyph cls={m.cls} small />
                  <span>{Math.floor(i / 2) + 1}{i % 2 ? '…' : '.'} {game.moves[i].san}</span>
                  <span className="muted small">{game.moves[i].color === 'w' ? source.white : source.black} · best {m.bestSan}</span>
                  <span className="loss">−{m.wpLoss.toFixed(0)}%</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function EvalBar({ score, orientation }: { score: Score | undefined; orientation: 'white' | 'black' }) {
  const wp = score ? winPercent(score) : 50
  const whiteShare = orientation === 'white' ? wp : 100 - wp
  const label = formatScore(score).replace('+', '')
  const whiteAhead = wp >= 50
  return (
    <div className={`evalbar ${orientation}`} aria-label={`Evaluation ${label}`}>
      <div className="eb-white" style={{ height: `${orientation === 'white' ? whiteShare : 100 - whiteShare}%` }} />
      <span className={`eb-label ${whiteAhead === (orientation === 'white') ? 'bottom' : 'top'} ${whiteAhead ? 'dark' : 'light'}`}>
        {score ? label.replace('-', '') : ''}
      </span>
    </div>
  )
}

function Badge({ square, orientation, cls }: { square: string; orientation: 'white' | 'black'; cls: MoveClass }) {
  const f = square.charCodeAt(0) - 97, r = +square[1] - 1
  const col = orientation === 'white' ? f : 7 - f
  const row = orientation === 'white' ? 7 - r : r
  return (
    <span className="badge" style={{ left: `calc(${(col + 1) * 12.5}% - 14px)`, top: `calc(${row * 12.5}% - 8px)`, background: CLASS_META[cls].color }}>
      {CLASS_META[cls].glyph}
    </span>
  )
}

function Glyph({ cls, small }: { cls: MoveClass; small?: boolean }) {
  return <span className={`glyph ${small ? 'sm' : ''}`} style={{ background: CLASS_META[cls].color }} title={CLASS_META[cls].label}>{CLASS_META[cls].glyph}</span>
}

function findKing(c: Chess, color: 'w' | 'b'): Square | null {
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square
  return null
}
const pairs = (len: number) => Array.from({ length: Math.ceil(len / 2) }, (_, i) => i * 2)
const VERDICT: Record<MoveClass, string> = {
  brilliant: 'is brilliant', great: 'is a great move', best: 'is the best move', excellent: 'is excellent', good: 'is good',
  book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder',
}
