// Stockfish (WASM) running in a Web Worker on the user's own device.
// All engine work goes through one queue so searches never overlap.

export type Score = { cp?: number; mate?: number } // always from White's point of view
export type EngineLine = Score & { multipv: number; depth: number; pv: string[] }
export type SearchResult = { lines: EngineLine[]; bestmove: string | null; depth: number }
export type SearchOpts = { fen: string; depth: number; multipv?: number; onUpdate?: (r: SearchResult) => void }

export type EngineInfo = { name: string; threads: number; multiThreaded: boolean }

class StockfishEngine {
  private worker: Worker
  private listener: ((line: string) => void) | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private activeToken = 0
  private tokenSeq = 0
  ready: Promise<EngineInfo>
  info: EngineInfo = { name: 'Stockfish', threads: 1, multiThreaded: false }

  constructor() {
    const multi = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && (navigator.hardwareConcurrency || 1) > 1
    const base = import.meta.env.BASE_URL
    const file = multi ? 'stockfish-19-lite.js' : 'stockfish-19-lite-single.js'
    this.worker = new Worker(`${base}engine/${file}`)
    this.worker.onmessage = (e) => {
      const text = typeof e.data === 'string' ? e.data : String(e.data)
      for (const line of text.split('\n')) if (line) this.listener?.(line)
    }
    const threads = multi ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1)) : 1
    this.ready = this.handshake(threads, multi)
  }

  private handshake(threads: number, multi: boolean) {
    return new Promise<EngineInfo>((resolve) => {
      let name = 'Stockfish'
      this.listener = (line) => {
        if (line.startsWith('id name')) name = line.slice(8)
        if (line === 'uciok') {
          if (multi) this.send(`setoption name Threads value ${threads}`)
          this.send('setoption name Hash value 64')
          this.send('isready')
        }
        if (line === 'readyok') {
          this.listener = null
          this.info = { name, threads, multiThreaded: multi }
          resolve(this.info)
        }
      }
      this.send('uci')
    })
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd)
  }

  newGame() {
    this.chain = this.chain.then(() => this.ready).then(() => this.send('ucinewgame'))
  }

  /** Queue a search. cancel() stops it early (the promise still resolves with what it found). */
  search(opts: SearchOpts): { promise: Promise<SearchResult | null>; cancel: () => void } {
    let cancelled = false
    const token = ++this.tokenSeq
    const promise = (this.chain = this.chain
      .catch(() => undefined)
      .then(() => this.ready)
      .then(() => (cancelled ? null : this.run(opts, token)))) as Promise<SearchResult | null>
    return {
      promise,
      cancel: () => {
        cancelled = true
        if (this.activeToken === token) this.send('stop')
      },
    }
  }

  private run({ fen, depth, multipv = 1, onUpdate }: SearchOpts, token: number) {
    return new Promise<SearchResult>((resolve) => {
      const blackToMove = fen.split(' ')[1] === 'b'
      const lines = new Map<number, EngineLine>()
      let lastDepth = 0
      const snapshot = (bestmove: string | null): SearchResult => ({
        lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv),
        bestmove,
        depth: lastDepth,
      })
      this.activeToken = token
      this.listener = (line) => {
        if (line.startsWith('info') && line.includes(' pv ') && !line.includes('bound')) {
          const parsed = parseInfo(line, blackToMove)
          if (!parsed) return
          lines.set(parsed.multipv, parsed)
          lastDepth = Math.max(lastDepth, parsed.depth)
          if (parsed.multipv === 1) onUpdate?.(snapshot(null))
        } else if (line.startsWith('info') && line.includes('score mate 0')) {
          // side to move is checkmated
          lines.set(1, { multipv: 1, depth: 0, pv: [], mate: blackToMove ? 0.5 : -0.5 })
        } else if (line.startsWith('bestmove')) {
          this.listener = null
          this.activeToken = 0
          const bm = line.split(' ')[1]
          resolve(snapshot(bm && bm !== '(none)' ? bm : null))
        }
      }
      this.send(`setoption name MultiPV value ${multipv}`)
      this.send(`position fen ${fen}`)
      this.send(`go depth ${depth}`)
    })
  }
}

function parseInfo(line: string, blackToMove: boolean): EngineLine | null {
  const t = line.split(' ')
  let depth = 0, multipv = 1, cp: number | undefined, mate: number | undefined, pv: string[] = []
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth': depth = +t[++i]; break
      case 'multipv': multipv = +t[++i]; break
      case 'score':
        if (t[i + 1] === 'cp') cp = +t[i + 2]
        else if (t[i + 1] === 'mate') mate = +t[i + 2]
        i += 2
        break
      case 'pv': pv = t.slice(i + 1); i = t.length; break
    }
  }
  if (cp === undefined && mate === undefined) return null
  const s = blackToMove ? -1 : 1
  return { depth, multipv, pv, cp: cp !== undefined ? cp * s : undefined, mate: mate !== undefined ? mate * s : undefined }
}

let instance: StockfishEngine | null = null
export function getEngine() {
  if (!instance) instance = new StockfishEngine()
  return instance
}

export function formatScore(s: Score | undefined): string {
  if (!s) return '…'
  if (s.mate !== undefined) {
    if (Math.abs(s.mate) < 1) return s.mate > 0 ? '1-0' : '0-1'
    return `${s.mate > 0 ? '' : '-'}M${Math.abs(s.mate)}`
  }
  const v = (s.cp ?? 0) / 100
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`
}
