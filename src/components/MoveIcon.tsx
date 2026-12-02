import { CLASS_META, type MoveClass } from '../lib/analysis'

// Our own move-grade icons: a colored disc with a white symbol (drawn here, no image files).
const STAR = 'M10 4.6l1.75 3.55 3.92.57-2.84 2.76.67 3.9L10 13.53l-3.5 1.85.67-3.9-2.84-2.76 3.92-.57z'
const CHECK = 'M5.7 10.2l2.8 2.8 5.8-5.9'
// thumbs up: cuff + hand, centered on the disc
const THUMB_CUFF = 'M4.9 9.3h2.3a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H4.9a.5.5 0 0 1-.5-.5v-5a.5.5 0 0 1 .5-.5z'
const THUMB_HAND = 'M8.5 9.4l2.1-3.9c.35-.65 1.45-.45 1.4.4l-.3 2.6h2.6c.85 0 1.45.8 1.2 1.6l-1.2 3.9c-.17.55-.65.9-1.2.9H8.5z'
const CROSS = ['M6.8 6.8l6.4 6.4', 'M13.2 6.8l-6.4 6.4']
const BOOK = 'M10 6.2c-1.4-1-3.2-1.3-4.9-1.1v8.4c1.7-.2 3.5.1 4.9 1.1 1.4-1 3.2-1.3 4.9-1.1V5.1c-1.7-.2-3.5.1-4.9 1.1zM10 6.2v8.4'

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
        <text x={TEXT[cls]!.length > 1 ? 9.75 : 10} y="10.15" textAnchor="middle" dominantBaseline="central"
          fontSize={TEXT[cls]!.length > 1 ? 10.5 : 12} fontWeight={900} fill="#fff"
          fontFamily="Inter, system-ui, sans-serif" letterSpacing={TEXT[cls]!.length > 1 ? -0.6 : 0}>
          {TEXT[cls]}
        </text>
      )}
      {cls === 'best' && <path d={STAR} fill="#fff" />}
      {cls === 'excellent' && <><path d={THUMB_CUFF} fill="#fff" /><path d={THUMB_HAND} fill="#fff" /></>}
      {cls === 'good' && <path d={CHECK} {...stroke} />}
      {cls === 'miss' && CROSS.map((d) => <path key={d} d={d} {...stroke} />)}
      {cls === 'book' && <path d={BOOK} {...stroke} strokeWidth={1.5} />}
    </svg>
  )
}
