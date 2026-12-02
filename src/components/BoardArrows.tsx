// Engine arrows drawn over the board: thickness and color follow how good each move is.
export type EngineArrow = { uci: string; color: string; width: number; opacity: number; label?: string }

export function arrowStyle(rank: number, lossPct: number): { color: string; width: number; opacity: number } {
  // lossPct = how much worse than the best line, in win-chance points for the side to move
  const color = lossPct < 2 ? '#3b9cf5' : lossPct < 6 ? '#78bf4d' : lossPct < 15 ? '#e9b13f' : '#e0524a'
  const width = [0.26, 0.19, 0.145, 0.11][rank] ?? 0.1
  const opacity = [0.9, 0.78, 0.68, 0.6][rank] ?? 0.55
  return { color, width, opacity }
}

export default function BoardArrows({ arrows, orientation }: { arrows: EngineArrow[]; orientation: 'white' | 'black' }) {
  const center = (sq: string) => {
    const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1
    return orientation === 'white' ? { x: f + 0.5, y: 7 - r + 0.5 } : { x: 7 - f + 0.5, y: r + 0.5 }
  }
  // draw weakest first so the best arrow sits on top
  const ordered = [...arrows].reverse()
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
      {ordered.map((a) => {
        const s = center(a.uci.slice(0, 2)), e = center(a.uci.slice(2, 4))
        const dx = e.x - s.x, dy = e.y - s.y
        const len = Math.hypot(dx, dy)
        if (!len) return null
        const ux = dx / len, uy = dy / len
        const head = Math.max(0.28, a.width * 2.1)
        const headW = a.width * 2.4
        const sx = s.x + ux * 0.18, sy = s.y + uy * 0.18 // start a little off the piece center
        const bx = e.x - ux * head, by = e.y - uy * head // base of the arrow head
        const px = -uy, py = ux
        const hw = a.width / 2
        const points = [
          [sx + px * hw, sy + py * hw], [bx + px * hw, by + py * hw], [bx + px * headW / 2, by + py * headW / 2],
          [e.x, e.y],
          [bx - px * headW / 2, by - py * headW / 2], [bx - px * hw, by - py * hw], [sx - px * hw, sy - py * hw],
        ].map((p) => p.map((v) => v.toFixed(3)).join(',')).join(' ')
        return (
          <g key={a.uci} opacity={a.opacity}>
            <polygon points={points} fill={a.color} />
            {a.label && (
              <g transform={`translate(${(e.x - ux * 0.32).toFixed(3)},${(e.y - uy * 0.32 - 0.36).toFixed(3)})`}>
                <rect x={-0.3} y={-0.13} width={0.6} height={0.26} rx={0.08} fill="#111" opacity={0.85} />
                <text x={0} y={0.065} textAnchor="middle" fontSize={0.17} fontWeight={700} fill="#fff">{a.label}</text>
              </g>
            )}
          </g>
        )
      })}
    </svg>
  )
}
