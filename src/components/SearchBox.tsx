import { useState } from 'react'

export default function SearchBox({ onSearch, compact, autoFocus }: { onSearch: (u: string) => void; compact?: boolean; autoFocus?: boolean }) {
  const [q, setQ] = useState('')
  return (
    <form
      className={compact ? 'search compact' : 'search'}
      onSubmit={(e) => {
        e.preventDefault()
        if (q.trim()) { onSearch(q.trim()); setQ('') }
      }}
    >
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="chess.com username"
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-label="chess.com username"
      />
      <button type="submit">Search</button>
    </form>
  )
}
