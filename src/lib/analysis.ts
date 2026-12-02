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

export type ParsedGame = {
  headers: Record<string, string>
  fens: string[] // fens[0] = start, fens[i] = after ply i
  moves: { san: string; uci: string; from: Square; to: Square; color: 'w' | 'b' }[]
  clocks: (string | null)[] // clock after each ply
}

export function parseGame(pgn: string): ParsedGame {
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

// ---------- maths (Lichess-style win% and accuracy) ----------
export function scoreToCp(s: Score | undefined): number {
  if (!s) return 0
  if (s.mate !== undefined) return s.mate > 0 ? 10000 - Math.abs(s.mate) * 10 : -10000 + Math.abs(s.mate) * 10
  return s.cp ?? 0
}
export function winPercent(s: Score | undefined): number {
  // White's winning chances, 0..100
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

// ---------- analysis ----------
export type MoveAnalysis = {
  cls: MoveClass
  accuracy: number
  wpLoss: number
  bestUci: string | null
  bestSan: string | null
  bestLine: string[] // SAN
}
export type GameAnalysis = {
  depth: number
  evals: Score[] // per position, White's POV
  bestLines: EngineLine[][] // per position
  moves: MoveAnalysis[]
  accuracy: { w: number; b: number }
  counts: { w: Record<MoveClass, number>; b: Record<MoveClass, number> }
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
  const m = c.move({ from, to, promotion: uci[4] })
  if (!m) return false
  const opp = piece.color === 'w' ? 'b' : 'w'
  const attackers = c.attackers(to, opp)
  if (!attackers.length) return false
  const gained = captured ? VALUES[captured.type] : 0
  const cheapest = Math.min(...attackers.map((sq) => VALUES[c.get(sq)!.type] || 99))
  const defended = c.isAttacked(to, piece.color)
  const val = VALUES[piece.type]
  return gained < val && (!defended || cheapest < val)
}

function emptyCounts() {
  return Object.fromEntries(CLASS_ORDER.map((k) => [k, 0])) as Record<MoveClass, number>
}

export async function analyzeGame(
  game: ParsedGame,
  depth: number,
  onProgress: (done: number, total: number) => void,
  signal: { cancelled: boolean },
): Promise<GameAnalysis | null> {
  const engine = getEngine()
  engine.newGame()
  const evals: Score[] = []
  const bestLines: EngineLine[][] = []
  const total = game.fens.length
  for (let i = 0; i < total; i++) {
    if (signal.cancelled) return null
    const fen = game.fens[i]
    const c = new Chess(fen)
    if (c.isCheckmate()) {
      evals.push({ mate: c.turn() === 'w' ? -0.5 : 0.5 })
      bestLines.push([])
    } else if (c.isDraw() || c.isStalemate()) {
      evals.push({ cp: 0 })
      bestLines.push([])
    } else {
      const r = await engine.search({ fen, depth, multipv: 2 }).promise
      if (!r) return null
      evals.push(r.lines[0] ?? { cp: 0 })
      bestLines.push(r.lines)
    }
    onProgress(i + 1, total)
  }
  return buildAnalysis(game, evals, bestLines, depth)
}

export function buildAnalysis(game: ParsedGame, evals: Score[], bestLines: EngineLine[][], depth: number): GameAnalysis {
  const moves: MoveAnalysis[] = []
  const counts = { w: emptyCounts(), b: emptyCounts() }
  const accs: { w: number[]; b: number[] } = { w: [], b: [] }
  const wps = evals.map(winPercent)

  game.moves.forEach((mv, i) => {
    const white = mv.color === 'w'
    const before = white ? wps[i] : 100 - wps[i]
    const after = white ? wps[i + 1] : 100 - wps[i + 1]
    const isBestMove = (bestLines[i]?.[0]?.pv[0] ?? null) === mv.uci
    // engine horizon effects can make the best move look like a loss; the best move never loses anything
    const loss = isBestMove ? 0 : Math.max(0, before - after)
    const lines = bestLines[i] || []
    const bestUci = lines[0]?.pv[0] ?? null
    const isBest = bestUci === mv.uci
    let acc = isBest ? 100 : moveAccuracy(before, after)

    let cls: MoveClass
    if (isBest || loss < 1) cls = 'best'
    else if (loss < 3) cls = 'excellent'
    else if (loss < 7) cls = 'good'
    else if (loss < 12) cls = 'inaccuracy'
    else if (loss < 22) cls = 'mistake'
    else cls = 'blunder'

    // Great: the only good move (second-best is much worse)
    if (cls === 'best' && lines[1]) {
      const wp2 = winPercent(lines[1])
      const second = white ? wp2 : 100 - wp2
      if (before - second > 18 && after > 30 && before < 90) cls = 'great'
    }
    // Brilliant: a sound piece sacrifice that keeps a good position
    if ((cls === 'best' || cls === 'great' || cls === 'excellent') && after >= 50 && before < 95 && isSacrifice(game.fens[i], mv.uci)) {
      cls = 'brilliant'
    }
    // Miss: opponent just erred and you didn't punish it
    const prev = moves[i - 1]
    if ((cls === 'mistake' || cls === 'blunder' || cls === 'inaccuracy') && prev && (prev.cls === 'mistake' || prev.cls === 'blunder') && before > 60) {
      cls = 'miss'
    }
    if (cls === 'brilliant' || cls === 'great') acc = 100

    const side = white ? 'w' : 'b'
    counts[side][cls]++
    accs[side].push(acc)
    moves.push({
      cls,
      accuracy: acc,
      wpLoss: loss,
      bestUci,
      bestSan: bestUci ? uciToSan(game.fens[i], [bestUci])[0] ?? null : null,
      bestLine: lines[0] ? uciToSan(game.fens[i], lines[0].pv, 10) : [],
    })
  })

  // game accuracy: blend of volatility-weighted mean and harmonic mean (Lichess approach)
  const windowSize = Math.max(2, Math.min(8, Math.floor(wps.length / 10)))
  const weights = game.moves.map((_, i) => {
    const s = Math.max(0, i - windowSize + 1)
    return Math.max(0.5, Math.min(12, stdev(wps.slice(s, i + 2))))
  })
  const gameAcc = (side: 'w' | 'b') => {
    const idx = game.moves.map((m, i) => (m.color === side ? i : -1)).filter((i) => i >= 0)
    if (!idx.length) return 0
    const a = idx.map((i) => moves[i].accuracy)
    const w = idx.map((i) => weights[i])
    const weighted = a.reduce((s, x, k) => s + x * w[k], 0) / w.reduce((s, x) => s + x, 0)
    const harmonic = a.length / a.reduce((s, x) => s + 1 / Math.max(x, 1), 0)
    return Math.round(((weighted + harmonic) / 2) * 10) / 10
  }
  void accs
  return { depth, evals, bestLines, moves, accuracy: { w: gameAcc('w'), b: gameAcc('b') }, counts }
}
