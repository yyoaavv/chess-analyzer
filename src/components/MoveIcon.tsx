import { CLASS_META, type MoveClass } from '../lib/analysis'

// Our own move-grade icons: a colored disc with a white symbol (drawn here, no image files).
const STAR = 'M10 4.2l1.75 3.55 3.92.57-2.84 2.76.67 3.9L10 13.13l-3.5 1.85.67-3.9-2.84-2.76 3.92-.57z'
const CHECK = 'M5.6 10.3l2.9 2.9 5.9-6'
const DOUBLE_CHECK = ['M3.8 10.6l2.5 2.5 5.1-5.3', 'M8.6 12.9l.4.4 5.6-5.8']
const CROSS = ['M6.8 6.8l6.4 6.4', 'M13.2 6.8l-6.4 6.4']
const BOOK = 'M10 6.4c-1.4-1-3.2-1.3-4.9-1.1v8.4c1.7-.2 3.5.1 4.9 1.1 1.4-1 3.2-1.3 4.9-1.1V5.3c-1.7-.2-3.5.1-4.9 1.1zM10 6.4v8.4'

const TEXT: Partial<Record<MoveClass, string>> = { brilliant: '!!', great: '!', inaccuracy: '?!', mistake: '?', blunder: '??' }

export default function MoveIcon({ cls, size = 20, title = true }: { cls: MoveClass; size?: number; title?: boolean }) {
  const color = CLASS_META[cls].color
  const stroke = { fill: 'none', stroke: '#fff', strokeWidth: 2.1, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg className="move-icon" width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={CLASS_META[cls].label}>
      {title && <title>{CLASS_META[cls].label}</title>}
      <circle cx="10" cy="10.6" r="9.4" fill="#000" opacity="0.28" />
      <circle cx="10" cy="10" r="9.4" fill={color} />
      <circle cx="10" cy="10" r="8.6" fill="none" stroke="#fff" strokeOpacity="0.18" strokeWidth="0.8" />
      {TEXT[cls] && (
        <text x="10" y="14.3" textAnchor="middle" fontSize={TEXT[cls]!.length > 1 ? 10.5 : 12} fontWeight={900} fill="#fff"
          fontFamily="Inter, system-ui, sans-serif" letterSpacing={TEXT[cls]!.length > 1 ? -0.8 : 0}>
          {TEXT[cls]}
        </text>
      )}
      {cls === 'best' && <path d={STAR} fill="#fff" />}
      {cls === 'excellent' && DOUBLE_CHECK.map((d) => <path key={d} d={d} {...stroke} strokeWidth={1.9} />)}
      {cls === 'good' && <path d={CHECK} {...stroke} />}
      {cls === 'miss' && CROSS.map((d) => <path key={d} d={d} {...stroke} />)}
      {cls === 'book' && <path d={BOOK} {...stroke} strokeWidth={1.5} />}
    </svg>
  )
}
