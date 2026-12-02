// Builds public/book.json from the Lichess chess-openings TSV files (CC0).
// Usage: node scripts/build-book.mjs scripts/openings public/book.json
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Chess } from 'chess.js'

const [dir, out] = process.argv.slice(2)
const key = (fen) => fen.split(' ').slice(0, 4).join(' ')
const names = []
const pos = {}
for (const f of readdirSync(dir).filter((x) => x.endsWith('.tsv')).sort()) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n').slice(1)) {
    const [eco, name, pgn] = line.split('\t')
    if (!pgn) continue
    const c = new Chess()
    const sans = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/)
    for (const s of sans) {
      c.move(s)
      const k = key(c.fen())
      if (!(k in pos)) pos[k] = -1
    }
    const idx = names.push(`${eco} ${name}`) - 1
    pos[key(c.fen())] = idx
  }
}
writeFileSync(out, JSON.stringify({ n: names, p: pos }))
console.log(`${names.length} openings, ${Object.keys(pos).length} positions`)
