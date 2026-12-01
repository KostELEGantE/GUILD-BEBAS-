// Tema tampilan: 'dark' (bawaan), 'gray' (abu-abu) atau 'light'. Disimpan per browser.
const KEY = 'theme'
export const THEMES = [
  { code: 'dark', icon: '🌙', name: 'Gelap', color: '#0f1117' },
  { code: 'gray', icon: '🌗', name: 'Abu-abu', color: '#3a3f48' },
  { code: 'light', icon: '☀️', name: 'Terang', color: '#f3f4f7' },
]
export function getTheme() {
  try {
    const t = localStorage.getItem(KEY)
    return THEMES.some((x) => x.code === t) ? t : 'dark'
  } catch { return 'dark' }
}
export function applyTheme(t = getTheme()) {
  document.documentElement.dataset.theme = t
  const c = THEMES.find((x) => x.code === t)?.color
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c)
}
export function setTheme(t) {
  try { localStorage.setItem(KEY, t) } catch {}
  applyTheme(t)
}
