import GUILD from '../guild.js'
import { getLocale } from './i18n.js'
export const MODES = {
  guild_league: { label: 'Guild League', short: 'GL', color: 'var(--gl)' },
  polarity_zone: { label: 'Polarity Zone', short: 'PZ', color: 'var(--pz)' },
  siege: { label: 'Siege', short: 'SG', color: 'var(--sg)' },
}

/** Info tampilan mode sebuah event; event 'custom' memakai nama mode yang diketik pembuatnya */
export const CUSTOM_COLOR = '#b48cff'
export function modeOf(ev) {
  return MODES[ev?.mode] ?? { label: ev?.custom_mode || 'Lainnya', short: '★', color: CUSTOM_COLOR, custom: true }
}

export const ROLES = ['Tank', 'Healer', 'Support', 'DPS']

export const STATUS_LABEL = {
  open: 'Terbuka',
  locked: 'Dikunci',
  done: 'Selesai',
}

export const ATTEND_LABEL = {
  present: 'Hadir',
  absent: 'Tidak hadir',
  excused: 'Izin',
}

export function fmtNum(n) {
  if (n === null || n === undefined || n === '') return '–'
  return Number(n).toLocaleString(getLocale())
}

export function fmtDate(iso, withTime = true) {
  if (!iso) return '–'
  const d = new Date(iso)
  return d.toLocaleString(getLocale(), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

/** nilai untuk <input type="datetime-local"> dari Date */
export function toLocalInput(d) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function nameKey(s) {
  return String(s ?? '').trim().toLowerCase()
}

export function isOnline(status) {
  return /online/i.test(status || '') && !/offline/i.test(status || '')
}

export function navigate(hash) {
  window.location.hash = hash
}

/** Warna tetap untuk sebuah party fix berdasarkan id */
export function groupColor(id) {
  return `hsl(${(Number(id) * 67) % 360} 70% 62%)`
}

/** Jumlah party Main pada event (sisanya party Sub) */
export function mainCountOf(ev) {
  return Math.min(ev.main_count ?? ev.party_count, ev.party_count)
}

/**
 * Bagian party sebuah event, dengan rentang nomor party.
 * Contoh PZ: STAR (1-10), Normal Dungeon 1 (11-20), ...
 * Event lama tanpa `sections`: Main (1..main_count) + Sub (sisanya).
 */
export function sectionsOf(ev) {
  let raw = Array.isArray(ev.sections) && ev.sections.length ? ev.sections : null
  if (!raw) {
    const main = mainCountOf(ev)
    raw = [{ name: 'Main', prefix: 'Party', parties: main, attend: true }]
    if (ev.party_count > main) raw.push({ name: 'Sub', prefix: 'Sub', parties: ev.party_count - main, attend: false })
  }
  const out = []
  let from = 1
  for (const s of raw) {
    const n = Math.max(0, Number(s.parties) || 0)
    if (!n) continue
    // start: nomor party pertama di bagian ini (dipakai saat bagian dipisah, agar nama "Sub 11" tetap "Sub 11")
    // lanes: grup di dalam bagian (mis. MID / ATAS / BAWAH), berurutan dari party pertama bagian
    let left = n
    const lanes = []
    for (const l of Array.isArray(s.lanes) ? s.lanes : []) {
      const c = Math.min(left, Math.max(0, Number(l.parties) || 0))
      if (c > 0) lanes.push({ name: String(l.name || 'Grup'), parties: c })
      left -= c
    }
    out.push({ name: s.name || 'Bagian', prefix: s.prefix ?? s.name ?? 'Party', parties: n, attend: s.attend !== false, start: Math.max(1, Number(s.start) || 1), lanes, from, to: from + n - 1 })
    from += n
  }
  // party tambahan di luar bagian (mis. ditambah lewat tombol) masuk bagian terakhir
  if (out.length && from <= ev.party_count) {
    const last = out[out.length - 1]
    last.to = ev.party_count
    last.parties = last.to - last.from + 1
  }
  return out
}

/** Simpan-format bagian (tanpa from/to) */
export const rawSections = (secs) =>
  secs.map(({ name, prefix, parties, attend, start, lanes }) => ({ name, prefix, parties, attend, ...(start > 1 ? { start } : {}), ...(lanes?.length ? { lanes: lanes.map((l) => ({ name: l.name, parties: l.parties })) } : {}) }))

/** party per grup dalam bagian: [{ name, ps: [nomor party] }], sisa tanpa grup diberi name null */
export function laneGroups(sec) {
  const out = []
  let p = sec.from
  for (const l of sec.lanes || []) {
    out.push({ name: l.name, ps: Array.from({ length: l.parties }, (_, k) => p + k) })
    p += l.parties
  }
  if (p <= sec.to) out.push({ name: null, ps: Array.from({ length: sec.to - p + 1 }, (_, k) => p + k) })
  return out
}

/** Pisah bagian ke-i setelah `at` party; bagian baru melanjutkan nomor party */
export function splitSection(secs, i, at, name) {
  const s = secs[i]
  const a = { ...s, parties: at, lanes: [] }
  const b = { ...s, name, parties: s.parties - at, start: (s.start || 1) + at, lanes: [] }
  return rawSections([...secs.slice(0, i), a, b, ...secs.slice(i + 1)])
}

/** Gabung bagian ke-i dengan bagian di atasnya */
export function mergeSection(secs, i) {
  const up = secs[i - 1]
  return rawSections([...secs.slice(0, i - 1), { ...up, parties: up.parties + secs[i].parties, lanes: [] }, ...secs.slice(i + 1)])
}

/** Nama bawaan party ke-p, mis. "Party 3", "STAR 2", "ND1-4" */
export function defaultPartyName(sections, p) {
  const s = sections.find((x) => p >= x.from && p <= x.to)
  if (!s) return `Party ${p}`
  const i = p - s.from + (s.start || 1)
  return /[-#]$/.test(s.prefix) ? `${s.prefix}${i}` : `${s.prefix} ${i}`
}

/** Gabungkan banyak panggilan beruntun menjadi satu (untuk update realtime) */
export function debounce(fn, ms = 150) {
  let t
  const d = (...a) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...a), ms)
  }
  d.cancel = () => clearTimeout(t)
  return d
}
// Link Discord guild (BEBAS / SYNDICATE), dari guild.js
export const DISCORD_URL = GUILD.discord
export const APP_VERSION = '2.67'
// class yang bisa dipilih saat mendaftarkan karakter
export const CLASSES = [
  'Lord Knight', 'Paladin', 'High Wizard', 'Professor', 'Scholar', 'High Priest', 'Champion', 'Sniper',
  'Clown', 'Gypsy', 'Whitesmith', 'Creator', 'Assassin Cross', 'Stalker', 'Night Watch', 'Alithea',
]
export const defaultRole = (c) =>
  ['Lord Knight', 'Paladin'].includes(c) ? 'Tank' : c === 'High Priest' ? 'Healer' : ['Clown', 'Gypsy', 'Scholar'].includes(c) ? 'Support' : 'DPS'

/** Member baru: di game belum bisa ikut Guild League selama 36 jam sejak masuk guild.
 *  Waktu masuk = import member pertama yang memuat namanya (first_seen_at). */
export const NEW_MEMBER_HOURS = 36
export const glReadyAt = (m) => (m?.first_seen_at ? new Date(new Date(m.first_seen_at).getTime() + NEW_MEMBER_HOURS * 3600e3) : null)
export const newMemberHoursLeft = (m, now = Date.now()) => {
  const t = glReadyAt(m)
  const h = t ? (t - now) / 3600e3 : 0
  return h > 0 ? Math.ceil(h) : 0
}
/** Boleh ikut GL pada waktu t? (belum 36 jam = belum boleh) */
/** Masih member guild pada waktu t? (aktif sekarang, atau masih ada di import member setelah t) */
export const inGuildAt = (m, t) => !!m && (m.active || (!!m.last_import_at && new Date(m.last_import_at) >= new Date(t)))
export const glEligibleAt = (m, t) => {
  const r = glReadyAt(m)
  return !r || new Date(t) >= r
}
