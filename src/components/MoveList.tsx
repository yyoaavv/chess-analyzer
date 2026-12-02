import { useEffect, useRef, type ReactNode } from 'react'
import { ROOT, moveNumber, type Tree } from '../lib/tree'
import { CLASS_META, type MoveAnalysis } from '../lib/analysis'

type Props = {
  tree: Tree
  cur: string
  classes: Record<string, MoveAnalysis>
  onSelect: (id: string) => void
  footer?: ReactNode
}

/** Main line in two columns; branches shown indented under the move they start from. */
export default function MoveList({ tree, cur, classes, onSelect, footer }: Props) {
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = box.current?.querySelector('.cur') as HTMLElement | null
    if (!el || !box.current) return
    const b = box.current
    const top = el.offsetTop - b.offsetTop
    if (top < b.scrollTop || top > b.scrollTop + b.clientHeight - 30) b.scrollTop = top - b.clientHeight / 2
  }, [cur])

  const glyph = (id: string, small = true) => {
    const c = classes[id]
    return c ? <span className={`glyph ${small ? 'sm' : ''}`} style={{ background: CLASS_META[c.cls].color }}>{CLASS_META[c.cls].glyph}</span> : null
  }

  const token = (id: string, showNum: boolean) => {
    const n = tree[id]
    const { num, white } = moveNumber(tree, id)
    return (
      <button key={id} className={`vmv ${id === cur ? 'cur' : ''}`} onClick={() => onSelect(id)}>
        {showNum && <span className="vnum">{num}{white ? '.' : '…'}</span>}
        {glyph(id)}
        {n.san}
      </button>
    )
  }

  // a branch rendered inline, with nested sub-branches in parentheses
  const seq = (startId: string): ReactNode[] => {
    const out: ReactNode[] = []
    let id: string | undefined = startId
    let num = true
    let first = true
    while (id) {
      const n: Tree[string] = tree[id]
      out.push(token(id, num || n.color === 'w'))
      num = false
      if (!first) {
        for (const alt of tree[n.parent!].children.slice(1)) {
          out.push(<span key={`p${alt}`} className="sub">({seq(alt)})</span>)
          num = true
        }
      }
      first = false
      id = n.children[0]
    }
    return out
  }

  // main line = first-child chain from the root
  const main: string[] = []
  for (let x = tree[ROOT].children[0]; x; x = tree[x].children[0]) main.push(x)
  const blackFirst = tree[ROOT].fen.split(' ')[1] === 'b'

  const rows: ReactNode[] = []
  let i = 0
  while (i < main.length) {
    const pair: (string | null)[] = []
    if (i === 0 && blackFirst) pair.push(null, main[i++])
    else { pair.push(main[i++]); if (i < main.length) pair.push(main[i++]); else pair.push(null) }
    const first = pair.find(Boolean)!
    rows.push(
      <div key={`r${first}`} className="mrow">
        <span className="mnum">{moveNumber(tree, first).num}.</span>
        {pair.map((id, k) => id ? (
          <button key={id} className={`mv ${id === cur ? 'cur' : ''}`} onClick={() => onSelect(id)}>
            {glyph(id)}
            {tree[id].san}
            {tree[id].clock && <span className="mclk">{tree[id].clock}</span>}
          </button>
        ) : <span key={`e${k}`} />)}
      </div>,
    )
    for (const id of pair) {
      if (!id) continue
      const alts = tree[tree[id].parent!].children.slice(1)
      if (alts.length) rows.push(<div key={`v${id}`} className="var-block">{alts.map((a) => <div key={a} className="var-line">{seq(a)}</div>)}</div>)
    }
  }

  return (
    <div className="panel moves" ref={box}>
      {rows.length ? rows : <div className="muted small empty-moves">Make a move on the board to start.</div>}
      {footer}
    </div>
  )
}
