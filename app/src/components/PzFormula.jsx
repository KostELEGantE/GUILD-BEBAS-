import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp, useAction } from '../context.jsx'
import { supabase, q, qAll, rpc } from '../lib/supabase.js'
import MemberPicker from './MemberPicker.jsx'
import JobIcon from './JobIcon.jsx'
import { loadTesseract } from './ScreenshotFill.jsx'
import { RANK_MAX, arrangeParties, computeFormula, fmtDamage, isPriest, isTank, matchMember, parseRanking, shiftWeek, weekOf } from '../lib/pzFormula.js'
import { fmtNum } from '../lib/util.js'

export const REASON = {
  officer: ['👑 Officer', 'pz-officer'],
  locked: ['🔒 Dikunci', 'pz-locked'],
  priest_fix: ['✚ Priest fix', 'pz-priest'],
  priest_rot: ['🔄 Priest rotasi', 'pz-rot'],
  tank_fix: ['🛡 Tank fix', 'pz-tank'],
  damage: ['⚔ Rank damage', 'pz-dmg'],
}

/**
 * Baca screenshot ranking Mirror World: buang kolom rank & ikon di kiri, perbesar, baca per potongan.
 * Tiap potongan dibaca 2x (abu-abu & hitam-putih) lalu digabung per baris (posisi y), supaya baris yang
 * gagal di satu cara tetap terbaca di cara lain. score(teks) memilih bacaan terbaik untuk tiap baris.
 */
async function ocrRanking(file, onProgress, score = () => 1) {
  const Tesseract = await loadTesseract()
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error('File bukan gambar'))
      i.src = url
    })
    const x0 = Math.round(img.width * 0.3)
    const w = Math.round(img.width * 0.67)
    const step = 1600
    const overlap = 90
    const scale = Math.max(1, Math.min(4, Math.ceil(700 / w)))
    // eng + Jepang + Mandarin: nama seperti 永盛JD, ミナミコトナ, しらほし ikut terbaca (data bahasa diunduh sekali, lalu tersimpan di browser)
    const worker = await Tesseract.createWorker(['eng', 'jpn', 'chi_sim'])
    await worker.setParameters({ tessedit_pageseg_mode: '6' })
    const lines = [] // { y, h, text }
    const parts = Math.max(1, Math.ceil((img.height - overlap) / (step - overlap)))
    for (let k = 0, y = 0; y < img.height; k++, y += step - overlap) {
      const h = Math.min(step, img.height - y)
      const c = document.createElement('canvas')
      c.width = w * scale
      c.height = h * scale
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, x0, y, w, h, 0, 0, c.width, c.height)
      const d = ctx.getImageData(0, 0, c.width, c.height)
      let sum = 0
      for (let i = 0; i < d.data.length; i += 4) {
        const g = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2]
        d.data[i] = d.data[i + 1] = d.data[i + 2] = g
        sum += g
      }
      ctx.putImageData(d, 0, 0)
      const passes = [c]
      // versi hitam-putih (ambang dari rata-rata terang gambar, berlaku untuk tema terang & gelap)
      const mean = sum / (d.data.length / 4)
      const dark = mean < 128
      const t = dark ? mean + 45 : mean - 45
      const c2 = document.createElement('canvas')
      c2.width = c.width
      c2.height = c.height
      const d2 = new ImageData(new Uint8ClampedArray(d.data), d.width, d.height)
      for (let i = 0; i < d2.data.length; i += 4) {
        const on = dark ? d2.data[i] > t : d2.data[i] < t
        d2.data[i] = d2.data[i + 1] = d2.data[i + 2] = on ? 0 : 255
      }
      c2.getContext('2d').putImageData(d2, 0, 0)
      passes.push(c2)
      for (const cv of passes) {
        const r = await worker.recognize(cv)
        for (const ln of r.data.lines || []) {
          const text = (ln.text || '').trim()
          if (!text) continue
          lines.push({ y: y + (ln.bbox.y0 + ln.bbox.y1) / 2 / scale, h: (ln.bbox.y1 - ln.bbox.y0) / scale, text })
        }
      }
      onProgress?.(Math.round(((k + 1) / parts) * 100))
      if (y + h >= img.height) break
    }
    await worker.terminate()
    // gabungkan bacaan yang posisinya sama (satu baris di gambar), ambil yang skornya paling tinggi
    lines.sort((a, b) => a.y - b.y)
    const hs = lines.map((l) => l.h).sort((a, b) => a - b)
    const tol = Math.max(4, (hs[Math.floor(hs.length / 2)] || 10) * 0.7)
    const groups = []
    for (const l of lines) {
      const g = groups[groups.length - 1]
      if (g && l.y - g.y <= tol) g.items.push(l)
      else groups.push({ y: l.y, items: [l] })
    }
    return groups
      .map((g) => g.items.map((l) => ({ text: l.text, s: score(l.text) })).sort((a, b) => b.s - a.s)[0])
      .filter((x) => x.s >= 1.5) // buang potongan teks nyasar (mis. "5 3") yang bukan baris ranking
      .map((x) => x.text)
      .join('\n')
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}

/** Riwayat rotasi: semua High Priest × minggu, kapan terakhir ikut, dan berapa kali */
function PriestHistory({ members, history, rules, week, rotation }) {
  const [open, setOpen] = useState(false)
  const weeks = useMemo(() => {
    const ws = [...new Set(history.map((h) => h.week))].filter((w) => w <= week).sort()
    return ws.slice(-8) // 8 minggu terakhir
  }, [history, week])
  const cell = useMemo(() => {
    const c = new Map()
    for (const h of history) c.set(`${h.member_id}|${h.week}`, h.done)
    return c
  }, [history])
  const fixed = new Set(rules.fixed_priests || [])
  const officers = new Set(rules.officers || [])
  // kalau minggu ini sudah disusun, giliran terlihat di kolom minggu ini; kalau belum, tandai calon gilirannya
  const nextUp = new Set(history.some((h) => h.week === week) ? [] : rotation)
  const list = useMemo(() => {
    const ps = members.filter((m) => m.active && isPriest(m))
    return ps
      .map((m) => {
        const mine = history.filter((h) => h.member_id === m.id && h.week <= week)
        const done = mine.filter((h) => h.done !== false)
        const last = done.map((h) => h.week).sort().pop() || null
        return { m, times: done.length, skipped: mine.filter((h) => h.done === false).length, last }
      })
      .sort((a, b) => (a.last || '').localeCompare(b.last || '') || a.m.name.localeCompare(b.m.name))
  }, [members, history, week])
  const fmtW = (w) => new Date(w + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  return (
    <div className="pz-hist">
      <button className="link-btn" onClick={() => setOpen(!open)}>
        {open ? '▲ Tutup riwayat rotasi priest' : `▼ Riwayat rotasi priest (${list.length} High Priest)`}
      </button>
      {open && (
        <div className="table-wrap">
          <table className="tbl pz-hist-tbl">
            <thead>
              <tr>
                <th>Priest</th>
                {weeks.map((w) => (
                  <th key={w} className={w === week ? 'is-now' : ''}>{`Mgg ${fmtW(w)}`}</th>
                ))}
                <th>Ikut</th>
                <th>Terakhir ikut</th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ m, times, skipped, last }) => (
                <tr key={m.id}>
                  <td className="notranslate">
                    {m.name}
                    {fixed.has(m.id) && <span className="pz-mini pz-priest">fix</span>}
                    {officers.has(m.id) && <span className="pz-mini pz-officer">officer</span>}
                    {nextUp.has(m.id) && !fixed.has(m.id) && <span className="pz-mini pz-rot">calon giliran minggu ini</span>}
                  </td>
                  {weeks.map((w) => {
                    const k = `${m.id}|${w}`
                    if (!cell.has(k)) return <td key={w} className="muted">·</td>
                    const d = cell.get(k)
                    return (
                      <td key={w} className={d === true ? 'pz-ok' : d === false ? 'pz-no' : 'pz-wait'} title={d === true ? 'Done' : d === false ? 'Tidak ikut' : 'Belum dicek'}>
                        {d === true ? '✓' : d === false ? '✗' : '?'}
                      </td>
                    )
                  })}
                  <td>{skipped ? `${times}× (${skipped} tidak ikut)` : `${times}×`}</td>
                  <td>{last ? fmtW(last) : <span className="muted">belum pernah</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">✓ done · ✗ tidak ikut · ? belum dicek · kosong = bukan gilirannya. Urut dari yang paling lama tidak ikut.</p>
        </div>
      )}
    </div>
  )
}

/** Panel formula Polarity Zone: aturan, ranking Mirror World, hasil, dan susun otomatis */
export default function PzFormula({ ev, secs, onApplied, onResult, partyOptions = [], boardParty = new Map() }) {
  const { members, toast } = useApp()
  const [run, busy] = useAction()
  const [week, setWeek] = useState(weekOf())
  const [rules, setRules] = useState(null)
  const [saved, setSaved] = useState([]) // ranking tersimpan minggu ini
  const [history, setHistory] = useState([])
  const [draft, setDraft] = useState(null) // ranking hasil baca yang belum disimpan
  const [ocr, setOcr] = useState(null) // progres %
  const [pasteText, setPasteText] = useState('')
  const [pick, setPick] = useState(null) // 'officers' | 'fixed_priests' | 'fixed_tanks'
  const [open, setOpen] = useState(() => localStorage.getItem('pz-formula-open') !== '0')
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  const active = useMemo(() => members.filter((m) => m.active), [members])
  const slots = ev.party_count * ev.party_size

  const load = useCallback(async () => {
    // ranking Mirror World hanya untuk minggu berjalan: minggu lalu dihapus otomatis
    await rpc('purge_old_mw_ranking').catch(() => {})
    const [r, rk, h] = await Promise.all([
      q(supabase.from('pz_rules').select('*').eq('id', 1)).catch(() => []),
      qAll(() => supabase.from('mw_ranking').select('*').eq('week', week).order('rank')).catch(() => []),
      qAll(() => supabase.from('pz_rotation').select('*').order('week').order('member_id')).catch(() => []),
    ])
    setRules(r[0] || { officers: [], officer_positions: [], fixed_priests: [], fixed_tanks: [], rotation_size: 8 })
    setSaved(rk)
    setHistory(h)
  }, [week])
  // perubahan dari moderator lain (realtime) -> muat ulang panel
  useEffect(() => {
    const re = () => load().catch?.(() => {})
    window.addEventListener('pz-live', re)
    return () => window.removeEventListener('pz-live', re)
  }, [load])
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    setDraft(null)
  }, [week])

  const byPosition = useMemo(() => {
    const g = new Map()
    for (const m of active) if (m.position && m.position.toLowerCase() !== 'member') g.set(m.position, [...(g.get(m.position) || []), m])
    return g
  }, [active])
  const positions = useMemo(() => [...byPosition.entries()].map(([p, ms]) => [p, ms.length]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [byPosition])
  const officerIds = rules?.officers || []
  const rankMax = rules?.rank_max || RANK_MAX
  const saveRankMax = (v) => {
    const n = Math.round(Number(v))
    if (!n || n < 1 || n > 200 || n === rankMax) return
    run(async () => {
      await rpc('set_pz_rank_max', { p_max: n })
      setRules((r) => ({ ...r, rank_max: n }))
      window.dispatchEvent(new Event('pz-rules-saved'))
    }, `Rank DPS dipakai maksimal ${n} pemain (tanpa officer)`)
  }
  // calon officer: member dengan Position yang dicentang (kosong = semua Position selain Member)
  const officerCands = useMemo(() => {
    const on = new Set((rules?.officer_positions || []).map((x) => x.toLowerCase()))
    return active
      .filter((m) => m.position && (on.size ? on.has(m.position.toLowerCase()) : m.position.toLowerCase() !== 'member'))
      .sort((a, b) => a.position.localeCompare(b.position) || a.name.localeCompare(b.name))
  }, [active, rules])
  const officerExtra = officerIds.filter((id) => !officerCands.some((m) => m.id === id))
  const toggleOfficer = (id) => {
    if (officerIds.includes(id)) return saveRules({ ...rules, officers: officerIds.filter((x) => x !== id) })
    if (officerIds.length >= 7) return toast('Officer sudah 7/7. Batalkan satu dulu.', 'error')
    saveRules({ ...rules, officers: [...officerIds, id] })
  }
  const lock = rules?.officer_lock || {}
  const saveLock = (next, msg = 'Kunci party officer disimpan') =>
    run(async () => {
      await rpc('set_pz_officer_lock', { p_lock: next })
      setRules((r) => ({ ...r, officer_lock: next }))
      window.dispatchEvent(new Event('pz-rules-saved'))
    }, msg)
  const setLock = (id, partyNo) => {
    const next = { ...lock }
    if (partyNo) next[String(id)] = Number(partyNo)
    else delete next[String(id)]
    saveLock(next)
  }
  const extraLocked = Object.keys(lock).map(Number).filter((id) => !officerIds.includes(id))
  const lockFromBoard = () => {
    const next = { ...lock }
    for (const id of officerIds) if (boardParty.get(id)) next[String(id)] = boardParty.get(id)
    saveLock(next, `${Object.keys(next).length} officer dikunci sesuai papan sekarang`)
  }
  const fmtW = (w) => new Date(w + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  const savePositions = (list) =>
    run(async () => {
      await rpc('set_pz_officer_positions', { p_positions: list })
      setRules((r) => ({ ...r, officer_positions: list }))
    }, 'Position officer disimpan')

  const saveRules = (next) =>
    run(async () => {
      await rpc('set_pz_rules', { p_officers: next.officers, p_priests: next.fixed_priests, p_tanks: next.fixed_tanks, p_rotation: next.rotation_size })
      setRules(next)
      window.dispatchEvent(new Event('pz-rules-saved'))
    }, 'Aturan Polarity disimpan')

  const toDraft = (rows) => {
    const seen = new Set()
    const out = []
    for (const r of rows) {
      const m = matchMember(r.name, active)
      const id = m?.member.id ?? null
      if (id && seen.has(id)) continue // baris dobel (potongan screenshot yang tumpang tindih)
      if (id) seen.add(id)
      out.push({ ...r, rank: out.length + 1, member_id: id, sure: !!m?.sure, key: `${Date.now()}-${out.length}-${Math.random().toString(36).slice(2, 7)}` })
    }
    return out
  }
  // skor bacaan OCR satu baris: nama cocok pasti > mirip > hanya terbaca angka
  const ocrScore = (line) => {
    const r = parseRanking(line)[0]
    if (!r) return 0
    const m = r.name === '?' ? null : matchMember(r.name, active)
    return (m ? (m.sure ? 3 : 2) : 1) + (/[KMBT]$/i.test(fmtDamage(r.damage)) ? 0.5 : 0)
  }
  // baca satu atau beberapa screenshot ranking (urutan file = urutan scroll), digabung lalu dibaca sekali
  const readShots = async (files) => {
    const imgs = [...(files || [])].filter((f) => f && f.type?.startsWith('image/'))
    if (!imgs.length) return toast('Pilih file gambar (PNG / JPG)', 'error')
    try {
      setOcr(0)
      let text = ''
      for (let i = 0; i < imgs.length; i++) {
        text += (await ocrRanking(imgs[i], (pc) => setOcr(Math.round((i * 100 + pc) / imgs.length)), ocrScore)) + '\n'
      }
      const rows = parseRanking(text)
      if (!rows.length) throw new Error('Tidak ada nama + damage yang terbaca dari gambar ini')
      setDraft(toDraft(rows))
      toast(`${rows.length} baris terbaca dari ${imgs.length} gambar, cek dulu sebelum disimpan`)
    } catch (e) {
      toast(e.message || String(e), 'error')
    } finally {
      setOcr(null)
    }
  }
  const readShot = (file) => readShots([file])
  const [dropOver, setDropOver] = useState(false)
  const readText = () => {
    const rows = parseRanking(pasteText)
    if (!rows.length) return toast('Format tidak dikenali. Contoh per baris: "YonnieZ 12.0B"', 'error')
    setDraft(toDraft(rows))
    setPasteText('')
  }
  const saveDraft = () =>
    run(async () => {
      // simpan sampai N pemain non-officer saja (officer tetap disimpan supaya nomor rank sesuai game)
      const offSet = new Set(officerIds)
      let nonOff = 0
      const kept = []
      for (const r of draft) {
        if (nonOff >= rankMax) break
        kept.push(r)
        if (!offSet.has(r.member_id)) nonOff++
      }
      const rows = kept.map((r, i) => ({ rank: i + 1, name: r.name, member_id: r.member_id, damage: r.damage }))
      await rpc('save_mw_ranking', { p_week: week, p_rows: rows })
      setDraft(null)
      await load()
      window.dispatchEvent(new Event('pz-ranking-saved'))
    }, 'Ranking Mirror World disimpan')

  const ranking = draft || saved
  const rotThis = useMemo(() => history.filter((h) => h.week === week), [history, week])
  const rotIds = useMemo(() => rotThis.map((h) => h.member_id), [rotThis])
  const result = useMemo(
    () => (rules ? computeFormula({ members, rules, ranking, history, week, slots, chosenRotation: rotIds }) : null),
    [members, rules, ranking, history, week, slots, rotIds],
  )
  // kirim rekomendasi minggu ini ke papan (untuk daftar "Isi slot")
  useEffect(() => {
    onResult?.((result?.picks || []).map((p) => ({ id: p.member.id, reason: p.reason, rank: p.rank })))
  }, [result, onResult])
  const recTop = useMemo(() => (result ? result.recommended.slice(0, rules.rotation_size ?? 8).map((x) => x.member.id) : []), [result, rules])
  // daftar pilihan: urut rekomendasi + yang sudah dipilih tapi tidak ada di daftar (mis. sudah keluar / jadi priest fix)
  const rotRows = useMemo(() => {
    if (!result) return []
    const top = new Set(recTop)
    const rows = result.recommended.map((x) => ({ ...x, id: x.member.id, rec: top.has(x.member.id) }))
    const seen = new Set(rows.map((r) => r.id))
    for (const id of rotIds) if (!seen.has(id)) rows.unshift({ member: byId.get(id), id, last: null, turns: 0, missed: false, rec: false })
    const sel = new Set(rotIds)
    return [...rows.filter((r) => sel.has(r.id)), ...rows.filter((r) => !sel.has(r.id))]
  }, [result, recTop, rotIds, byId])
  const saveRotation = (ids) =>
    run(async () => {
      await rpc('set_pz_rotation', { p_week: week, p_ids: ids })
      await load()
    }, ids.length ? `Priest rotasi minggu ini: ${ids.length} dipilih` : 'Pilihan priest rotasi dikosongkan')
  const toggleRotation = (id) => {
    if (rotIds.includes(id)) return saveRotation(rotIds.filter((x) => x !== id))
    if (rotIds.length >= (rules.rotation_size ?? 8)) return toast(`Sudah ${rotIds.length}/${rules.rotation_size}. Batalkan satu dulu, atau naikkan jumlah rotasi.`, 'error')
    saveRotation([...rotIds, id])
  }
  const counts = useMemo(() => {
    const c = {}
    for (const p of result?.picks || []) c[p.reason] = (c[p.reason] || 0) + 1
    return c
  }, [result])
  const usedRot = useMemo(() => new Set(rotIds), [rotIds])
  const prevWeek = shiftWeek(week, -1)
  const rotPrevUnchecked = useMemo(() => history.filter((h) => h.week === prevWeek && h.done == null), [history, prevWeek])
  const setDone = (h, done) =>
    run(async () => {
      await rpc('set_pz_rotation_done', { p_week: h.week, p_member_id: h.member_id, p_done: done })
      setHistory((xs) => xs.map((x) => (x.week === h.week && x.member_id === h.member_id ? { ...x, done } : x)))
    })

  const apply = () => {
    if (draft) return toast('Simpan dulu ranking Mirror World yang baru dibaca', 'error')
    const { rows } = arrangeParties(result.picks, { partyCount: ev.party_count, partySize: ev.party_size, sectionStarts: secs.map((s) => s.from), locks: Object.fromEntries(Object.entries(lock).filter(([id]) => byId.get(Number(id))?.active)) })
    if (!confirm(`Susun ulang papan ${ev.title}?\n\n${rows.length} pemain akan ditaruh ke party sesuai formula. Susunan party yang sekarang diganti (yang daftar tanpa party tetap di "Belum dapat party").\nPriest rotasi minggu ${week} ikut dicatat${result.manual ? '' : ' (memakai rekomendasi karena belum dipilih)'}.`)) return
    run(async () => {
      await rpc('apply_pz_board', { p_event_id: ev.id, p_week: week, p_rows: rows, p_rotation: result.rotation })
      await Promise.all([load(), onApplied?.()])
    }, `${rows.length} pemain disusun ke party`)
  }

  if (!rules) return null
  const ruleRow = (key, label, want, filter) => {
    const ids = rules[key] || []
    return (
      <div className="pz-rule">
        <div className="pz-rule-head">
          <b>{label}</b>
          <span className={`pill ${ids.length === want ? 'pill-ok' : 'pill-warn'}`} title={ids.length === want ? 'Sudah lengkap' : `Belum lengkap: baru ${ids.length} dari ${want}. Klik "+ Pilih" untuk menambah.`}>{`${ids.length}/${want}`}</span>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setPick({ key, filter })}>
            + Pilih
          </button>
        </div>
        <div className="pz-chips">
          {ids.map((id) => {
            const m = byId.get(id)
            return (
              <span key={id} className={`pz-chip ${m?.active ? '' : 'is-off'}`} title={m?.active ? m.class : 'Bukan member aktif'}>
                {m && <JobIcon m={m} size={16} />}
                <span className="notranslate">{m?.name ?? `#${id}`}</span>
                <button
                  className="pz-x"
                  disabled={busy}
                  onClick={() => saveRules({ ...rules, [key]: ids.filter((x) => x !== id) })}
                  aria-label="Hapus"
                >
                  ×
                </button>
              </span>
            )
          })}
          {!ids.length && <span className="muted small">Belum dipilih</span>}
        </div>
      </div>
    )
  }

  return (
    <section className="card pz-formula mod-only">
      <button
        className="pz-toggle"
        onClick={() => {
          setOpen(!open)
          localStorage.setItem('pz-formula-open', open ? '0' : '1')
        }}
      >
        <h2>
          🧮 Formula party Polarity <span className="mod-pill">🛡 Khusus moderator</span>
        </h2>
        <span className="muted small">{open ? 'Tutup ▲' : 'Buka ▼'}</span>
      </button>
      {open && (
        <>
          <p className="muted small">
            {`${officerIds.length} officer + ${rules.fixed_priests.length} priest fix + ${rules.rotation_size} priest rotasi + ${rules.fixed_tanks.length} tank fix, sisanya dari rank damage Mirror World. Total ${slots} slot.`}
          </p>
          <div className="pz-week">
            <button className="btn btn-ghost btn-sm" onClick={() => setWeek(shiftWeek(week, -1))}>
              ◀
            </button>
            <b>{`Minggu ${new Date(week + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`}</b>
            <button className="btn btn-ghost btn-sm" onClick={() => setWeek(shiftWeek(week, 1))}>
              ▶
            </button>
            {week !== weekOf() && (
              <button className="btn btn-ghost btn-sm" onClick={() => setWeek(weekOf())}>
                Minggu ini
              </button>
            )}
          </div>

          <h3>1 · Slot tetap</h3>
          <div className="pz-rules">
            <div className="pz-rule pz-rule-wide">
              <div className="pz-rule-head">
                <b>👑 Officer</b>
                <span className={`pill ${officerIds.length === 7 ? 'pill-ok' : 'pill-warn'}`} title={officerIds.length === 7 ? 'Officer lengkap' : `Officer baru ${officerIds.length} dari 7. Klik nama di bawah untuk memilih.`}>{`${officerIds.length}/7`}</span>
              </div>
              <div className="pz-chips">
                <span className="muted small">Position officer:</span>
                {positions.map(([p, n]) => {
                  const on = (rules.officer_positions || []).some((x) => x.toLowerCase() === p.toLowerCase())
                  return (
                    <button
                      key={p}
                      className={`pz-pos ${on ? 'is-on' : ''}`}
                      disabled={busy}
                      title={byPosition.get(p).map((m) => m.name).join(', ')}
                      onClick={() => savePositions(on ? rules.officer_positions.filter((x) => x.toLowerCase() !== p.toLowerCase()) : [...(rules.officer_positions || []), p])}
                    >
                      {on ? '☑' : '☐'} <span className="notranslate">{p}</span> <span className="pz-rank">{n}</span>
                    </button>
                  )
                })}
              </div>
              <div className="pz-chips pz-cands">
                {officerCands.map((m) => {
                  const on = officerIds.includes(m.id)
                  return (
                    <button key={m.id} className={`pz-pick ${on ? 'is-on' : ''}`} disabled={busy} onClick={() => toggleOfficer(m.id)}>
                      <span className="pz-box">{on ? '☑' : '☐'}</span>
                      <JobIcon m={m} size={16} />
                      <span className="notranslate">{m.name}</span>
                      <span className="pz-rank notranslate">{m.position}</span>
                    </button>
                  )
                })}
                {officerExtra.map((id) => {
                  const m = byId.get(id)
                  return (
                    <button key={id} className={`pz-pick is-on ${m?.active ? '' : 'is-off'}`} disabled={busy} onClick={() => toggleOfficer(id)} title={m?.active ? 'Position-nya bukan officer' : 'Bukan member aktif'}>
                      <span className="pz-box">☑</span>
                      {m && <JobIcon m={m} size={16} />}
                      <span className="notranslate">{m?.name ?? `#${id}`}</span>
                      <span className="pz-rank">{m?.active ? m.position || 'Member' : 'keluar'}</span>
                    </button>
                  )
                })}
                {!officerCands.length && <span className="muted small">Tidak ada member dengan Position officer.</span>}
              </div>
              {(officerIds.length > 0 || extraLocked.length > 0) && (
                <div className="pz-locks">
                  <div className="row gap-sm pz-locks-head">
                    <b className="small">🔒 Kunci party</b>
                    <span className="muted small">{`${officerIds.filter((id) => lock[String(id)]).length}/${officerIds.length} officer dikunci${extraLocked.length ? ` · ${extraLocked.length} pemain tambahan` : ''}`}</span>
                    <div className="grow" />
                    <button className="btn btn-ghost btn-sm" disabled={busy || !officerIds.some((id) => boardParty.get(id))} onClick={lockFromBoard}>
                      Kunci sesuai papan sekarang
                    </button>
                  </div>
                  {officerIds.map((id) => {
                    const m = byId.get(id)
                    const v = lock[String(id)] || ''
                    return (
                      <div key={id} className={`pz-lock-row ${v ? 'is-locked' : ''}`}>
                        <span className="pz-lock-ic">{v ? '🔒' : '🔓'}</span>
                        {m && <JobIcon m={m} size={16} />}
                        <span className="notranslate grow">{m?.name ?? `#${id}`}</span>
                        <select className="select-sm" value={v} disabled={busy} onChange={(e) => setLock(id, e.target.value)}>
                          <option value="">Otomatis (tidak dikunci)</option>
                          {partyOptions.map((o) => (
                            <option key={o.no} value={o.no}>{`${o.name}`}</option>
                          ))}
                        </select>
                      </div>
                    )
                  })}
                  {extraLocked.map((id) => {
                    const m = byId.get(id)
                    const v = lock[String(id)] || ''
                    return (
                      <div key={id} className="pz-lock-row is-locked is-extra" title="Bukan officer, dikunci manual oleh moderator: pasti ikut & ditaruh di party ini">
                        <span className="pz-lock-ic">🔒</span>
                        {m && <JobIcon m={m} size={16} />}
                        <span className="notranslate grow">
                          {m?.name ?? `#${id}`} <span className="pz-mini pz-locked">tambahan</span>
                        </span>
                        <select className="select-sm" value={v} disabled={busy} onChange={(e) => setLock(id, e.target.value)}>
                          <option value="">Hapus kunci</option>
                          {partyOptions.map((o) => (
                            <option key={o.no} value={o.no}>{`${o.name}`}</option>
                          ))}
                        </select>
                        <button className="chip-x" title="Hapus dari daftar kunci" disabled={busy} onClick={() => setLock(id, '')}>
                          ×
                        </button>
                      </div>
                    )
                  })}
                  <div className="row gap-sm">
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setPick({ key: 'lock_extra' })} title="Kunci pemain yang bukan officer ke party tertentu">
                      + Kunci pemain lain (bukan officer)
                    </button>
                  </div>
                  <div className="muted small">Pemain yang dikunci selalu ditaruh di party itu (slot paling atas) saat "Susun otomatis", tidak ikut berpindah. Pemain tambahan (bukan officer) pasti ikut dan memakai 1 slot.</div>
                </div>
              )}
              <div className="muted small">
                Klik nama untuk memilih / membatalkan officer (maksimal 7). Daftar diambil dari Position di roster: centang Position di atas untuk menyaring, kosong = semua Position selain Member.
              </div>
            </div>
            {ruleRow('fixed_priests', '✚ Priest fix', 2, isPriest)}
            {ruleRow('fixed_tanks', '🛡 Tank fix', 2, isTank)}
            <div className="pz-rule">
              <div className="pz-rule-head">
                <b>🔄 Priest rotasi per minggu</b>
                <input
                  type="number"
                  min={0}
                  max={50}
                  className="pz-num"
                  defaultValue={rules.rotation_size}
                  onBlur={(e) => {
                    const v = Number(e.target.value)
                    if (v !== rules.rotation_size) saveRules({ ...rules, rotation_size: v })
                  }}
                />
                <span className="muted small">orang</span>
              </div>
              <div className="muted small">
                Dipilih moderator di bagian "Priest rotasi" di bawah, dari daftar rekomendasi (yang paling lama belum dapat giliran di atas).
              </div>
            </div>
          </div>

          <h3>2 · Ranking damage Mirror World</h3>
          <div className="row gap-sm pz-rankmax" title="Berapa banyak pemain dari ranking yang dipakai formula & ditampilkan di daftar Rank DPS. Officer tidak dihitung. Yang tidak kebagian slot jadi cadangan.">
            <span className="small">Pakai</span>
            <input
              key={rankMax}
              type="number"
              min="1"
              max="200"
              className="pz-num"
              defaultValue={rankMax}
              disabled={busy}
              onBlur={(e) => saveRankMax(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <span className="small">pemain teratas dari ranking (officer tidak dihitung)</span>
          </div>
          {!draft && (
            <div
              className={`pz-input ${dropOver ? 'is-drop' : ''}`}
              onDragOver={(e) => {
                if ([...(e.dataTransfer?.types || [])].includes('Files')) {
                  e.preventDefault()
                  setDropOver(true)
                }
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDropOver(false)}
              onDrop={(e) => {
                if (!e.dataTransfer?.files?.length) return
                e.preventDefault()
                setDropOver(false)
                if (ocr == null) readShots(e.dataTransfer.files)
              }}
            >
              <div className="pz-drop">
                {ocr != null
                  ? `⏳ Membaca gambar… ${ocr}%`
                  : dropOver
                    ? '⬇ Lepaskan gambar di sini'
                    : '🖼 Seret file gambar ranking ke sini — bisa beberapa sekaligus (urut dari rank teratas)'}
              </div>
              <span className="muted small">
                {saved.length ? `Tersimpan: ${saved.length} pemain untuk minggu ini.` : 'Belum ada ranking untuk minggu ini.'} Ganti dengan:
              </span>
              <label className="btn btn-sm">
                {ocr != null ? `Membaca gambar… ${ocr}%` : '📷 Pilih screenshot'}
                <input type="file" accept="image/*" multiple hidden disabled={ocr != null} onChange={(e) => { readShots(e.target.files); e.target.value = '' }} />
              </label>
              <textarea
                rows={2}
                placeholder="…atau tempel teks / screenshot (Ctrl+V) di sini. Contoh per baris: YonnieZ 12.0B"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                onPaste={(e) => {
                  const fs = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/'))
                  if (fs.length) {
                    e.preventDefault()
                    readShots(fs)
                  }
                }}
              />
              {pasteText.trim() && (
                <button className="btn btn-sm" onClick={readText}>
                  Baca teks
                </button>
              )}
            </div>
          )}
          {draft && (
            <div className="pz-draft">
              <div className="banner small">
                {`Hasil baca: ${draft.length} pemain. Cek nama yang ditandai ⚠ (tidak cocok / tebakan), betulkan, lalu Simpan. Urutan baris = rank.`}
              </div>
              <datalist id="pz-members">
                {active.map((m) => (
                  <option key={m.id} value={m.name} />
                ))}
              </datalist>
              <div className="table-wrap pz-draft-table">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Terbaca</th>
                      <th>Member Syndicate</th>
                      <th>Damage</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {draft.map((r, i) => {
                      const m = r.member_id ? byId.get(r.member_id) : null
                      return (
                        <tr key={r.key ?? i} className={!m ? 'pz-bad' : r.sure ? '' : 'pz-guess'}>
                          <td>{i + 1}</td>
                          <td className="notranslate">{r.name}</td>
                          <td>
                            <input
                              list="pz-members"
                              className="pz-name"
                              defaultValue={m?.name ?? ''}
                              placeholder="⚠ tidak cocok"
                              title={m ? `Dicocokkan ke ${m.name}` : `"${r.name}" tidak ditemukan di roster (salah baca, nama sudah diganti, atau bukan member). Ketik / pilih karakter yang benar, atau hapus baris ini.`}
                              onChange={(e) => {
                                const hit = active.find((x) => x.name === e.target.value)
                                setDraft(draft.map((x, j) => (j === i ? { ...x, member_id: hit?.id ?? null, sure: !!hit } : x)))
                              }}
                            />
                            {m && !r.sure && (
                              <span className="pz-flag" title={`Cocok tapi tidak 100% pasti: terbaca "${r.name}", dicocokkan ke "${m.name}" (beda huruf, 0/O, atau nama lama). Biarkan kalau benar, ganti kalau salah.`}>
                                ⚠
                              </span>
                            )}
                          </td>
                          <td>{fmtDamage(r.damage)}</td>
                          <td>
                            <button className="btn btn-ghost btn-sm" title="Hapus baris" onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
                              ×
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="row gap-sm">
                <button className="btn btn-gold btn-sm" disabled={busy} onClick={saveDraft}>
                  {`Simpan ranking (${draft.filter((r) => r.member_id).length} cocok)`}
                </button>
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setDraft(null)}>
                  Batal
                </button>
              </div>
            </div>
          )}

          <h3>{`🔄 Priest rotasi · minggu ${fmtW(week)} · ${rotIds.length}/${rules.rotation_size}`}</h3>
          {rotPrevUnchecked.length > 0 && (
            <div className="banner small pz-remind">
              {`⏰ ${rotPrevUnchecked.length} priest rotasi minggu lalu belum dicek. `}
              <button className="link-btn" onClick={() => setWeek(prevWeek)}>
                Buka minggu lalu
              </button>
            </div>
          )}
          <div className="row gap-sm pz-rot-bar">
            <span className={`pill ${rotIds.length === rules.rotation_size ? 'pill-ok' : 'pill-warn'}`} title={rotIds.length ? `${rotIds.length} dari ${rules.rotation_size} priest rotasi dipilih` : 'Belum ada priest rotasi yang dipilih minggu ini: hasil memakai rekomendasi ⭐ sementara'}>
              {rotIds.length ? `Dipilih ${rotIds.length}/${rules.rotation_size}` : 'Belum dipilih'}
            </span>
            <button className="btn btn-ghost btn-sm" disabled={busy || !recTop.length} onClick={() => saveRotation(recTop)}>
              {`⭐ Pakai rekomendasi (${recTop.length})`}
            </button>
            {rotIds.length > 0 && (
              <button className="btn btn-ghost btn-sm" disabled={busy || rotThis.some((h) => h.done != null)} onClick={() => saveRotation([])}>
                Kosongkan
              </button>
            )}
          </div>
          <div className="pz-check">
            {rotRows.map(({ member: m, id, last, turns, missed, missedWeek, rec, rank }) => {
              const h = rotThis.find((x) => x.member_id === id)
              const on = !!h
              return (
                <div key={id} className={`pz-check-row ${on ? 'is-sel' : ''} ${h?.done === true ? 'is-done' : h?.done === false ? 'is-skip' : ''}`}>
                  <button className="pz-box-btn" disabled={busy || h?.done != null} title={h?.done != null ? 'Sudah dicek, batalkan cek dulu' : on ? 'Batalkan' : 'Pilih'} onClick={() => toggleRotation(id)}>
                    {on ? '☑' : '☐'}
                  </button>
                  {m && <JobIcon m={m} size={16} />}
                  <span className="notranslate pz-check-name">
                    {m?.name ?? `#${id}`}
                    {rec && !on && <span className="pz-mini pz-rot">⭐ rekomendasi</span>}
                  </span>
                  {m && <span className="small pz-cp">{`${m.class || ''} · CP ${fmtNum(m.gear_score)}`}</span>}
                  {rank != null && <span className="pz-dmg-rank">{`#${rank} DMG`}</span>}
                  <span className={`small ${missed ? 'pz-warn-txt' : 'muted'}`}>
                    {missed
                      ? `tidak ikut mgg ${fmtW(missedWeek)} → didahulukan`
                      : last
                        ? `terakhir ${fmtW(last)} · ${turns}×`
                        : 'belum pernah'}
                  </span>
                  {on && (
                    <>
                      <button className={`btn btn-sm ${h.done === true ? 'btn-gold' : 'btn-ghost'}`} disabled={busy} onClick={() => setDone(h, h.done === true ? null : true)}>
                        ✓ Done
                      </button>
                      <button className={`btn btn-sm ${h.done === false ? 'btn-danger is-on' : 'btn-ghost'}`} disabled={busy} onClick={() => setDone(h, h.done === false ? null : false)}>
                        ✗ Tidak ikut
                      </button>
                    </>
                  )}
                </div>
              )
            })}
            {!rotRows.length && <p className="muted small">Tidak ada High Priest di luar officer & priest fix.</p>}
          </div>
          <p className="muted small">
            {rotIds.length
              ? `${rotThis.filter((h) => h.done === true).length} done · ${rotThis.filter((h) => h.done === false).length} tidak ikut · ${rotThis.filter((h) => h.done == null).length} belum dicek. Yang "tidak ikut" didahulukan lagi minggu depan.`
              : `Belum dipilih: hasil di bawah sementara memakai ${recTop.length} rekomendasi teratas (⭐). Klik ☐ untuk memilih sendiri, atau "Pakai rekomendasi".`}
          </p>

          <PriestHistory members={members} history={history} rules={rules} week={week} rotation={result.rotation} />

          <h3>{`3 · Hasil minggu ini · ${result.picks.length}/${slots}`}</h3>
          <div className="pz-sum">
            {Object.entries(REASON).map(([k, [label, cls]]) => (
              <span key={k} className={`pz-tag ${cls}`}>{`${label}: ${counts[k] || 0}`}</span>
            ))}
            {usedRot.size > 0 && <span className="muted small">{`· rotasi minggu ini sudah tercatat (${usedRot.size} priest)`}</span>}
          </div>
          <div className="pz-result">
            {result.picks.map((p) => (
              <span key={p.member.id} className={`pz-chip ${REASON[p.reason][1]}`} title={REASON[p.reason][0]}>
                <JobIcon m={p.member} size={16} />
                <span className="notranslate">{p.member.name}</span>
                {p.rank != null && <span className="pz-rank">{`#${p.rank}`}</span>}
              </span>
            ))}
          </div>
          {(() => {
            const offSet = new Set(officerIds)
            const n = Math.min(rankMax, (saved.length ? saved : ranking).filter((r) => r.member_id && !offSet.has(r.member_id)).length)
            return n < rankMax || result.picks.length < slots ? (
              <div className="banner small pz-remind" title={`Formula memakai maksimal ${rankMax} pemain dari ranking Mirror World, officer tidak dihitung. Yang tidak kebagian slot jadi cadangan.`}>
                {`⚠ Ranking baru ${n}/${rankMax} pemain (tanpa officer)${result.picks.length < slots ? `, kurang ${slots - result.picks.length} slot` : ''}. Upload ranking sampai ${rankMax} pemain non-officer supaya slot penuh + cadangan.`}
              </div>
            ) : null
          })()}
          <h3>{`🪑 Cadangan (queue) · ${Math.min(8, result.out.length)} · dari ${rankMax} besar`}</h3>
          {result.out.length === 0 ? (
            <p className="muted small">Belum ada cadangan: semua nama di ranking sudah dapat slot. Upload ranking sampai 8 nama setelah yang terakhir terpilih.</p>
          ) : (
            <div className="pz-result">
              {result.out.slice(0, 8).map((x, i) => (
                <span key={x.member.id} className="pz-chip pz-queue">
                  <span className="pz-qno">{`C${i + 1}`}</span>
                  <JobIcon m={x.member} size={16} />
                  <span className="notranslate">{x.member.name}</span>
                  <span className="pz-rank">{`#${x.rank}`}</span>
                </span>
              ))}
            </div>
          )}
          {result.out.length < 8 && result.out.length > 0 && (
            <p className="muted small">{`Cadangan baru ${result.out.length}/8. Upload ranking ${8 - result.out.length} nama lebih panjang untuk cadangan penuh.`}</p>
          )}
          {result.out.length > 8 && (
            <details className="pz-out">
              <summary className="muted small">{`+${result.out.length - 8} pemain lain di ranking`}</summary>
              <div className="pz-result">
                {result.out.slice(8).map((x) => (
                  <span key={x.member.id} className="pz-chip is-off">
                    <span className="notranslate">{x.member.name}</span>
                    <span className="pz-rank">{`#${x.rank}`}</span>
                  </span>
                ))}
              </div>
            </details>
          )}
          {!ranking.length && <p className="muted small">Isi ranking Mirror World dulu supaya slot rank damage terisi.</p>}
          <div className="row gap-sm">
            <button className="btn btn-gold" disabled={busy || !result.picks.length || !!draft} onClick={apply}>
              ⚡ Susun otomatis ke party
            </button>
            <span className="muted small">1 priest per party, tank fix di party pertama tiap bagian, sisanya berselang-seling sesuai rank damage.</span>
          </div>
        </>
      )}
      {pick && (
        <MemberPicker
          title={{ officers: 'Pilih officer', fixed_priests: 'Pilih priest fix (High Priest)', fixed_tanks: 'Pilih tank fix (Knight / Paladin)', lock_extra: 'Kunci pemain (bukan officer)' }[pick.key]}
          onlyIf={pick.filter}
          excludeIds={new Set([...(rules.officers || []), ...(rules.fixed_priests || []), ...(rules.fixed_tanks || []), ...Object.keys(lock).map(Number)])}
          onClose={() => setPick(null)}
          onPick={(id) => {
            const key = pick.key
            setPick(null)
            if (key === 'lock_extra') {
              // kunci ke party di papan sekarang kalau sudah ada, kalau tidak ke party pertama (bisa diganti)
              saveLock({ ...lock, [String(id)]: boardParty.get(id) || partyOptions[0]?.no || 1 }, 'Pemain dikunci, pilih party-nya')
              return
            }
            saveRules({ ...rules, [key]: [...(rules[key] || []), id] })
          }}
        />
      )}
    </section>
  )
}
