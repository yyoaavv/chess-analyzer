import { useEffect, useMemo, useState } from 'react'
import {
  getProfile, getStats, getArchives, getMonth, archiveLabel, openingName, outcomeFor, timeControlLabel, countryCode, countryName, flagUrl,
  type Profile, type Stats, type Game, type Outcome,
} from '../lib/chesscom'
import { local } from '../lib/cache'
import type { GameSource } from './GameView'

type Filters = { tc: string; color: string; result: string; opp: string }
const TC = ['all', 'bullet', 'blitz', 'rapid', 'daily']

export default function PlayerView({ username, onOpenGame }: { username: string; onOpenGame: (g: GameSource) => void }) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [archives, setArchives] = useState<string[]>([])
  const [loadedMonths, setLoadedMonths] = useState(0)
  const [games, setGames] = useState<Game[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [f, setF] = useState<Filters>({ tc: 'all', color: 'all', result: 'all', opp: '' })
  const summaries = local.get<Record<string, { w: number; b: number }>>('acc-summaries', {})

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [p, s, a] = await Promise.all([getProfile(username), getStats(username).catch(() => null), getArchives(username)])
        if (!alive) return
        setProfile(p); setStats(s); setArchives(a)
        const recent = local.get<string[]>('recent-players', [])
        local.set('recent-players', [p.username, ...recent.filter((x) => x.toLowerCase() !== p.username.toLowerCase())].slice(0, 8))
        // Load newest months until we have a decent list
        let all: Game[] = [], n = 0
        while (n < a.length && all.length < 30 && n < 6) {
          all = all.concat(await getMonth(a[n]))
          n++
        }
        if (!alive) return
        setGames(all); setLoadedMonths(n)
      } catch (e) {
        if (!alive) return
        const msg = (e as Error).message
        setError(msg === 'not-found' ? `No chess.com player called "${username}".` : msg.includes('fetch') ? 'Could not reach chess.com. Check your connection.' : msg)
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [username])

  const loadMore = async () => {
    if (loadedMonths >= archives.length) return
    setLoadingMore(true)
    try {
      const more = await getMonth(archives[loadedMonths])
      setGames((g) => g.concat(more)); setLoadedMonths((n) => n + 1)
    } catch (e) { setError((e as Error).message) }
    setLoadingMore(false)
  }

  const rows = useMemo(() => games.map((g) => ({ g, ...outcomeFor(g, username) })).filter(({ g, color, outcome, opp }) =>
    (f.tc === 'all' || g.time_class === f.tc) &&
    (f.color === 'all' || color === f.color) &&
    (f.result === 'all' || outcome === f.result) &&
    (!f.opp || opp.username.toLowerCase().includes(f.opp.toLowerCase()))
  ), [games, f, username])

  const record = useMemo(() => {
    const r = { win: 0, loss: 0, draw: 0 }
    rows.forEach((x) => r[x.outcome]++)
    return r
  }, [rows])

  if (loading) return <div className="loading"><span className="spinner" /> Loading {username}…</div>
  if (error && !profile) return <div className="empty">{error}</div>
  if (!profile) return null

  const ratings: [string, number | undefined][] = [
    ['Rapid', stats?.chess_rapid?.last?.rating], ['Blitz', stats?.chess_blitz?.last?.rating],
    ['Bullet', stats?.chess_bullet?.last?.rating], ['Daily', stats?.chess_daily?.last?.rating],
    ['Puzzles', stats?.tactics?.highest?.rating],
  ]

  return (
    <section className="player">
      <div className="profile-card">
        <div className="avatar">{profile.avatar ? <img src={profile.avatar} alt="" /> : <span>{profile.username[0].toUpperCase()}</span>}</div>
        <div className="profile-main">
          <h1>
            {profile.title && <span className="title-badge">{profile.title}</span>}
            {profile.username}
          </h1>
          <div className="muted">
            {profile.name && <>{profile.name} · </>}
            {countryCode(profile) && <>{flagUrl(countryCode(profile)) && <img className="flag" src={flagUrl(countryCode(profile))!} alt="" />}{countryName(countryCode(profile))} · </>}
            {profile.joined && <>Joined {new Date(profile.joined * 1000).getFullYear()}</>}
            {' · '}<a href={profile.url} target="_blank" rel="noreferrer">View on chess.com</a>
          </div>
        </div>
        <div className="ratings">
          {ratings.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="rating"><span>{k}</span><b>{v}</b></div>
          ))}
        </div>
      </div>

      <div className="filters">
        <div className="seg">
          {TC.map((t) => <button key={t} className={f.tc === t ? 'on' : ''} onClick={() => setF({ ...f, tc: t })}>{t === 'all' ? 'All' : cap(t)}</button>)}
        </div>
        <div className="seg">
          {['all', 'white', 'black'].map((c) => <button key={c} className={f.color === c ? 'on' : ''} onClick={() => setF({ ...f, color: c })}>{c === 'all' ? 'Both colors' : cap(c)}</button>)}
        </div>
        <div className="seg">
          {['all', 'win', 'loss', 'draw'].map((r) => <button key={r} className={f.result === r ? 'on' : ''} onClick={() => setF({ ...f, result: r })}>{r === 'all' ? 'Any result' : cap(r)}</button>)}
        </div>
        <input className="opp" placeholder="Opponent" value={f.opp} onChange={(e) => setF({ ...f, opp: e.target.value })} />
      </div>

      <div className="list-head">
        <span>{rows.length} games{loadedMonths > 0 && archives.length > 0 && <> · since {archiveLabel(archives[loadedMonths - 1])}</>}</span>
        <span className="record"><b className="w">{record.win}W</b> <b className="d">{record.draw}D</b> <b className="l">{record.loss}L</b></span>
      </div>

      <div className="games">
        {rows.map(({ g, color, outcome, me, opp }) => {
          const mine = summaries[g.url]
          const myAcc: number | undefined = mine ? (color === 'white' ? mine.w : mine.b) : g.accuracies ? g.accuracies[color] : undefined
          const moves = Math.ceil((g.pgn.match(/\s\d+\.\s/g)?.length ?? 0))
          return (
            <button
              key={g.url}
              className="game-row"
              onClick={() => onOpenGame({ id: g.url, pgn: g.pgn, white: g.white.username, black: g.black.username, url: g.url, perspective: color })}
            >
              <span className={`res ${outcome}`}>{RES[outcome]}</span>
              <span className="g-main">
                <span className="g-opp">
                  <i className={`dot ${color === 'white' ? 'black' : 'white'}`} />
                  {opp.username} <span className="muted">({opp.rating})</span>
                  <span className="muted small"> vs {me.rating}</span>
                </span>
                <span className="g-open muted">{openingName(g)}</span>
              </span>
              <span className="g-meta muted">
                <span>{timeControlLabel(g.time_control)}</span>
                <span>{moves} moves</span>
                <span>{new Date(g.end_time * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </span>
              <span className="g-acc">{myAcc !== undefined ? <b>{Number(myAcc).toFixed(1)}</b> : <span className="muted small">–</span>}</span>
            </button>
          )
        })}
        {!rows.length && <div className="empty small">No games match these filters.</div>}
      </div>

      {loadedMonths < archives.length && (
        <button className="more" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : `Load ${archiveLabel(archives[loadedMonths])}`}
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

const RES: Record<Outcome, string> = { win: 'W', loss: 'L', draw: '½' }
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
