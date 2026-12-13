import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp, useAction } from '../context.jsx'
import { supabase, qAll, rpc } from '../lib/supabase.js'
import JobIcon from '../components/JobIcon.jsx'
import MemberPicker from '../components/MemberPicker.jsx'
import { loadTesseract } from '../components/ScreenshotFill.jsx'
import { matchMember, weekOf, shiftWeek } from '../lib/pzFormula.js'
import { debounce, fmtNum } from '../lib/util.js'
import { shareShot } from '../lib/shot.js'
import bossAwakening from '../assets/boss_awakening.webp'
import bossTomb from '../assets/boss_tomb_king.webp'
import bossBlood from '../assets/boss_blood_knight.webp'
import bossAbyssal from '../assets/boss_abyssal.webp'
import bossHound from '../assets/boss_hound.webp'
// ikon afiks dari roworlddb (icon_skill_cizhui_XX)
import cz04 from '../assets/affix_cz_04.webp'
import cz05 from '../assets/affix_cz_05.webp'
import cz06 from '../assets/affix_cz_06.webp'
import cz07 from '../assets/affix_cz_07.webp'
import cz08 from '../assets/affix_cz_08.webp'
import cz09 from '../assets/affix_cz_09.webp'
import cz10 from '../assets/affix_cz_10.webp'
import cz11 from '../assets/affix_cz_11.webp'
import cz12 from '../assets/affix_cz_12.webp'
import cz13 from '../assets/affix_cz_13.webp'
import cz14 from '../assets/affix_cz_14.webp'
import cz15 from '../assets/affix_cz_15.webp'
import cz16 from '../assets/affix_cz_16.webp'
import cz17 from '../assets/affix_cz_17.webp'
import cz18 from '../assets/affix_cz_18.webp'
import cz19 from '../assets/affix_cz_19.webp'
import cz20 from '../assets/affix_cz_20.webp'
import cz21 from '../assets/affix_cz_21.webp'
import cz22 from '../assets/affix_cz_22.webp'
import cz23 from '../assets/affix_cz_23.webp'
import cz24 from '../assets/affix_cz_24.webp'
import cz26 from '../assets/affix_cz_26.webp'
import cz27 from '../assets/affix_cz_27.webp'
const AFFIX_ICONS = { '04': cz04, '05': cz05, '06': cz06, '07': cz07, '08': cz08, '09': cz09, '10': cz10, '11': cz11, '12': cz12, '13': cz13, '14': cz14, '15': cz15, '16': cz16, '17': cz17, '18': cz18, '19': cz19, '20': cz20, '21': cz21, '22': cz22, '23': cz23, '24': cz24, '26': cz26, '27': cz27 }
const ic = (n) => AFFIX_ICONS[n]

// Calamity Zone: tiap musim punya dungeon baru + affix tambahan. [key, nama, gambar boss, musim]
// Musim berikutnya belum diisi (belum pasti boss mana yang rilis di SEA): tambahkan dungeon (musim 2),
// affix-nya di AFFIX_POOLS[2], lalu izinkan key dungeon baru di DB (lihat supabase/046).
export const SEASONS = [
  [1, 'Season 1 · Cursed Mausoleum'],
  [2, 'Season berikutnya'],
]
export const CUR_SEASON = 1 // musim yang sedang berjalan di SEA
export const DUNGEONS = [
  ['awakening', 'Awakening of the Pharaoh', bossAwakening, 1],
  ['tomb_king', "Tomb King's Slumber", bossTomb, 1],
  ['blood_knight', "Blood Knight's", bossBlood, 1],
  ['abyssal', 'Abyssal Dominion', bossAbyssal, 1],
  ['hound', 'Hound of Hades', bossHound, 1],
]
export const DIFFS = [
  [1, 'Common', 'diff-common'],
  [2, 'Hard', 'diff-hard'],
  [3, 'Nightmare', 'diff-nightmare'],
  [4, 'Hell', 'diff-hell'],
  [5, 'Endless', 'diff-endless'],
]
// kata di judul layar party -> dungeon (mis. "Blood Knight's Wrath")
const DUNGEON_WORDS = [
  ['awakening', /awaken|pharaoh/i],
  ['tomb_king', /tomb\s*king|slumber/i],
  ['blood_knight', /blood\s*knight|bloody/i],
  ['abyssal', /abyss|dominion/i],
  ['hound', /hound|hades/i],
]
const dungeonFromText = (t) => DUNGEON_WORDS.find(([, re]) => re.test(t))?.[0] ?? null
// Afiks Calamity Zone S1 (sumber: roworlddb.com). [key, nama, poin, keterangan, ikon]
const A = (k, n, pts, d, icon) => [k, n, pts, d, ic(icon)]
const BOSS_TIER = (t, pts) => [
  A(`boss_dmg_down${t}`, `Pengurangan DMG Boss ${'I'.repeat(t)}`, pts, `DMG yang diterima Boss -${pts}%`, '04'),
  A(`boss_dmg_up${t}`, `Bonus DMG Boss ${'I'.repeat(t)}`, pts, `DMG Boss +${pts}%`, '05'),
  A(`boss_res${t}`, `RES Boss ${'I'.repeat(t)}`, pts, `RES CRIT Boss +${pts}%, CRIT DMG yang diterima -${pts}%`, '06'),
]
const AF = {
  damage_spread: A('damage_spread', 'Damage Spread', 30, 'Serangan Dasar Boss menambahkan All DMG', '07'),
  thorn_zone: A('thorn_zone', 'Thorn Zone', 60, 'Menyerang boss memberikan Vulnerability. DMG diterima +5%, maksimal 10 Stack', '08'),
  ranged_compress: A('ranged_compress', 'Ranged Compress', 30, 'DMG yang diterima Boss dari jarak jauh berkurang, maksimal 30%', '09'),
  melee_compress: A('melee_compress', 'Melee Compress', 30, 'DMG yang diterima Boss dari jarak dekat berkurang, maksimal 30%', '10'),
  frost_domain: A('frost_domain', 'Frost Domain', 30, 'Menyerang Boss terkena efek Freeze, ASPD -5%, maksimal 6 Lt.', '11'),
  flame_domain: A('flame_domain', 'Flame Domain', 30, 'Tiap 20 dtk kobaran api mengelilingi Boss, DMG ke musuh dalam 6 m selama 5 dtk', '12'),
  burn: A('burn', 'Burn', 30, 'Tiap 20 dtk kobaran api mengelilingi pemain acak, DMG ke rekan dalam radius 6 m selama 5 dtk', '13'),
  thunderfall: A('thunderfall', 'Thunderfall', 30, 'Tiap 15 dtk Boss melepaskan Thunderfall: Damage + Stun', '14'),
  orb: A('orb', 'Orb', 30, 'Tiap 90 dtk Boss memanggil Orb yang bisa diserang; meledak setelah beberapa saat, DMG ke seluruh area', '15'),
  frost: A('frost', 'Frost', 30, 'Tiap 15 dtk Frost: Slow di area, setelah 3 dtk DMG + Freeze', '16'),
  blind: A('blind', 'Blind', 30, 'Tiap 15 dtk Dark Orb; menyentuhnya memberi DMG + Blind', '17'),
  thunder_lock: A('thunder_lock', 'Thunder Lock', 30, 'Tiap 30 dtk rantai petir; lepas dengan saling menjauh', '18'),
  bash: A('bash', 'Bash', 30, 'Tiap 20 dtk Boss menyerang pemain aggro tertinggi, DMG 90% Max HP (bisa dibagi)', '19'),
  tremor: A('tremor', 'Tremor', 30, 'Tiap 15 dtk gelombang kejut, DMG ke anggota regu di area', '20'),
  critical_wound: A('critical_wound', 'Critical Wound', 30, 'HP di bawah 90%: menerima DMG 5% Max HP per detik', '21'),
  suppress: A('suppress', 'Suppress', 30, 'Setiap menerima DMG, Heal diterima -2%, maksimal 50 Stack', '22'),
  heal_block: A('heal_block', 'Heal Block', 30, 'Tiap 30 dtk Efek Heal -90% selama 5 dtk', '23'),
  silence: A('silence', 'Silence', 30, 'Tiap 30 dtk terkena Silence selama 3 dtk', '24'),
  summon_monster: A('summon_monster', 'Summon Monster', 60, 'Tiap 60 dtk Boss Summon 10 monster; tiap monster memberi Boss 5% Pengurangan DMG', '26'),
  summon_elite: A('summon_elite', 'Summon Elite', 60, 'Tiap 60 dtk Boss Summon 2 Elite; tiap Elite memberi Boss 25% Bonus ATK', '27'),
}
const pick = (...ks) => ks.map((k) => AF[k])
const B3 = BOSS_TIER(3, 30).map((a) => [a[0].replace(/3$/, ''), ...a.slice(1)]) // key lama tanpa angka
// pool afiks per tingkat (1 Common · 2 Hard · 3-5 Nightmare/Hell/Endless)
const POOL_HIGH = [...B3, ...pick('damage_spread', 'thorn_zone', 'burn', 'thunderfall', 'critical_wound', 'suppress',
  'ranged_compress', 'melee_compress', 'orb', 'frost', 'blind', 'heal_block', 'silence', 'frost_domain', 'flame_domain',
  'thunder_lock', 'bash', 'tremor', 'summon_monster', 'summon_elite')]
const POOL_S1 = {
  1: [...BOSS_TIER(1, 10), ...BOSS_TIER(2, 20), ...pick('damage_spread', 'frost', 'burn', 'thunderfall', 'critical_wound', 'suppress')],
  2: [...B3, ...pick('damage_spread', 'thorn_zone', 'burn', 'thunderfall', 'critical_wound', 'suppress', 'ranged_compress',
    'melee_compress', 'orb', 'frost', 'blind', 'heal_block', 'silence', 'frost_domain', 'flame_domain')],
  3: POOL_HIGH, 4: POOL_HIGH, 5: POOL_HIGH,
}
// pool afiks per musim per tingkat (1 Common · 2 Hard · 3-5 Nightmare/Hell/Endless); season berikutnya belum diisi
export const AFFIX_POOLS = { 1: POOL_S1, 2: {} }
// semua afiks untuk lookup riwayat (+ alias key lama)
export const AFFIXES = [...new Map([...POOL_S1[1], ...POOL_HIGH].map((a) => [a[0], a])).values()]
AFFIXES.push(['chain_lightning', ...AF.thunder_lock.slice(1)])
// skor afiks minimal per tingkat di game (Endless tanpa batas)
const AFFIX_TARGET = { 1: 30, 2: 90, 3: 150, 4: 210 }
const affOf = (k) => AFFIXES.find((x) => x[0] === k)
const scoreOf = (keys) => keys.reduce((a, k) => a + (affOf(k)?.[2] || 0), 0)
const scoreLabel = (score, diff) => `Affix Score: ${score}${AFFIX_TARGET[diff] ? `/${AFFIX_TARGET[diff]}` : ''}`

/** Pemilih affix (ikon saja; nama + keterangan muncul saat diklik / fokus) */
function AffixGrid({ season = CUR_SEASON, diff, value, onChange }) {
  const [info, setInfo] = useState(null)
  const score = scoreOf(value)
  const t = AFFIX_TARGET[diff]
  return (
    <div className="carry-pick">
      <span className="small muted">
        {'Pilih affix · '}
        <b className={t && score >= t ? 'text-green' : ''} title={t ? `Skor afiks minimal ${diffOf(diff)[1]} di game: ${t}` : 'Endless: tanpa batas skor'}>
          {scoreLabel(score, diff)}
        </b>
      </span>
      <div className="affix-grid">
        {(AFFIX_POOLS[season]?.[diff] || []).map(([k, label, pts, , icon]) => {
          const on = value.includes(k)
          return (
            <button
              key={k}
              className={`affix-ic ${on ? 'is-on' : ''} ${info === k ? 'is-focus' : ''}`}
              aria-label={label}
              title={label}
              onFocus={() => setInfo(k)}
              onClick={() => {
                setInfo(k)
                onChange(on ? value.filter((x) => x !== k) : [...value, k])
              }}
            >
              <img src={icon} alt="" />
              <span className="affix-pts">{pts}</span>
              {on && <span className="affix-check">✓</span>}
            </button>
          )
        })}
      </div>
      {info && affOf(info) && (
        <div className="affix-info">
          <img src={affOf(info)[4]} alt="" />
          <div>
            <b>{affOf(info)[1]}</b> <span className="affix-pts">{affOf(info)[2]}</span>
            <div className="small">{affOf(info)[3]}</div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Daftar affix rekomendasi (ikon + nama + poin), dipakai juga untuk foto */
function AffixChips({ keys, score, diff, note }) {
  return (
    <div className="affix-rec">
      <div className="affix-chips">
        {keys.map((k) => {
          const a = affOf(k)
          return a ? (
            <span key={k} className="affix-chip" title={a[3]}>
              <img src={a[4]} alt="" />
              <span>{a[1]}</span>
              <span className="affix-pts sm">{a[2]}</span>
            </span>
          ) : null
        })}
      </div>
      <div className="small">
        <b>{scoreLabel(score ?? scoreOf(keys), diff)}</b>
        {note ? <span className="muted">{` · ${note}`}</span> : null}
      </div>
    </div>
  )
}
const dName = (k) => DUNGEONS.find((d) => d[0] === k)?.[1] ?? k
const diffOf = (n) => DIFFS.find((d) => d[0] === n) || [n, `Lv ${n}`, '']
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)

/**
 * Baca screenshot party: seluruh gambar, 3 cara (abu-abu, hitam-putih, & khusus teks putih di atas kartu berwarna).
 * Hasil: potongan teks + posisi x (0..1), supaya bisa dipisah per kolom party.
 */
async function ocrParty(file, onProgress) {
  const Tesseract = await loadTesseract()
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error('File bukan gambar'))
      i.src = url
    })
    const scale = Math.max(1, Math.min(4, Math.ceil(1400 / img.width)))
    const W = img.width * scale
    const H = img.height * scale
    const mk = () => {
      const c = document.createElement('canvas')
      c.width = W
      c.height = H
      return c
    }
    const c = mk()
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, W, H)
    const rgb = ctx.getImageData(0, 0, W, H)
    const gray = new ImageData(new Uint8ClampedArray(rgb.data), W, H)
    const white = new ImageData(new Uint8ClampedArray(rgb.data), W, H)
    let sum = 0
    for (let i = 0; i < gray.data.length; i += 4) {
      const r = rgb.data[i], g = rgb.data[i + 1], b = rgb.data[i + 2]
      const v = 0.299 * r + 0.587 * g + 0.114 * b
      gray.data[i] = gray.data[i + 1] = gray.data[i + 2] = v
      sum += v
      // teks putih di kartu berwarna (nama pemain di layar party)
      const mn = Math.min(r, g, b), mx = Math.max(r, g, b)
      const on = mn > 185 && mx - mn < 60
      white.data[i] = white.data[i + 1] = white.data[i + 2] = on ? 0 : 255
    }
    const mean = sum / (gray.data.length / 4)
    const dark = mean < 128
    const t = dark ? mean + 45 : mean - 45
    const bw = new ImageData(new Uint8ClampedArray(gray.data), W, H)
    for (let i = 0; i < bw.data.length; i += 4) {
      const on = dark ? bw.data[i] > t : bw.data[i] < t
      bw.data[i] = bw.data[i + 1] = bw.data[i + 2] = on ? 0 : 255
    }
    const passes = [white, gray, bw].map((d) => {
      const cv = mk()
      cv.getContext('2d').putImageData(d, 0, 0)
      return cv
    })
    const worker = await Tesseract.createWorker(['eng', 'jpn', 'chi_sim'])
    const out = [] // { text, x }
    let k = 0
    for (const cv of passes) {
      for (const psm of ['4', '11']) {
        await worker.setParameters({ tessedit_pageseg_mode: psm })
        const r = await worker.recognize(cv)
        for (const ln of r.data.lines || []) {
          // pecah satu baris jadi potongan kalau jarak antar kata jauh (dua kolom party berdampingan)
          let seg = null
          const flush = () => seg && seg.text.trim() && out.push({ text: seg.text.trim(), x: seg.x0 / W, y: seg.y / H, h: seg.h / H })
          for (const w of ln.words || []) {
            if (!seg || w.bbox.x0 - seg.x1 > W * 0.06) {
              flush()
              seg = { text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y: (w.bbox.y0 + w.bbox.y1) / 2, h: w.bbox.y1 - w.bbox.y0 }
            } else {
              const cjk = /[\u3000-\u9fff\uff00-\uffef]$/.test(seg.text) && /^[\u3000-\u9fff\uff00-\uffef]/.test(w.text)
              seg.text += (cjk ? '' : ' ') + w.text
              seg.x1 = w.bbox.x1
            }
          }
          flush()
        }
        onProgress?.(Math.round((++k / 6) * 100))
      }
    }
    await worker.terminate()
    return out
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}

const STOP = /^(party|team|leader|lv|lvl|level|gs|cp|hp|sp|atk|def|ready|online|offline|common|hard|nightmare|hell|endless|cursed|mausoleum|calamity|zone|clear|cleared|victory|reward|rewards|guild|member|members)$/i
const looseKey = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\-_.'"`[\]()…]+/g, '').replace(/0/g, 'o').replace(/[1i|]/g, 'l')

/** Cari nama member di potongan teks hasil baca (nama terpotong "フレイ…" dicocokkan ke awal nama) */
const LV_RE = /\b[lI1][vV][.:\s]*\d{2}\b/i
function findMembers(segs, members) {
  const found = new Map() // id -> { member, sure, from, x }
  // di layar party setiap nama berdampingan dengan "LV.97": kalau ada, nama hanya diterima di dekat baris LV
  const lvs = segs.filter((s) => s.y != null && LV_RE.test(s.text))
  const nearLv = (sg) =>
    lvs.length < 2 || sg.y == null || lvs.some((l) => Math.abs(l.y - sg.y) < Math.max(l.h, sg.h || 0) * 2.6 && Math.abs(l.x - sg.x) < 0.22)
  const jobs = new Set(members.map((m) => (m.class || '').toLowerCase()).filter(Boolean))
  const put = (m, sure, from, x) => {
    const prev = found.get(m.id)
    if (!prev || (sure && !prev.sure)) found.set(m.id, { member: m, sure, from, x })
  }
  for (const sg of segs) {
    const { text, x } = sg
    if (!nearLv(sg)) continue
    const words = text.split(/\s+/).filter(Boolean)
    // seluruh teks, potongan, tiap kata, dan pasangan kata (ikon sering terbaca sebagai huruf di depan nama)
    const cands = new Set([text, ...text.split(/\s{2,}|[|·•]|\s(?=Lv\.?\s?\d)/i), ...words, ...words.slice(1).map((w, i) => `${words[i]} ${w}`)])
    for (const raw of cands) {
      const cut = /(…|\.{2,})\s*$/.test(raw) // nama terpotong di layar
      const t = raw
        .replace(/\b(Lv\.?|Lvl)\s*\d+\b/gi, '')
        .replace(/(^|\s)\d+(?=\s|$)/g, ' ') // angka berdiri sendiri ("97") bukan bagian nama
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
        .trim()
      if (t.length < 2 || t.length > 28) continue
      const tl = t.toLowerCase()
      if (STOP.test(tl) || jobs.has(tl) || /^(gs|cp|lv)\b/i.test(tl) || /^[\d.,\s%+]+$/.test(tl)) continue
      // nama pendek (Lion, XIII, Ace) mudah muncul dari salah baca "LV.97" / ikon: hanya terima kalau berdiri sendiri tanpa angka
      if (t.length <= 4 && (/\d/.test(text) || LV_RE.test(text) || words.length > 1)) continue
      const m = matchMember(t, members)
      if (m && (m.sure || t.length >= 5)) {
        put(m.member, m.sure, t, x)
        continue
      }
      // awal nama (nama panjang dipotong "…" di layar party)
      const k = looseKey(t)
      if (k.length >= (cut ? 3 : 4) || (/[\u3000-\u9fff]/.test(k) && k.length >= 3)) {
        const hit = members.filter((mm) => looseKey(mm.name).startsWith(k) && looseKey(mm.name).length > k.length)
        if (hit.length === 1) put(hit[0], false, t, x)
      }
    }
  }
  return [...found.values()]
}

/** Kemiripan 0..1 antara teks terbaca dan nama member (awal nama, huruf sama, jarak edit) */
function similarity(t, name) {
  const a = looseKey(t)
  const b = looseKey(name)
  if (!a || !b) return 0
  if (b.startsWith(a)) return 0.6 + 0.4 * (a.length / b.length)
  const ca = [...a]
  const cb = new Set(b)
  const common = ca.filter((ch) => cb.has(ch)).length
  const jac = common / new Set([...ca, ...cb]).size
  // jarak edit terhadap awal nama sepanjang teks terbaca
  const pre = b.slice(0, a.length + 1)
  const dp = Array.from({ length: pre.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= pre.length; j++) {
      const tmp = dp[j]
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === pre[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  const ed = 1 - dp[pre.length] / Math.max(a.length, 1)
  return Math.max(jac, ed * 0.9)
}

/** Teks yang kelihatan seperti nama tapi tidak yakin cocok: beri 3 IGN paling mirip */
function suggestFor(segs, members, takenIds, all = members) {
  const jobs = new Set(members.map((m) => (m.class || '').toLowerCase()).filter(Boolean))
  const seen = new Set()
  const out = []
  for (const { text } of segs) {
    if (dungeonFromText(text) || /wrath|knight|ready|enter|sec\b/i.test(text)) continue // judul layar / tombol, bukan nama
    for (const raw of new Set([text, ...text.split(/\s+/)])) {
      const t = raw.replace(/\b(Lv\.?|Lvl)\s*\d+\b/gi, '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim()
      const k = looseKey(t)
      const cjk = /[\u3040-\u9fff]/.test(k)
      if (!k || seen.has(k) || (cjk ? k.length < 2 : k.length < 3) || k.length > 24) continue
      if (STOP.test(t) || jobs.has(t.toLowerCase()) || /^(gs|cp|lv)/i.test(t) || /^[\d.,\s%+-]+$/.test(t)) continue
      // harus kelihatan seperti nama: satu kata, sebagian besar huruf
      if (/\s/.test(t) || (t.match(/[\p{L}]/gu) || []).length < Math.max(2, t.length * 0.6)) continue
      if (!cjk && /^[a-z]{3,4}$/.test(t)) continue // kata pendek huruf kecil (all, are, guy) = sisa teks, bukan nama
      seen.add(k)
      // teks ini sebenarnya nama yang sudah terbaca (mis. "トン Beruang", "Griimmie") -> lewati
      const taken = members.filter((m) => takenIds.has(m.id))
      if (taken.some((m) => similarity(t, m.name) >= 0.6 || looseKey(t).includes(looseKey(m.name)))) continue
      const ranked = members
        .filter((m) => !takenIds.has(m.id))
        .map((m) => ({ m, s: similarity(t, m.name) }))
        .filter((x) => x.s >= 0.62)
        .sort((x, y) => y.s - x.s)
        .slice(0, 3)
      if (ranked.length) out.push({ text: t, options: ranked.map((x) => x.m) })
    }
  }
  return out.slice(0, 8)
}

/** Kelompokkan nama per kolom (posisi x) — layar party menampilkan 2 party berdampingan */
function columnsOf(hits) {
  const xs = hits.map((h) => h.x).sort((a, b) => a - b)
  const cols = []
  for (const x of xs) {
    const c = cols[cols.length - 1]
    // party sebelah ada ~40% lebar layar ke kanan; selisih kecil (ikon di depan nama) tetap satu kolom
    if (c && x - c.max < 0.25) c.max = x
    else cols.push({ min: x, max: x })
  }
  return hits.map((h) => ({ ...h, col: cols.findIndex((c) => h.x >= c.min - 0.001 && h.x <= c.max + 0.001) }))
}

export default function Carry() {
  const { members, myMembers, activeMember, isAdmin, user, toast } = useApp()
  const [run, busy] = useAction()
  const active = useMemo(() => members.filter((m) => m.active), [members])
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  const [reports, setReports] = useState([])
  const [clears, setClears] = useState([])
  const [recs, setRecs] = useState([]) // rekomendasi affix guild per minggu

  const load = useCallback(async () => {
    const [r, c, rc] = await Promise.all([
      qAll(() => supabase.from('carry_reports').select('*').order('id')).catch(() => []),
      qAll(() => supabase.from('carry_clears').select('*').order('report_id').order('member_id')).catch(() => []),
      qAll(() => supabase.from('carry_affix_recs').select('*').order('dungeon').order('difficulty')).catch(() => []),
    ])
    setReports(r)
    setClears(c)
    setRecs(rc)
  }, [])
  useEffect(() => {
    load()
    const re = debounce(() => load(), 300)
    const ch = supabase
      .channel('carry-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'carry_reports' }, re)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'carry_clears' }, re)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'carry_affix_recs' }, re)
      .subscribe()
    return () => {
      re.cancel()
      supabase.removeChannel(ch)
    }
  }, [load])

  // ---- musim (season berikutnya belum diisi) ----
  const [season, setSeason] = useState(CUR_SEASON)
  const sd = useMemo(() => DUNGEONS.filter((d) => d[3] === season), [season])
  const seasonInfo = SEASONS.find((x) => x[0] === season)

  // ---- form report baru ----
  const [dungeon, setDungeon] = useState('awakening')
  const [diff, setDiff] = useState(2)
  const [carrier, setCarrier] = useState(() => activeMember?.id ?? myMembers?.[0]?.id ?? '')
  const [date, setDate] = useState(today())
  const [picked, setPicked] = useState([]) // [{id, sure, from}]
  const [others, setOthers] = useState([]) // nama di party sebelah (tidak otomatis masuk)
  const [pickOpen, setPickOpen] = useState(false)
  const [readInfo, setReadInfo] = useState(null) // hasil baca screenshot terakhir: { n, dungeon, names }
  const [preview, setPreview] = useState(null) // gambar screenshot terakhir (untuk dibandingkan)
  const [guesses, setGuesses] = useState([]) // [{text, options:[member]}] teks tidak yakin + IGN mirip
  const [ocr, setOcr] = useState(null)
  const [drop, setDrop] = useState(false)
  const [addName, setAddName] = useState('')
  const [note, setNote] = useState('')

  // carry biasanya di tingkat paling sulit yang bisa dilakukan carrier:
  // tingkat otomatis = tertinggi yang pernah di-report carrier ini (dungeon ini dulu, lalu dungeon mana pun)
  const carrierBest = useMemo(() => {
    if (!carrier) return null
    const mine = reports.filter((r) => r.carrier_id === Number(carrier))
    const here = mine.filter((r) => r.dungeon === dungeon)
    const pick = (xs) => (xs.length ? Math.max(...xs.map((r) => r.difficulty)) : null)
    return pick(here) ?? pick(mine)
  }, [reports, carrier, dungeon])
  useEffect(() => {
    if (carrierBest) setDiff(carrierBest)
  }, [carrierBest])

  const readShots = async (files) => {
    const imgs = [...(files || [])].filter((f) => f?.type?.startsWith('image/'))
    if (!imgs.length) return toast('Pilih file gambar (PNG / JPG)', 'error')
    try {
      setOcr(0)
      setPreview((old) => {
        if (old) URL.revokeObjectURL(old)
        return URL.createObjectURL(imgs[0])
      })
      let all = []
      let leftSegs = []
      for (let i = 0; i < imgs.length; i++) {
        const segs = await ocrParty(imgs[i], (p) => setOcr(Math.round((i * 100 + p) / imgs.length)))
        const hits = columnsOf(findMembers(segs, active))
        all = all.concat(hits)
        // potongan teks di kolom party kiri (untuk tebakan nama yang tidak yakin)
        const minX = Math.min(...segs.map((x) => x.x))
        leftSegs = leftSegs.concat(hits.length <= 5 ? segs : segs.filter((x) => x.x - minX < 0.25))
      }
      // tebak dungeon dari judul layar (mis. "Blood Knight's Wrath")
      const dk = leftSegs.map((x) => dungeonFromText(x.text)).find(Boolean)
      if (dk) setDungeon(dk)
      const takenIds = new Set(all.map((h) => h.member.id))
      const nMain = (all.some((h) => h.col > 0) && all.filter((h) => h.col === 0).length >= 2 && all.filter((h) => h.col === 1).length >= 2 ? all.filter((h) => h.col === 0) : all).length
      setGuesses(nMain >= 5 ? [] : suggestFor(leftSegs, active, takenIds).slice(0, Math.max(0, 5 - nMain) + 1))
      // hanya party paling kiri yang dipakai; party di sebelahnya ditawarkan sebagai pilihan
      // 5 orang atau kurang = satu party (layar ready / satu kolom); lebih dari 5 = 2 party berdampingan, ambil yang kiri
      const cnt = (c) => all.filter((h) => h.col === c).length
      const twoParties = all.some((h) => h.col > 0) && cnt(0) >= 2 && cnt(1) >= 2
      const main = twoParties ? all.filter((h) => h.col === 0) : all
      const other = twoParties ? all.filter((h) => h.col !== 0) : []
      // yang pasti cocok masuk otomatis (maks 5); yang ⚠ tidak pasti jadi tebakan untuk dipilih user
      const sure = main.filter((h) => h.sure).slice(0, 5)
      const unsure = main.filter((h) => !h.sure)
      const auto = sure.length >= 5 ? sure : [...sure, ...unsure.filter((h) => h.from && h.from.length >= 4).slice(0, 5 - sure.length)]
      const rest = unsure.filter((h) => !auto.includes(h))
      // screenshot baru = report baru: daftar pemain diganti hasil baca ini
      setPicked(auto.slice(0, 5).map((h) => ({ id: h.member.id, sure: h.sure, from: h.from })))
      setReadInfo({ n: Math.min(5, auto.length), dungeon: dk || null })
      if (rest.length) setGuesses((g) => [...rest.map((h) => ({ text: h.from, options: [h.member] })), ...g])
      setOthers(other.map((h) => ({ id: h.member.id, sure: h.sure, from: h.from })))
      if (!all.length) toast('Tidak ada nama yang pasti terbaca. Pilih dari tebakan IGN di bawah, atau tambah manual.', 'error')
      else toast(`${main.length} nama terbaca${dk ? ` · dungeon: ${dName(dk)}` : ''}${other.length ? ` (${other.length} di party sebelah tidak dimasukkan)` : ''}, cek dulu sebelum disimpan`)
    } catch (e) {
      toast(e.message || String(e), 'error')
    } finally {
      setOcr(null)
    }
  }
  const addManual = () => {
    const m = active.find((x) => x.name === addName) || matchMember(addName, active)?.member
    if (!m) return toast('Nama tidak ditemukan di roster', 'error')
    setPicked((old) => (old.some((x) => x.id === m.id) ? old : [...old, { id: m.id, sure: true }]))
    setAddName('')
  }
  const save = () =>
    run(async () => {
      if (!picked.length) throw new Error('Belum ada pemain di report ini')
      await rpc('add_carry_report', {
        p_dungeon: dungeon,
        p_difficulty: diff,
        p_carrier_id: carrier ? Number(carrier) : null,
        p_member_ids: picked.map((x) => x.id),
        p_cleared_on: date,
        p_note: note,
      })
      setPicked([])
      setAffixes([])
      setOthers([])
      setGuesses([])
      setReadInfo(null)
      setPreview(null)
      setNote('')
      await load()
    }, `Report ${dName(dungeon)} · ${diffOf(diff)[1]} disimpan`)

  // ---- rekap per minggu (reset setiap Senin WIB) ----
  // minggu dungeon reset Senin 05:00 WIB: minggu sebuah waktu = Senin (WIB) dari (waktu - 5 jam)
  const resetWeek = (t) => weekOf(new Date(new Date(t).getTime() - 5 * 3600e3))
  // waktu clear: jam simpan report kalau tanggalnya sama, kalau tidak tanggal clear jam 12:00 WIB
  const clearTime = (r) => {
    const created = new Date(r.created_at)
    const createdDay = new Date(created.getTime() + 7 * 3600e3).toISOString().slice(0, 10)
    return createdDay === r.cleared_on ? created : new Date(`${r.cleared_on}T12:00:00+07:00`)
  }
  const [week, setWeek] = useState(() => resetWeek(new Date()))
  const wkReports = useMemo(() => reports.filter((r) => resetWeek(clearTime(r)) === week), [reports, week])
  const fmtD = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  const isThisWeek = week === resetWeek(new Date())

  // ---- rekomendasi affix guild: satu set per dungeon + tingkat, ditimpa saat affix game berganti ----
  const recOf = (dk, dv) => recs.find((r) => r.dungeon === dk && r.difficulty === dv)
  const curRec = recOf(dungeon, diff)
  // dibuat sebelum reset Senin 05:00 minggu ini = mungkin sudah tidak sesuai rotasi affix game
  const isOld = (r) => r && resetWeek(r.updated_at) !== resetWeek(new Date())
  const [recD, setRecD] = useState('awakening')
  const [recDiff, setRecDiff] = useState(3)
  const [recSel, setRecSel] = useState([])
  const [recNote, setRecNote] = useState('')
  const recLoaded = recOf(recD, recDiff)
  // saat ganti dungeon/tingkat: isi editor dengan rekomendasi yang sudah ada
  useEffect(() => {
    setRecSel(recLoaded?.affixes || [])
    setRecNote(recLoaded?.note || '')
  }, [recD, recDiff, recLoaded?.updated_at])
  useEffect(() => {
    if (sd.length && !sd.some((d) => d[0] === dungeon)) setDungeon(sd[0][0])
    if (sd.length && !sd.some((d) => d[0] === recD)) setRecD(sd[0][0])
    setNeed('')
  }, [season])
  const saveRec = (keys) =>
    run(async () => {
      await rpc('set_carry_affix_rec', { p_dungeon: recD, p_difficulty: recDiff, p_affixes: keys, p_affix_score: keys.length ? scoreOf(keys) : null, p_note: recNote })
      await load()
    }, keys.length ? `Rekomendasi ${dName(recD)} · ${diffOf(recDiff)[1]} disimpan` : 'Rekomendasi dihapus')
  const boardRef = useRef(null)
  const [shooting, setShooting] = useState(false)

  // ---- rekap: tingkat tertinggi per member per dungeon (minggu terpilih) ----
  const best = useMemo(() => {
    const rep = new Map(wkReports.map((r) => [r.id, r]))
    const b = new Map() // `${member}|${dungeon}` -> {diff, date, carrier}
    for (const c of clears) {
      const r = rep.get(c.report_id)
      if (!r) continue
      const k = `${c.member_id}|${r.dungeon}`
      const cur = b.get(k)
      if (!cur || r.difficulty > cur.diff || (r.difficulty === cur.diff && (r.affix_score || 0) > (cur.score || 0)))
        b.set(k, { diff: r.difficulty, date: r.cleared_on, carrier: r.carrier_id, score: r.affix_score })
    }
    return b
  }, [wkReports, clears])
  const [q, setQ] = useState('')
  const [need, setNeed] = useState('') // "dungeon|diff": tampilkan yang belum clear tingkat itu
  const [tab, setTab] = useState('rekap')
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    let list = active.filter((m) => !s || m.name.toLowerCase().includes(s) || (m.class || '').toLowerCase().includes(s))
    if (need) {
      const [dk, dv] = need.split('|')
      list = list.filter((m) => (best.get(`${m.id}|${dk}`)?.diff || 0) < Number(dv))
    }
    const score = (m) => sd.reduce((a, [k]) => a + (best.get(`${m.id}|${k}`)?.diff || 0), 0)
    return list.sort((a, b) => score(b) - score(a) || (b.gear_score || 0) - (a.gear_score || 0))
  }, [active, q, need, best, sd])

  const carryCount = useMemo(() => {
    const n = new Map()
    const rep = new Map(wkReports.map((r) => [r.id, r]))
    for (const c of clears) {
      const r = rep.get(c.report_id)
      if (r?.carrier_id && r.carrier_id !== c.member_id) n.set(r.carrier_id, (n.get(r.carrier_id) || 0) + 1)
    }
    return [...n.entries()].sort((a, b) => b[1] - a[1])
  }, [wkReports, clears])

  const pickedSet = new Set(picked.map((x) => x.id))

  return (
    <div className="carry-page">
      <div className="row gap-sm carry-season">
        {SEASONS.map(([n, label]) => (
          <button key={n} className={`btn btn-sm ${season === n ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSeason(n)}>
            {label}
          </button>
        ))}
      </div>
      {sd.length === 0 ? (
        <div className="card">
          <h2>{`🏺 ${seasonInfo[1]}`}</h2>
          <p className="muted">Belum ada data. Dungeon & affix season ini akan diisi saat sudah rilis di server SEA.</p>
        </div>
      ) : (
      <>
      <div className="card">
        <h2>{`🏺 Report Carry · ${seasonInfo[1].split('· ')[1] || seasonInfo[1]}`}</h2>
        <p className="muted small">
          Kirim screenshot party setelah clear dungeon. Nama member dibaca otomatis, cek, lalu simpan. Rekap di bawah menunjukkan tingkat tertinggi yang sudah
          di-clear tiap member di tiap dungeon.
        </p>

        <div className="carry-form">
          <div className="carry-top">
          <div className="carry-left">
          <div className="carry-pick">
            <span className="small muted">Dungeon</span>
            <div className="pz-chips">
              {sd.map(([k, label, ic]) => (
                <button key={k} className={`boss-btn ${dungeon === k ? 'is-on' : ''}`} onClick={() => setDungeon(k)} title={label}>
                  <img src={ic} alt="" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="carry-pick">
            <span className="small muted">Tingkat {carrierBest ? '· ★ = tertinggi yang biasa di-carry, dipilih otomatis' : '· pilih tingkat paling sulit yang di-clear'}</span>
            <div className="pz-chips">
              {DIFFS.map(([n, label, cls]) => (
                <button
                  key={n}
                  className={`diff-badge ${cls} ${diff === n ? 'is-on' : ''}`}
                  onClick={() => setDiff(n)}
                  title={carrierBest === n ? 'Tingkat tertinggi yang biasa di-carry oleh carrier ini' : undefined}
                >
                  {carrierBest === n ? `★ ${label}` : label}
                </button>
              ))}
            </div>
          </div>
          </div>
          <div className="carry-right">
            <div className="carry-pick">
              <span className="small muted">
                {`⭐ Rekomendasi affix guild · ${dName(dungeon)} ${diffOf(diff)[1]}`}
              </span>
              {curRec ? (
                <>
                  <AffixChips keys={curRec.affixes} score={curRec.affix_score} diff={diff} note={curRec.note} />
                  {isOld(curRec) && <div className="small text-yellow">⚠ Dibuat sebelum reset Senin ini, affix game mungkin sudah berganti.</div>}
                </>
              ) : (
                <div className="affix-empty muted small">
                  {'Belum ada rekomendasi guild untuk dungeon & tingkat ini. '}
                  {isAdmin && (
                    <button className="btn btn-ghost btn-sm" onClick={() => { setRecD(dungeon); setRecDiff(diff); setTab('rec') }}>
                      ⭐ Buat rekomendasi
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          </div>
          <div className="row gap-sm carry-meta">
            <label className="small">
              Carry oleh{' '}
              <select value={carrier} onChange={(e) => setCarrier(e.target.value)}>
                <option value="">(tidak ada / semua sendiri)</option>
                {active
                  .slice()
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="small">
              Tanggal clear <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>

          <div
            className={`pz-drop carry-drop ${drop ? 'is-drop' : ''}`}
            onDragOver={(e) => {
              if ([...(e.dataTransfer?.types || [])].includes('Files')) {
                e.preventDefault()
                setDrop(true)
              }
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDrop(false)}
            onDrop={(e) => {
              if (!e.dataTransfer?.files?.length) return
              e.preventDefault()
              setDrop(false)
              if (ocr == null) readShots(e.dataTransfer.files)
            }}
            onPaste={(e) => {
              const fs = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/'))
              if (fs.length) {
                e.preventDefault()
                readShots(fs)
              }
            }}
            tabIndex={0}
          >
            {ocr != null ? `⏳ Membaca screenshot… ${ocr}%` : drop ? '⬇ Lepaskan gambar di sini' : '🖼 Seret / tempel (Ctrl+V) screenshot party di sini, atau '}
            {ocr == null && !drop && (
              <label className="link-btn">
                pilih file
                <input type="file" accept="image/*" multiple hidden onChange={(e) => { readShots(e.target.files); e.target.value = '' }} />
              </label>
            )}
          </div>

          {readInfo && readInfo.n < 5 && picked.length < 5 && (
            <div className="banner small pz-remind carry-miss" title="Pembaca gambar tidak menemukan semua nama. Pilih dari tebakan di bawah, atau klik 👥 Pilih dari daftar.">
              <div>
                {readInfo.n === 0
                  ? '⚠ Party tidak terbaca dari screenshot. Pastikan gambarnya layar party yang jelas (tidak terlalu kecil), atau pilih pemain lewat 👥 Pilih dari daftar.'
                  : `⚠ Hanya ${picked.length} dari 5 pemain yang terbaca. Bandingkan dengan gambar: nama yang belum ada di daftar di bawah adalah yang tidak terbaca. Tambahkan lewat tebakan ❓ atau 👥 Pilih dari daftar.`}
                {picked.length > 0 && (
                  <div className="carry-miss-list">
                    {'Sudah terbaca: '}
                    {picked.map((x) => (
                      <b key={x.id} className="notranslate">{byId.get(x.id)?.name}</b>
                    ))}
                  </div>
                )}
              </div>
              {preview && <img className="carry-preview" src={preview} alt="screenshot party" title="Screenshot yang dibaca — cari nama yang belum ada di daftar" />}
            </div>
          )}
          {readInfo && !readInfo.dungeon && (
            <div className="banner small pz-remind" title="Judul dungeon tidak ada / tidak terbaca di gambar">
              {`⚠ Nama dungeon tidak terbaca dari screenshot. Pastikan pilihan dungeon di atas benar: ${dName(dungeon)}.`}
            </div>
          )}
          <div className="carry-picked">
            <span className={`small ${picked.length > 5 ? 'text-red' : 'muted'}`} title={picked.length > 5 ? 'Dungeon ini untuk party 5 orang: cek lagi, mungkin ada nama dari party sebelah' : 'Party dungeon = 5 orang'}>
              {`Pemain yang clear · ${picked.length}/5${picked.length > 5 ? ' ⚠ lebih dari 5' : ''}`}
            </span>
            <div className="pz-chips">
              {picked.map((x) => {
                const m = byId.get(x.id)
                return (
                  <span key={x.id} className={`pz-chip ${x.sure ? '' : 'is-guess'}`} title={x.sure ? m?.class : `Tebakan dari teks "${x.from}" — cek apakah benar`}>
                    {m && <JobIcon m={m} size={16} />}
                    <span className="notranslate">{m?.name ?? `#${x.id}`}</span>
                    {!x.sure && x.from && (
                      <select
                        className="carry-alt"
                        value={x.id}
                        title={`Terbaca "${x.from}" — pilih IGN yang benar`}
                        onChange={(e) => {
                          const id = Number(e.target.value)
                          setPicked(picked.map((y) => (y.id === x.id ? { ...y, id, sure: true } : y)).filter((y, i, arr) => arr.findIndex((z) => z.id === y.id) === i))
                        }}
                      >
                        {[m, ...active
                          .filter((o) => o.id !== x.id && !pickedSet.has(o.id))
                          .map((o) => ({ o, s: similarity(x.from, o.name) }))
                          .filter((o) => o.s >= 0.4)
                          .sort((a, b) => b.s - a.s)
                          .slice(0, 4)
                          .map((o) => o.o)]
                          .filter(Boolean)
                          .map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.id === x.id ? '⚠ benar?' : `↪ ${o.name}`}
                            </option>
                          ))}
                      </select>
                    )}
                    <button className="chip-x" onClick={() => setPicked(picked.filter((y) => y.id !== x.id))} title="Hapus dari report">
                      ×
                    </button>
                  </span>
                )
              })}
              <span className="row gap-sm">
                <input list="carry-members" className="pz-name" placeholder="+ tambah nama" value={addName} onChange={(e) => setAddName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addManual()} />
                <button className="btn btn-ghost btn-sm" onClick={addManual} disabled={!addName}>
                  Tambah
                </button>
                <button className="btn btn-sm" onClick={() => setPickOpen(true)} title="Pilih dari daftar member (tidak perlu mengetik nama Jepang / Mandarin)">
                  👥 Pilih dari daftar
                </button>
              </span>
              <datalist id="carry-members">
                {active.filter((m) => !pickedSet.has(m.id)).map((m) => (
                  <option key={m.id} value={m.name} />
                ))}
              </datalist>
            </div>
          </div>
          {guesses.filter((g) => !g.options.some((m) => pickedSet.has(m.id))).length > 0 && (
            <div className="carry-picked carry-guess">
              <span className="small muted" title="Teks ini terbaca dari screenshot tapi tidak yakin nama siapa. Klik IGN yang benar untuk menambahkan.">
                ❓ Tidak yakin terbaca · mungkin maksudnya:
              </span>
              {guesses
                .filter((g) => !g.options.some((m) => pickedSet.has(m.id)))
                .map((g) => (
                  <div key={g.text} className="row gap-sm carry-guess-row">
                    <span className="notranslate carry-guess-txt" title="Teks yang terbaca dari gambar">{`"${g.text}"`}</span>
                    <span className="muted small">→</span>
                    {g.options.map((m) => (
                      <button key={m.id} className="pz-pick" onClick={() => setPicked((old) => (old.some((x) => x.id === m.id) ? old : [...old, { id: m.id, sure: false, from: g.text }]))}>
                        <JobIcon m={m} size={16} />
                        <span className="notranslate">{m.name}</span> +
                      </button>
                    ))}
                    <button className="chip-x" title="Abaikan" onClick={() => setGuesses(guesses.filter((x) => x !== g))}>
                      ×
                    </button>
                  </div>
                ))}
            </div>
          )}
          {others.filter((o) => !pickedSet.has(o.id)).length > 0 && (
            <div className="carry-picked">
              <span className="small muted" title="Layar party menampilkan 2 party berdampingan; hanya party paling kiri yang otomatis dimasukkan">
                Terbaca di party sebelah (tidak dimasukkan) · klik untuk menambahkan
              </span>
              <div className="pz-chips">
                {others
                  .filter((o) => !pickedSet.has(o.id))
                  .map((o) => {
                    const m = byId.get(o.id)
                    return (
                      <button key={o.id} className="pz-pick" onClick={() => setPicked((old) => [...old, o])} title={`Terbaca: "${o.from}"`}>
                        {m && <JobIcon m={m} size={16} />}
                        <span className="notranslate">{m?.name}</span> +
                      </button>
                    )
                  })}
              </div>
            </div>
          )}
          <div className="row gap-sm">
            <input className="grow" placeholder="Catatan (opsional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
            <button className="btn btn-gold" disabled={busy || !picked.length} onClick={save}>
              {`Simpan report · ${dName(dungeon)} ${diffOf(diff)[1]} · ${picked.length} pemain`}
            </button>
          </div>
        </div>
      </div>

      {pickOpen && (
        <MemberPicker
          title={`Pilih pemain yang clear (${picked.length}/5)`}
          excludeIds={pickedSet}
          recommendTitle="📷 Tebakan dari screenshot"
          recommend={[
            ...guesses.flatMap((g) => g.options.map((m) => ({ id: m.id, label: `❓ mirip "${g.text}"`, cls: 'pz-rot' }))),
            ...others.map((o) => ({ id: o.id, label: '↔ party sebelah', cls: 'pz-dmg' })),
          ].filter((r, i, arr) => arr.findIndex((x) => x.id === r.id) === i)}
          onPick={(id) => {
            setPicked((old) => (old.some((x) => x.id === id) ? old : [...old, { id, sure: true }]))
            if (picked.length + 1 >= 5) setPickOpen(false)
          }}
          onClose={() => setPickOpen(false)}
        />
      )}
      {tab !== 'rec' && (
      <div className="row gap-sm carry-week">
        <button className="btn btn-ghost btn-sm" onClick={() => setWeek(shiftWeek(week, -1))} title="Minggu sebelumnya">
          ◀
        </button>
        <b title="Dungeon reset setiap Senin jam 05:00 WIB">{`Minggu ${fmtD(week)} 05:00 – ${fmtD(shiftWeek(week, 1))} 04:59`}</b>
        <button className="btn btn-ghost btn-sm" disabled={isThisWeek} onClick={() => setWeek(shiftWeek(week, 1))} title="Minggu berikutnya">
          ▶
        </button>
        {!isThisWeek && (
          <button className="btn btn-ghost btn-sm" onClick={() => setWeek(resetWeek(new Date()))}>
            Minggu ini
          </button>
        )}
        <span className="muted small" title="Rekap clear dihitung ulang setiap Senin jam 05:00 WIB, sama dengan reset dungeon di game. Report minggu lalu tetap tersimpan dan bisa dilihat dengan ◀.">
          🔄 Reset setiap Senin 05:00 WIB
        </span>
      </div>
      )}
      <div className="tabs">
        <button className={tab === 'rekap' ? 'active' : ''} onClick={() => setTab('rekap')}>
          Rekap clear
        </button>
        <button className={tab === 'log' ? 'active' : ''} onClick={() => setTab('log')}>
          {`Riwayat report · ${wkReports.length}`}
        </button>
        <button className={tab === 'rec' ? 'active' : ''} onClick={() => setTab('rec')}>
          {`⭐ Rekomendasi affix · ${recs.length}`}
        </button>
      </div>

      {tab === 'rec' ? (
        <div className="card">
          <div className="row gap-sm">
            <h3 className="grow">⭐ Rekomendasi affix guild</h3>
            <button
              className="btn btn-primary btn-sm"
              disabled={!recs.length || shooting}
              onClick={async () => {
                setShooting(true)
                await shareShot(boardRef.current, {
                  width: 900,
                  title: 'Rekomendasi Affix · Calamity Zone',
                  subtitle: `${seasonInfo[1]} · ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })}`,
                  fname: 'Rekomendasi Affix.png',
                  toast,
                })
                setShooting(false)
              }}
            >
              {shooting ? 'Memfoto…' : '📸 Foto untuk share'}
            </button>
          </div>
          <p className="muted small">
            {`Satu set affix per dungeon & tingkat (${seasonInfo[1]}). Affix di game berganti tiap Senin 05:00 WIB, jadi cukup ditimpa saat berganti. `}
            {isAdmin ? 'Pilih dungeon & tingkat di bawah, centang affix, lalu Simpan.' : 'Diatur oleh moderator.'}
          </p>
          {isAdmin && (
            <div className="rec-editor">
              <div className="pz-chips">
                {sd.map(([k, label, ic]) => (
                  <button key={k} className={`boss-btn sm ${recD === k ? 'is-on' : ''}`} onClick={() => setRecD(k)} title={label}>
                    <img src={ic} alt="" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="pz-chips">
                {DIFFS.map(([n, label, cls]) => (
                  <button key={n} className={`diff-badge ${cls} ${recDiff === n ? 'is-on' : ''}`} onClick={() => setRecDiff(n)}>
                    {recOf(recD, n) ? `⭐ ${label}` : label}
                  </button>
                ))}
              </div>
              <AffixGrid season={season} diff={recDiff} value={recSel} onChange={setRecSel} />
              <div className="row gap-sm">
                <input className="grow" placeholder="Catatan (opsional), mis. butuh 2 healer" value={recNote} onChange={(e) => setRecNote(e.target.value)} maxLength={120} />
                <button className="btn btn-primary btn-sm" disabled={busy || !recSel.length} onClick={() => saveRec(recSel)}>
                  Simpan
                </button>
                {recLoaded && (
                  <button className="btn btn-ghost btn-sm text-red" disabled={busy} onClick={() => confirm('Hapus rekomendasi ini?') && saveRec([])}>
                    Hapus
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="rec-board rec-shot" ref={boardRef}>
            {recs.length === 0 && <p className="muted">Belum ada rekomendasi.</p>}
            {sd.filter(([k]) => recs.some((r) => r.dungeon === k)).map(([k, label, ic]) => (
              <div key={k} className="rec-dungeon">
                <div className="rec-head">
                  <img className="boss-ic" src={ic} alt="" />
                  <b>{label}</b>
                </div>
                {recs
                  .filter((r) => r.dungeon === k)
                  .sort((a, b) => b.difficulty - a.difficulty)
                  .map((r) => {
                    const [, dl, cls] = diffOf(r.difficulty)
                    return (
                      <div key={r.difficulty} className="rec-row">
                        <span className={`diff-badge ${cls}`}>{dl}</span>
                        <AffixChips keys={r.affixes} score={r.affix_score} diff={r.difficulty} note={r.note} />
                        {isOld(r) && <span className="rec-old small text-yellow" title="Dibuat sebelum reset Senin ini">⚠ minggu lalu</span>}
                      </div>
                    )
                  })}
              </div>
            ))}
          </div>
        </div>
      ) : tab === 'rekap' ? (
        <div className="card">
          <div className="row gap-sm carry-filters">
            <input placeholder="Cari nama / job…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={need} onChange={(e) => setNeed(e.target.value)} title="Tampilkan hanya member yang belum clear tingkat ini">
              <option value="">Semua member</option>
              {sd.map(([k, label]) =>
                DIFFS.map(([n, dl]) => (
                  <option key={`${k}|${n}`} value={`${k}|${n}`}>{`Belum clear ${label} · ${dl}`}</option>
                )),
              )}
            </select>
            <span className="muted small">{`${rows.length} member`}</span>
          </div>
          <div className="table-wrap">
            <table className="carry-table">
              <thead>
                <tr>
                  <th>Member</th>
                  {sd.map(([k, label, ic]) => (
                    <th key={k} title={label}>
                      <img className="boss-ic" src={ic} alt="" />
                      <div className="small">{label.split(' ')[0]}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <span className="row gap-sm">
                        <JobIcon m={m} size={22} />
                        <span>
                          <b className="notranslate">{m.name}</b>
                          <div className="small muted">{`${m.class ?? '–'} · CP ${fmtNum(m.gear_score)}`}</div>
                        </span>
                      </span>
                    </td>
                    {sd.map(([k, label]) => {
                      const b = best.get(`${m.id}|${k}`)
                      const sc = b?.score
                      if (!b) return <td key={k} className="muted center" title={`Belum ada report clear ${label}`}>–</td>
                      const [, dl, cls] = diffOf(b.diff)
                      return (
                        <td key={k} className="center">
                          <span className={`diff-badge ${cls}`} title={`${label} · ${dl} · ${b.date}${b.carrier && b.carrier !== m.id ? ` · carry oleh ${byId.get(b.carrier)?.name ?? '?'}` : ''}`}>
                            {dl}
                            {sc ? <span className="affix-pts sm">{sc}</span> : null}
                          </span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {carryCount.length > 0 && (
            <div className="carry-top">
              <h3>🤝 Paling banyak carry</h3>
              <div className="pz-chips">
                {carryCount.slice(0, 10).map(([id, n], i) => (
                  <span key={id} className="pz-chip">
                    <span className="pz-rank">{`#${i + 1}`}</span>
                    <span className="notranslate">{byId.get(id)?.name ?? `#${id}`}</span>
                    <span className="pz-rank">{`${n} pemain`}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          {wkReports.length === 0 && <p className="muted">Belum ada report minggu ini.</p>}
          {wkReports
            .slice()
            .reverse()
            .map((r) => {
              const who = clears.filter((c) => c.report_id === r.id).map((c) => byId.get(c.member_id)?.name ?? `#${c.member_id}`)
              const [, dl, cls] = diffOf(r.difficulty)
              return (
                <div key={r.id} className="carry-log">
                  <div className="row gap-sm">
                    <img className="boss-ic sm" src={DUNGEONS.find((d) => d[0] === r.dungeon)?.[2]} alt="" />
                    <b>{dName(r.dungeon)}</b>
                    <span className={`diff-badge ${cls}`}>{dl}</span>
                    <span className="small muted">{r.cleared_on}</span>
                    {r.carrier_id && <span className="small">{`🤝 carry: ${byId.get(r.carrier_id)?.name ?? '?'}`}</span>}
                    <div className="grow" />
                    {(isAdmin || r.created_by === user.id) && (
                      <button
                        className="btn btn-ghost btn-sm text-red"
                        disabled={busy}
                        onClick={() => confirm('Hapus report ini?') && run(async () => { await rpc('delete_carry_report', { p_id: r.id }); await load() }, 'Report dihapus')}
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                  <div className="small notranslate">{who.join(', ')}</div>
                  {r.affixes?.length > 0 && (
                    <div className="small">
                      <b>{`Affix ${r.affix_score ?? ''}: `}</b>
                      {r.affixes.map((k) => {
                        const a = AFFIXES.find((x) => x[0] === k)
                        return a ? <img key={k} className="affix-mini" src={a[4]} alt={a[1]} title={`${a[1]} · ${a[2]}`} /> : <span key={k}>{k} </span>
                      })}
                    </div>
                  )}
                  {r.note && <div className="small muted">{r.note}</div>}
                </div>
              )
            })}
        </div>
      )}
      </>
      )}
    </div>
  )
}
