// Opening book built from the Lichess chess-openings list (public domain). Loaded once, lazily.
import { posKey } from './analysis'

export type Book = { has: (fen: string) => boolean; name: (fen: string) => string | null }
let promise: Promise<Book> | null = null

export function loadBook(): Promise<Book> {
  if (!promise) {
    promise = fetch(`${import.meta.env.BASE_URL}book.json`)
      .then((r) => r.json() as Promise<{ n: string[]; p: Record<string, number> }>)
      .then(({ n, p }): Book => ({
        has: (fen: string) => posKey(fen) in p,
        name: (fen: string) => {
          const i = p[posKey(fen)]
          return i === undefined || i < 0 ? null : n[i]
        },
      }))
      .catch((): Book => ({ has: () => false, name: () => null }))
  }
  return promise
}
