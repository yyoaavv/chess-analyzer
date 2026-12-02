// chess.com Published-Data API (public, no key, CORS-enabled)
const API = 'https://api.chess.com/pub'

export type Profile = {
  username: string
  name?: string
  title?: string
  avatar?: string
  country?: string
  joined?: number
  last_online?: number
  followers?: number
  url: string
  status?: string
}

export type RatingBlock = { last?: { rating: number }; best?: { rating: number }; record?: { win: number; loss: number; draw: number } }
export type Stats = {
  chess_rapid?: RatingBlock
  chess_blitz?: RatingBlock
  chess_bullet?: RatingBlock
  chess_daily?: RatingBlock
  tactics?: { highest?: { rating: number } }
}

export type Side = { username: string; rating: number; result: string }
export type Game = {
  url: string
  pgn: string
  time_control: string
  time_class: string
  end_time: number
  rated: boolean
  rules: string
  white: Side
  black: Side
  accuracies?: { white: number; black: number }
  eco?: string
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (res.status === 404) throw new Error('not-found')
  if (res.status === 429) throw new Error('Too many requests to chess.com, wait a moment and try again.')
  if (!res.ok) throw new Error(`chess.com returned ${res.status}`)
  return res.json()
}

export const getProfile = (u: string) => get<Profile>(`${API}/player/${encodeURIComponent(u.toLowerCase())}`)
export const getStats = (u: string) => get<Stats>(`${API}/player/${encodeURIComponent(u.toLowerCase())}/stats`)
export const getArchives = async (u: string) =>
  (await get<{ archives: string[] }>(`${API}/player/${encodeURIComponent(u.toLowerCase())}/games/archives`)).archives.slice().reverse()

const monthCache = new Map<string, Game[]>()
export async function getMonth(archiveUrl: string): Promise<Game[]> {
  const hit = monthCache.get(archiveUrl)
  if (hit) return hit
  const data = await get<{ games: Game[] }>(archiveUrl)
  const games = data.games.filter((g) => g.rules === 'chess' && g.pgn).sort((a, b) => b.end_time - a.end_time)
  monthCache.set(archiveUrl, games)
  return games
}

export function archiveLabel(url: string) {
  const [y, m] = url.split('/').slice(-2)
  return new Date(+y, +m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export function openingName(g: Game): string {
  const src = g.eco || g.pgn.match(/\[ECOUrl "([^"]+)"\]/)?.[1] || ''
  const slug = src.split('/openings/')[1]
  if (!slug) return g.pgn.match(/\[ECO "([^"]+)"\]/)?.[1] || 'Unknown opening'
  return decodeURIComponent(slug)
    .replace(/(\.\.\.|-)\d.*$/, '') // drop the move sequence after the name
    .replace(/-/g, ' ')
    .replace(/\s+(with|and)$/i, '')
    .trim()
}

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'])
export type Outcome = 'win' | 'loss' | 'draw'
export function outcomeFor(g: Game, username: string): { color: 'white' | 'black'; outcome: Outcome; me: Side; opp: Side } {
  const color = g.white.username.toLowerCase() === username.toLowerCase() ? 'white' : 'black'
  const me = g[color]
  const opp = g[color === 'white' ? 'black' : 'white']
  const outcome: Outcome = me.result === 'win' ? 'win' : DRAWS.has(me.result) ? 'draw' : 'loss'
  return { color, outcome, me, opp }
}

export function resultReason(g: Game): string {
  const r = g.white.result === 'win' ? g.black.result : g.black.result === 'win' ? g.white.result : g.white.result
  const map: Record<string, string> = {
    checkmated: 'checkmate', resigned: 'resignation', timeout: 'time', abandoned: 'abandonment',
    agreed: 'agreement', repetition: 'repetition', stalemate: 'stalemate', insufficient: 'insufficient material',
    '50move': '50-move rule', timevsinsufficient: 'timeout vs insufficient material', lose: 'loss',
  }
  return map[r] || r
}

export function timeControlLabel(tc: string) {
  if (tc.includes('/')) return `${Math.round(+tc.split('/')[1] / 86400)} day`
  const [base, inc] = tc.split('+').map(Number)
  const mins = base >= 60 ? `${base / 60}` : `${base}s`
  return inc ? `${mins}|${inc}` : `${mins} min`
}

const profileCache = new Map<string, Promise<Profile | null>>()
/** Cached profile lookup that never throws (used for avatars on the analysis screen). */
export function getProfileCached(u: string): Promise<Profile | null> {
  const k = u.toLowerCase()
  if (!profileCache.has(k)) profileCache.set(k, getProfile(k).catch(() => null))
  return profileCache.get(k)!
}

// chess.com uses a few non-ISO codes for regions
const REGION_FLAGS: Record<string, string> = { XE: 'gb-eng', XS: 'gb-sct', XW: 'gb-wls', XI: 'gb-nir', XK: 'xk' }
const REGION_NAMES: Record<string, string> = { XE: 'England', XS: 'Scotland', XW: 'Wales', XI: 'Northern Ireland', XK: 'Kosovo', XX: 'International' }

export function countryCode(p: Profile | null | undefined): string | null {
  return p?.country?.split('/').pop()?.toUpperCase() || null
}
export function flagUrl(code: string | null): string | null {
  if (!code || code === 'XX') return null
  const c = REGION_FLAGS[code] ?? (/^[A-Z]{2}$/.test(code) && !code.startsWith('X') ? code.toLowerCase() : null)
  return c ? `https://flagcdn.com/w40/${c}.png` : null
}
export function countryName(code: string | null): string {
  if (!code) return ''
  if (REGION_NAMES[code]) return REGION_NAMES[code]
  try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) || code } catch { return code }
}
