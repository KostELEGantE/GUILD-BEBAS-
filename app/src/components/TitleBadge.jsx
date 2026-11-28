// Ikon title guild (desain sendiri, bukan gambar dari game). Urutan tingkatan:
// Traveler (hijau) → Explorer (biru) → Pathfinder (ungu) → Trailblazer (emas) → Pioneer (merah) → Dawnbringer (pelangi).
// Bintang kecil di bawah = angka romawi I–V.
const FAMILY = {
  traveler: { fill: '#4caf50', edge: '#b9eab5', rank: 0 },
  explorer: { fill: '#4f8fe8', edge: '#b4d2ff', rank: 1 },
  pathfinder: { fill: '#8a5cf0', edge: '#d3bfff', rank: 2 },
  trailblazer: { fill: '#e9a62a', edge: '#ffe08f', rank: 3 },
  pioneer: { fill: '#c9473c', edge: '#ffb3a6', rank: 4 },
  dawnbringer: { fill: 'url(#tb-rainbow)', edge: '#fff2b8', rank: 5 },
}
// Dawnbringer = gradasi berurutan semua tingkatan: hijau → biru → ungu → kuning → merah (mengelilingi bintang)
const ANCHORS = ['#4caf50', '#4f8fe8', '#8a5cf0', '#e9a62a', '#c9473c']
const mix = (a, b, t) => {
  const h = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16))
  const [A, B] = [h(a), h(b)]
  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('')}`
}
const WEDGES = 20
const RAINBOW = Array.from({ length: WEDGES }, (_, i) => {
  const x = (i / (WEDGES - 1)) * (ANCHORS.length - 1)
  const k = Math.min(Math.floor(x), ANCHORS.length - 2)
  return mix(ANCHORS[k], ANCHORS[k + 1], x - k)
})
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5 }

export function parseTitle(title) {
  const m = String(title || '').trim().match(/^(\w+)\s+(I{1,3}|IV|V)$/i)
  if (!m) return null
  const key = m[1].toLowerCase()
  const fam = FAMILY[key]
  return fam ? { ...fam, key, tier: ROMAN[m[2].toUpperCase()] } : null
}
/** Untuk sortir: makin tinggi tingkatan & tier, makin besar */
export const titleRank = (title) => {
  const t = parseTitle(title)
  return t ? t.rank * 10 + t.tier : -1
}

const starPath = (cx, cy, R, r, n) => {
  const pts = []
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * i) / n - Math.PI / 2
    const rad = i % 2 ? r : R
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`)
  }
  return pts.join(' ')
}

export default function TitleBadge({ title, size = 22 }) {
  const t = parseTitle(title)
  if (!t) return title ? <span className="small muted">{title}</span> : null
  const n = t.tier
  const pips = Array.from({ length: n }, (_, i) => 12 + (i - (n - 1) / 2) * 4.4)
  return (
    <span className="title-badge" title={title}>
      <svg width={size} height={size} viewBox="0 0 24 26" aria-label={title}>
        {t.key === 'dawnbringer' ? (
          // pelangi: tiap ujung bintang warna berbeda
          <>
            {RAINBOW.map((c, i) => {
              // 20 irisan = 10 ujung bintang, tiap ujung dibelah dua (sisi kiri & kanan)
              const ang = (k) => (Math.PI * k) / 10 - Math.PI / 2
              const pt = (k, r) => `${(12 + r * Math.cos(ang(k))).toFixed(2)},${(11 + r * Math.sin(ang(k))).toFixed(2)}`
              const tip = Math.floor(i / 2) * 2
              const side = i % 2 ? tip + 1 : tip - 1
              return <polygon key={i} points={`12,11 ${pt(tip, 10.2)} ${pt(side, 6.6)}`} fill={c} stroke={c} strokeWidth=".3" />
            })}
            <polygon points={starPath(12, 11, 10.2, 6.6, 10)} fill="none" stroke={t.edge} strokeWidth="1.1" strokeLinejoin="round" />
          </>
        ) : (
          <polygon points={starPath(12, 11, 10.2, 6.6, 8)} fill={t.fill} stroke={t.edge} strokeWidth="1.1" strokeLinejoin="round" />
        )}
        <circle cx="12" cy="11" r="4.2" fill="#ffffff" opacity=".22" />
        <circle cx="12" cy="11" r="2.4" fill="#ffffff" opacity=".9" />
        {pips.map((x, i) => (
          <polygon key={i} points={starPath(x, 23, 2.3, 1, 5)} fill="#f6cf5c" stroke="#8a6416" strokeWidth=".45" />
        ))}
      </svg>
    </span>
  )
}
