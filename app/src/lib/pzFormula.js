// Formula party Polarity Zone (Syndicate):
//   officer (pilihan moderator) + priest fix + priest rotasi per minggu + tank fix,
//   sisa slot diisi dari ranking damage Mirror World minggu itu.

/** Senin (WIB) dari minggu sebuah waktu, format YYYY-MM-DD */
export function weekOf(t = new Date()) {
  const wib = new Date(new Date(t).getTime() + 7 * 3600e3)
  const dow = (wib.getUTCDay() + 6) % 7
  const mon = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate() - dow))
  return mon.toISOString().slice(0, 10)
}
export const shiftWeek = (w, n) => {
  const d = new Date(w + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + 7 * n)
  return d.toISOString().slice(0, 10)
}

/** "12.0B" / "364.5M" / "929,1M" / "0" -> angka */
export function parseDamage(s) {
  const m = String(s ?? '').trim().match(/^([\d]+(?:[.,]\d+)?)\s*([KMBT])?$/i)
  if (!m) return null
  const v = parseFloat(m[1].replace(',', '.'))
  const mul = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || '').toUpperCase()] || 1
  return Math.round(v * mul)
}
export const fmtDamage = (n) =>
  n == null ? '' : n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n)

const VAL = /([\d]+(?:[.,]\d+)?\s*[KMBT]?)\s*[^\w\s]{0,3}\s*\S{0,3}\s*$/i
/**
 * Baca teks ranking (hasil OCR atau tempel manual), satu pemain per baris.
 * Format yang dikenali: "12 Nama 3.4B", "Nama 3.4B", "Nama<TAB>3.4B". Urutan baris = rank kalau nomor tidak ada.
 */
export function parseRanking(text) {
  const rows = []
  const seen = new Set()
  for (let raw of String(text || '').split(/\r?\n/)) {
    let line = raw.replace(/[|©®@«»~]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (!line || /^rank\b/i.test(line) || /^(members|ranking)\b/i.test(line)) continue
    const m = line.match(VAL)
    if (!m) continue
    let name = line.slice(0, m.index).trim()
    // buang nomor rank / sisa ikon di depan ("12 ", "12. ", "2) ", "Y ") — urutan baris yang dipakai sebagai rank
    for (let i = 0; i < 3; i++) name = name.replace(/^(?:\d{1,3}[.)]?|[^\s]{1}\)?|\S\))\s+(?=\S{2,})/u, '')
    name = name.replace(/^[^\p{L}\p{N}[\]'"(\-_.]+/u, '').trim()
    // nama tidak terbaca (mis. huruf Mandarin/Jepang yang gagal di-OCR) tetap dibuat barisnya supaya rank tidak bergeser
    if (!name && /[KMBT]\s*$/i.test(m[1])) name = '?'
    if (!name || name.length > 24) continue
    const key = name === '?' ? `?${rows.length}` : name.toLowerCase()
    if (seen.has(key)) continue // baris "posisi saya" di bawah layar, atau potongan gambar yang tumpang tindih
    seen.add(key)
    let val = m[1].replace(/\s+/g, '')
    if (/^\d{1,3}[.,]\d8$/.test(val)) val = val.slice(0, -1) + 'B' // OCR sering membaca "B" sebagai "8" (26.7B -> 26.78)
    rows.push({ rank: rows.length + 1, name, damage: parseDamage(val) })
  }
  return rows
}

const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_.'"`[\]()]+/g, '')
function lev(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const t = dp[j]
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = t
    }
  }
  return dp[b.length]
}
/** Cocokkan nama hasil baca ke member (persis, nama lama, atau mirip ≤ 2 huruf beda) */
// huruf yang sering tertukar oleh OCR / pemain (0↔O, 1↔l↔I, 5↔S, 8↔B)
const loose = (s) => norm(s).replace(/0/g, 'o').replace(/[1i|]/g, 'l').replace(/5/g, 's').replace(/8/g, 'b')

export function matchMember(name, members) {
  const k0 = norm(name)
  if (!k0) return null
  const exact = members.find((m) => norm(m.name) === k0 || (m.prev_names || []).some((p) => norm(p) === k0))
  if (exact) return { member: exact, sure: true }
  const k = loose(name)
  const near = members.filter((m) => loose(m.name) === k || (m.prev_names || []).some((p) => loose(p) === k))
  if (near.length === 1) return { member: near[0], sure: false }
  let best = null
  let bestD = 99
  let tie = false
  for (const m of members) {
    const d = lev(k, loose(m.name))
    if (d < bestD) {
      best = m
      bestD = d
      tie = false
    } else if (d === bestD) tie = true
  }
  const limit = k.length <= 4 ? 1 : 2
  if (best && bestD <= limit && !tie) return { member: best, sure: false }
  // nama di game berubah sebagian (mis. "D0nk" -> "ドンクーd0nk"): cocokkan kalau satu nama memuat yang lain, dan hanya satu kandidat
  if (k.length >= 4) {
    const hit = members.filter((m) => {
      const n = loose(m.name)
      return n.length >= 4 && (n.includes(k) || (n.length >= 6 && k.includes(n)))
    })
    if (hit.length === 1) return { member: hit[0], sure: false }
  }
  return null
}

/** Rank DPS yang dipakai: maksimal 40 pemain (officer tidak dihitung) */
export const RANK_MAX = 40

export const isTank = (m) => /knight|paladin/i.test(m?.class || '')
export const isPriest = (m) => /priest/i.test(m?.class || '')

/**
 * Urutan rekomendasi priest rotasi: yang terakhir "tidak ikut" paling depan, lalu yang paling lama
 * tidak dapat giliran (belum pernah = paling depan), lalu rank Mirror World, lalu CP tertinggi, lalu nama.
 * history: [{week, member_id, done}] (done=false: tidak ikut, giliran tidak dihitung)
 */
export function rankPriests({ members, history, week, ranking = [], exclude = new Set() }) {
  const rankOf = new Map(ranking.filter((r) => r.member_id).map((r) => [r.member_id, r.rank]))
  const last = new Map()
  const turns = new Map()
  for (const h of history)
    if (h.week < week && h.done !== false) {
      turns.set(h.member_id, (turns.get(h.member_id) || 0) + 1)
      if (!last.has(h.member_id) || h.week > last.get(h.member_id)) last.set(h.member_id, h.week)
    }
  const latest = new Map()
  for (const h of history) if (h.week < week && (!latest.has(h.member_id) || h.week > latest.get(h.member_id).week)) latest.set(h.member_id, h)
  const missed = (id) => latest.get(id)?.done === false
  return members
    .filter((m) => m.active && isPriest(m) && !exclude.has(m.id))
    .sort(
      (a, b) =>
        Number(missed(b.id)) - Number(missed(a.id)) ||
        (last.get(a.id) || '').localeCompare(last.get(b.id) || '') ||
        (rankOf.get(a.id) ?? 9999) - (rankOf.get(b.id) ?? 9999) ||
        (b.gear_score || 0) - (a.gear_score || 0) ||
        a.name.localeCompare(b.name),
    )
    .map((m) => ({ member: m, rank: rankOf.get(m.id) ?? null, last: last.get(m.id) || null, turns: turns.get(m.id) || 0, missed: missed(m.id), missedWeek: missed(m.id) ? latest.get(m.id).week : null }))
}

/**
 * Hitung siapa yang dapat slot minggu ini.
 * officer = dipilih manual (rules.officers). Priest rotasi = pilihan moderator untuk minggu ini (chosenRotation);
 * kalau belum dipilih, dipakai rekomendasi teratas.
 * ranking: [{rank, member_id}] Mirror World minggu ini
 */
export function computeFormula({ members, rules, ranking, history, week, slots, chosenRotation = null }) {
  const active = new Map(members.filter((m) => m.active).map((m) => [m.id, m]))
  // nomor rank DPS diurutkan ulang tanpa officer (officer pasti terpilih, tidak ikut hitungan rank)
  const offSet = new Set(rules.officers || [])
  const rankOf = new Map(
    ranking
      .filter((r) => r.member_id && !offSet.has(r.member_id))
      .sort((a, b) => a.rank - b.rank)
      .slice(0, rules.rank_max || RANK_MAX)
      .map((r, i) => [r.member_id, i + 1]),
  )
  const picks = []
  const taken = new Set()
  const add = (id, reason) => {
    const m = active.get(id)
    if (!m || taken.has(id) || picks.length >= slots) return
    taken.add(id)
    picks.push({ member: m, reason, rank: rankOf.get(id) ?? null })
  }
  ;(rules.officers || []).forEach((id) => add(id, 'officer'))
  // pemain non-officer yang dikunci manual oleh moderator ke party tertentu: pasti ikut
  Object.keys(rules.officer_lock || {})
    .map(Number)
    .filter((id) => !(rules.officers || []).includes(id))
    .forEach((id) => add(id, 'locked'))
  ;(rules.fixed_priests || []).forEach((id) => add(id, 'priest_fix'))
  ;(rules.fixed_tanks || []).forEach((id) => add(id, 'tank_fix'))

  const recommended = rankPriests({ members, history, week, ranking, exclude: taken })
  const manual = Array.isArray(chosenRotation) && chosenRotation.length > 0
  const rotation = manual
    ? chosenRotation.filter((id) => active.has(id) && !taken.has(id))
    : recommended.slice(0, rules.rotation_size ?? 8).map((x) => x.member.id)
  rotation.forEach((id) => add(id, 'priest_rot'))

  // hanya N besar (tanpa officer, N = rules.rank_max, default 40); di luar itu tidak dipakai
  const byRank = [...ranking].filter((r) => r.member_id && rankOf.has(r.member_id)).sort((a, b) => a.rank - b.rank)
  for (const r of byRank) add(r.member_id, 'damage')
  const out = byRank.filter((r) => active.has(r.member_id) && !taken.has(r.member_id)).map((r) => ({ member: active.get(r.member_id), rank: rankOf.get(r.member_id) ?? r.rank }))
  return { picks, rotation, manual, recommended, out }
}

/**
 * Susun ke party: 1 priest per party, tank fix di party pertama tiap bagian,
 * sisanya urut rank damage berselang-seling (party 1→N lalu N→1) supaya kekuatan merata.
 */
export function arrangeParties(picks, { partyCount, partySize, sectionStarts = [1], locks = {} }) {
  const parties = Array.from({ length: partyCount }, () => [])
  const room = (p) => parties[p].length < partySize
  const put = (p, pick) => parties[p].push(pick)
  // officer yang dikunci masuk duluan ke party-nya (jadi slot 1 / leader)
  const locked = new Set()
  for (const x of picks) {
    const p = Number(locks[x.member.id] ?? locks[String(x.member.id)])
    if (p >= 1 && p <= partyCount && room(p - 1)) {
      put(p - 1, x)
      locked.add(x)
    }
  }
  const free = picks.filter((x) => !locked.has(x))
  const priests = free.filter((x) => x.reason === 'priest_fix' || x.reason === 'priest_rot')
  const tanks = free.filter((x) => x.reason === 'tank_fix')
  const rest = free
    .filter((x) => !priests.includes(x) && !tanks.includes(x))
    .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999))
  priests.forEach((x, i) => {
    let p = i % partyCount
    for (let k = 0; k < partyCount && !room(p); k++) p = (p + 1) % partyCount
    if (room(p)) put(p, x)
  })
  tanks.forEach((x, i) => {
    const want = (sectionStarts[i % sectionStarts.length] || 1) - 1
    const p = room(want) ? want : parties.findIndex((_, j) => room(j))
    if (p >= 0) put(p, x)
  })
  let dir = 1
  let p = 0
  for (const x of rest) {
    let guard = 0
    while (!room(p) && guard++ < partyCount * 2) {
      p += dir
      if (p >= partyCount || p < 0) {
        dir = -dir
        p += dir
      }
    }
    if (!room(p)) break
    put(p, x)
    p += dir
    if (p >= partyCount || p < 0) {
      dir = -dir
      p += dir
    }
  }
  const rows = []
  parties.forEach((list, i) => list.forEach((x, j) => rows.push({ member_id: x.member.id, party_no: i + 1, slot_no: j + 1 })))
  return { parties, rows }
}
