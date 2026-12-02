import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chessboard } from 'react-chessboard'
import { Chess, type Square } from 'chess.js'
import { getEngine, formatScore, type SearchResult, type Score } from '../lib/engine'
import {
  parseGame, analyzePositions, reviewLine, classifyMove, scoreOf, terminalScore, posKey, uciToSan, winPercent,
  CLASS_META, CLASS_ORDER, BAD_CLASSES,
  type EvalStore, type EvalEntry, type MoveAnalysis, type MoveClass, type LineMove,
} from '../lib/analysis'
import { ROOT, treeFromGame, addMove, removeSubtree, promote, pathTo, lineThrough, isMainline, type Tree } from '../lib/tree'
import { loadBook, type Book } from '../lib/book'
import { getProfileCached, countryCode, countryName, flagUrl, type Profile } from '../lib/chesscom'
import { cacheGet, cacheSet, local } from '../lib/cache'
import EvalGraph from '../components/EvalGraph'
import MoveList from '../components/MoveList'
import BoardArrows, { arrowStyle, type EngineArrow } from '../components/BoardArrows'

export type GameSource = {
  id: string
  pgn: string
  white: string
  black: string
  url?: string
  perspective?: 'white' | 'black'
  fen?: string // start position for an analysis board
  board?: boolean // free analysis board (no game)
}

const DEPTHS = [{ v: 12, l: 'Fast' }, { v: 16, l: 'Normal' }, { v: 20, l: 'Deep' }]
type Saved = { tree: Tree; evals: EvalStore; cur: string }

export default function GameView({ source, onBack, onPlayer }: { source: GameSource; onBack: () => void; onPlayer: (u: string) => void }) {
  const game = useMemo(() => parseGame(source.pgn, source.fen), [source.pgn, source.fen])
  const [tree, setTree] = useState<Tree>(() => treeFromGame(game))
  const [cur, setCur] = useState<string>(() => (game.moves.length ? `m${game.moves.length}` : ROOT))
  const [evals, setEvals] = useState<EvalStore>({})
  const evalsRef = useRef<EvalStore>({})
  const [loaded, setLoaded] = useState(false)
  const [book, setBook] = useState<Book | null>(null)
  const [profiles, setProfiles] = useState<{ w?: Profile | null; b?: Profile | null }>({})
  const [orientation, setOrientation] = useState<'white' | 'black'>(source.perspective ?? 'white')
  const [progress, setProgress] = useState<[number, number] | null>(null)
  const [depth, setDepth] = useState<number>(() => local.get('depth', 16))
  const [liveOn, setLiveOn] = useState<boolean>(() => local.get('live-engine', true))
  const [arrowCount, setArrowCount] = useState<number>(() => Math.max(0, Math.min(4, local.get('arrow-count', 1))))
  const multipv = Math.max(3, arrowCount)
  const [live, setLive] = useState<SearchResult | null>(null)
  const [engineName, setEngineName] = useState('Stockfish')
  const [selected, setSelected] = useState<Square | null>(null)
  const signal = useRef({ cancelled: false })
  const analyzing = progress !== null
  const node = tree[cur] ?? tree[ROOT]
  const fen = node.fen

  // ---- load saved branches + evaluations, book, profiles ----
  useEffect(() => {
    let alive = true
    ;(async () => {
      const saved = await cacheGet<Saved>(`t:${source.id}`)
      if (!alive) return
      if (saved?.tree?.[ROOT]?.fen === game.fens[0]) {
        setTree(saved.tree)
        if (saved.tree[saved.cur]) setCur(saved.cur)
        evalsRef.current = saved.evals || {}
      } else {
        // analyses saved by the first version
        const old = await cacheGet<{ bestLines: EvalEntry['lines'][]; depth: number }>(`a:${source.id}`)
        if (old && alive) old.bestLines.forEach((lines, i) => { if (lines.length && game.fens[i]) evalsRef.current[posKey(game.fens[i])] = { lines, depth: old.depth } })
      }
      if (!alive) return
      setEvals({ ...evalsRef.current })
      setLoaded(true)
    })()
    loadBook().then((b) => alive && setBook(b))
    getEngine().ready.then((i) => alive && setEngineName(`${i.name.replace(/ by.*$/, '').replace(/\s*(WASM|Multithreaded|Single[- ]?threaded)/gi, '')} · ${i.threads} thread${i.threads > 1 ? 's' : ''}`))
    if (source.url) {
      getProfileCached(source.white).then((w) => alive && setProfiles((p) => ({ ...p, w })))
      getProfileCached(source.black).then((b) => alive && setProfiles((p) => ({ ...p, b })))
    }
    return () => { alive = false; signal.current.cancelled = true }
  }, [source.id, source.url, source.white, source.black, game])

  // ---- save (debounced) ----
  useEffect(() => {
    if (!loaded) return
    const t = setTimeout(() => cacheSet(`t:${source.id}`, { tree, evals, cur } satisfies Saved), 700)
    return () => clearTimeout(t)
  }, [tree, evals, cur, loaded, source.id])

  const saveEval = useCallback((f: string, e: EvalEntry) => {
    const k = posKey(f)
    const prev = evalsRef.current[k]
    if (prev && prev.depth > e.depth) return
    // keep secondary lines that haven't arrived yet at the new depth
    const lines = [...e.lines]
    prev?.lines.forEach((l) => { if (!lines.some((x) => x.multipv === l.multipv)) lines.push(l) })
    lines.sort((a, b) => a.multipv - b.multipv)
    evalsRef.current = { ...evalsRef.current, [k]: { lines, depth: e.depth } }
    setEvals(evalsRef.current)
  }, [])

  // ---- live engine: make sure the previous position is known (for grading), then analyze this one ----
  useEffect(() => {
    setLive(null)
    if (!liveOn || analyzing || !loaded) return
    let stopped = false
    let job: { cancel: () => void } | null = null
    const engine = getEngine()
    ;(async () => {
      const parent = node.parent ? tree[node.parent] : null
      if (parent && !terminalScore(parent.fen) && (evalsRef.current[posKey(parent.fen)]?.depth ?? 0) < 14) {
        const j = engine.search({ fen: parent.fen, depth: 14, multipv: 2 })
        job = j
        const r = await j.promise
        if (stopped || !r) return
        if (r.lines.length) saveEval(parent.fen, { lines: r.lines, depth: r.depth })
      }
      if (terminalScore(fen)) return
      const j = engine.search({
        fen, depth: 22, multipv,
        onUpdate: (r) => { if (stopped) return; setLive(r); if (r.depth >= 10) saveEval(fen, { lines: r.lines, depth: r.depth }) },
      })
      job = j
      const r = await j.promise
      if (r && !stopped && r.lines.length) { setLive(r); saveEval(fen, { lines: r.lines, depth: r.depth }) }
    })()
    return () => { stopped = true; job?.cancel() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, fen, liveOn, analyzing, loaded, multipv])

  // ---- book + grades for every move in the tree (updates live as evaluations arrive) ----
  const inBook = useMemo(() => {
    const out: Record<string, boolean> = {}
    if (!book) return out
    const walk = (id: string, parentIn: boolean) => {
      for (const c of tree[id].children) {
        const b = parentIn && book.has(tree[c].fen)
        out[c] = b
        walk(c, b)
      }
    }
    walk(ROOT, posKey(tree[ROOT].fen) === posKey(new Chess().fen()))
    return out
  }, [tree, book])

  const classes = useMemo(() => {
    const out: Record<string, MoveAnalysis> = {}
    const walk = (id: string) => {
      for (const c of tree[id].children) {
        const n = tree[c]
        const parentLines = evals[posKey(tree[id].fen)]?.lines
        const after = scoreOf(evals, n.fen)
        if (parentLines?.length && after) out[c] = classifyMove(tree[id].fen, n.uci, parentLines, after, out[id]?.cls, inBook[c])
        else if (inBook[c]) out[c] = { cls: 'book', accuracy: 100, wpLoss: 0, bestUci: null, bestSan: null, bestLine: [] }
        walk(c)
      }
    }
    walk(ROOT)
    return out
  }, [tree, evals, inBook])

  // ---- the line being viewed and its review ----
  const lineIds = useMemo(() => lineThrough(tree, cur), [tree, cur])
  const lineMoves: LineMove[] = useMemo(() => lineIds.map((id) => ({
    fenBefore: tree[tree[id].parent!].fen, fenAfter: tree[id].fen, uci: tree[id].uci, color: tree[id].color!, inBook: !!inBook[id],
  })), [lineIds, tree, inBook])
  const report = useMemo(() => reviewLine(lineMoves, evals), [lineMoves, evals])
  const onMain = isMainline(tree, cur)
  const isGameLine = !source.board && onMain
  const plyInLine = cur === ROOT ? 0 : pathTo(tree, cur).length

  // accuracy summary for the player's game list
  useEffect(() => {
    if (!report || !isGameLine || !source.url || lineIds.length !== game.moves.length) return
    const sums = local.get<Record<string, { w: number; b: number }>>('acc-summaries', {})
    sums[source.id] = report.accuracy
    local.set('acc-summaries', sums)
  }, [report, isGameLine, source.url, source.id, lineIds.length, game.moves.length])

  const runReview = async () => {
    signal.current = { cancelled: false }
    const fens = [tree[ROOT].fen, ...lineIds.map((id) => tree[id].fen)]
    setProgress([0, fens.length])
    await analyzePositions(fens, depth, () => evalsRef.current, saveEval, (d, t) => setProgress([d, t]), signal.current)
    setProgress(null)
  }

  // ---- navigation ----
  const goto = useCallback((id: string) => { setSelected(null); setCur(id) }, [])
  const back = useCallback(() => { const p = tree[cur]?.parent; if (p) goto(p) }, [tree, cur, goto])
  const fwd = useCallback(() => { const c = tree[cur]?.children[0]; if (c) goto(c) }, [tree, cur, goto])
  const toEnd = useCallback(() => { const l = lineThrough(tree, cur); goto(l.length ? l[l.length - 1] : ROOT) }, [tree, cur, goto])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'ArrowLeft') { back(); e.preventDefault() }
      else if (e.key === 'ArrowRight') { fwd(); e.preventDefault() }
      else if (e.key === 'ArrowUp' || e.key === 'Home') { goto(ROOT); e.preventDefault() }
      else if (e.key === 'ArrowDown' || e.key === 'End') { toEnd(); e.preventDefault() }
      else if (e.key === 'f') setOrientation((o) => (o === 'white' ? 'black' : 'white'))
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [back, fwd, goto, toEnd])

  const play = (from: string, to: string): boolean => {
    const c = new Chess(fen)
    let m
    try { m = c.move({ from, to, promotion: 'q' }) } catch { return false }
    const { tree: t, id } = addMove(tree, cur, { san: m.san, uci: m.from + m.to + (m.promotion || ''), fen: c.fen(), color: m.color })
    setTree(t)
    goto(id)
    return true
  }
  const onDrop = ({ sourceSquare, targetSquare }: { sourceSquare: string; targetSquare: string | null }) =>
    targetSquare ? play(sourceSquare, targetSquare) : false
  const onSquareClick = ({ square }: { square: string }) => {
    const c = new Chess(fen)
    if (selected && selected !== square && c.moves({ square: selected, verbose: true }).some((m) => m.to === square)) {
      play(selected, square)
      return
    }
    const p = c.get(square as Square)
    setSelected(p && p.color === c.turn() && selected !== square ? (square as Square) : null)
  }

  const deleteBranch = () => {
    const parent = tree[cur].parent!
    setTree(removeSubtree(tree, cur))
    goto(parent)
  }
  const mainAncestor = () => {
    let x = cur
    while (x !== ROOT && !isMainline(tree, x)) x = tree[x].parent!
    goto(x)
  }
  const makeMain = () => {
    let t = tree
    for (const id of pathTo(tree, cur)) t = promote(t, id)
    setTree(t)
  }

  // opening name along the path
  const opening = useMemo(() => {
    if (!book) return null
    let name: string | null = null
    for (const id of pathTo(tree, cur)) {
      if (!inBook[id]) break
      const n = book.name(tree[id].fen)
      if (n) name = n
    }
    return name
  }, [book, tree, cur, inBook])

  // ---- what to draw ----
  const stored = evals[posKey(fen)]
  const shownEval: Score | undefined = terminalScore(fen) ?? (live?.lines[0] && live.depth >= (stored?.depth ?? 0) ? live.lines[0] : stored?.lines[0])
  const curMove = cur !== ROOT ? classes[cur] : undefined
  const lastUci = cur !== ROOT ? node.uci : null
  const liveLines = live?.lines.length ? live.lines : stored?.lines ?? []

  // review hint: the move that should have been played instead of a bad one
  const arrows: { startSquare: string; endSquare: string; color: string }[] = []
  if (arrowCount > 0 && curMove && BAD_CLASSES.includes(curMove.cls) && curMove.bestUci) {
    arrows.push({ startSquare: curMove.bestUci.slice(0, 2), endSquare: curMove.bestUci.slice(2, 4), color: 'rgba(129,182,76,0.85)' })
  }
  // engine arrows: one per top line, thicker and bluer for better moves
  const engineArrows: EngineArrow[] = []
  if (liveOn && arrowCount > 0 && !terminalScore(fen)) {
    const stm = fen.split(' ')[1] === 'w' ? 1 : -1
    const wpFor = (l: Score) => (stm === 1 ? winPercent(l) : 100 - winPercent(l))
    const top = liveLines.filter((l) => l.pv[0]).slice(0, arrowCount)
    const best = top[0] ? wpFor(top[0]) : 0
    top.forEach((l, i) => {
      engineArrows.push({ uci: l.pv[0], ...arrowStyle(i, best - wpFor(l)), label: arrowCount > 1 ? formatScore(l) : undefined })
    })
  }

  const squareStyles: Record<string, React.CSSProperties> = {}
  if (lastUci) {
    const col = curMove ? CLASS_META[curMove.cls].color : '#ffd64f'
    squareStyles[lastUci.slice(0, 2)] = { background: col + '55' }
    squareStyles[lastUci.slice(2, 4)] = { background: col + '88' }
  }
  const pos = new Chess(fen)
  if (selected) {
    squareStyles[selected] = { background: 'rgba(255,214,79,0.6)' }
    for (const m of pos.moves({ square: selected, verbose: true })) {
      squareStyles[m.to] = {
        ...(squareStyles[m.to] || {}),
        backgroundImage: m.captured ? 'radial-gradient(circle, transparent 58%, rgba(0,0,0,.28) 60%)' : 'radial-gradient(circle, rgba(0,0,0,.25) 18%, transparent 20%)',
      }
    }
  }
  if (pos.inCheck()) {
    const k = findKing(pos, pos.turn())
    if (k) squareStyles[k] = { ...(squareStyles[k] || {}), background: 'radial-gradient(circle, rgba(255,40,40,.85) 0%, rgba(255,40,40,0) 75%)' }
  }

  const clockFor = (color: 'w' | 'b') => {
    for (let x: string | null = cur; x && x !== ROOT; x = tree[x].parent) if (tree[x].color === color && tree[x].clock) return tree[x].clock
    return null
  }
  const top = orientation === 'white' ? 'b' : 'w'
  const bottom = top === 'w' ? 'b' : 'w'

  const renderPlayer = (c: 'w' | 'b') => {
    const name = c === 'w' ? source.white : source.black
    const prof = profiles[c]
    const code = countryCode(prof)
    const flag = flagUrl(code)
    const rating = game.headers[c === 'w' ? 'WhiteElo' : 'BlackElo']
    return (
      <div className="pbar">
        <span className={`pavatar ${c === 'w' ? 'white' : 'black'}`}>
          {prof?.avatar ? <img src={prof.avatar} alt="" /> : <span>{(name || '?')[0].toUpperCase()}</span>}
        </span>
        {prof?.title && <span className="title-badge">{prof.title}</span>}
        <button className="link pname" onClick={() => source.url && onPlayer(name)}>{name}</button>
        {rating && <span className="muted">({rating})</span>}
        {flag && <img className="flag" src={flag} alt={countryName(code)} title={countryName(code)} />}
        {report && isGameLine && <span className="acc-pill">{report.accuracy[c].toFixed(1)}</span>}
        <span className="clock">{clockFor(c) ?? ''}</span>
      </div>
    )
  }

  const keyMoments = report
    ? report.moves.map((m, i) => ({ m, i })).filter(({ m }) => BAD_CLASSES.includes(m.cls) && m.wpLoss >= 10).sort((a, b) => b.m.wpLoss - a.m.wpLoss).slice(0, 5)
    : []
  const nameOf = (c: 'w' | 'b') => (source.board ? (c === 'w' ? 'White' : 'Black') : c === 'w' ? source.white : source.black)
  const canDelete = cur !== ROOT && !node.fromGame

  return (
    <section className="gameview">
      <div className="gv-top">
        <button className="link" onClick={onBack}>← Back</button>
        <span className="muted small">
          {source.board ? 'Analysis board' : [game.headers.Date?.replace(/\./g, '-'), game.headers.Termination].filter(Boolean).join(' · ')}
        </span>
        {opening && <span className="opening small">{opening}</span>}
      </div>

      <div className="gv-grid">
        <div className="board-col">
          {!source.board && renderPlayer(top)}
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
                  onSquareClick,
                  allowDrawingArrows: true,
                  clearArrowsOnPositionChange: true,
                  animationDurationInMs: 160,
                  darkSquareStyle: { backgroundColor: '#769656' },
                  lightSquareStyle: { backgroundColor: '#eeeed2' },
                }}
              />
              {engineArrows.length > 0 && <BoardArrows arrows={engineArrows} orientation={orientation} />}
              {lastUci && curMove && <Badge square={lastUci.slice(2, 4)} orientation={orientation} cls={curMove.cls} />}
            </div>
          </div>
          {!source.board && renderPlayer(bottom)}
          <div className="controls">
            <button onClick={() => goto(ROOT)} aria-label="Start">⏮</button>
            <button onClick={back} aria-label="Previous">◀</button>
            <button onClick={fwd} aria-label="Next">▶</button>
            <button onClick={toEnd} aria-label="End">⏭</button>
            <button onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))} aria-label="Flip board">⇅</button>
          </div>
        </div>

        <div className="side-col">
          {!onMain && (
            <div className="panel var">
              <span>You're in a branch. It's saved with this {source.board ? 'board' : 'game'}.</span>
              <div className="var-actions">
                <button className="link" onClick={mainAncestor}>Back to main line</button>
                {source.board && <button className="link" onClick={makeMain}>Make main line</button>}
                {canDelete && <button className="link danger" onClick={deleteBranch}>Delete from here</button>}
              </div>
            </div>
          )}
          {onMain && source.board && canDelete && (
            <div className="panel var subtle">
              <span className="muted small">Main line of this board</span>
              <button className="link danger" onClick={deleteBranch}>Delete from here</button>
            </div>
          )}

          <div className="panel">
            {lineIds.length === 0 && <div className="muted small">Play moves on the board (drag or tap). The engine analyzes every position live and grades each move as you go.</div>}
            {lineIds.length > 0 && !report && !analyzing && (
              <div className="analyze-box">
                <div className="seg">
                  {DEPTHS.map((d) => (
                    <button key={d.v} className={depth === d.v ? 'on' : ''} onClick={() => { setDepth(d.v); local.set('depth', d.v) }}>
                      {d.l} <span className="muted small">d{d.v}</span>
                    </button>
                  ))}
                </div>
                <button className="primary big" onClick={runReview}>{isGameLine ? 'Analyze game' : 'Review this line'}</button>
              </div>
            )}
            {analyzing && progress && (
              <div className="progress">
                <div className="progress-label">
                  <span>Analyzing position {progress[0]} of {progress[1]}</span>
                  <button className="link" onClick={() => { signal.current.cancelled = true }}>Cancel</button>
                </div>
                <div className="bar"><div style={{ width: `${(progress[0] / progress[1]) * 100}%` }} /></div>
              </div>
            )}
            {report && (
              <>
                <div className="report">
                  <div className="report-head">
                    <span className="small muted">{isGameLine ? 'Game review' : 'Line review'}</span>
                    <span className="rh-name">{nameOf('w')}</span>
                    <span className="rh-name">{nameOf('b')}</span>
                  </div>
                  <div className="report-row acc-row">
                    <span>Accuracy</span>
                    <b className="acc-box w">{report.accuracy.w.toFixed(1)}</b>
                    <b className="acc-box b">{report.accuracy.b.toFixed(1)}</b>
                  </div>
                  {CLASS_ORDER.map((k) => (
                    <div key={k} className="report-row">
                      <span><Glyph cls={k} /> {CLASS_META[k].label}</span>
                      <b style={{ color: report.counts.w[k] ? CLASS_META[k].color : undefined }}>{report.counts.w[k]}</b>
                      <b style={{ color: report.counts.b[k] ? CLASS_META[k].color : undefined }}>{report.counts.b[k]}</b>
                    </div>
                  ))}
                </div>
                <EvalGraph evals={report.evals} moves={report.moves} ply={plyInLine} onSelect={(p) => goto(p === 0 ? ROOT : lineIds[p - 1])} />
                <div className="muted small re">
                  Depth {report.depth}
                  {report.depth < depth && !analyzing && <> · <button className="link small" onClick={runReview}>Deepen to d{depth}</button></>}
                </div>
              </>
            )}
          </div>

          {curMove && (
            <div className="panel verdict" style={{ borderColor: CLASS_META[curMove.cls].color }}>
              <Glyph cls={curMove.cls} />
              <div>
                <b>{node.san} {VERDICT[curMove.cls]}</b>
                {curMove.bestSan && curMove.bestUci !== node.uci && curMove.cls !== 'best' && curMove.cls !== 'book' && (
                  <div className="muted small">Best was <b className="best-san">{curMove.bestSan}</b> · {curMove.bestLine.slice(0, 6).join(' ')}</div>
                )}
                {curMove.cls === 'book' && opening && <div className="muted small">{opening}</div>}
              </div>
              <span className="verdict-eval">{formatScore(shownEval)}</span>
            </div>
          )}

          <div className="panel engine">
            <div className="engine-head">
              <label className="toggle">
                <input type="checkbox" checked={liveOn} onChange={(e) => { setLiveOn(e.target.checked); local.set('live-engine', e.target.checked) }} />
                <span />
              </label>
              <span className="small">{engineName}</span>
              <span className="muted small eng-status">{analyzing ? 'busy reviewing' : !liveOn ? 'off' : terminalScore(fen) ? 'game over' : live ? `depth ${live.depth}` : 'thinking…'}</span>
            </div>
            <div className="arrow-set">
              <span className="small muted">Arrows</span>
              <div className="seg mini">
                {[0, 1, 2, 3, 4].map((n) => (
                  <button key={n} className={arrowCount === n ? 'on' : ''} onClick={() => { setArrowCount(n); local.set('arrow-count', n) }}>
                    {n === 0 ? 'Off' : n}
                  </button>
                ))}
              </div>
              {arrowCount > 0 && (
                <span className="arrow-legend small">
                  <i style={{ background: '#3b9cf5' }} />best <i style={{ background: '#78bf4d' }} />good <i style={{ background: '#e9b13f' }} />dubious <i style={{ background: '#e0524a' }} />bad
                </span>
              )}
            </div>
            {liveOn && !terminalScore(fen) && liveLines.map((l) => (
              <div key={l.multipv} className="eline">
                <span className={`score ${winPercent(l) >= 50 ? 'pos' : 'neg'}`}>{formatScore(l)}</span>
                <span className="pv">{uciToSan(fen, l.pv, 10).join(' ')}</span>
              </div>
            ))}
          </div>

          <MoveList
            tree={tree}
            cur={cur}
            classes={classes}
            onSelect={goto}
            footer={!source.board && game.headers.Result ? <div className="result-line">{game.headers.Result}{game.headers.Termination ? ` · ${game.headers.Termination}` : ''}</div> : null}
          />

          {keyMoments.length > 0 && (
            <div className="panel moments">
              <h3>Key moments</h3>
              {keyMoments.map(({ m, i }) => {
                const id = lineIds[i]
                const n = tree[id]
                return (
                  <button key={id} className="moment" onClick={() => goto(id)}>
                    <Glyph cls={m.cls} small />
                    <span>{n.san}</span>
                    <span className="muted small">{nameOf(n.color!)} · best {m.bestSan}</span>
                    <span className="loss">−{m.wpLoss.toFixed(0)}%</span>
                  </button>
                )
              })}
            </div>
          )}

          <div className="fen muted small">
            <span>FEN</span>
            <code>{fen}</code>
          </div>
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
const VERDICT: Record<MoveClass, string> = {
  brilliant: 'is brilliant', great: 'is a great move', best: 'is the best move', excellent: 'is excellent', good: 'is good',
  book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder',
}
