import { useEffect, useState } from 'react'
import Home from './views/Home'
import PlayerView from './views/PlayerView'
import GameView, { type GameSource } from './views/GameView'
import SearchBox from './components/SearchBox'

type Route = { name: 'home' } | { name: 'player'; user: string } | { name: 'game' }

function readRoute(): Route {
  const h = decodeURIComponent(location.hash.slice(1))
  if (h.startsWith('/player/')) return { name: 'player', user: h.slice(8) }
  if (h === '/game') return { name: 'game' }
  return { name: 'home' }
}

function loadSession(): GameSource | null {
  try { return JSON.parse(sessionStorage.getItem('current-game') || 'null') } catch { return null }
}

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute)
  const [game, setGame] = useState<GameSource | null>(loadSession)

  useEffect(() => {
    const on = () => setRoute(readRoute())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  const go = (hash: string) => { location.hash = hash }
  const openPlayer = (u: string) => go(`/player/${u.trim().toLowerCase()}`)
  const openGame = (g: GameSource) => {
    setGame(g)
    try { sessionStorage.setItem('current-game', JSON.stringify(g)) } catch { /* ignore */ }
    go('/game')
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#" onClick={(e) => { e.preventDefault(); go('') }}>
          <span className="brand-mark">♞</span>
          <span>Analyzer</span>
        </a>
        {route.name !== 'home' && <SearchBox onSearch={openPlayer} compact />}
      </header>
      <main>
        {route.name === 'home' && <Home onSearch={openPlayer} onImport={openGame} />}
        {route.name === 'player' && <PlayerView key={route.user} username={route.user} onOpenGame={openGame} />}
        {route.name === 'game' && (game ? (
          <GameView source={game} onBack={() => history.back()} onPlayer={openPlayer} />
        ) : (
          <div className="empty">No game loaded. <a href="#">Search a player</a></div>
        ))}
      </main>
    </div>
  )
}
