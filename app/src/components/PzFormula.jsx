import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp, useAction } from '../context.jsx'
import { supabase, q, qAll, rpc } from '../lib/supabase.js'
import MemberPicker from './MemberPicker.jsx'
import JobIcon from './JobIcon.jsx'
import { loadTesseract } from './ScreenshotFill.jsx'
import { arrangeParties, computeFormula, fmtDamage, isPriest, matchMember, parseRanking, shiftWeek, weekOf } from '../lib/pzFormula.js'

const REASON = {
  officer: ['👑 Officer', 'pz-officer'],
  priest_fix: ['✚ Priest fix', 'pz-priest'],
  priest_rot: ['🔄 Priest rotasi', 'pz-rot'],
  tank_fix: ['🛡 Tank fix', 'pz-tank'],
  damage: ['⚔ Rank damage', 'pz-dmg'],
}

/** Baca screenshot ranking Mirror World: buang kolom rank & ikon di kiri, perbesar, baca per potongan */
async function ocrRanking(file, onProgress) {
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
    const scale = w < 1200 ? 2 : 1
    const worker = await Tesseract.createWorker('eng')
    await worker.setParameters({ tessedit_pageseg_mode: '6' })
    let text = ''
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
      for (let i = 0; i < d.data.length; i += 4) {
        const g = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2]
        d.data[i] = d.data[i + 1] = d.data[i + 2] = g
      }
      ctx.putImageData(d, 0, 0)
      const r = await worker.recognize(c)
      text += r.data.text + '\n'
      onProgress?.(Math.round(((k + 1) / parts) * 100))
      if (y + h >= img.height) break
    }
    await worker.terminate()
    return text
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
export default function PzFormula({ ev, secs, onApplied }) {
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
    const [r, rk, h] = await Promise.all([
      q(supabase.from('pz_rules').select('*').eq('id', 1)).catch(() => []),
      qAll(() => supabase.from('mw_ranking').select('*').eq('week', week).order('rank')).catch(() => []),
      qAll(() => supabase.from('pz_rotation').select('*').order('week').order('member_id')).catch(() => []),
    ])
    setRules(r[0] || { officers: [], officer_positions: [], fixed_priests: [], fixed_tanks: [], rotation_size: 8 })
    setSaved(rk)
    setHistory(h)
  }, [week])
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
  const posOfficers = useMemo(() => {
    const on = new Set((rules?.officer_positions || []).map((x) => x.toLowerCase()))
    return active.filter((m) => m.position && on.has(m.position.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
  }, [active, rules])
  const officerCount = new Set([...(rules?.officers || []).filter((id) => byId.get(id)?.active), ...posOfficers.map((m) => m.id)]).size
  const savePositions = (list) =>
    run(async () => {
      await rpc('set_pz_officer_positions', { p_positions: list })
      setRules((r) => ({ ...r, officer_positions: list }))
    }, 'Position officer disimpan')

  const saveRules = (next) =>
    run(async () => {
      await rpc('set_pz_rules', { p_officers: next.officers, p_priests: next.fixed_priests, p_tanks: next.fixed_tanks, p_rotation: next.rotation_size })
      setRules(next)
    }, 'Aturan Polarity disimpan')

  const toDraft = (rows) =>
    rows.map((r) => {
      const m = matchMember(r.name, active)
      return { ...r, member_id: m?.member.id ?? null, sure: !!m?.sure }
    })
  const readShot = async (file) => {
    if (!file) return
    try {
      setOcr(0)
      const text = await ocrRanking(file, setOcr)
      const rows = parseRanking(text)
      if (!rows.length) throw new Error('Tidak ada nama + damage yang terbaca dari gambar ini')
      setDraft(toDraft(rows))
      toast(`${rows.length} baris terbaca, cek dulu sebelum disimpan`)
    } catch (e) {
      toast(e.message || String(e), 'error')
    } finally {
      setOcr(null)
    }
  }
  const readText = () => {
    const rows = parseRanking(pasteText)
    if (!rows.length) return toast('Format tidak dikenali. Contoh per baris: "YonnieZ 12.0B"', 'error')
    setDraft(toDraft(rows))
    setPasteText('')
  }
  const saveDraft = () =>
    run(async () => {
      const rows = draft.map((r, i) => ({ rank: i + 1, name: r.name, member_id: r.member_id, damage: r.damage }))
      await rpc('save_mw_ranking', { p_week: week, p_rows: rows })
      setDraft(null)
      await load()
    }, 'Ranking Mirror World disimpan')

  const ranking = draft || saved
  const result = useMemo(
    () => (rules ? computeFormula({ members, rules, ranking, history, week, slots }) : null),
    [members, rules, ranking, history, week, slots],
  )
  const counts = useMemo(() => {
    const c = {}
    for (const p of result?.picks || []) c[p.reason] = (c[p.reason] || 0) + 1
    return c
  }, [result])
  const usedRot = useMemo(() => new Set(history.filter((h) => h.week === week).map((h) => h.member_id)), [history, week])
  const rotThis = useMemo(() => history.filter((h) => h.week === week), [history, week])
  const prevWeek = shiftWeek(week, -1)
  const rotPrevUnchecked = useMemo(() => history.filter((h) => h.week === prevWeek && h.done == null), [history, prevWeek])
  const setDone = (h, done) =>
    run(async () => {
      await rpc('set_pz_rotation_done', { p_week: h.week, p_member_id: h.member_id, p_done: done })
      setHistory((xs) => xs.map((x) => (x.week === h.week && x.member_id === h.member_id ? { ...x, done } : x)))
    })

  const apply = () => {
    if (draft) return toast('Simpan dulu ranking Mirror World yang baru dibaca', 'error')
    const { rows } = arrangeParties(result.picks, { partyCount: ev.party_count, partySize: ev.party_size, sectionStarts: secs.map((s) => s.from) })
    if (!confirm(`Susun ulang papan ${ev.title}?\n\n${rows.length} pemain akan ditaruh ke party sesuai formula. Susunan party yang sekarang diganti (yang daftar tanpa party tetap di "Belum dapat party").\nPriest rotasi minggu ${week} ikut dicatat.`)) return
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
          <span className={`pill ${ids.length === want ? 'pill-ok' : 'pill-warn'}`}>{`${ids.length}/${want}`}</span>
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
            {`${officerCount} officer + ${rules.fixed_priests.length} priest fix + ${rules.rotation_size} priest rotasi + ${rules.fixed_tanks.length} tank fix, sisanya dari rank damage Mirror World. Total ${slots} slot.`}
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
            <div className="pz-rule">
              <div className="pz-rule-head">
                <b>👑 Officer dari Position</b>
                <span className={`pill ${officerCount === 7 ? 'pill-ok' : 'pill-warn'}`}>{`${officerCount}/7`}</span>
              </div>
              <div className="pz-chips">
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
              {(rules.officer_positions || []).length > 0 && (
                <div className="pz-chips">
                  {posOfficers.map((m) => (
                    <span key={m.id} className="pz-chip pz-officer">
                      <JobIcon m={m} size={16} />
                      <span className="notranslate">{m.name}</span>
                      <span className="pz-rank notranslate">{m.position}</span>
                    </span>
                  ))}
                </div>
              )}
              <div className="muted small">Centang Position yang dihitung officer. Ikut berubah otomatis setiap import member.</div>
            </div>
            {ruleRow('officers', '👑 Officer tambahan (manual)', Math.max(0, 7 - posOfficers.length))}
            {ruleRow('fixed_priests', '✚ Priest fix', 2, isPriest)}
            {ruleRow('fixed_tanks', '🛡 Tank fix', 2)}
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
                Dipilih otomatis dari semua High Priest (di luar priest fix & officer): yang paling lama tidak dapat giliran didahulukan.
              </div>
            </div>
          </div>

          <h3>2 · Ranking damage Mirror World</h3>
          {!draft && (
            <div className="pz-input">
              <span className="muted small">
                {saved.length ? `Tersimpan: ${saved.length} pemain untuk minggu ini.` : 'Belum ada ranking untuk minggu ini.'} Ganti dengan:
              </span>
              <label className="btn btn-sm">
                {ocr != null ? `Membaca gambar… ${ocr}%` : '📷 Pilih screenshot'}
                <input type="file" accept="image/*" hidden disabled={ocr != null} onChange={(e) => readShot(e.target.files?.[0])} />
              </label>
              <textarea
                rows={2}
                placeholder="…atau tempel teks / screenshot (Ctrl+V) di sini. Contoh per baris: YonnieZ 12.0B"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                onPaste={(e) => {
                  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'))
                  if (f) {
                    e.preventDefault()
                    readShot(f)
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
                        <tr key={i} className={!m ? 'pz-bad' : r.sure ? '' : 'pz-guess'}>
                          <td>{i + 1}</td>
                          <td className="notranslate">{r.name}</td>
                          <td>
                            <input
                              list="pz-members"
                              className="pz-name"
                              defaultValue={m?.name ?? ''}
                              placeholder="⚠ tidak cocok"
                              onChange={(e) => {
                                const hit = active.find((x) => x.name === e.target.value)
                                setDraft(draft.map((x, j) => (j === i ? { ...x, member_id: hit?.id ?? null, sure: !!hit } : x)))
                              }}
                            />
                            {m && !r.sure && <span className="pz-flag" title="Tebakan dari nama yang mirip">⚠</span>}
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

          <h3>{`Cek priest rotasi · minggu ${new Date(week + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}`}</h3>
          {rotPrevUnchecked.length > 0 && (
            <div className="banner small pz-remind">
              {`⏰ ${rotPrevUnchecked.length} priest rotasi minggu lalu belum dicek. `}
              <button className="link-btn" onClick={() => setWeek(prevWeek)}>
                Buka minggu lalu
              </button>
            </div>
          )}
          {rotThis.length ? (
            <div className="pz-check">
              {rotThis.map((h) => {
                const m = byId.get(h.member_id)
                return (
                  <div key={h.member_id} className={`pz-check-row ${h.done === true ? 'is-done' : h.done === false ? 'is-skip' : ''}`}>
                    {m && <JobIcon m={m} size={16} />}
                    <span className="notranslate pz-check-name">{m?.name ?? `#${h.member_id}`}</span>
                    <button className={`btn btn-sm ${h.done === true ? 'btn-gold' : 'btn-ghost'}`} disabled={busy} onClick={() => setDone(h, h.done === true ? null : true)}>
                      ✓ Done
                    </button>
                    <button className={`btn btn-sm ${h.done === false ? 'btn-danger is-on' : 'btn-ghost'}`} disabled={busy} onClick={() => setDone(h, h.done === false ? null : false)}>
                      ✗ Tidak ikut
                    </button>
                  </div>
                )
              })}
              <p className="muted small">
                {`${rotThis.filter((h) => h.done === true).length} done · ${rotThis.filter((h) => h.done === false).length} tidak ikut · ${rotThis.filter((h) => h.done == null).length} belum dicek. Yang "tidak ikut" didahulukan lagi minggu depan.`}
              </p>
            </div>
          ) : (
            <p className="muted small">Priest rotasi minggu ini tercatat setelah tombol "Susun otomatis" ditekan.</p>
          )}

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
          {result.out.length > 0 && (
            <details className="pz-out">
              <summary className="muted small">{`${result.out.length} pemain di ranking tidak kebagian slot`}</summary>
              <div className="pz-result">
                {result.out.map((x) => (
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
          title={{ officers: 'Pilih officer', fixed_priests: 'Pilih priest fix', fixed_tanks: 'Pilih tank fix' }[pick.key]}
          excludeIds={new Set([...(rules.officers || []), ...posOfficers.map((m) => m.id), ...(rules.fixed_priests || []), ...(rules.fixed_tanks || [])])}
          onClose={() => setPick(null)}
          onPick={(id) => {
            const key = pick.key
            setPick(null)
            saveRules({ ...rules, [key]: [...(rules[key] || []), id] })
          }}
        />
      )}
    </section>
  )
}
