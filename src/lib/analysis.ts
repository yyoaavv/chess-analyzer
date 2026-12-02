import { Chess, type Square } from 'chess.js'
import { getEngine, type Score, type EngineLine } from './engine'

export type MoveClass =
  | 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'book'
  | 'inaccuracy' | 'mistake' | 'miss' | 'blunder'

export const CLASS_META: Record<MoveClass, { label: string; glyph: string; color: string }> = {
  brilliant: { label: 'Brilliant', glyph: '!!', color: '#1bada6' },
  great: { label: 'Great', glyph: '!', color: '#5b8bb0' },
  best: { label: 'Best', glyph: '★', color: '#7fa650' },
  excellent: { label: 'Excellent', glyph: '✓', color: '#98bc4b' },
  good: { label: 'Good', glyph: '✓', color: '#97af8b' },
  book: { label: 'Book', glyph: '◆', color: '#a88865' },
  inaccuracy: { label: 'Inaccuracy', glyph: '?!', color: '#f0c15c' },
  mistake: { label: 'Mistake', glyph: '?', color: '#e6912c' },
  miss: { label: 'Miss', glyph: '✕', color: '#ee6b55' },
  blunder: { label: 'Blunder', glyph: '??', color: '#ca3431' },
}
export const CLASS_ORDER: MoveClass[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']
export const BAD_CLASSES: MoveClass[] = ['inaccuracy', 'mistake', 'miss', 'blunder']

export type ParsedGame = {
  headers: Record<string, string>
  fens: string[] // fens[0] = start, fens[i] = after ply i
  moves: { san: string; uci: string; from: Square; to: Square; color: 'w' | 'b' }[]
  clocks: (string | null)[] // clock after each ply
}

export function parseGame(pgn: string, startFen?: string): ParsedGame {
  if (!pgn.trim()) {
    const c = new Chess(startFen || undefined)
    return { headers: {}, fens: [c.fen()], moves: [], clocks: [] }
  }
  const chess = new Chess()
  chess.loadPgn(pgn)
  const headers = chess.getHeaders()
  const history = chess.history({ verbose: true })
  const start = new Chess(headers.FEN || undefined)
  const fens = [start.fen()]
  const moves = history.map((m) => {
    fens.push(m.after)
    return { san: m.san, uci: m.from + m.to + (m.promotion || ''), from: m.from, to: m.to, color: m.color }
  })
  const clockMatches = [...pgn.matchAll(/\[%clk ([\d:.]+)\]/g)].map((m) => m[1])
  const clocks = moves.map((_, i) => (clockMatches[i] ? clockMatches[i].replace(/^0:/, '').replace(/\.\d+$/, '') : null))
  return { headers, fens, moves, clocks }
}

// ---------- evaluation store (shared by the live engine and full reviews) ----------
export type EvalEntry = { lines: EngineLine[]; depth: number }
export type EvalStore = Record<string, EvalEntry>
/** Position key without move counters, so transpositions share an evaluation. */
export const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

/** Evaluation of a finished position (mate / draw), or null if the game goes on. */
export function terminalScore(fen: string): Score | null {
  const c = new Chess(fen)
  if (c.isCheckmate()) return { mate: c.turn() === 'w' ? -0.5 : 0.5 }
  if (c.isDraw() || c.isStalemate()) return { cp: 0 }
  return null
}
export function scoreOf(store: EvalStore, fen: string): Score | undefined {
  return terminalScore(fen) ?? store[posKey(fen)]?.lines[0]
}

// ---------- maths (Lichess-style win% and accuracy) ----------
export function scoreToCp(s: Score | undefined): number {
  if (!s) return 0
  if (s.mate !== undefined) return s.mate > 0 ? 10000 - Math.abs(s.mate) * 10 : -10000 + Math.abs(s.mate) * 10
  return s.cp ?? 0
}
export function winPercent(s: Score | undefined): number {
  if (s?.mate !== undefined) return s.mate > 0 ? 100 : 0
  const cp = Math.max(-1000, Math.min(1000, scoreToCp(s)))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}
function moveAccuracy(wpBefore: number, wpAfter: number) {
  const diff = Math.max(0, wpBefore - wpAfter)
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * diff) - 3.1669 + 1))
}
function stdev(xs: number[]) {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)
}

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

export function uciToSan(fen: string, ucis: string[], max = 99): string[] {
  const c = new Chess(fen)
  const out: string[] = []
  for (const u of ucis.slice(0, max)) {
    try {
      out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san)
    } catch { break }
  }
  return out
}

/** Was this move a real sacrifice? (moved piece left en prise for less material) */
function isSacrifice(fenBefore: string, uci: string): boolean {
  const c = new Chess(fenBefore)
  const from = uci.slice(0, 2) as Square, to = uci.slice(2, 4) as Square
  const piece = c.get(from)
  if (!piece || piece.type === 'p' || piece.type === 'k') return false
  const captured = c.get(to)
  try { c.move({ from, to, promotion: uci[4] }) } catch { return false }
  const opp = piece.color === 'w' ? 'b' : 'w'
  const attackers = c.attackers(to, opp)
  if (!attackers.length) return false
  const gained = captured ? VALUES[captured.type] : 0
  const cheapest = Math.min(...attackers.map((sq) => VALUES[c.get(sq)!.type] || 99))
  const defended = c.isAttacked(to, piece.color)
  const val = VALUES[piece.type]
  return gained < val && (!defended || cheapest < val)
}

export type MoveAnalysis = {
  cls: MoveClass
  accuracy: number
  wpLoss: number
  bestUci: string | null
  bestSan: string | null
  bestLine: string[] // SAN
}

/** Grade one move from the engine lines of the position before it and the score after it. */
export function classifyMove(
  fenBefore: string, uci: string, parentLines: EngineLine[], afterScore: Score, prevCls?: MoveClass, inBook = false,
): MoveAnalysis {
  const white = fenBefore.split(' ')[1] === 'w'
  const wpB = winPercent(parentLines[0]), wpA = winPercent(afterScore)
  const before = white ? wpB : 100 - wpB
  const after = white ? wpA : 100 - wpA
  const bestUci = parentLines[0]?.pv[0] ?? null
  const isBest = bestUci === uci
  // engine horizon effects can make the best move look like a loss; the best move never loses anything
  const loss = isBest ? 0 : Math.max(0, before - after)
  let acc = isBest ? 100 : moveAccuracy(before, after)

  let cls: MoveClass
  // only the engine's top move is "best"; moves that are nearly as good are "excellent"
  if (isBest) cls = 'best'
  else if (loss < 3) cls = 'excellent'
  else if (loss < 7) cls = 'good'
  else if (loss < 12) cls = 'inaccuracy'
  else if (loss < 22) cls = 'mistake'
  else cls = 'blunder'

  if (cls === 'best' && parentLines[1]) {
    const wp2 = winPercent(parentLines[1])
    const second = white ? wp2 : 100 - wp2
    if (before - second > 18 && after > 30 && before < 90) cls = 'great'
  }
  if ((cls === 'best' || cls === 'great' || cls === 'excellent') && after >= 50 && before < 95 && isSacrifice(fenBefore, uci)) {
    cls = 'brilliant'
  }
  if (BAD_CLASSES.includes(cls) && (prevCls === 'mistake' || prevCls === 'blunder') && before > 60) cls = 'miss'
  if (cls === 'brilliant' || cls === 'great') acc = 100
  // known opening theory: graded as book unless it actually throws something away
  if (inBook && loss < 12) { cls = 'book'; acc = 100 }

  return {
    cls,
    accuracy: acc,
    wpLoss: loss,
    bestUci,
    bestSan: bestUci ? uciToSan(fenBefore, [bestUci])[0] ?? null : null,
    bestLine: parentLines[0] ? uciToSan(fenBefore, parentLines[0].pv, 10) : [],
  }
}

export type LineMove = { fenBefore: string; fenAfter: string; uci: string; color: 'w' | 'b'; inBook: boolean }
export type LineReport = {
  moves: MoveAnalysis[]
  evals: Score[] // per position, including the start
  accuracy: { w: number; b: number }
  counts: { w: Record<MoveClass, number>; b: Record<MoveClass, number> }
  depth: number
}

function emptyCounts() {
  return Object.fromEntries(CLASS_ORDER.map((k) => [k, 0])) as Record<MoveClass, number>
}

/** Full review of a line, or null if some position in it has not been evaluated yet. */
export function reviewLine(line: LineMove[], store: EvalStore): LineReport | null {
  if (!line.length) return null
  const fens = [line[0].fenBefore, ...line.map((m) => m.fenAfter)]
  const evals: Score[] = []
  let depth = 99
  for (const f of fens) {
    const t = terminalScore(f)
    if (t) { evals.push(t); continue }
    const e = store[posKey(f)]
    if (!e?.lines[0]) return null
    evals.push(e.lines[0])
    depth = Math.min(depth, e.depth)
  }
  const counts = { w: emptyCounts(), b: emptyCounts() }
  const moves: MoveAnalysis[] = []
  line.forEach((m, i) => {
    const lines = store[posKey(m.fenBefore)]?.lines ?? []
    const a = classifyMove(m.fenBefore, m.uci, lines, evals[i + 1], moves[i - 1]?.cls, m.inBook)
    moves.push(a)
    counts[m.color][a.cls]++
  })
  const wps = evals.map(winPercent)
  const windowSize = Math.max(2, Math.min(8, Math.floor(wps.length / 10)))
  const weights = line.map((_, i) => Math.max(0.5, Math.min(12, stdev(wps.slice(Math.max(0, i - windowSize + 1), i + 2)))))
  const gameAcc = (side: 'w' | 'b') => {
    const idx = line.map((m, i) => (m.color === side ? i : -1)).filter((i) => i >= 0)
    if (!idx.length) return 0
    const a = idx.map((i) => moves[i].accuracy)
    const w = idx.map((i) => weights[i])
    const weighted = a.reduce((s, x, k) => s + x * w[k], 0) / w.reduce((s, x) => s + x, 0)
    const harmonic = a.length / a.reduce((s, x) => s + 1 / Math.max(x, 1), 0)
    return Math.round(((weighted + harmonic) / 2) * 10) / 10
  }
  return { moves, evals, accuracy: { w: gameAcc('w'), b: gameAcc('b') }, counts, depth: depth === 99 ? 0 : depth }
}

/** Evaluate every position that is missing or shallower than `depth`. */
export async function analyzePositions(
  fens: string[],
  depth: number,
  store: () => EvalStore,
  save: (fen: string, e: EvalEntry) => void,
  onProgress: (done: number, total: number) => void,
  signal: { cancelled: boolean },
): Promise<boolean> {
  const engine = getEngine()
  engine.newGame()
  const unique = [...new Map(fens.map((f) => [posKey(f), f])).values()]
  for (let i = 0; i < unique.length; i++) {
    if (signal.cancelled) return false
    const fen = unique[i]
    if (!terminalScore(fen) && (store()[posKey(fen)]?.depth ?? 0) < depth) {
      const r = await engine.search({ fen, depth, multipv: 2 }).promise
      if (!r) return false
      if (r.lines.length) save(fen, { lines: r.lines, depth: r.depth })
    }
    onProgress(i + 1, unique.length)
  }
  return true
}
