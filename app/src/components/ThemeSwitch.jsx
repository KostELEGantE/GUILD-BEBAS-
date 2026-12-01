import { useState } from 'react'
import { getTheme, setTheme } from '../lib/theme.js'

/** Tombol ganti tema: 🌙 gelap / ☀️ terang */
export default function ThemeSwitch({ className = '' }) {
  const [t, setT] = useState(getTheme)
  const next = t === 'light' ? 'dark' : 'light'
  return (
    <button
      type="button"
      className={`theme-btn ${className}`}
      onClick={() => { setTheme(next); setT(next) }}
      title={t === 'light' ? 'Ganti ke mode gelap' : 'Ganti ke mode terang'}
      aria-label={t === 'light' ? 'Mode gelap' : 'Mode terang'}
    >
      {t === 'light' ? '🌙' : '☀️'}
    </button>
  )
}
