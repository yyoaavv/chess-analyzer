// Move tree: the game's moves are the main line, every move you try becomes a branch.
import type { ParsedGame } from './analysis'

export type TreeNode = {
  id: string
  parent: string | null
  children: string[] // children[0] is the main continuation
  fen: string
  san: string
  uci: string
  color: 'w' | 'b' | null // side that made the move (null for root)
  clock: string | null
  fromGame: boolean
}
export type Tree = Record<string, TreeNode>
export const ROOT = 'root'

export function treeFromGame(g: ParsedGame): Tree {
  const t: Tree = { [ROOT]: { id: ROOT, parent: null, children: [], fen: g.fens[0], san: '', uci: '', color: null, clock: null, fromGame: true } }
  let prev = ROOT
  g.moves.forEach((m, i) => {
    const id = `m${i + 1}`
    t[id] = { id, parent: prev, children: [], fen: g.fens[i + 1], san: m.san, uci: m.uci, color: m.color, clock: g.clocks[i], fromGame: true }
    t[prev].children.push(id)
    prev = id
  })
  return t
}

let seq = 0
export function addMove(t: Tree, parentId: string, m: { san: string; uci: string; fen: string; color: 'w' | 'b' }): { tree: Tree; id: string } {
  const parent = t[parentId]
  const existing = parent.children.find((c) => t[c].uci === m.uci)
  if (existing) return { tree: t, id: existing }
  const id = `v${Date.now().toString(36)}${(seq++).toString(36)}`
  return {
    id,
    tree: {
      ...t,
      [parentId]: { ...parent, children: [...parent.children, id] },
      [id]: { id, parent: parentId, children: [], fen: m.fen, san: m.san, uci: m.uci, color: m.color, clock: null, fromGame: false },
    },
  }
}

export function removeSubtree(t: Tree, id: string): Tree {
  const node = t[id]
  if (!node?.parent) return t
  const out = { ...t }
  const drop = (x: string) => { out[x].children.forEach(drop); delete out[x] }
  drop(id)
  const p = out[node.parent]
  out[node.parent] = { ...p, children: p.children.filter((c) => c !== id) }
  return out
}

export function promote(t: Tree, id: string): Tree {
  const node = t[id]
  if (!node?.parent) return t
  const p = t[node.parent]
  return { ...t, [p.id]: { ...p, children: [id, ...p.children.filter((c) => c !== id)] } }
}

/** ids from the first move to `id` (root excluded) */
export function pathTo(t: Tree, id: string): string[] {
  const out: string[] = []
  for (let x: string | null = id; x && x !== ROOT; x = t[x]?.parent ?? null) out.unshift(x)
  return out
}

/** The whole line through `id`: its path plus the main continuation after it. */
export function lineThrough(t: Tree, id: string): string[] {
  const out = pathTo(t, id)
  for (let x = t[id]?.children[0]; x; x = t[x].children[0]) out.push(x)
  return out
}

export function isMainline(t: Tree, id: string): boolean {
  for (let x = id; x !== ROOT; ) {
    const p = t[x].parent!
    if (t[p].children[0] !== x) return false
    x = p
  }
  return true
}

/** Move number label: "12." for white, "12…" for black */
export function moveNumber(t: Tree, id: string): { num: number; white: boolean } {
  const ply = pathTo(t, id).length
  const rootBlack = t[ROOT].fen.split(' ')[1] === 'b'
  const fullStart = +(t[ROOT].fen.split(' ')[5] || 1)
  const abs = ply + (rootBlack ? 1 : 0) // plies counted from a white move
  return { num: fullStart + Math.floor((abs - 1) / 2), white: abs % 2 === 1 }
}
