import { useState } from 'react'
import { THEMES, getTheme, setTheme } from '../lib/theme.js'

/** Tombol tema: klik untuk ganti 🌙 Gelap → 🌗 Abu-abu → ☀️ Terang */
export default function ThemeSwitch({ className = '' }) {
  const [t, setT] = useState(getTheme)
  const i = Math.max(0, THEMES.findIndex((x) => x.code === t))
  const cur = THEMES[i]
  const next = THEMES[(i + 1) % THEMES.length]
  return (
    <button
      type="button"
      className={`theme-btn ${className}`}
      onClick={() => { setTheme(next.code); setT(next.code) }}
      title={`Tema: ${cur.name} · klik untuk ganti ke ${next.name}`}
      aria-label={`Tema ${cur.name}`}
    >
      {cur.icon}
    </button>
  )
}
