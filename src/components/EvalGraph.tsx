import { useEffect, useRef, useState } from 'react'
import type { Score } from '../lib/engine'
import { winPercent, CLASS_META, type MoveAnalysis } from '../lib/analysis'

export default function EvalGraph({ evals, moves, ply, onSelect }: { evals: Score[]; moves: MoveAnalysis[]; ply: number; onSelect: (p: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(300)
  const H = 96
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = Math.max(1, evals.length - 1)
  const x = (i: number) => (i / n) * w
  const y = (s: Score) => H - (winPercent(s) / 100) * H
  const pts = evals.map((s, i) => `${x(i).toFixed(1)},${y(s).toFixed(1)}`).join(' ')
  const area = `0,${H} ${pts} ${w},${H}`
  const marks = moves
    .map((m, i) => ({ m, i: i + 1 }))
    .filter(({ m }) => m.cls === 'blunder' || m.cls === 'mistake' || m.cls === 'miss' || m.cls === 'brilliant' || m.cls === 'great')

  const pick = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    onSelect(Math.max(0, Math.min(n, Math.round(((clientX - r.left) / r.width) * n))))
  }

  return (
    <div
      className="graph"
      ref={ref}
      onPointerDown={(e) => { pick(e.clientX); (e.target as Element).setPointerCapture?.(e.pointerId) }}
      onPointerMove={(e) => e.buttons && pick(e.clientX)}
      role="slider"
      aria-label="Evaluation graph"
      aria-valuenow={ply}
    >
      <svg width={w} height={H}>
        <rect width={w} height={H} className="g-bg" />
        <polygon points={area} className="g-area" />
        <line x1={0} x2={w} y1={H / 2} y2={H / 2} className="g-mid" />
        <line x1={x(ply)} x2={x(ply)} y1={0} y2={H} className="g-cur" />
        {marks.map(({ m, i }) => (
          <circle key={i} cx={x(i)} cy={y(evals[i])} r={3.5} fill={CLASS_META[m.cls].color} stroke="#000" strokeWidth={0.6} />
        ))}
      </svg>
    </div>
  )
}
