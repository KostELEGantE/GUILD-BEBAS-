// Tema tampilan: 'dark' (bawaan) atau 'light'. Disimpan per browser.
const KEY = 'theme'
export function getTheme() {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}
export function applyTheme(t = getTheme()) {
  document.documentElement.dataset.theme = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f3f4f7' : '#0f1117')
}
export function setTheme(t) {
  try { localStorage.setItem(KEY, t) } catch {}
  applyTheme(t)
}
