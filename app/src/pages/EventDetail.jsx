import NewMemberBadge from '../components/NewMemberBadge.jsx'
import TitleBadge from '../components/TitleBadge.jsx'
import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, q, qAll, rpc } from '../lib/supabase.js'
import { useApp, useAction } from '../context.jsx'
import {
  modeOf, ROLES, STATUS_LABEL, fmtDate, fmtNum, isOnline, navigate, groupColor, toLocalInput, sectionsOf, defaultPartyName, debounce, splitSection, mergeSection, rawSections, laneGroups,
} from '../lib/util.js'
import { EventForm } from './Events.jsx'
import Attendance from './Attendance.jsx'
import MemberPicker from '../components/MemberPicker.jsx'
import GroupChip from '../components/GroupChip.jsx'
import JobIcon from '../components/JobIcon.jsx'
import ScreenshotFill from '../components/ScreenshotFill.jsx'
import StrategyBoard from '../components/StrategyBoard.jsx'
import PzFormula, { REASON as PZ_REASON } from '../components/PzFormula.jsx'
import { weekOf } from '../lib/pzFormula.js'
import GUILD from '../guild.js'

// Kolom seimbang: 8 party jadi 4+4 (bukan 6+2), 10 jadi 5+5, dst. Batas kolom tetap mengikuti lebar layar.
const balancedCols = (n) => {
  const fit = (max) => Math.max(1, Math.ceil(n / Math.ceil(Math.max(n, 1) / max)))
  return { '--c2': fit(2), '--c3': fit(3), '--c4': fit(4), '--c6': fit(6) }
}

export default function EventDetail({ id, initialTab }) {
  const { members, myMembers, activeMember, setActiveId, isAdmin: isMod, toast, groupByMember, groups, user, isMonitor, canSeeGL, glAccess } = useApp()
  const [ev, setEv] = useState(null)
  const [parties, setParties] = useState([])
  const [signups, setSignups] = useState([])
  const [tab, setTab] = useState('party')
  const [shooting, setShooting] = useState(null) // nama bagian yang sedang difoto
  /** Foto roster satu bagian (Main / Sub) tanpa tombol, lalu bagikan / salin / unduh */
  const photoSection = async (el, name) => {
    if (!el) return
    setShooting(name)
    // ukuran foto selalu sama, tidak tergantung lebar layar / zoom pengguna: 1 kolom per party (maks 6), lebar tetap
    // tiap grid dibagi rata per baris (mis. 6 party -> 3 + 3), kartu selalu sama lebar
    const grids = [...el.querySelectorAll('.party-grid')]
    const evenCols = (n) => (n <= 0 ? 1 : Math.ceil(n / Math.ceil(n / 4))) // maks 4 kolom: 5 -> 3+2, 6 -> 3+3, 7 -> 4+3, 8 -> 4+4
    // kalau satu grid berisi party dari beberapa leader: 1 baris per leader (mis. Sub 18 party = 6 x 3 baris
    // Kirimaroo / Deepshee / Quantaaaa). Party tanpa leader jadi baris sendiri di bawah.
    const gridCols = grids.map((g) => {
      const kids = [...g.children]
      const lead = kids.map((k) => (k.matches('.party-card') ? k : k.querySelector('.party-card'))?.dataset.leader || '')
      const keys = [...new Set(lead.filter(Boolean)), ...(lead.some((x) => !x) ? [''] : [])]
      const sizes = keys.map((k) => lead.filter((x) => x === k).length)
      if (keys.length >= 2 && Math.max(...sizes) <= 6) {
        kids.forEach((k, i) => (k.style.gridRow = String(keys.indexOf(lead[i]) + 1)))
        return Math.max(...sizes)
      }
      return evenCols(kids.length)
    })
    grids.forEach((g, i) => g.style.setProperty('--shot-cols', gridCols[i]))
    const cols = Math.max(1, ...gridCols)
    el.style.setProperty('--shot-cols', cols)
    el.style.width = `${cols * 250 + 40}px`
    el.classList.add('shot-mode', 'shot-capture')
    // judul di foto: nama event (mis. Polarity Zone) + bagian + tanggal
    const head = document.createElement('div')
    head.className = 'shot-title'
    const when = ev.starts_at ? new Date(ev.starts_at).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }) : ''
    head.innerHTML = `<b></b><span></span>`
    head.querySelector('b').textContent = ev.title || 'Party'
    head.querySelector('span').textContent = [name, ev.is_permanent ? '' : when].filter(Boolean).join(' · ')
    el.prepend(head)
    const bg = getComputedStyle(document.body).backgroundColor || '#15171d'
    // gambar dibuat sambil langsung diserahkan ke clipboard (harus di klik yang sama supaya browser mengizinkan)
    const blobP = import('html-to-image')
      .then(({ toBlob }) => toBlob(el, { backgroundColor: bg, pixelRatio: 2, skipFonts: true, cacheBust: true }))
      .then((b) => {
        if (!b) throw new Error('gagal membuat gambar')
        return b
      })
    const fname = `${(ev.title || 'roster').replace(/[^\w\- ]+/g, '').trim() || 'roster'} - ${name}.png`
    const download = (blob) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = fname
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    }
    const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent)
    let copyP = null
    if (!mobile && navigator.clipboard?.write && window.ClipboardItem) {
      try {
        copyP = navigator.clipboard.write([new ClipboardItem({ 'image/png': blobP })])
      } catch {
        copyP = null
      }
    }
    try {
      const blob = await blobP
      if (mobile) {
        const file = new File([blob], fname, { type: 'image/png' })
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `${ev.title} · ${name}` }).catch(() => {})
        else download(blob)
      } else {
        let copied = false
        if (copyP) copied = await copyP.then(() => true, () => false)
        if (copied) toast(`Foto ${name} sudah disalin, tinggal Ctrl+V di Discord`)
        else {
          download(blob)
          toast(`Foto ${name} diunduh (browser tidak mengizinkan salin otomatis)`)
        }
      }
    } catch (e) {
      toast(`Gagal mengambil foto: ${e.message || e}`, 'error')
    } finally {
      el.classList.remove('shot-mode', 'shot-capture')
      el.querySelector(':scope > .shot-title')?.remove()
      el.style.width = ''
      el.style.removeProperty('--shot-cols')
      el.querySelectorAll('.party-grid').forEach((g) => {
        g.style.removeProperty('--shot-cols')
        for (const k of g.children) k.style.gridRow = ''
      })
      setShooting(null)
    }
  }
  const [editing, setEditing] = useState(false)
  const [arranging, setArranging] = useState(false)
  const [mvFrom, setMvFrom] = useState(1)
  const [mvTo, setMvTo] = useState(1)
  // pisah bagian dengan memilih party (klik / tahan & seret)
  const [splitSel, setSplitSel] = useState(null) // { i, picked: number[], name }
  const dragSelRef = useRef(null) // 'add' | 'remove' saat mouse ditahan
  const [mergeSel, setMergeSel] = useState(null) // { i, to }
  useEffect(() => {
    const up = () => (dragSelRef.current = null)
    window.addEventListener('mouseup', up)
    window.addEventListener('touchend', up)
    return () => {
      window.removeEventListener('mouseup', up)
      window.removeEventListener('touchend', up)
    }
  }, [])
  const [myChar, setMyChar] = useState(null)
  const [picked, setPicked] = useState(null) // member_id yang sedang dipindah
  const [pickedGroup, setPickedGroup] = useState(null) // party fix yang sedang dipindah (klik)
  const [clearAsk, setClearAsk] = useState(false) // popup kosongkan papan
  const [addAsk, setAddAsk] = useState(null) // pemain dari daftar samping yang mau dimasukkan (popup pilihan)
  const [manageParty, setManageParty] = useState(null) // party yang sedang diatur (keluarkan pemain / kosongkan)
  const [pickedBench, setPickedBench] = useState(null) // {gid, ids}: anggota party fix di "Belum dapat party" yang dipindah bersama
  const [fillParty, setFillParty] = useState(null) // party yang baru diklaim leader -> jendela isi party
  const [leaderPick, setLeaderPick] = useState(null) // moderator menunjuk leader untuk party ini
  const [pickerSlot, setPickerSlot] = useState(null) // {party_no, slot_no}
  const [shotOpen, setShotOpen] = useState(false) // isi party dari screenshot game
  const [groupAsk, setGroupAsk] = useState(null) // {memberId, g, party_no, slot_no}: seluruh party fix atau satu orang?
  const [dragId, setDragId] = useState(null) // member_id yang sedang diseret
  const [over, setOver] = useState(null) // 'p' | 'p-s' | 'side' yang sedang disorot
  const [pickedParty, setPickedParty] = useState(null) // kotak party yang dipilih untuk dipindah (moderator)
  const [run, busy] = useAction()

  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])

  // ---------- riwayat perubahan (batalkan / undo) ----------
  const signupsRef = useRef(signups)
  signupsRef.current = signups
  const recRef = useRef(null) // aksi yang sedang direkam: { label, before }
  const undoKey = `undo:${id}`
  const [undoStack, setUndoStack] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(`undo:${id}`) || '[]')
    } catch {
      return []
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(undoKey, JSON.stringify(undoStack))
    } catch {}
  }, [undoKey, undoStack])
  const snap = (rows) => Object.fromEntries(rows.map((r) => [r.member_id, r.party_no ? `${r.party_no}-${r.slot_no}` : 'bench']))
  /** panggil sebelum aksi yang mengubah papan; perubahan dicatat setelah data dimuat ulang */
  const beginUndo = (label) => {
    recRef.current = { label, before: snap(signupsRef.current), at: Date.now() }
  }

  const loadSignups = useCallback(async () => {
    const rows = await q(supabase.from('event_signups').select('*').eq('event_id', id))
    setSignups(rows)
    const rec = recRef.current
    if (rec) {
      recRef.current = null
      const after = snap(rows)
      const ids = [...new Set([...Object.keys(rec.before), ...Object.keys(after)])].filter((k) => rec.before[k] !== after[k])
      if (ids.length) {
        const entry = { label: rec.label, at: rec.at, before: Object.fromEntries(ids.map((k) => [k, rec.before[k] ?? null])), after: Object.fromEntries(ids.map((k) => [k, after[k] ?? null])) }
        setUndoStack((st) => [entry, ...st].slice(0, 15))
      }
    }
    return rows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  /** Kembalikan papan ke sebelum aksi; pemain yang sudah diubah orang lain sejak itu dilewati */
  async function undoLast(idx = 0) {
    const e = undoStack[idx]
    if (!e) return
    const cur = snap(signupsRef.current)
    const ids = Object.keys(e.before).filter((k) => (cur[k] ?? null) === e.after[k])
    const skipped = Object.keys(e.before).length - ids.length
    let failed = 0
    const ok = await run(async () => {
      // 1) kosongkan dulu slot yang dipakai (supaya tukar posisi tidak bentrok)
      for (const k of ids) if (e.after[k] && e.after[k] !== 'bench') await rpc('join_slot', { p_event_id: id, p_member_id: Number(k), p_party_no: null, p_slot_no: null })
      // 2) kembalikan ke posisi semula
      for (const k of ids) {
        const b = e.before[k]
        try {
          if (!b) await rpc('leave_event', { p_event_id: id, p_member_id: Number(k) })
          else if (b === 'bench') await rpc('join_slot', { p_event_id: id, p_member_id: Number(k), p_party_no: null, p_slot_no: null })
          else {
            const [p, sl] = b.split('-').map(Number)
            await rpc('join_slot', { p_event_id: id, p_member_id: Number(k), p_party_no: p, p_slot_no: sl })
          }
        } catch {
          failed++
          if (b && b !== 'bench') await rpc('join_slot', { p_event_id: id, p_member_id: Number(k), p_party_no: null, p_slot_no: null }).catch(() => {})
        }
      }
      recRef.current = null
      await loadSignups()
      return true
    })
    if (ok) {
      setUndoStack((st) => st.filter((_, i) => i !== idx))
      toast(
        `Dibatalkan: ${e.label}` +
          (skipped ? ` · ${skipped} pemain dilewati (sudah diubah orang lain)` : '') +
          (failed ? ` · ${failed} pemain ke "Belum dapat party" (slotnya sudah terisi)` : ''),
      )
    }
  }

  const loadParties = useCallback(async () => {
    setParties(await q(supabase.from('event_parties').select('*').eq('event_id', id)))
  }, [id])

  const load = useCallback(async () => {
    try {
      const [e] = await Promise.all([
        q(supabase.from('events').select('*').eq('id', id).maybeSingle()),
        loadParties(),
        loadSignups(),
      ])
      setEv(e ?? false)
    } catch (err) {
      toast(err.message, 'err')
    }
  }, [id, loadParties, loadSignups, toast])

  useEffect(() => {
    // #/event/1/strategy membuka langsung tab strategi
    setTab(initialTab === 'strategy' ? 'strategy' : 'party')
    setPicked(null)
    load()
  }, [load])

  // Realtime: semua perubahan (masuk, pindah, keluar slot, nama party, pengaturan papan)
  // langsung terlihat oleh semua yang membuka halaman ini, tanpa refresh.
  const [live, setLive] = useState(false)
  useEffect(() => {
    const reSignups = debounce(() => loadSignups().catch(() => {}), 120)
    const reParties = debounce(() => loadParties().catch(() => {}), 120)
    const isMine = (p) => (p.new?.event_id ?? p.old?.event_id) === id
    const ch = supabase
      .channel(`event-${id}`)
      // event DELETE tidak bisa difilter oleh Supabase, jadi dicek di sini
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_signups' }, (p) => {
        if (isMine(p) || (p.eventType === 'DELETE' && p.old?.event_id == null)) reSignups()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_parties' }, (p) => {
        if (isMine(p) || (p.eventType === 'DELETE' && p.old?.event_id == null)) reParties()
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `id=eq.${id}` }, (payload) =>
        setEv((old) => ({ ...old, ...payload.new })),
      )
      .subscribe((status) => setLive(status === 'SUBSCRIBED'))

    // kembali ke tab / koneksi pulih: ambil data terbaru sekali
    const resync = () => {
      if (document.visibilityState === 'visible') {
        reSignups()
        reParties()
      }
    }
    document.addEventListener('visibilitychange', resync)
    window.addEventListener('online', resync)
    return () => {
      reSignups.cancel()
      reParties.cancel()
      document.removeEventListener('visibilitychange', resync)
      window.removeEventListener('online', resync)
      supabase.removeChannel(ch)
    }
  }, [id, loadSignups, loadParties])

  useEffect(() => {
    if (activeMember && myChar !== activeMember.id) setMyChar(activeMember.id)
    else if (!myChar && myMembers.length) setMyChar(myMembers[0].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myMembers, activeMember?.id])

  // Polarity (Syndicate): ranking damage Mirror World minggu ini untuk mengurutkan daftar "Belum bergabung"
  const [mwRank, setMwRank] = useState(() => new Map())
  const [pzOfficers, setPzOfficers] = useState(() => new Set())
  const [pzRankMax, setPzRankMax] = useState(40)
  const [pzLocked, setPzLocked] = useState(() => new Set()) // pemain non-officer yang dikunci moderator
  const [pzPicks, setPzPicks] = useState([]) // rekomendasi formula minggu ini
  const usePzRank = !!GUILD.pzFormula && ev?.mode === 'polarity_zone'
  useEffect(() => {
    if (!usePzRank) return
    let alive = true
    const load = () =>
      qAll(() => supabase.from('mw_ranking').select('member_id,rank,damage').eq('week', weekOf()).order('rank'))
        .then((rows) => alive && setMwRank(new Map(rows.filter((r) => r.member_id).map((r) => [r.member_id, r.rank]))))
        .catch(() => {})
    const loadRules = () =>
      q(supabase.from('pz_rules').select('*').eq('id', 1))
        .then((r) => {
          if (!alive) return
          setPzOfficers(new Set(r[0]?.officers || []))
          setPzLocked(new Set(Object.keys(r[0]?.officer_lock || {}).map(Number).filter((id) => !(r[0]?.officers || []).includes(id))))
          setPzRankMax(r[0]?.rank_max || 40)
        })
        .catch(() => {})
    load()
    loadRules()
    // ranking bisa disimpan dari tab / HP lain: muat ulang setiap kembali ke tab ini
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        load()
        loadRules()
      }
    }
    // live: perubahan aturan / ranking / rotasi oleh moderator lain langsung terlihat tanpa refresh
    const reRank = debounce(() => {
      load()
      window.dispatchEvent(new Event('pz-live'))
    }, 250)
    const reRules = debounce(() => {
      loadRules()
      window.dispatchEvent(new Event('pz-live'))
    }, 250)
    const reRot = debounce(() => window.dispatchEvent(new Event('pz-live')), 250)
    const ch = supabase
      .channel(`pz-live-${ev?.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mw_ranking' }, reRank)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pz_rules' }, reRules)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pz_rotation' }, reRot)
      .subscribe()
    window.addEventListener('pz-ranking-saved', load)
    window.addEventListener('pz-rules-saved', loadRules)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      alive = false
      window.removeEventListener('pz-ranking-saved', load)
      window.removeEventListener('pz-rules-saved', loadRules)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      reRank.cancel()
      reRules.cancel()
      reRot.cancel()
      supabase.removeChannel(ch)
    }
  }, [usePzRank])
  if (ev === null) return <div className="muted pad">Memuat…</div>
  if (ev === false)
    return (
      <div className="empty">
        Event tidak ditemukan. <a href="#/events">Kembali</a>
      </div>
    )

  const mode = modeOf(ev)
  const isCustom = ev.mode === 'custom'
  // pembuat party custom mengatur event-nya sendiri seperti moderator
  const isOwner = isCustom && ev.created_by === user.id
  const isAdmin = isMod || isOwner
  const isBoard = ev.is_permanent
  // booking slot hanya untuk event biasa / party custom, tidak di papan GL & PZ
  const canReserve = isAdmin && !isBoard
  // isi dari screenshot: hanya papan Guild League & Polarity Zone, untuk moderator
  const canShot = isMod && isBoard && (ev.mode === 'guild_league' || ev.mode === 'polarity_zone')
  const isOpen = ev.status === 'open'
  const size = ev.party_size
  const secs = sectionsOf(ev)
  const myIds = new Set(myMembers.map((m) => m.id))

  const slotMap = new Map()
  const loose = [] // terdaftar tapi belum dapat party
  for (const s of signups) {
    if (s.party_no && s.party_no <= ev.party_count && s.slot_no <= size) slotMap.set(`${s.party_no}-${s.slot_no}`, s)
    else loose.push(s)
  }
  const countIn = (from, to) => {
    let n = 0
    for (const s of slotMap.values()) if (s.party_no >= from && s.party_no <= to) n++
    return n
  }
  for (const sec of secs) sec.count = countIn(sec.from, sec.to)
  const attendCount = secs.filter((x) => x.attend).reduce((a, x) => a + x.count, 0)
  const attendNames = secs.filter((x) => x.attend).map((x) => x.name).join(' + ')
  const signedIds = new Set(signups.map((s) => s.member_id))
  const mainIds = new Set([...slotMap.values()].map((s) => s.member_id))
  const notJoined = members.filter((m) => m.active && !signedIds.has(m.id))
  const myPartyNos = new Set([...slotMap.values()].filter((s) => myIds.has(s.member_id)).map((s) => s.party_no))
  // ---------- leader party ----------
  const MAX_LEAD = 8
  const leaderOf = (p) => {
    const lid = parties.find((x) => x.party_no === p)?.leader_member_id
    return lid ? memberById.get(lid) ?? null : null
  }
  const iLead = (p) => !!p && leaderOf(p)?.user_id === user.id
  const myLeadCount = parties.filter((x) => x.leader_member_id && memberById.get(x.leader_member_id)?.user_id === user.id).length
  // boleh mengatur isi party: moderator, leader-nya, atau anggota party tanpa leader
  // self_place = false: hanya moderator yang mengatur party (member cukup mendaftar ke "Belum dapat party")
  const selfPlace = ev.self_place !== false
  const placeOpen = isOpen && selfPlace
  const canManageParty = (p) => isAdmin || (placeOpen && (iLead(p) || (!leaderOf(p) && myPartyNos.has(p))))
  const canEdit = (memberId, partyNo) => isAdmin || (placeOpen && (myIds.has(memberId) || (partyNo && canManageParty(partyNo))))

  // slot yang ditutup/dibooking (mis. untuk pemain guild lain): { "<slot>": "<nama>" }
  const reservedOf = (p) => parties.find((x) => x.party_no === p)?.reserved || {}
  const partyName = (p) => parties.find((x) => x.party_no === p)?.name || defaultPartyName(secs, p)
  // rank DPS tanpa officer (officer sudah dapat slot sendiri, jadi dilewati di daftar rank)
  // nomor diurutkan ulang #1, #2, ... tanpa officer
  const dpsRank = new Map(
    [...mwRank]
      .filter(([id]) => !pzOfficers.has(id))
      .sort((a, b) => a[1] - b[1])
      .slice(0, pzRankMax)
      .map(([id], i) => [id, i + 1]),
  )
  // Polarity: daftar lengkap rank DPS Mirror World, urut #1 ke bawah, beserta party-nya (kalau sudah masuk)
  const rankRows =
    usePzRank && mwRank.size
      ? [...dpsRank.entries()]
          .sort((a, b) => a[1] - b[1])
          .map(([id, rank]) => {
            const s = [...slotMap.values()].find((x) => x.member_id === id)
            return { id, rank, m: memberById.get(id), party: s ? partyName(s.party_no) : null }
          })
          .filter((r) => r.m)
      : null
  // cadangan (queue): yang di ranking tapi tidak terpilih formula & belum di party, 8 teratas
  if (rankRows && pzPicks.length) {
    const chosen = new Set(pzPicks.map((x) => x.id))
    let q = 0
    for (const r of rankRows) {
      if (r.party) continue
      if (chosen.has(r.id)) r.pick = true
      else if (q < 8) r.queue = ++q
    }
  }
  const mySignup = myChar ? signups.find((s) => s.member_id === myChar) : null
  const myGroup = myChar ? groupByMember.get(myChar) : null

  function firstEmpty(from, to) {
    for (let p = from; p <= to; p++) {
      const rs = reservedOf(p)
      for (let s = 1; s <= size; s++) if (!slotMap.has(`${p}-${s}`) && !rs[s]) return { p, s }
    }
    return null
  }

  /** karakter lain milik akun yang sama yang sudah ada di event ini (aturan 1 akun = 1 karakter) */
  function sameAccountIn(memberId) {
    const owner = memberById.get(memberId)?.user_id
    if (!ev.one_per_account || !owner) return null
    const other = signups.find((x) => x.member_id !== memberId && memberById.get(x.member_id)?.user_id === owner)
    return other ? memberById.get(other.member_id) : null
  }

  async function join(memberId, party_no, slot_no, okMsg) {
    const other = sameAccountIn(memberId)
    if (other) {
      toast(`Event ini 1 akun = 1 karakter: ${memberById.get(memberId)?.name} satu akun dengan ${other.name} yang sudah ikut`, 'err')
      return false
    }
    beginUndo(`Pindah ${memberById.get(memberId)?.name ?? ''} ke ${party_no ? partyName(party_no) : 'daftar tunggu'}`)
    const ok = await run(async () => {
      await rpc('join_slot', { p_event_id: id, p_member_id: memberId, p_party_no: party_no, p_slot_no: slot_no })
      await loadSignups()
      return true
    }, okMsg)
    if (ok) setPicked(null)
    return ok
  }

  async function placeGroup(g, startParty) {
    beginUndo(`Masukkan party fix ${g.name}`)
    const r = await run(async () => {
      const res = await rpc('place_group', { p_event_id: id, p_group_id: g.id, p_start_party: startParty ?? null })
      await loadSignups()
      return res
    })
    if (r) {
      setPicked(null)
      toast(`Party fix "${g.name}": ${r.placed} orang masuk party${r.sub ? `, ${r.sub} belum dapat slot` : ''}`)
      if (r.skipped) toast(`${r.skipped} karakter dilewati: event ini 1 akun = 1 karakter`, 'err')
    }
  }

  /** Masuk otomatis satu karakter saja (seluruh party fix lewat nama grup): Main dulu, lalu party Sub */
  function autoJoin(memberId) {
    const name = memberById.get(memberId)?.name
    const e = firstEmpty(1, ev.party_count)
    if (e) return join(memberId, e.p, e.s, `${name} masuk ${partyName(e.p)}`)
    return join(memberId, null, null, `Semua party penuh, ${name} masuk daftar tunggu`)
  }

  function pickInto(memberId, party_no, slot_no) {
    // pilih satu pemain = hanya pemain itu; seluruh party fix dipilih lewat nama grupnya
    return join(memberId, party_no, slot_no)
  }

  async function leave(memberId) {
    beginUndo(`Keluarkan ${memberById.get(memberId)?.name ?? ''}`)
    await run(async () => {
      await rpc('leave_event', { p_event_id: id, p_member_id: memberId })
      await loadSignups()
    }, 'Dikeluarkan dari party')
    if (picked === memberId) setPicked(null)
  }

  // ---------- drag & drop ----------
  // payload: member_id (angka) atau 'g:<id>' untuk seluruh party fix
  const dragProps = (payload) => ({
    draggable: true,
    onDragStart: (e) => {
      e.stopPropagation()
      e.dataTransfer.setData('text/plain', String(payload))
      e.dataTransfer.effectAllowed = 'move'
      setDragId(payload)
    },
    onDragEnd: () => {
      setDragId(null)
      setOver(null)
    },
  })

  const dropProps = (key, onDropId, onDropParty) => ({
    onDragOver: (e) => {
      if (!dragId) return
      if (String(dragId).startsWith('p:') && !onDropParty) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      if (over !== key) setOver(key)
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget) && over === key) setOver(null)
    },
    onDrop: (e) => {
      // kotak party diseret: biarkan diteruskan ke kotak party (bukan slot di dalamnya)
      if (String(dragId ?? '').startsWith('p:') && !onDropParty) return
      e.preventDefault()
      e.stopPropagation()
      const raw = e.dataTransfer.getData('text/plain') || String(dragId ?? '')
      setDragId(null)
      setOver(null)
      if (!raw) return
      if (raw.startsWith('p:')) {
        if (onDropParty) onDropParty(Number(raw.slice(2)))
        return
      }
      if (raw.startsWith('b:')) {
        // anggota party fix yang sedang di "Belum dapat party" (hanya mereka, yang sudah di party tidak ikut pindah)
        const ids = raw.slice(2).split(',').map(Number).filter(Boolean)
        if (ids.length) onDropId(null, null, ids)
      } else if (raw.startsWith('g:')) {
        const g = groups.find((x) => String(x.id) === raw.slice(2))
        if (g) onDropId(null, g)
      } else if (Number(raw)) onDropId(Number(raw), null)
    },
  })

  // ---------- centang "sudah join party di game" ----------
  const canCheckJoined = (mid, p) => isAdmin || canManageParty(p) || myIds.has(mid)
  async function toggleJoined(s) {
    const on = !s.joined_at
    // langsung tampil, lalu simpan
    setSignups((rows) => rows.map((r) => (r.member_id === s.member_id ? { ...r, joined_at: on ? new Date().toISOString() : null } : r)))
    try {
      await rpc('set_joined', { p_event_id: id, p_member_id: s.member_id, p_joined: on })
    } catch (e) {
      toast(e.message, 'err')
      loadSignups()
    }
  }
  async function resetJoined() {
    if (!confirm(tr('Hapus semua centang "sudah join" di papan ini?'))) return
    const n = await run(async () => {
      const r = await rpc('reset_joined', { p_event_id: id })
      await loadSignups()
      return r ?? 0
    })
    if (n !== undefined) toast(`${n} centang dihapus`)
  }

  async function resetJoinedParty(p, rows) {
    if (!rows.length || !confirm(`Hapus ${rows.length} centang "sudah join" di ${partyName(p)}?`)) return
    const ids = new Set(rows.map((x) => x.member_id))
    await run(async () => {
      for (const x of rows) await rpc('set_joined', { p_event_id: id, p_member_id: x.member_id, p_joined: false })
      setSignups((all) => all.map((r) => (ids.has(r.member_id) ? { ...r, joined_at: null } : r)))
    }, `${rows.length} centang di ${partyName(p)} dihapus`)
  }

  /** Tukar posisi dua pemain (seret/klik pemain ke pemain lain) */
  async function swapWith(dragged, target) {
    if (!dragged || dragged === target) return
    const a = signups.find((x) => x.member_id === dragged)
    const b = signups.find((x) => x.member_id === target)
    if (!b) return
    beginUndo(`Tukar ${memberById.get(dragged)?.name ?? ''} ⇄ ${memberById.get(target)?.name ?? ''}`)
    // dari daftar samping (belum ikut event): masukkan dulu ke daftar tunggu, lalu tukar
    const ok = await run(async () => {
      if (!a) await rpc('join_slot', { p_event_id: id, p_member_id: dragged, p_party_no: null, p_slot_no: null })
      await rpc('swap_slots', { p_event_id: id, p_a: dragged, p_b: target })
      await loadSignups()
      return true
    })
    if (ok) {
      setPicked(null)
      const n1 = memberById.get(dragged)?.name
      const n2 = memberById.get(target)?.name
      toast(`${n1} ⇄ ${n2} ditukar`)
    }
  }

  /** Karakter (atau seluruh party fix) dijatuhkan ke party p (slot s, atau slot kosong pertama) */
  function dropInto(memberId, p, s, group, many) {
    if (many) return moveMany(many, p)
    if (group) return placeGroup(group, p)
    const cur = signups.find((x) => x.member_id === memberId)
    if (cur && cur.party_no === p && (!s || cur.slot_no === s)) return
    if (!s) {
      const e = firstEmpty(p, p)
      if (!e) return toast(`${partyName(p)} sudah penuh`, 'err')
      s = e.s
    }
    return join(memberId, p, s)
  }

  /** Pindahkan beberapa karakter sekaligus ke party p (lanjut ke party berikutnya kalau p penuh) */
  async function moveMany(ids, p) {
    const free = []
    const order = [...Array(ev.party_count)].map((_, i) => ((p - 1 + i) % ev.party_count) + 1)
    for (const q of order) {
      const rs = reservedOf(q)
      for (let s = 1; s <= size; s++) if (!slotMap.has(`${q}-${s}`) && !rs[s]) free.push({ p: q, s })
    }
    // yang sudah ada di party tujuan tidak perlu dipindah
    const todo = ids.filter((x) => canEdit(x) && signups.find((y) => y.member_id === x)?.party_no !== p)
    if (!free.length) return toast(`${partyName(p)} sudah penuh`, 'err')
    beginUndo(`Masukkan ${todo.length} pemain ke ${partyName(p)}`)
    const ok = await run(async () => {
      let n = 0
      for (const mid of todo) {
        const slot = free.shift()
        if (!slot) break
        await rpc('join_slot', { p_event_id: id, p_member_id: mid, p_party_no: slot.p, p_slot_no: slot.s })
        n++
      }
      await loadSignups()
      return n
    })
    if (ok) {
      setPicked(null)
      setPickedBench(null)
      toast(`${ok} orang masuk ${partyName(p)}${ok < todo.length ? `, ${todo.length - ok} masih belum dapat slot` : ''}`)
    }
  }

  async function dropOut(memberId, group, many) {
    if (many) {
      for (const x of many) if (signedIds.has(x)) await leave(x)
      return
    }
    if (group) {
      const ids = (group.group_members || []).map((gm) => gm.member_id).filter((x) => signedIds.has(x))
      for (const x of ids) await leave(x)
      return
    }
    if (signedIds.has(memberId)) leave(memberId)
  }

  // anggota/admin yang boleh memindah seluruh party fix
  const canMoveGroup = (g) => isAdmin || (placeOpen && (g.group_members || []).some((gm) => myIds.has(gm.member_id)))

  function onEmptySlot(party_no, slot_no) {
    if (pickedBench) return moveMany(pickedBench.ids, party_no)
    if (pickedGroup) {
      const g = pickedGroup
      setPickedGroup(null)
      return placeGroup(g, party_no)
    }
    if (picked) return join(picked, party_no, slot_no)
    if (canManageParty(party_no)) return setPickerSlot({ party_no, slot_no })
    if (!isOpen) return toast('Party sudah dikunci oleh admin', 'err')
    if (!selfPlace) return toast('Hanya moderator yang mengatur party di papan ini. Klik "Daftar ikut" supaya moderator tahu Anda mau ikut.', 'err')
    if (leaderOf(party_no)) return toast(`${partyName(party_no)} dipimpin ${leaderOf(party_no).name}. Minta leader memasukkan Anda.`, 'err')
    if (!myChar) return toast('Daftarkan karakter Anda dulu di Akun saya', 'err')
    if (myGroup) return placeGroup(myGroup, party_no)
    return join(myChar, party_no, slot_no)
  }

  async function claimLeader(p, memberId) {
    const ok = await run(async () => {
      await rpc('claim_party_leader', { p_event_id: id, p_party_no: p, p_member_id: memberId })
      await loadParties()
      return true
    }, `${memberById.get(memberId)?.name} sekarang leader ${partyName(p)}`)
    if (ok) setFillParty(p)
  }

  async function releaseLeader(p) {
    if (!confirm(`Lepas leader ${partyName(p)}? Anggota party tetap di tempatnya.`)) return
    await run(async () => {
      await rpc('release_party_leader', { p_event_id: id, p_party_no: p })
      await loadParties()
    }, 'Leader dilepas')
  }

  async function reserve(p, s) {
    const label = prompt(`Tutup slot ${s} di ${partyName(p)} untuk siapa?\n(mis. nama pemain dari guild lain)`, '')
    if (!label?.trim()) return
    await run(async () => {
      await rpc('reserve_slot', { p_event_id: id, p_party_no: p, p_slot_no: s, p_label: label.trim() })
      await loadParties()
    }, 'Slot ditutup')
  }

  async function unreserve(p, s) {
    await run(async () => {
      await rpc('reserve_slot', { p_event_id: id, p_party_no: p, p_slot_no: s, p_label: null })
      await loadParties()
    }, 'Slot dibuka lagi')
  }

  async function setSelfPlace(v) {
    await run(async () => {
      await q(supabase.from('events').update({ self_place: v }).eq('id', id))
      setEv((o) => ({ ...o, self_place: v }))
    }, v ? 'Member boleh mengatur party sendiri' : 'Sekarang hanya moderator yang mengatur party')
  }

  async function setStatus(status) {
    await run(async () => {
      await q(supabase.from('events').update({ status }).eq('id', id))
      setEv((o) => ({ ...o, status }))
    }, `Status: ${STATUS_LABEL[status]}`)
  }

  /** Moderator: tukar posisi dua kotak party (isi, leader, nama ikut pindah) */
  async function swapParties(a, b) {
    setPickedParty(null)
    if (!a || !b || a === b) return
    await run(async () => {
      await rpc('swap_parties', { p_event_id: id, p_a: a, p_b: b })
      await Promise.all([loadSignups(), loadParties()])
    }, `${partyName(a)} ⇄ ${partyName(b)} ditukar`)
  }

  async function renameParty(party_no, name) {
    await run(async () => {
      await rpc('rename_party', { p_event_id: id, p_party_no: party_no, p_name: name })
      await loadParties()
    })
  }

  // ---- susun urutan party / bagian (moderator) ----
  async function applyOrder(order, sections, msg) {
    beginUndo(msg)
    await run(async () => {
      await rpc('reorder_parties', { p_event_id: id, p_order: order })
      if (sections) {
        await q(supabase.from('events').update({ sections, main_count: sections[0].parties }).eq('id', id))
        setEv((o) => ({ ...o, sections, main_count: sections[0].parties }))
      }
      await Promise.all([loadSignups(), loadParties()])
    }, msg)
  }
  function moveParty(a, b) {
    const order = Array.from({ length: ev.party_count }, (_, i) => i + 1)
    order.splice(a - 1, 1)
    order.splice(b - 1, 0, a)
    applyOrder(order, null, `${partyName(a)} dipindah ke posisi ${b}`)
  }
  /** hapus satu party: pindah ke urutan terakhir lalu kurangi jumlah party; anggotanya ke "Belum dapat party" */
  async function deleteParty(p) {
    const inP = signups.filter((x) => x.party_no === p)
    const name = partyName(p)
    if (!confirm(inP.length ? `Hapus ${name}?\n${inP.length} pemain di party ini pindah ke "Belum dapat party".` : `Hapus ${name} (kosong)?`)) return
    const N = ev.party_count
    const si = secs.findIndex((x) => p >= x.from && p <= x.to)
    const next = secs.map((x, k) => (k === si ? { ...x, parties: x.parties - 1 } : x)).filter((x) => x.parties > 0)
    beginUndo(`Hapus ${name}`)
    await run(async () => {
      for (const x of inP) await rpc('join_slot', { p_event_id: id, p_member_id: x.member_id, p_party_no: null, p_slot_no: null })
      const pt = parties.find((x) => x.party_no === p)
      if (pt?.leader_member_id) await rpc('release_party_leader', { p_event_id: id, p_party_no: p })
      if (pt?.name) await rpc('rename_party', { p_event_id: id, p_party_no: p, p_name: '' }).catch(() => {})
      for (let sl = 1; sl <= size; sl++) if (reservedOf(p)[sl]) await rpc('reserve_slot', { p_event_id: id, p_party_no: p, p_slot_no: sl, p_label: null })
      if (p !== N) {
        const order = Array.from({ length: N }, (_, k) => k + 1).filter((x) => x !== p)
        order.push(p)
        await rpc('reorder_parties', { p_event_id: id, p_order: order })
      }
      const sections = rawSections(next)
      await q(supabase.from('events').update({ party_count: N - 1, sections, main_count: sections[0].parties }).eq('id', id))
      setEv((o) => ({ ...o, party_count: N - 1, sections, main_count: sections[0].parties }))
      await Promise.all([loadSignups(), loadParties()])
    }, `${name} dihapus`)
  }

  /** pindahkan party p ke bagian ke-j (masuk di urutan paling bawah bagian itu) */
  function movePartyToSection(p, j) {
    const groups = secs.map((x) => Array.from({ length: x.parties }, (_, k) => x.from + k))
    const i = secs.findIndex((x) => p >= x.from && p <= x.to)
    if (i === j || i < 0) return
    groups[i] = groups[i].filter((x) => x !== p)
    groups[j] = [...groups[j], p]
    const next = secs.map((x, k) => ({ ...x, parties: groups[k].length })).filter((x) => x.parties > 0)
    const order = groups.flat()
    applyOrder(order, rawSections(next), `${partyName(p)} dipindah ke bagian "${secs[j].name}"`)
  }
  /** geser party satu posisi naik/turun (bisa melewati batas bagian) */
  function nudgeParty(p, dir) {
    const q2 = p + dir
    if (q2 < 1 || q2 > ev.party_count) return
    swapParties(p, q2)
  }
  function moveSection(i, dir) {
    const j = i + dir
    if (j < 0 || j >= secs.length) return
    const next = [...secs]
    ;[next[i], next[j]] = [next[j], next[i]]
    const order = next.flatMap((x) => Array.from({ length: x.parties }, (_, k) => x.from + k))
    applyOrder(order, rawSections(next), `Bagian "${secs[i].name}" ${dir < 0 ? 'dinaikkan' : 'diturunkan'}`)
  }

  // ---- pisah / gabung bagian (mis. untuk foto per bagian yang lebih kecil) ----
  async function saveSections(sections, msg) {
    await run(async () => {
      await q(supabase.from('events').update({ sections, main_count: sections[0].parties }).eq('id', id))
      setEv((o) => ({ ...o, sections, main_count: sections[0].parties }))
    }, msg)
  }
  function askSplit(i) {
    const sec = secs[i]
    if (sec.parties < 2) return alert('Bagian ini hanya punya 1 party')
    setSplitSel({ i, picked: [], name: `${sec.name} ${secs.filter((x) => x.name.startsWith(sec.name)).length + 1}` })
  }
  function askGroup(i) {
    setSplitSel({ i, mode: 'group', picked: [], name: secs[i].lanes.length ? '' : 'MID' })
  }
  /** jadikan party terpilih satu grup (MID / ATAS / BAWAH ...) di dalam bagian; party disusun berurutan per grup */
  function applyLanes(i, newLanes, msg) {
    const sec = secs[i]
    const all = Array.from({ length: sec.parties }, (_, k) => sec.from + k)
    const grouped = new Set(newLanes.flatMap((l) => l.ps))
    const rest = all.filter((p) => !grouped.has(p))
    const secOrder = [...newLanes.flatMap((l) => l.ps), ...rest]
    const next = secs.map((x, k) => (k === i ? { ...x, lanes: newLanes.map((l) => ({ name: l.name, parties: l.ps.length })) } : x))
    if (secOrder.every((p, k) => p === all[k])) return saveSections(rawSections(next), msg)
    const order = [
      ...secs.slice(0, i).flatMap((x) => Array.from({ length: x.parties }, (_, k) => x.from + k)),
      ...secOrder,
      ...secs.slice(i + 1).flatMap((x) => Array.from({ length: x.parties }, (_, k) => x.from + k)),
    ]
    applyOrder(order, rawSections(next), msg)
  }
  function doGroup() {
    const { i, picked, name } = splitSel
    if (!picked.length) return alert('Pilih minimal 1 party')
    if (!name.trim()) return alert('Isi nama grup, mis. MID / ATAS / BAWAH')
    const lanes = laneGroups(secs[i]).filter((l) => l.name !== null)
    const newLanes = lanes.map((l) => ({ ...l, ps: l.ps.filter((p) => !picked.includes(p)) })).filter((l) => l.ps.length)
    newLanes.push({ name: name.trim(), ps: [...picked].sort((a, b) => a - b) })
    setSplitSel((o) => ({ ...o, picked: [], name: '' }))
    applyLanes(i, newLanes, `Grup "${name.trim()}" dibuat (${picked.length} party)`)
  }
  function removeLane(i, k) {
    const lanes = laneGroups(secs[i]).filter((l) => l.name !== null)
    const name = lanes[k].name
    applyLanes(i, lanes.filter((_, j) => j !== k), `Grup "${name}" dihapus (partynya tetap)`)
  }
  function renameLane(i, k) {
    const lanes = laneGroups(secs[i]).filter((l) => l.name !== null)
    const name = prompt('Nama grup:', lanes[k].name)
    if (!name?.trim()) return
    lanes[k] = { ...lanes[k], name: name.trim() }
    applyLanes(i, lanes, 'Nama grup diubah')
  }
  const selMark = (p, mode) =>
    setSplitSel((o) => {
      if (!o) return o
      const has = o.picked.includes(p)
      if (mode === 'add' && !has) return { ...o, picked: [...o.picked, p] }
      if (mode === 'remove' && has) return { ...o, picked: o.picked.filter((x) => x !== p) }
      return o
    })
  function doSplit() {
    const { i, picked, name } = splitSel
    const sec = secs[i]
    if (!picked.length || picked.length >= sec.parties) return alert('Pilih minimal 1 party, dan sisakan minimal 1 party di bagian lama')
    if (!name.trim()) return alert('Isi nama bagian baru')
    const all = Array.from({ length: sec.parties }, (_, k) => sec.from + k)
    const keep = all.filter((x) => !picked.includes(x))
    const moved = all.filter((x) => picked.includes(x))
    const before = secs.slice(0, i).flatMap((x) => Array.from({ length: x.parties }, (_, k) => x.from + k))
    const after = secs.slice(i + 1).flatMap((x) => Array.from({ length: x.parties }, (_, k) => x.from + k))
    const order = [...before, ...keep, ...moved, ...after]
    const contiguous = keep.every((x, k) => x === sec.from + k)
    const next = [
      ...secs.slice(0, i),
      { ...sec, parties: keep.length, lanes: [] },
      { ...sec, name: name.trim(), parties: moved.length, start: contiguous ? (sec.start || 1) + keep.length : 1, lanes: [] },
      ...secs.slice(i + 1),
    ]
    setSplitSel(null)
    if (contiguous) return saveSections(rawSections(next), `"${sec.name}" dipisah: ${keep.length} + ${moved.length} party`)
    applyOrder(order, rawSections(next), `"${sec.name}" dipisah: ${moved.length} party ke "${name.trim()}"`)
  }
  function askMerge(i) {
    setMergeSel({ i, to: i > 0 ? i - 1 : i + 1 })
  }
  /** gabungkan bagian i ke bagian j (party bagian i masuk di urutan paling bawah bagian j) */
  function doMerge() {
    const { i, to: j } = mergeSel
    setMergeSel(null)
    if (i === j) return
    if (j === i - 1) return saveSections(mergeSection(secs, i), `"${secs[i].name}" digabung ke "${secs[j].name}"`)
    const groups = secs.map((x) => Array.from({ length: x.parties }, (_, k) => x.from + k))
    groups[j] = [...groups[j], ...groups[i]]
    groups[i] = []
    const next = secs.map((x, k) => ({ ...x, parties: groups[k].length })).filter((x) => x.parties > 0)
    applyOrder(groups.flat(), rawSections(next), `"${secs[i].name}" digabung ke "${secs[j].name}"`)
  }


  async function addParty() {
    await run(async () => {
      const n = await rpc('add_party', { p_event_id: id })
      setEv((o) => ({ ...o, party_count: n }))
    }, 'Party baru ditambahkan')
  }

  async function confirmWar() {
    if (!confirm(`Konfirmasi war sekarang?\n\n${attendCount} orang di ${attendNames} akan tercatat HADIR untuk war ${fmtDate(new Date().toISOString())}.\nSusunan party saat ini disimpan ke riwayat.`))
      return
    const sid = await run(() => rpc('confirm_war', { p_board_id: id, p_played_at: new Date().toISOString() }), `War dikonfirmasi: ${attendCount} orang hadir`)
    if (sid) setTab('history')
  }

  async function del() {
    if (
      !confirm(
        isBoard
          ? 'Hapus papan tetap ini beserta susunan party-nya?\n\nRiwayat war yang sudah dikonfirmasi tetap tersimpan di daftar event.'
          : 'Hapus event ini beserta semua data party dan kehadirannya?',
      )
    )
      return
    const ok = await run(async () => {
      await q(supabase.from('events').delete().eq('id', id))
      return true
    }, 'Event dihapus')
    if (ok) navigate('#/events')
  }

  function copyText() {
    const line = (p) => {
      const names = []
      for (let s = 1; s <= size; s++) {
        const su = slotMap.get(`${p}-${s}`)
        const m = su && memberById.get(su.member_id)
        if (m) names.push(m.name)
        else if (reservedOf(p)[s]) names.push(`🔒 ${reservedOf(p)[s]}`)
      }
      const ld = leaderOf(p)
      return names.length || ld ? `**${partyName(p)}**${ld ? ` (👑 ${ld.name})` : ''}: ${names.join(', ') || '—'}` : null
    }
    const lines = [`**${ev.title}**${isBoard ? '' : ` — ${fmtDate(ev.starts_at)}`}`]
    for (const sec of secs) {
      lines.push('', `__${sec.name.toUpperCase()}__ (${sec.count}/${sec.parties * size})`)
      for (let p = sec.from; p <= sec.to; p++) lines.push(line(p))
    }
    if (loose.length) lines.push('', `**Belum dapat party**: ${loose.map((s) => memberById.get(s.member_id)?.name ?? '?').join(', ')}`)
    navigator.clipboard.writeText(lines.filter((l) => l !== null).join('\n')).then(
      () => toast('Susunan party disalin — tinggal paste di Discord'),
      () => toast('Gagal menyalin', 'err'),
    )
  }

  /** jumlah party berisi orang tapi tanpa Healer dalam satu bagian */
  const noHealerIn = (sec) => {
    let n = 0
    for (let p = sec.from; p <= sec.to; p++) {
      const ms = []
      for (let k = 1; k <= size; k++) {
        const su = slotMap.get(`${p}-${k}`)
        const m = su && memberById.get(su.member_id)
        if (m) ms.push(m)
      }
      if (ms.length && !ms.some((m) => m.role === 'Healer')) n++
    }
    return n
  }

  /** party fix yang anggotanya ada di slot-slot ini: [[group, jumlah], ...] */
  const groupsIn = (slots) => {
    const cnt = new Map()
    for (const s of slots) {
      const g = s && groupByMember.get(s.member_id)
      if (g) cnt.set(g.id, [g, (cnt.get(g.id)?.[1] ?? 0) + 1])
    }
    return [...cnt.values()]
  }

  const movingParty = String(dragId ?? '').startsWith('p:') ? Number(String(dragId).slice(2)) : pickedParty
  const memberDrag = dragId != null && !String(dragId).startsWith('p:')
  const partyCard = (p) => {
    const slots = Array.from({ length: size }, (_, j) => slotMap.get(`${p}-${j + 1}`))
    const ms = slots.filter(Boolean).map((s) => memberById.get(s.member_id)).filter(Boolean)
    const roleCount = ROLES.map((r) => [r[0], ms.filter((m) => m.role === r).length]).filter(([, n]) => n)
    const mine = myPartyNos.has(p)
    const rsv = reservedOf(p)
    const nRsv = Object.keys(rsv).filter((k) => Number(k) <= size && !slots[Number(k) - 1]).length
    const noHealer = ms.length > 0 && !ms.some((m) => m.role === 'Healer')
    return (
      <div
        data-leader={leaderOf(p)?.id ?? ''}
        className={`party-card ${mine || iLead(p) ? 'party-mine' : ''} ${leaderOf(p) ? 'party-led' : ''} ${noHealer ? 'party-warn' : ''} ${over === `${p}` ? 'drop-over' : ''} ${movingParty && movingParty !== p ? 'party-swap-target' : ''} ${movingParty === p ? 'party-moving' : ''}`}
        key={p}
        data-swap-label={movingParty && movingParty !== p ? `⇄ Tukar dengan ${partyName(movingParty)}` : undefined}
        {...dropProps(`${p}`, (mid, g, many) => dropInto(mid, p, null, g, many), isAdmin ? (from) => swapParties(from, p) : undefined)}
        onClickCapture={pickedParty && pickedParty !== p ? (e) => {
          e.stopPropagation()
          e.preventDefault()
          swapParties(pickedParty, p)
        } : undefined}
        onClick={pickedGroup ? (e) => {
          if (e.target.closest('.group-handle')) return
          const g = pickedGroup
          setPickedGroup(null)
          placeGroup(g, p)
        } : undefined}
      >
        <div className="party-head">
          {isAdmin && (
            <span
              className={`party-grip ${pickedParty === p ? 'is-picked' : ''}`}
              title="Pindah kotak party: seret ke kotak lain (atau klik lalu klik kotak tujuan)"
              {...dragProps(`p:${p}`)}
              onClick={(e) => {
                e.stopPropagation()
                setPickedParty((x) => (x === p ? null : p))
              }}
            >
              ⠿⠿
            </span>
          )}
          {canManageParty(p) ? (
            <input
              key={partyName(p)}
              className="party-name-input"
              defaultValue={partyName(p)}
              title="Klik untuk ganti nama party"
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v !== partyName(p)) renameParty(p, v)
              }}
            />
          ) : (
            <span className="party-name">{partyName(p)}</span>
          )}
          <span className="small muted">
            {ms.length + nRsv}/{size}
          </span>
          {ms.length > 0 &&
            (isAdmin && slots.some((x) => x?.joined_at) ? (
              <button
                type="button"
                className={`join-count join-count-btn ${slots.filter((x) => x?.joined_at).length === ms.length ? 'is-all' : ''}`}
                title="Sudah join party di game · klik untuk hapus centang party ini"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation()
                  resetJoinedParty(p, slots.filter((x) => x?.joined_at))
                }}
              >
                {`✓${slots.filter((x) => x?.joined_at).length}/${ms.length}`}
                <span className="join-x">×</span>
              </button>
            ) : (
              <span
                className={`join-count ${slots.filter((x) => x?.joined_at).length === ms.length ? 'is-all' : ''}`}
                title="Sudah join party di game"
              >
                {`✓${slots.filter((x) => x?.joined_at).length}/${ms.length}`}
              </span>
            ))}
          {canManageParty(p) && (ms.length > 0 || isAdmin) && (
            <button className="party-menu-btn" title="Atur party: keluarkan pemain / kosongkan / hapus party" onClick={(e) => {
              e.stopPropagation()
              setManageParty(p)
            }}>
              ⋯
            </button>
          )}
        </div>
        <LeaderLine
          leader={leaderOf(p)}
          mine={iLead(p)}
          canClaim={placeOpen && myChar && myLeadCount < MAX_LEAD && !leaderOf(p)}
          isAdmin={isAdmin}
          busy={busy}
          onClaim={() => claimLeader(p, myChar)}
          onAssign={() => setLeaderPick(p)}
          onFill={() => setFillParty(p)}
          onRelease={() => releaseLeader(p)}
        />
        <div className="party-meta">{roleCount.length ? roleCount.map(([r, n]) => `${n}${r}`).join(' ') : ' '}</div>
        {noHealer && (
          <div className="party-alert" title="Party ini belum punya Healer (mis. High Priest / Alithea). Tanpa healer party gampang kalah: taruh minimal 1 healer.">
            ⚠ Tidak ada healer
          </div>
        )}
        {groupsIn(slots).map(([g, n]) => {
          const movable = canMoveGroup(g)
          // hanya anggota party fix yang ada di party INI yang ikut dipindah (yang di party lain tetap di tempatnya)
          const ids = slots.filter((x) => x && groupByMember.get(x.member_id)?.id === g.id).map((x) => x.member_id)
          const key = `p${p}-g${g.id}`
          const active = pickedBench?.gid === key
          const dragKey = `b:${ids.join(',')}`
          return (
            <button
              key={g.id}
              type="button"
              className={`group-handle ${movable ? 'draggable' : ''} ${active ? 'is-picked' : ''} ${dragId === dragKey ? 'is-dragging' : ''}`}
              style={{ '--g': groupColor(g.id) }}
              disabled={!movable}
              title={movable ? `Seret, atau klik lalu klik party tujuan, untuk memindah ${n} anggota party fix di party ini` : `Party fix: ${g.name}`}
              onClick={() => {
                setPicked(null)
                setPickedGroup(null)
                setPickedBench(active ? null : { gid: key, ids })
              }}
              {...(movable ? dragProps(dragKey) : {})}
            >
              <span className="grip">⠿</span>
              {g.name}
              <span className="group-chip-n">
                {n}
                {(g.group_members?.length ?? n) > n ? `/${g.group_members.length}` : ''}
              </span>
            </button>
          )
        })}
        <ul className="slots">
          {slots.map((s, j) => {
            const slotNo = j + 1
            if (!s && rsv[slotNo])
              return (
                <li key={slotNo}>
                  <div className="slot slot-reserved" title={`🔒 ${rsv[slotNo]}`}>
                    <span className="lock">🔒</span>
                    <span className="slot-info">
                      <span className="slot-name notranslate">{rsv[slotNo]}</span>
                      <span className="small muted reserved-tag">booking</span>
                    </span>
                    {canReserve && (
                      <button className="icon-btn" title="Buka slot" disabled={busy} onClick={() => unreserve(p, slotNo)}>
                        ✕
                      </button>
                    )}
                  </div>
                </li>
              )
            if (!s)
              return (
                <li key={slotNo} className={canReserve ? 'slot-row' : undefined}>
                  <button
                    className={`slot slot-empty ${picked || pickedGroup || memberDrag ? 'slot-target' : ''} ${over === `${p}-${slotNo}` ? 'drop-over' : ''}`}
                    disabled={busy || (!isAdmin && !isOpen)}
                    onClick={() => onEmptySlot(p, slotNo)}
                    {...dropProps(`${p}-${slotNo}`, (mid, g, many) => dropInto(mid, p, slotNo, g, many))}
                  >
                    {memberDrag ? 'Lepas di sini' : picked || pickedGroup ? 'Pindah ke sini' : canManageParty(p) ? '+ Isi' : placeOpen ? '+ Gabung' : '—'}
                  </button>
                  {canReserve && !dragId && !picked && !pickedGroup && (
                    <button className="slot-lock" title="Tutup slot (booking untuk pemain lain)" disabled={busy} onClick={() => reserve(p, slotNo)}>
                      🔒
                    </button>
                  )}
                </li>
              )
            return (
              <li key={slotNo}>
                <SlotFilled
                  m={memberById.get(s.member_id)}
                  officer={usePzRank && pzOfficers.has(s.member_id)}
                  pzLock={usePzRank && pzLocked.has(s.member_id)}
                  dmgRank={usePzRank ? dpsRank.get(s.member_id) : undefined}
                  group={groupByMember.get(s.member_id)}
                  mine={myIds.has(s.member_id)}
                  picked={picked === s.member_id}
                  dragging={dragId === s.member_id}
                  drag={canEdit(s.member_id, p) ? dragProps(s.member_id) : null}
                  drop={canEdit(s.member_id, p) ? dropProps(`${p}-${slotNo}`, (mid) => mid && swapWith(mid, s.member_id)) : null}
                  over={over === `${p}-${slotNo}` && dragId && dragId !== s.member_id}
                  swapTarget={!!picked && picked !== s.member_id && canEdit(s.member_id, p)}
                  joined={!!s.joined_at}
                  canCheck={canCheckJoined(s.member_id, p)}
                  onToggleJoined={() => toggleJoined(s)}
                  onSwap={() => swapWith(picked, s.member_id)}
                  editable={canEdit(s.member_id, p)}
                  onPick={() => setPicked(picked === s.member_id ? null : s.member_id)}
                  onRemove={() => leave(s.member_id)}
                />
              </li>
            )
          })}
        </ul>
        {slots.some(Boolean) && (
          <div className="party-cp" title="Total CP (Gear Score) semua pemain di party ini">
            <span>Total CP</span>
            <b>{fmtNum(slots.reduce((a, x) => a + (x ? memberById.get(x.member_id)?.gear_score || 0 : 0), 0))}</b>
          </div>
        )}
      </div>
    )
  }

  // papan Guild League hanya untuk akun yang sudah mengklaim karakter guild
  if (ev.mode === 'guild_league' && !isMod && !canSeeGL)
    return (
      <div className="locked-board card">
        <div className="lock-icon">🔒</div>
        <h2>Guild League hanya untuk anggota guild</h2>
        {myMembers.length === 0 ? (
          <p className="muted">
            Akun ini belum punya karakter member guild. Buka <a href="#/me">Akun saya</a> lalu isi data karakter Anda.
            {glAccess === 'import' ? ' Papan baru terbuka setelah karakter Anda tercatat di daftar member guild oleh moderator.' : ' Setelah itu papan Guild League, susunan party, dan strategi perang bisa dibuka.'}
          </p>
        ) : (
          <p className="muted">
            Karakter Anda belum tercatat di daftar member guild. Papan Guild League terbuka setelah moderator mengimport daftar member yang
            memuat karakter Anda.
          </p>
        )}
        <a className="btn btn-gold" href="#/me">
          Buka Akun saya
        </a>
      </div>
    )

  // "Belum dapat party": anggota party fix yang sama dikumpulkan supaya bisa dipindah bersama
  const benchBlocks = (() => {
    const byG = new Map()
    const solo = []
    for (const s of loose) {
      const g = groupByMember.get(s.member_id)
      if (g) (byG.get(g.id) ?? byG.set(g.id, { g, items: [] }).get(g.id)).items.push(s)
      else solo.push(s)
    }
    const out = []
    for (const b of byG.values()) {
      if (b.items.length < 2) solo.push(...b.items)
      else {
        const ids = b.items.map((s) => s.member_id)
        out.push({ ...b, ids, movable: ids.some((x) => canEdit(x)) })
      }
    }
    if (solo.length) out.push({ g: null, items: solo })
    return out
  })()
  const benchItem = (s) => (
    <li key={s.id}>
      <SlotFilled
        m={memberById.get(s.member_id)}
        officer={usePzRank && pzOfficers.has(s.member_id)}
                  pzLock={usePzRank && pzLocked.has(s.member_id)}
                  dmgRank={usePzRank ? dpsRank.get(s.member_id) : undefined}
        group={groupByMember.get(s.member_id)}
        mine={myIds.has(s.member_id)}
        picked={picked === s.member_id}
        drag={canEdit(s.member_id) ? dragProps(s.member_id) : null}
        editable={canEdit(s.member_id)}
        onPick={() => {
          setPickedBench(null)
          setPicked(picked === s.member_id ? null : s.member_id)
        }}
        onRemove={() => leave(s.member_id)}
      />
    </li>
  )

  return (
    <div style={{ '--mode': mode.color }}>
      {ev.parent_id ? (
        <a href={`#/event/${ev.parent_id}`} className="back">
          ← Papan {mode.label}
        </a>
      ) : (
        <a href="#/events" className="back">
          ← Semua event
        </a>
      )}
      <div className="page-head event-head">
        <div>
          <div className="row gap-sm">
            <span className={`mode-tag ${mode.custom ? 'notranslate' : ''}`}>{mode.label}</span>
            {isBoard ? (
              <span className="pill pill-gold">Papan tetap</span>
            ) : (
              <span className={`status status-${ev.status}`}>{ev.parent_id ? 'Riwayat war' : STATUS_LABEL[ev.status]}</span>
            )}
            {isBoard && !isOpen && <span className={`status status-${ev.status}`}>{STATUS_LABEL[ev.status]}</span>}
            {isOpen && !selfPlace && (
              <span className="status status-locked" title="Member hanya bisa mendaftar; moderator yang menempatkan ke party">
                Moderator yang atur party
              </span>
            )}
            {ev.one_per_account && <span className="pill">1 akun = 1 karakter</span>}
            {isOwner && <span className="pill pill-gold">Party buatan Anda</span>}
          </div>
          <h1>
            {ev.title}
            <span className={`live-dot ${live ? 'on' : ''}`} title={live ? 'Live: perubahan orang lain langsung muncul' : 'Menyambungkan…'}>
              {live ? 'LIVE' : '…'}
            </span>
          </h1>
          {!isBoard && <p className="muted">{fmtDate(ev.starts_at)}</p>}
          {isOwner && (
            <p className="muted small">
              Anda pembuat party ini: Anda bisa mengatur semua slot, menutup slot (🔒) untuk pemain dari guild lain, mengunci,
              mengubah, atau menghapusnya.
            </p>
          )}
          {isBoard && (
            <p className="muted">Susunan tetap yang dipakai setiap war. Kehadiran dan keaktifan dicatat lewat menu Aktivitas GL.</p>
          )}
          {ev.notes && <p className="note">📌 {ev.notes}</p>}
        </div>
        <div className="row gap-sm wrap">
          {isBoard && ev.mode === 'guild_league' && (
            <button className={`btn ${tab === 'strategy' ? 'btn-gold' : 'btn-strat'}`} onClick={() => setTab(tab === 'strategy' ? 'party' : 'strategy')}>
              {tab === 'strategy' ? '← Kembali ke susunan party' : '🗺 Strategi perang'}
            </button>
          )}
          {canShot && (
            <button className="btn btn-ghost" onClick={() => setShotOpen(true)} title="Baca nama dari screenshot layar party di game">
              📷 Isi dari screenshot
            </button>
          )}
          <button className="btn btn-ghost" onClick={copyText}>
            Salin untuk Discord
          </button>
          {isAdmin && signups.some((x) => x.party_no && x.joined_at) && (
            <button className="btn btn-ghost mod-only" disabled={busy} onClick={resetJoined} title="Khusus moderator · hapus semua centang ✓ sudah join di game">
              {`☐ Uncheck semua (${signups.filter((x) => x.party_no && x.joined_at).length})`}
            </button>
          )}
          {isAdmin && signups.length > 0 && (
            <button className="btn btn-ghost btn-clear-board mod-only" onClick={() => setClearAsk(true)} title="Khusus moderator · Kosongkan semua party supaya semua bisa daftar ulang">
              🧹 Kosongkan papan
            </button>
          )}
          {isAdmin && (
            <>
              <label
                className={`switch-pill mod-only ${selfPlace ? 'is-on' : ''}`}
                title="Khusus moderator · Nyala: member boleh mengatur party sendiri. Mati: hanya moderator yang mengatur party."
              >
                <input type="checkbox" checked={selfPlace} disabled={busy} onChange={(e) => setSelfPlace(e.target.checked)} />
                <span className="switch-track">
                  <span className="switch-knob" />
                </span>
                <span className="switch-text">{selfPlace ? 'Member atur party' : 'Hanya moderator'}</span>
              </label>
              <select value={ev.status} onChange={(e) => setStatus(e.target.value)} className="select-sm mod-only" title="Khusus moderator · Status event">
                {Object.entries(STATUS_LABEL)
                  .filter(([k]) => !isBoard || k !== 'done')
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
              <button className="btn btn-ghost mod-only" title="Khusus moderator" onClick={() => setEditing((v) => !v)}>
                Ubah
              </button>
              {isAdmin && (
                <button className={`btn mod-only ${arranging ? 'btn-primary' : 'btn-ghost'}`} title="Susun urutan party & bagian" onClick={() => setArranging((v) => !v)}>
                  🧩 Susun
                </button>
              )}
              {(!isBoard || isMod) && (
                <button className="btn btn-danger mod-only" title="Khusus moderator" onClick={del}>
                  Hapus
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {arranging && isAdmin && (
        <div className="card arrange-panel">
          <div className="row gap-sm">
            <h3 className="grow">🧩 Susun party</h3>
            <button className="btn btn-ghost btn-sm" onClick={() => setArranging(false)}>Tutup</button>
          </div>
          <p className="muted small">Isi party (pemain, leader, nama) ikut pindah. Bisa dibatalkan dengan ↶ Batalkan.</p>
          <div className="row gap-sm wrap">
            <span>Pindahkan</span>
            <select value={mvFrom} onChange={(e) => setMvFrom(Number(e.target.value))}>
              {Array.from({ length: ev.party_count }, (_, i) => (
                <option key={i} value={i + 1}>{`${i + 1}. ${partyName(i + 1)}`}</option>
              ))}
            </select>
            <span>ke posisi</span>
            <select value={mvTo} onChange={(e) => setMvTo(Number(e.target.value))}>
              {Array.from({ length: ev.party_count }, (_, i) => (
                <option key={i} value={i + 1}>{`${i + 1} (sekarang ${partyName(i + 1)} · ${secs.find((x) => i + 1 >= x.from && i + 1 <= x.to)?.name ?? ''})`}</option>
              ))}
            </select>
            <button className="btn btn-primary btn-sm" disabled={busy || mvFrom === mvTo} onClick={() => moveParty(mvFrom, mvTo)} title="Party lain di antaranya bergeser satu">
              Pindah (geser)
            </button>
            <button className="btn btn-ghost btn-sm" disabled={busy || mvFrom === mvTo} onClick={() => swapParties(mvFrom, mvTo)} title="Hanya dua party ini yang bertukar">
              Tukar
            </button>
          </div>
          {ev.party_count < 60 && (
            <div className="row gap-sm">
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={addParty}>
                {`+ Tambah 1 party kosong di "${secs[secs.length - 1]?.name}"`}
              </button>
              <span className="small muted">Pindahkan ke bagian lain lewat kolom Bagian di bawah. Hapus party: tombol 🗑 di kotak party.</span>
            </div>
          )}
          <div className="arrange-list">
            <span className="small muted">Daftar party: pilih bagian tujuan di kolom kanan, atau geser ↑ ↓.</span>
            <table className="table compact">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Party</th>
                  <th>Leader</th>
                  <th className="num">Isi</th>
                  <th>Bagian</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {secs.flatMap((sec, si) =>
                  Array.from({ length: sec.parties }, (_, k) => {
                    const pn = sec.from + k
                    const pt = parties.find((x) => x.party_no === pn)
                    const n = signups.filter((x) => x.party_no === pn).length
                    return (
                      <tr key={pn} className={k === 0 ? 'sec-first' : ''}>
                        <td className="muted">{pn}</td>
                        <td><b>{partyName(pn)}</b></td>
                        <td className="small">{pt?.leader_member_id ? memberById.get(pt.leader_member_id)?.name ?? '' : ''}</td>
                        <td className="num small">{`${n}/${size}`}</td>
                        <td>
                          <select value={si} disabled={busy} onChange={(e) => movePartyToSection(pn, Number(e.target.value))}>
                            {secs.map((x, j) => (
                              <option key={j} value={j}>{x.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="actions">
                          <button className="btn btn-ghost btn-sm" disabled={busy || pn === 1} title="Naik satu (tukar dengan party di atasnya)" onClick={() => nudgeParty(pn, -1)}>↑</button>
                          <button className="btn btn-ghost btn-sm" disabled={busy || pn === ev.party_count} title="Turun satu (tukar dengan party di bawahnya)" onClick={() => nudgeParty(pn, 1)}>↓</button>
                        </td>
                      </tr>
                    )
                  }),
                )}
              </tbody>
            </table>
          </div>
          <div className="arrange-secs">
            <span className="small muted">Urutan bagian (seluruh isi bagian ikut pindah):</span>
            {secs.map((sec, i) => (
              <div key={sec.from} className="arrange-sec">
                <b>{sec.name}</b>
                <span className="small muted">{`party ${sec.from}–${sec.to} · ${sec.count} orang`}</span>
                <button className="btn btn-ghost btn-sm" disabled={busy || i === 0} onClick={() => moveSection(i, -1)} title="Naikkan bagian ini">↑</button>
                <button className="btn btn-ghost btn-sm" disabled={busy || i === secs.length - 1} onClick={() => moveSection(i, 1)} title="Turunkan bagian ini">↓</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {editing && (
        <EventForm
          initial={ev}
          onDone={() => {
            setEditing(false)
            load()
          }}
        />
      )}

      <div className="stat-row">
        {secs.map((sec, i) => (
          <div key={sec.from} className={`stat ${i === 0 ? 'stat-green' : 'stat-gold'}`}>
            <div className="stat-value">
              {sec.count}
              <span className="stat-of">/{sec.parties * size}</span>
            </div>
            <div className="stat-label">
              {`${sec.name} (${sec.parties} party)`}
            </div>
            <div className="meter">
              <div className="meter-fill" style={{ width: `${Math.min(100, (sec.count / (sec.parties * size || 1)) * 100)}%` }} />
            </div>
          </div>
        ))}
        {loose.length > 0 && (
          <div className="stat">
            <div className="stat-value">{loose.length}</div>
            <div className="stat-label">Belum dapat party</div>
          </div>
        )}
        <div className="stat">
          <div className="stat-value">{notJoined.length}</div>
          <div className="stat-label">Belum bergabung</div>
        </div>
        {(() => {
          const inParty = signups.filter((x) => x.party_no)
          const ok = inParty.filter((x) => x.joined_at).length
          return (
            <div className={`stat stat-joined ${inParty.length && ok === inParty.length ? 'stat-green' : ''}`}>
              <div className="stat-value">
                {ok}
                <span className="stat-of">/{inParty.length}</span>
              </div>
              <div className="stat-label">✓ Sudah join di game</div>
              <div className="meter">
                <div className="meter-fill" style={{ width: `${inParty.length ? (ok / inParty.length) * 100 : 0}%` }} />
              </div>
              {isAdmin && ok > 0 && (
                <button className="btn btn-ghost btn-sm stat-reset" disabled={busy} onClick={resetJoined}>
                  Hapus semua centang
                </button>
              )}
            </div>
          )
        })()}
      </div>

      <div className="tabs">
        <button className={tab === 'party' ? 'active' : ''} onClick={() => setTab('party')}>
          Susunan party
        </button>
        {isBoard && ev.mode === 'guild_league' && (
          <button className={tab === 'strategy' ? 'active' : ''} onClick={() => setTab('strategy')}>
            🗺 Strategi perang
          </button>
        )}
        {isBoard ? (
          <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
            Riwayat war & kehadiran
          </button>
        ) : isCustom ? null : (
          <button className={tab === 'attendance' ? 'active' : ''} onClick={() => setTab('attendance')}>
            Kehadiran
          </button>
        )}
      </div>

      {tab === 'attendance' && <Attendance ev={ev} signups={signups} onChanged={load} />}
      {tab === 'history' && <WarHistory board={ev} />}
      {tab === 'strategy' && (
        <StrategyBoard
          ev={ev}
          secs={secs}
          size={size}
          parties={parties}
          signups={signups}
          memberById={memberById}
          partyName={partyName}
          leaderOf={leaderOf}
          canEdit={isMod || myLeadCount > 0}
          toast={toast}
          user={user}
        />
      )}

      {tab === 'party' && (
        <>
          <div className="toolbar card">
            {myMembers.length > 0 ? (
              <>
                <label className="row gap-sm">
                  <span className="muted small">Karakter saya</span>
                  <select value={myChar ?? ''} onChange={(e) => {
                    setMyChar(Number(e.target.value))
                    setActiveId(Number(e.target.value))
                  }}>
                    {myMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {m.class}
                      </option>
                    ))}
                  </select>
                </label>
                {myGroup && <GroupChip g={myGroup} count={myGroup.group_members?.length} />}
                {myLeadCount > 0 && (
                  <span className="pill pill-gold" title="Party yang Anda pimpin di papan ini">
                    👑 Memimpin {myLeadCount}/{MAX_LEAD}
                  </span>
                )}
                <span className="small muted">
                  {mySignup
                    ? mySignup.party_no && mySignup.party_no <= ev.party_count
                      ? selfPlace
                        ? `Anda di ${partyName(mySignup.party_no)}. Anda bisa mengatur party ini.`
                        : `Anda di ${partyName(mySignup.party_no)}. Moderator yang mengatur party.`
                      : selfPlace
                        ? 'Anda belum dapat party. Klik slot kosong.'
                        : 'Anda sudah terdaftar. Moderator yang akan menempatkan Anda ke party.'
                    : !isOpen
                      ? 'Party dikunci admin.'
                      : !selfPlace
                        ? 'Moderator yang mengatur party di papan ini. Daftar dulu, nanti moderator menempatkan Anda.'
                      : myGroup
                        ? 'Klik slot kosong: seluruh party fix akan masuk bersama.'
                        : 'Klik slot kosong, atau gabung otomatis.'}
                </span>
                <div className="grow" />
                {isOpen && !selfPlace && !mySignup && (
                  <button className="btn btn-gold btn-sm" disabled={busy} onClick={() => join(myChar, null, null, 'Terdaftar. Tunggu moderator menempatkan Anda ke party.')}>
                    Daftar ikut
                  </button>
                )}
                {placeOpen && (!mySignup || myGroup) && (
                  <button className="btn btn-gold btn-sm" disabled={busy} onClick={() => autoJoin(myChar)}>
                    {myGroup ? (mySignup ? 'Rapikan party fix' : 'Gabung bersama party fix') : 'Gabung otomatis'}
                  </button>
                )}
                {mySignup && (canEdit(myChar) || (isOpen && !selfPlace && !(mySignup.party_no && mySignup.party_no <= ev.party_count))) && (
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => leave(myChar)}>
                    Batal ikut
                  </button>
                )}
              </>
            ) : (
              <span className="small">
                {isMonitor ? (
                  'Moderator Monitoring: hanya mengelola, tidak ikut party.'
                ) : (
                  <>
                    Anda belum punya karakter. <a href="#/me">Daftarkan di Akun saya</a>.
                  </>
                )}
              </span>
            )}
          </div>

          {pickedGroup && (
            <div className="banner banner-gold">
              Memindahkan seluruh party fix <b>{pickedGroup.name}</b> ({pickedGroup.group_members?.length} orang): klik party tujuan.
              Lebih dari 5 orang akan dipecah ke party berikutnya.
              <button className="btn btn-ghost btn-sm" onClick={() => setPickedGroup(null)}>
                Batal
              </button>
            </div>
          )}

          {picked && (
            <div className="banner banner-gold">
              Memindahkan <b>{memberById.get(picked)?.name}</b>: klik slot kosong tujuan.
              <button className="btn btn-ghost btn-sm" onClick={() => setPicked(null)}>
                Batal
              </button>
            </div>
          )}

          <div className="event-layout">
            <div className="event-main">
              {loose.length > 0 && (
                <div className="card bench-card">
                  <h3>Belum dapat party · {loose.length}</h3>
                  <p className="muted small">Sudah mendaftar, menunggu slot. Party fix dikelompokkan: seret nama grup ke party, atau klik nama grup lalu slot kosong.</p>
                  <ul className="bench">
                    {benchBlocks.map((blk) =>
                      blk.g ? (
                        <li key={`bg${blk.g.id}`} className={`bench-group ${pickedBench?.gid === blk.g.id ? 'is-picked' : ''}`} style={{ '--g': groupColor(blk.g.id) }}>
                          <div
                            className={`bench-group-head ${blk.movable ? 'draggable' : ''} ${dragId === `b:${blk.ids.join(',')}` ? 'is-dragging' : ''}`}
                            {...(blk.movable ? dragProps(`b:${blk.ids.join(',')}`) : {})}
                            title="Seret atau klik nama grup, lalu klik party tujuan, untuk memindah mereka bersama"
                          >
                            <button
                              type="button"
                              className="side-group-name side-group-btn notranslate"
                              disabled={busy || !blk.movable}
                              onClick={() => {
                                setPicked(null)
                                setPickedBench(pickedBench?.gid === blk.g.id ? null : { gid: blk.g.id, ids: blk.ids })
                              }}
                            >
                              ⠿ {blk.g.name}
                            </button>
                            <span className="small muted">{`${blk.ids.length} orang · party fix`}</span>
                            {pickedBench?.gid === blk.g.id && <span className="small gold">Klik slot kosong di party tujuan</span>}
                          </div>
                          <ul className="bench">{blk.items.map(benchItem)}</ul>
                        </li>
                      ) : (
                        blk.items.map(benchItem)
                      ),
                    )}
                  </ul>
                </div>
              )}

              {GUILD.pzFormula && isMod && isBoard && ev.mode === 'polarity_zone' && (
                <PzFormula ev={ev} secs={secs} onApplied={() => Promise.all([loadSignups(), loadParties()])} onResult={setPzPicks}
                  partyOptions={Array.from({ length: ev.party_count }, (_, i) => ({ no: i + 1, name: partyName(i + 1) }))}
                  boardParty={new Map([...slotMap.values()].map((x) => [x.member_id, x.party_no]))}
                />
              )}

              {secs.map((sec, i) => (
                <section key={sec.from}>
                  <h2 className="section-title">
                    {`${sec.name} · ${sec.count}/${sec.parties * size}`}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm shot-btn"
                      disabled={!!shooting}
                      title="Ambil foto roster bagian ini (tanpa tombol) untuk dibagikan"
                      onClick={(e) => photoSection(e.currentTarget.closest('section'), sec.name)}
                    >
                      {shooting === sec.name ? '⏳ Memotret…' : `📸 Foto ${sec.name}`}
                    </button>
                    {isAdmin && (
                      <>
                        <button type="button" className="btn btn-ghost btn-sm shot-btn" disabled={busy} title="Kelompokkan party di bagian ini (mis. MID / ATAS / BAWAH)" onClick={() => askGroup(i)}>
                          🗂 Grup
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm shot-btn" disabled={busy} title="Pisah bagian ini jadi dua (isi party tidak berubah)" onClick={() => askSplit(i)}>
                          ✂ Pisah
                        </button>
                        {secs.length > 1 &&
                          (mergeSel?.i === i ? (
                            <span className="merge-pick shot-btn">
                              <span className="small">Gabung ke</span>
                              <select value={mergeSel.to} onChange={(e) => setMergeSel((o) => ({ ...o, to: Number(e.target.value) }))}>
                                {secs.map((x, j) => (j === i ? null : <option key={j} value={j}>{x.name}</option>))}
                              </select>
                              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={doMerge}>OK</button>
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMergeSel(null)}>Batal</button>
                            </span>
                          ) : (
                            <button type="button" className="btn btn-ghost btn-sm shot-btn" disabled={busy} title="Gabungkan bagian ini ke bagian lain (pilih tujuannya)" onClick={() => askMerge(i)}>
                              ⤴ Gabung
                            </button>
                          ))}
                      </>
                    )}
                    {isBoard && sec.attend && <span className="section-tag">dihitung hadir</span>}
                    {noHealerIn(sec) > 0 && <span className="section-tag warn" title="Jumlah party di bagian ini yang belum punya Healer. Party-nya ditandai merah di papan.">⚠ {noHealerIn(sec)} party tanpa healer</span>}
                  </h2>
                  {splitSel?.i === i && (
                    <div className="banner banner-gold split-bar">
                      <span>
                        {splitSel.mode === 'group' ? '🗂 Pilih party untuk satu grup: ' : '✂ Pilih party yang mau dipisah: '}
                        <b>klik</b>
                        {' atau '}
                        <b>tahan & seret</b>
                        {splitSel.mode === 'group'
                          ? ` di daftar ini atau di kotak party. Terpilih ${splitSel.picked.length} party → jadi grup baru di "${sec.name}". Ulangi untuk grup berikutnya.`
                          : ` di daftar ini atau di kotak party. Terpilih ${splitSel.picked.length} party → jadi bagian baru.`}
                      </span>
                      <div className="split-chips" onMouseLeave={() => {}}>
                        {Array.from({ length: sec.parties }, (_, j) => {
                          const pn = sec.from + j
                          const on = splitSel.picked.includes(pn)
                          const lead = parties.find((x) => x.party_no === pn)?.leader_member_id
                          return (
                            <button
                              key={pn}
                              type="button"
                              className={`split-chip ${on ? 'is-sel' : ''}`}
                              onMouseDown={(e) => {
                                e.preventDefault()
                                dragSelRef.current = on ? 'remove' : 'add'
                                selMark(pn, dragSelRef.current)
                              }}
                              onMouseEnter={() => dragSelRef.current && selMark(pn, dragSelRef.current)}
                              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && selMark(pn, on ? 'remove' : 'add')}
                            >
                              {on ? '✓ ' : ''}
                              {partyName(pn)}
                              {lead ? <span className="muted">{` · ${memberById.get(lead)?.name ?? ''}`}</span> : null}
                            </button>
                          )
                        })}
                      </div>
                      {splitSel.mode === 'group' && sec.lanes.length > 0 && (
                        <div className="lane-list">
                          <span className="small muted">Grup sekarang:</span>
                          {laneGroups(sec)
                            .filter((l) => l.name !== null)
                            .map((l, k) => (
                              <span key={k} className="lane-chip">
                                <b>{l.name}</b>
                                <span className="muted">{` ${l.ps.length} party`}</span>
                                <button type="button" title="Ganti nama" disabled={busy} onClick={() => renameLane(i, k)}>✎</button>
                                <button type="button" title="Hapus grup (party tetap)" disabled={busy} onClick={() => removeLane(i, k)}>✕</button>
                              </span>
                            ))}
                        </div>
                      )}
                      {splitSel.mode === 'group' && (
                        <div className="lane-presets">
                          {['MID', 'ATAS', 'BAWAH', 'DEF', 'ROAM'].map((n) => (
                            <button key={n} type="button" className={`btn btn-sm ${splitSel.name === n ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSplitSel((o) => ({ ...o, name: n }))}>
                              {n}
                            </button>
                          ))}
                        </div>
                      )}
                      <input value={splitSel.name} onChange={(e) => setSplitSel((o) => ({ ...o, name: e.target.value }))} placeholder={splitSel.mode === 'group' ? 'Nama grup, mis. MID' : 'Nama bagian baru'} />
                      {splitSel.mode !== 'group' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => setSplitSel((o) => ({ ...o, picked: Array.from({ length: Math.floor(sec.parties / 2) }, (_, k) => sec.to - k).reverse() }))}>
                          Separuh bawah
                        </button>
                      )}
                      {splitSel.mode === 'group' ? (
                        <button className="btn btn-primary btn-sm" disabled={busy || !splitSel.picked.length} onClick={doGroup}>
                          Buat grup
                        </button>
                      ) : (
                        <button className="btn btn-primary btn-sm" disabled={busy || !splitSel.picked.length || splitSel.picked.length >= sec.parties} onClick={doSplit}>
                          Pisah
                        </button>
                      )}
                      <button className="btn btn-ghost btn-sm" onClick={() => setSplitSel(null)}>
                        {splitSel.mode === 'group' ? 'Selesai' : 'Batal'}
                      </button>
                    </div>
                  )}
                  {laneGroups(sec).map((lane, li, arr) => (
                    <div key={li} className={sec.lanes.length ? 'lane-block' : ''}>
                      {sec.lanes.length > 0 && (
                        <div className="lane-title">
                          <span>{lane.name ?? 'Lainnya'}</span>
                          <span className="muted">{`${lane.ps.reduce((a, pn) => a + signups.filter((x) => x.party_no === pn).length, 0)}/${lane.ps.length * size}`}</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm shot-btn lane-shot"
                            disabled={!!shooting}
                            title={`Foto grup ${lane.name ?? 'Lainnya'} saja`}
                            onClick={(e) => photoSection(e.currentTarget.closest('.lane-block'), `${sec.name} · ${lane.name ?? 'Lainnya'}`)}
                          >
                            📸
                          </button>
                        </div>
                      )}
                      <div className={`party-grid compact ${i > 0 || li > 0 ? 'sub-grid' : ''} ${splitSel?.i === i ? 'split-mode' : ''}`} style={balancedCols(arr.length > 1 ? Math.max(...arr.map((x) => x.ps.length)) : sec.parties)}>
                        {lane.ps.map((pn) => {
                          if (splitSel?.i !== i) return partyCard(pn)
                          const on = splitSel.picked.includes(pn)
                          return (
                            <div key={pn} className={`split-wrap ${on ? 'is-sel' : ''}`}>
                              {partyCard(pn)}
                              <div
                                className="split-overlay"
                                onMouseDown={(e) => {
                                  e.preventDefault()
                                  dragSelRef.current = on ? 'remove' : 'add'
                                  selMark(pn, dragSelRef.current)
                                }}
                                onMouseEnter={() => dragSelRef.current && selMark(pn, dragSelRef.current)}
                                onTouchStart={() => {
                                  dragSelRef.current = on ? 'remove' : 'add'
                                  selMark(pn, dragSelRef.current)
                                }}
                                onTouchMove={(e) => {
                                  const t = e.touches[0]
                                  const el = document.elementFromPoint(t.clientX, t.clientY)?.closest('[data-split-p]')
                                  if (el && dragSelRef.current) selMark(Number(el.dataset.splitP), dragSelRef.current)
                                }}
                                data-split-p={pn}
                              >
                                {on ? <span className="split-check">{splitSel.mode === 'group' ? '✓ grup' : '✓ dipisah'}</span> : null}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </section>
              ))}


            </div>

            <NotJoined
              list={notJoined}
              rankOf={usePzRank ? dpsRank : null}
              rankRows={rankRows}
              isAdmin={isAdmin}
              selfPlace={placeOpen}
              busy={busy}
              full={!firstEmpty(1, ev.party_count)}
              onAdd={(mid) => setAddAsk(mid)}
              onAddGroup={(g) => placeGroup(g, null)}
              canDrag={(m) => isAdmin || (placeOpen && (myIds.has(m.id) || myPartyNos.size > 0))}
              dragProps={dragProps}
              dropProps={dropProps('side', dropOut)}
              dropActive={over === 'side'}
              dragging={memberDrag ? dragId : null}
            />
          </div>
        </>
      )}

      {fillParty && (
        <FillPartyModal
          title={partyName(fillParty)}
          free={size - [...slotMap.values()].filter((x) => x.party_no === fillParty).length}
          groups={groups}
          myIds={myIds}
          isAdmin={isAdmin}
          memberById={memberById}
          onGroup={(g) => {
            const p = fillParty
            setFillParty(null)
            placeGroup(g, p)
          }}
          onManual={() => {
            const p = fillParty
            setFillParty(null)
            const e = firstEmpty(p, p)
            if (e) setPickerSlot({ party_no: p, slot_no: e.s })
            else toast(`${partyName(p)} sudah penuh`, 'err')
          }}
          onClose={() => setFillParty(null)}
        />
      )}

      {leaderPick && (
        <MemberPicker
          title={`Tunjuk leader ${partyName(leaderPick)}`}
          excludeIds={new Set()}
          onClose={() => setLeaderPick(null)}
          onPick={(memberId) => {
            const p = leaderPick
            setLeaderPick(null)
            claimLeader(p, memberId)
          }}
        />
      )}

      {shotOpen && (
        <ScreenshotFill
          ev={ev}
          secs={secs}
          size={size}
          partyName={partyName}
          members={members}
          memberById={memberById}
          signups={signups}
          leaderOf={(p) => parties.find((x) => x.party_no === p)?.leader_member_id ?? null}
          toast={toast}
          onBeforeApply={() => beginUndo('Isi dari screenshot')}
          onDone={() => Promise.all([loadSignups(), loadParties()]).catch(() => {})}
          onClose={() => setShotOpen(false)}
        />
      )}

      {groupAsk && (
        <GroupChoiceModal
          ask={groupAsk}
          partyName={partyName(groupAsk.party_no)}
          memberById={memberById}
          onePerAccount={ev.one_per_account}
          onWhole={() => {
            const a = groupAsk
            setGroupAsk(null)
            placeGroup(a.g, a.party_no)
          }}
          onOne={() => {
            const a = groupAsk
            setGroupAsk(null)
            join(a.memberId, a.party_no, a.slot_no)
          }}
          onClose={() => setGroupAsk(null)}
        />
      )}

      {undoStack.length > 0 && <UndoBar stack={undoStack} busy={busy} onUndo={undoLast} onClear={() => setUndoStack([])} />}

      {clearAsk && (
        <ClearBoardModal
          count={signups.length}
          inParty={signups.filter((x) => x.party_no).length}
          leaders={parties.filter((x) => x.leader_member_id).length}
          attend={isBoard && attendCount > 0}
          busy={busy}
          onClose={() => setClearAsk(false)}
          onConfirmWar={() => {
            setClearAsk(false)
            setTab('history')
          }}
          onClear={async (keepLeaders) => {
            beginUndo(`Kosongkan papan (${signups.length} pemain)`)
            const n = await run(async () => {
              const r = await rpc('clear_board', { p_event_id: id, p_keep_leaders: keepLeaders })
              await Promise.all([loadSignups(), loadParties()])
              return r ?? 0
            })
            if (n !== undefined) {
              setClearAsk(false)
              toast(`Papan dikosongkan: ${n} pemain dikeluarkan. Semua bisa daftar ulang.`)
            }
          }}
        />
      )}

      {addAsk && memberById.get(addAsk) && (
        <AddPlayerModal
          m={memberById.get(addAsk)}
          group={groupByMember.get(addAsk)}
          members={members}
          signups={signups}
          memberById={memberById}
          secs={secs}
          partyName={partyName}
          leaderOf={leaderOf}
          freeOf={(p) => {
            const rs = reservedOf(p)
            let n = 0
            for (let k = 1; k <= size; k++) if (!slotMap.has(`${p}-${k}`) && !rs[k]) n++
            return n
          }}
          size={size}
          canPut={(p) => isAdmin || canManageParty(p) || (placeOpen && !leaderOf(p) && myIds.has(addAsk))}
          busy={busy}
          onClose={() => setAddAsk(null)}
          onParty={(p) => {
            const e = firstEmpty(p, p)
            setAddAsk(null)
            if (e) join(addAsk, p, e.s, `${memberById.get(addAsk)?.name} masuk ${partyName(p)}`)
          }}
          onAuto={() => {
            setAddAsk(null)
            autoJoin(addAsk)
          }}
          onBench={() => {
            setAddAsk(null)
            join(addAsk, null, null, `${memberById.get(addAsk)?.name} masuk daftar tunggu`)
          }}
          onGroup={(g) => {
            setAddAsk(null)
            placeGroup(g, null)
          }}
          onPickSlot={() => {
            setPicked(addAsk)
            setAddAsk(null)
            toast('Klik slot kosong di party tujuan')
          }}
        />
      )}

      {manageParty && (
        <ManagePartyModal
          title={partyName(manageParty)}
          slots={Array.from({ length: size }, (_, j) => slotMap.get(`${manageParty}-${j + 1}`)).filter(Boolean)}
          memberById={memberById}
          busy={busy}
          onClose={() => setManageParty(null)}
          onDelete={
            isAdmin && ev.party_count > 1
              ? () => {
                  const p = manageParty
                  setManageParty(null)
                  deleteParty(p)
                }
              : null
          }
          onAdd={() => {
            const p = manageParty
            const e = firstEmpty(p, p)
            setManageParty(null)
            if (e) setPickerSlot({ party_no: p, slot_no: e.s })
            else toast(`${partyName(p)} sudah penuh`, 'err')
          }}
          onRemove={async (ids) => {
            const p = manageParty
            beginUndo(`Keluarkan ${ids.length} pemain dari ${partyName(p)}`)
            const ok = await run(async () => {
              for (const x of ids) await rpc('leave_event', { p_event_id: id, p_member_id: x })
              await loadSignups()
              return ids.length
            })
            if (ok) {
              toast(`${ok} pemain dikeluarkan dari ${partyName(p)}`)
              setManageParty(null)
            }
          }}
        />
      )}
      {pickerSlot && (
        <MemberPicker
          title={`Isi ${partyName(pickerSlot.party_no)} – slot ${pickerSlot.slot_no}`}
          excludeIds={mainIds}
          recommend={usePzRank && pzPicks.length ? pzPicks.map((x) => ({ ...x, label: PZ_REASON[x.reason]?.[0], cls: PZ_REASON[x.reason]?.[1] })) : null}
          priorityGroupIds={
            new Set(
              [...slotMap.values()]
                .filter((x) => x.party_no === pickerSlot.party_no)
                .map((x) => groupByMember.get(x.member_id)?.id)
                .filter(Boolean),
            )
          }
          onPickGroup={(ids) => {
            const p = pickerSlot.party_no
            setPickerSlot(null)
            moveMany(ids, p)
          }}
          onClose={() => setPickerSlot(null)}
          onPick={(memberId) => {
            const sl = pickerSlot
            setPickerSlot(null)
            pickInto(memberId, sl.party_no, sl.slot_no)
          }}
        />
      )}
    </div>
  )
}

/** Riwayat war (sesi yang sudah dikonfirmasi) dari sebuah papan tetap */
function WarHistory({ board }) {
  const { isAdmin, toast } = useApp()
  const [run, busy] = useAction()
  const [rows, setRows] = useState(null)
  const [at, setAt] = useState(toLocalInput(new Date()))

  const load = useCallback(async () => {
    try {
      const sessions = await q(
        supabase.from('events').select('id, title, starts_at, status').eq('parent_id', board.id).order('starts_at', { ascending: false }).limit(100),
      )
      const ids = sessions.map((s) => s.id)
      const att = ids.length ? await qAll(() => supabase.from('attendance').select('event_id, member_id, status').in('event_id', ids).order('event_id').order('member_id')) : []
      const cnt = {}
      for (const a of att) {
        cnt[a.event_id] ??= { present: 0, absent: 0, excused: 0 }
        cnt[a.event_id][a.status]++
      }
      setRows(sessions.map((s) => ({ ...s, ...(cnt[s.id] || { present: 0, absent: 0, excused: 0 }) })))
    } catch (e) {
      toast(e.message, 'err')
      setRows([])
    }
  }, [board.id, toast])

  useEffect(() => {
    load()
  }, [load])

  async function confirmAt() {
    const sid = await run(() => rpc('confirm_war', { p_board_id: board.id, p_played_at: new Date(at).toISOString() }), 'War dikonfirmasi')
    if (sid) load()
  }

  return (
    <div className="stack">
      <div className="card flush">
        {rows === null ? (
          <p className="muted pad">Memuat…</p>
        ) : rows.length === 0 ? (
          <p className="muted pad">Belum ada war yang dikonfirmasi.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>War</th>
                  <th className="num">Hadir</th>
                  <th className="num">Tidak hadir</th>
                  <th className="num">Izin</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.starts_at)}</td>
                    <td className="num text-green">{r.present}</td>
                    <td className="num">{r.absent}</td>
                    <td className="num">{r.excused}</td>
                    <td className="actions">
                      <a className="btn btn-ghost btn-sm" href={`#/event/${r.id}`}>
                        Lihat / koreksi
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

/** Daftar member aktif yang belum masuk party mana pun */
function NotJoined({ list, rankOf, rankRows, isAdmin, selfPlace = true, busy, full, onAdd, onAddGroup, canDrag, dragProps, dropProps, dropActive, dragging }) {
  const { toast, groupByMember, myMembers } = useApp()
  // HP: daftar ini jadi panel geser dari bawah, dibuka/ditutup lewat tombol tetap di pojok
  const [sheet, setSheet] = useState(false)
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [sort, setSort] = useState('gs')
  const hasRank = !!rankOf?.size
  // Polarity: ada ranking Mirror World (dari foto yang di-upload) -> otomatis urut rank damage
  useEffect(() => {
    if (hasRank) setSort((s) => (s === 'gs' ? 'rank' : s))
  }, [hasRank])

  const [rankOpen, setRankOpen] = useState(true)
  const showRankList = !!rankRows?.length && sort === 'rank'
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase()
    return list
      .filter((m) => !showRankList || !rankOf?.has(m.id))
      .filter((m) => !role || m.role === role)
      .filter((m) => !s || m.name.toLowerCase().includes(s) || (m.class || '').toLowerCase().includes(s))
      .sort((a, b) =>
        sort === 'name'
          ? a.name.localeCompare(b.name)
          : sort === 'online'
            ? Number(isOnline(b.online_status)) - Number(isOnline(a.online_status)) || (b.gear_score || 0) - (a.gear_score || 0)
            : sort === 'rank' && rankOf
              ? (rankOf.get(a.id) ?? 1e9) - (rankOf.get(b.id) ?? 1e9) || (b.gear_score || 0) - (a.gear_score || 0)
              : (b.gear_score || 0) - (a.gear_score || 0),
      )
  }, [list, search, role, sort, rankOf, showRankList])

  const roleCount = ROLES.map((r) => [r, list.filter((m) => m.role === r).length])

  // kelompokkan per party fix, sisanya "tanpa party fix"
  const blocks = useMemo(() => {
    const byG = new Map()
    const solo = []
    for (const m of shown) {
      const g = groupByMember.get(m.id)
      if (!g) solo.push(m)
      else {
        if (!byG.has(g.id)) byG.set(g.id, { g, total: g.group_members?.length ?? 0, items: [] })
        byG.get(g.id).items.push(m)
      }
    }
    const gs = [...byG.values()].sort((a, b) => a.g.name.localeCompare(b.g.name))
    return solo.length ? [...gs, { g: null, items: solo }] : gs
  }, [shown, groupByMember])

  const myIdSet = new Set(myMembers.map((m) => m.id))
  // satu pemain bisa dimasukkan sendiri oleh admin, atau oleh pemiliknya
  const canAdd = (m) => isAdmin || (selfPlace && myIdSet.has(m.id))
  const canDragGroup = (g) => isAdmin || (selfPlace && (g.group_members || []).some((gm) => myIdSet.has(gm.member_id)))

  const item = (m) => (
    <li
      key={m.id}
      className={`side-item ${canDrag(m) ? 'draggable' : ''} ${canAdd(m) ? 'clickable' : ''} ${dragging === m.id ? 'is-dragging' : ''}`}
      {...(canDrag(m) ? dragProps(m.id) : {})}
      onClick={canAdd(m) && !busy ? () => onAdd(m.id) : undefined}
      title={canAdd(m) ? 'Klik untuk lihat detail & pilih party' : undefined}
    >
      <JobIcon m={m} />
      <div className="slot-info">
        <div className="slot-name">
          <span className={isOnline(m.online_status) ? 'online-dot' : 'offline-dot'} title={m.online_status || ''} />
          {m.name} <TitleBadge title={m.title} size={16} />
          {rankOf?.has(m.id) && (
            <span className="pz-dmg-rank" title="Rank damage Mirror World minggu ini">{`#${rankOf.get(m.id)} DMG`}</span>
          )}
        </div>
        <div className="small muted">
          <NewMemberBadge m={m} short />
          {m.class ?? '–'} · GS {fmtNum(m.gear_score)}
          {!m.user_id && ' · belum klaim'}
        </div>
      </div>
      {canAdd(m) && (
        <button
          className="btn btn-sm"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            onAdd(m.id)
          }}
          title="Lihat detail & pilih party"
        >
          + Party
        </button>
      )}
    </li>
  )

  function copyNames() {
    navigator.clipboard.writeText(shown.map((m) => m.name).join(', ')).then(
      () => toast(`${shown.length} nama disalin`),
      () => toast('Gagal menyalin', 'err'),
    )
  }

  return (
    <>
    <button className={`side-fab ${sheet ? 'is-open' : ''}`} onClick={() => setSheet(!sheet)} title="Tampilkan / sembunyikan daftar pemain">
      {sheet ? '✕' : '👥'}
      {!sheet && <span className="side-fab-count">{list.length}</span>}
    </button>
    {sheet && <div className="side-sheet-backdrop" onClick={() => setSheet(false)} />}
    <aside
      className={`card side-panel ${dropActive ? 'drop-over' : ''} ${sheet ? 'sheet-open' : ''}`}
      {...dropProps}
      onClickCapture={(e) => {
        // pilih pemain di HP: tutup panel supaya popup & papan terlihat
        if (sheet && e.target.closest('.side-item.clickable, .side-item button, .side-group-head button')) setTimeout(() => setSheet(false), 0)
      }}
    >
      <div className="row gap-sm">
        <h3 className="grow">Belum bergabung · {list.length}</h3>
        <button className="btn btn-ghost btn-sm side-sheet-close" onClick={() => setSheet(false)}>
          ✕
        </button>
        <button className="btn btn-ghost btn-sm" onClick={copyNames} disabled={!shown.length}>
          Salin nama
        </button>
      </div>
      <p className="muted small">
        {dragging ? 'Lepas di sini untuk mengeluarkan dari party' : `${roleCount.map(([r, n]) => `${n} ${r}`).join(' · ')} · seret ke party`}
      </p>
      <input placeholder="Cari nama / class…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="row gap-sm">
        <select className="grow select-sm" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Semua role</option>
          {ROLES.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <select className="grow select-sm" value={sort} onChange={(e) => setSort(e.target.value)}>
          {hasRank && <option value="rank">Top DPS (Mirror World)</option>}
          <option value="gs">Gear Score</option>
          <option value="online">Online dulu</option>
          <option value="name">Nama</option>
        </select>
      </div>
      {showRankList && (
        <div className="rank-list">
          <button className="rank-list-head" onClick={() => setRankOpen(!rankOpen)}>
            <b title="Ranking damage Mirror World minggu ini, tanpa officer">{`🏆 Rank DPS · ${rankRows.length}`}</b>
            <span className="small muted">{`${rankRows.filter((r) => !r.party).length} belum di party · ${rankRows.filter((r) => r.party).length} sudah (disembunyikan)`}</span>
            <span className="small muted">{rankOpen ? '▲' : '▼'}</span>
          </button>
          {rankOpen && (
            <ol className="rank-rows">
              {rankRows.filter((r) => !r.party).map((r) => {
                const free = list.some((x) => x.id === r.id)
                return (
                  <li
                    key={r.id}
                    className={`rank-row ${r.party ? 'is-placed' : ''} ${free && canDrag(r.m) ? 'draggable' : ''}`}
                    {...(free && canDrag(r.m) ? dragProps(r.id) : {})}
                  >
                    <span className="rank-no">{`#${r.rank}`}</span>
                    {r.queue && <span className="rank-q" title="Cadangan (queue)">{`C${r.queue}`}</span>}
                    {r.pick && <span className="rank-q is-pick" title="Terpilih formula minggu ini, belum ditaruh di party">⭐</span>}
                    <JobIcon m={r.m} size={30} />
                    <div className="slot-info">
                      <div className="slot-name notranslate">{r.m.name}</div>
                      <div className="small muted">{`${r.m.class ?? '–'} · GS ${fmtNum(r.m.gear_score)}`}</div>
                    </div>
                    {r.party ? (
                      <span className="pill pill-ok rank-party notranslate" title="Sudah masuk party">{`✓ ${r.party}`}</span>
                    ) : !r.m.active ? (
                      <span className="pill pill-grey" title="Ada di ranking, tapi sudah tidak ada di roster guild (import member terakhir)">Bukan member</span>
                    ) : free && canAdd(r.m) ? (
                      <button className="btn btn-sm" disabled={busy} onClick={() => onAdd(r.id)}>
                        + Party
                      </button>
                    ) : (
                      <span className="pill pill-warn" title="Sudah daftar ke event, tapi belum ditaruh di party mana pun">Belum di party</span>
                    )}
                  </li>
                )
              })}
              {rankRows.every((r) => r.party) && <li className="muted small">Semua pemain di rank DPS sudah masuk party. 🎉</li>}
            </ol>
          )}
          <div className="picker-sep small muted">Belum bergabung lainnya (urut Gear Score)</div>
        </div>
      )}
      {list.length === 0 ? (
        <p className="muted small">Semua member aktif sudah masuk party. 🎉</p>
      ) : (
        <ul className="side-list">
          {blocks.map((blk) =>
            blk.g ? (
              <li key={`g${blk.g.id}`} className="side-group" style={{ '--g': groupColor(blk.g.id) }}>
                <div
                  className={`side-group-head ${canDragGroup(blk.g) ? 'draggable' : ''} ${dragging === `g:${blk.g.id}` ? 'is-dragging' : ''}`}
                  {...(canDragGroup(blk.g) ? dragProps(`g:${blk.g.id}`) : {})}
                  title="Seret untuk memasukkan seluruh party fix"
                >
                  {isAdmin || canDragGroup(blk.g) ? (
                    <button
                      type="button"
                      className="side-group-name side-group-btn notranslate"
                      disabled={busy}
                      onClick={() => onAddGroup(blk.g)}
                      title="Klik untuk memasukkan seluruh party fix"
                    >
                      {blk.g.name}
                    </button>
                  ) : (
                    <span className="side-group-name notranslate">{blk.g.name}</span>
                  )}
                  <span className="small muted">
                    {blk.items.length}
                    {blk.total > blk.items.length ? `/${blk.total}` : ''} orang
                  </span>
                  <div className="grow" />
                  {(isAdmin || canDragGroup(blk.g)) && (
                    <button className="btn btn-sm" disabled={busy} onClick={() => onAddGroup(blk.g)}>
                      + Grup
                    </button>
                  )}
                </div>
                <ul className="side-group-list">{blk.items.map(item)}</ul>
              </li>
            ) : (
              <li key="solo" className="side-solo">
                {blocks.length > 1 && <div className="side-solo-head small muted">Tanpa party fix · {blk.items.length}</div>}
                <ul className="side-group-list">{blk.items.map(item)}</ul>
              </li>
            ),
          )}
          {shown.length === 0 && <li className="muted small pad">Tidak ada yang cocok.</li>}
        </ul>
      )}
    </aside>
    </>
  )
}

function SlotFilled({ m, officer, pzLock, dmgRank, group, mine, picked, dragging, drag, drop, over, swapTarget, onSwap, editable, onPick, onRemove, joined, canCheck, onToggleJoined }) {
  if (!m) return <div className="slot">?</div>
  return (
    <div
      className={`slot slot-filled ${officer ? 'slot-officer' : ''} ${pzLock ? 'slot-pzlock' : ''} ${joined ? 'slot-joined' : ''} ${mine ? 'slot-mine' : ''} ${picked ? 'slot-picked' : ''} ${group ? 'slot-group' : ''} ${drag ? 'draggable' : ''} ${dragging ? 'is-dragging' : ''} ${over ? 'slot-swap-over' : ''} ${swapTarget ? 'slot-swap-target' : ''}`}
      {...(drag || {})}
      {...(drop || {})}
      onClick={swapTarget ? (e) => {
        e.stopPropagation()
        onSwap()
      } : undefined}
      style={group ? { '--g': groupColor(group.id) } : undefined}
      title={`${dmgRank != null ? `Rank DPS #${dmgRank} · ` : ''}${officer ? '👑 Officer · ' : ''}${pzLock ? '🔒 Dikunci · ' : ''}${m.name} · ${m.class ?? '–'} · ${m.role ?? '–'} · GS ${fmtNum(m.gear_score)}${group ? ` · Party fix: ${group.name}` : ''}`}
    >
      {onToggleJoined !== undefined && (
        <button
          type="button"
          className={`join-check ${joined ? 'is-on' : ''}`}
          disabled={!canCheck}
          title={joined ? 'Sudah join party di game (klik untuk batal)' : canCheck ? 'Tandai: sudah join party di game' : 'Belum join party di game'}
          onClick={(e) => {
            e.stopPropagation()
            if (canCheck) onToggleJoined()
          }}
        >
          {joined ? '✓' : ''}
        </button>
      )}
      <JobIcon m={m} />
      <div className="slot-info">
        <div className="slot-name notranslate">
          {dmgRank != null && <span className="slot-dmg-rank" title="Rank DPS Mirror World minggu ini">{`#${dmgRank}`}</span>}
          {officer && <span className="officer-crown" title="Officer (privilege Polarity)">👑</span>}
          {pzLock && <span className="officer-crown" title="Dikunci moderator ke party ini (bukan officer)">🔒</span>}
          {m.name}
        </div>
        {group && <div className="slot-fixname notranslate" style={{ '--g': groupColor(group.id) }}>{`🤝 ${group.name}`}</div>}
        {(over || swapTarget) && <div className="slot-swap-hint">⇄ Tukar</div>}
        <div className="slot-sub">
          {!m.active ? <span className="pill pill-grey slot-ex" title="Tidak ada di import member terakhir: sudah keluar guild atau ganti nama yang belum terdeteksi">Bukan member</span> : null}
          <TitleBadge title={m.title} size={13} />
          <NewMemberBadge m={m} short />
          {m.class ?? '–'}
          <span className="slot-gs"> · {fmtNum(m.gear_score)}</span>
        </div>
      </div>
      <div className="slot-cp-big" aria-hidden="true">
        <span>CP</span>
        <b>{fmtNum(m.gear_score)}</b>
      </div>
      {editable && (
        <div className="slot-actions">
          <button className="icon-btn" title="Pindahkan / tukar" onClick={(e) => {
            e.stopPropagation()
            onPick()
          }}>
            ⇄
          </button>
          <button className="icon-btn" title="Keluarkan" onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}>
            ✕
          </button>
        </div>
      )}
    </div>
  )
}

/** Baris leader di kartu party: 👑 nama leader, atau tombol untuk menjadi leader */
function LeaderLine({ leader, mine, canClaim, isAdmin, busy, onClaim, onAssign, onFill, onRelease }) {
  if (leader)
    return (
      <div className={`leader-line ${mine ? 'leader-mine' : ''}`} onClick={(e) => e.stopPropagation()}>
        <span className="crown">👑</span>
        <span className="leader-name notranslate" title={`Leader: ${leader.name}`}>
          {leader.name}
        </span>
        {(mine || isAdmin) && (
          <>
            <button className="mini-btn" disabled={busy} title="Isi party (pilih party fix / anggota)" onClick={onFill}>
              + Isi
            </button>
            <button className="mini-btn" disabled={busy} title="Lepas leader" onClick={onRelease}>
              ✕
            </button>
          </>
        )}
      </div>
    )
  if (!canClaim && !isAdmin) return null
  return (
    <div className="leader-line leader-empty" onClick={(e) => e.stopPropagation()}>
      {canClaim && (
        <button className="mini-btn claim" disabled={busy} onClick={onClaim} title="Jadi leader party ini (maks 8 party)">
          👑 Jadi leader
        </button>
      )}
      {isAdmin && (
        <button className="mini-btn" disabled={busy} onClick={onAssign} title="Tunjuk leader untuk party ini">
          Tunjuk
        </button>
      )}
    </div>
  )
}

/** Jendela setelah klaim leader: isi party dengan party fix, atau pilih anggota satu per satu */
function FillPartyModal({ title, free, groups, myIds, isAdmin, memberById, onGroup, onManual, onClose }) {
  const [search, setSearch] = useState('')
  const mine = (g) => (g.group_members || []).some((gm) => myIds.has(gm.member_id))
  const list = groups
    .filter((g) => !search.trim() || g.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.name.localeCompare(b.name))
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>👑 Isi {title}</h3>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="muted small">
          Sisa {free} slot. Pilih party fix untuk dimasukkan sekaligus (lebih dari {free} orang akan lanjut ke party lain yang Anda
          pimpin), atau pilih anggota satu per satu.
        </p>
        <button className="btn btn-gold" onClick={onManual} disabled={free <= 0}>
          Pilih anggota satu per satu
        </button>
        <input placeholder="Cari party fix…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="picker-list">
          {list.length === 0 && <p className="muted small pad">Belum ada party fix.</p>}
          {list.map((g) => {
            const ms = (g.group_members || []).map((gm) => memberById.get(gm.member_id)).filter(Boolean)
            return (
              <button key={g.id} className="picker-item" onClick={() => onGroup(g)} style={{ '--g': groupColor(g.id) }}>
                <span className="grow">
                  <b style={{ color: 'var(--g)' }}>{g.name}</b>
                  {mine(g) && <span className="pill pill-green"> grup Anda</span>}
                  <div className="small muted">{ms.map((m) => m.name).join(', ')}</div>
                </span>
                <span className="small muted">{ms.length} orang</span>
              </button>
            )
          })}
        </div>
        {!isAdmin && <p className="small muted">Party fix dimasukkan ke party yang Anda pimpin.</p>}
      </div>
    </div>
  )
}

/** Jendela pilihan: masukkan seluruh party fix, atau hanya karakter yang dipilih */
function GroupChoiceModal({ ask, partyName, memberById, onePerAccount, onWhole, onOne, onClose }) {
  const { g, memberId } = ask
  const name = memberById.get(memberId)?.name
  const ms = (g.group_members || []).map((gm) => memberById.get(gm.member_id)).filter((m) => m && m.active)
  const accounts = new Set(ms.map((m) => m.user_id || `m${m.id}`)).size
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal choice-modal" onClick={(e) => e.stopPropagation()} style={{ '--g': groupColor(g.id) }}>
        <div className="modal-head">
          <h3>{`Masukkan ke ${partyName}`}</h3>
          <button className="icon-btn" onClick={onClose} title="Tutup">
            ✕
          </button>
        </div>
        <p className="small muted">
          <b className="notranslate">{name}</b> anggota party fix <b className="notranslate" style={{ color: 'var(--g)' }}>{g.name}</b>:
        </p>
        <div className="choice-members">
          {ms.map((m) => (
            <span key={m.id} className={`choice-member ${m.id === memberId ? 'is-me' : ''}`}>
              <JobIcon m={m} size={22} />
              <span className="notranslate">{m.name}</span>
            </span>
          ))}
        </div>
        <button className="choice-btn choice-primary" onClick={onWhole}>
          <span className="choice-icon">👥</span>
          <span className="grow">
            <b>{`Seluruh party fix (${ms.length} orang)`}</b>
            <span className="small muted">Tetap bersama; jika party penuh, sisanya lanjut ke party berikutnya.</span>
            {onePerAccount && accounts < ms.length && (
              <span className="small text-gold">{`Event 1 akun = 1 karakter: hanya ${accounts} karakter yang bisa ikut.`}</span>
            )}
          </span>
        </button>
        <button className="choice-btn" onClick={onOne}>
          <span className="choice-icon">👤</span>
          <span className="grow">
            <b>
              Hanya <span className="notranslate">{name}</span>
            </b>
            <span className="small muted">Anggota party fix lainnya tidak ikut dipindah.</span>
          </span>
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Batal
        </button>
      </div>
    </div>
  )
}

/** Atur satu party (ramah HP): pilih pemain lalu keluarkan, atau kosongkan seluruh party */
function ManagePartyModal({ title, slots, memberById, busy, onClose, onRemove, onAdd, onDelete }) {
  const [sel, setSel] = useState(() => new Set())
  const ids = slots.map((s) => s.member_id)
  const all = sel.size === ids.length && ids.length > 0
  const toggle = (x) =>
    setSel((o) => {
      const n = new Set(o)
      n.has(x) ? n.delete(x) : n.add(x)
      return n
    })
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal manage-party" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3 className="notranslate">{title}</h3>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="muted small">Pilih pemain yang mau dikeluarkan, atau kosongkan seluruh party.</p>
        <label className="mp-row mp-all">
          <input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(ids))} />
          <b>Pilih semua</b>
        </label>
        <div className="mp-list">
          {slots.map((s) => {
            const m = memberById.get(s.member_id)
            return (
              <label key={s.member_id} className={`mp-row ${sel.has(s.member_id) ? 'is-sel' : ''}`}>
                <input type="checkbox" checked={sel.has(s.member_id)} onChange={() => toggle(s.member_id)} />
                {m && <JobIcon m={m} />}
                <span className="grow">
                  <b className="notranslate">{m?.name ?? '?'}</b>
                  <span className="small muted">{` · ${m?.class ?? ''} · slot ${s.slot_no}`}</span>
                </span>
              </label>
            )
          })}
        </div>
        <div className="mp-actions">
          <button className="btn btn-danger" disabled={busy || sel.size === 0} onClick={() => onRemove([...sel])}>
            {`Keluarkan yang dipilih (${sel.size})`}
          </button>
          <button
            className="btn btn-ghost"
            disabled={busy || ids.length === 0}
            onClick={() => confirm(tr(`Kosongkan ${title}? Semua ${ids.length} pemain dikeluarkan.`)) && onRemove(ids)}
          >
            {`Kosongkan party (${ids.length})`}
          </button>
          {ids.length < 99 && (
            <button className="btn" disabled={busy} onClick={onAdd}>
              + Tambah pemain
            </button>
          )}
          {onDelete && (
            <button className="btn btn-ghost text-red" disabled={busy} title="Hapus party ini; party di bawahnya naik satu nomor" onClick={onDelete}>
              🗑 Hapus party
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Tombol batalkan + riwayat perubahan papan (tersimpan selama tab browser terbuka) */
function UndoBar({ stack, busy, onUndo, onClear }) {
  const [open, setOpen] = useState(false)
  const t = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <div className="undo-bar">
      {open && (
        <div className="undo-list">
          <div className="undo-list-head">
            <b>Riwayat perubahan</b>
            <button className="btn btn-ghost btn-sm" onClick={onClear}>
              Hapus riwayat
            </button>
          </div>
          {stack.map((e, i) => (
            <div key={e.at + '-' + i} className="undo-item">
              <span className="muted small">{t(e.at)}</span>
              <span className="grow">{e.label}</span>
              <span className="muted small">{`${Object.keys(e.before).length} pemain`}</span>
              <button className="btn btn-sm" disabled={busy} onClick={() => onUndo(i)}>
                ↶ Batalkan
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="undo-main">
        <button className="btn btn-gold btn-sm" disabled={busy} onClick={() => onUndo(0)} title="Kembalikan papan ke sebelum perubahan terakhir">
          ↶ Batalkan
        </button>
        <span className="undo-label">{stack[0].label}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}>
          {`Riwayat (${stack.length}) ${open ? '▾' : '▴'}`}
        </button>
      </div>
    </div>
  )
}

/** Popup saat memilih pemain dari daftar "Belum ikut": detail pemain + pilih mau dimasukkan ke mana */
function AddPlayerModal({ m, group, members, signups, memberById, secs, partyName, leaderOf, freeOf, size, canPut, busy, onClose, onParty, onAuto, onBench, onGroup, onPickSlot }) {
  const signedIds = new Set(signups.map((x) => x.member_id))
  const siblings = m.user_id ? members.filter((x) => x.user_id === m.user_id && x.id !== m.id && x.active) : []
  const groupLeft = group ? (group.group_members || []).filter((gm) => !signedIds.has(gm.member_id)).length : 0
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal add-player" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="ap-head">
            <JobIcon m={m} size={44} />
            <div>
              <h3 className="notranslate">{m.name}</h3>
              <div className="muted small">
                {`${m.class ?? '–'} · ${m.role ?? '–'} · Lv ${m.level ?? '–'} · GS ${fmtNum(m.gear_score)}`}
              </div>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="ap-facts small">
          <span className={isOnline(m.online_status) ? 'pill pill-green' : 'pill'}>{m.online_status || 'status tidak diketahui'}</span>
          <span className="pill">{m.user_id ? `Akun: ${m.owner?.display_name ?? 'terdaftar'}` : 'Belum punya akun'}</span>
          {group && <span className="pill pill-gold notranslate">{`Party fix: ${group.name}`}</span>}
          {siblings.length > 0 && (
            <span className="pill pill-blue">
              {`👥 akun lain: ${siblings.map((x) => x.name + (signedIds.has(x.id) ? ' (sudah ikut)' : '')).join(', ')}`}
            </span>
          )}
          {m.weekly_contribution != null && <span className="pill">{`Kontribusi minggu ini: ${fmtNum(m.weekly_contribution)}`}</span>}
        </div>

        <div className="ap-scroll">
          {secs.map((sec) => (
            <div key={sec.name} className="ap-sec">
              <div className="ap-sec-name">{sec.name}</div>
              <div className="ap-grid">
                {Array.from({ length: sec.to - sec.from + 1 }, (_, i) => sec.from + i).map((p) => {
                  const free = freeOf(p)
                  const ok = free > 0 && canPut(p)
                  const ld = leaderOf(p)
                  return (
                    <button key={p} className={`ap-party ${free === 0 ? 'is-full' : ''}`} disabled={busy || !ok} onClick={() => onParty(p)}>
                      <b className="notranslate">{partyName(p)}</b>
                      <span className="small muted">{free === 0 ? 'penuh' : `${size - free}/${size} · ${free} kosong`}</span>
                      {ld && <span className="small muted notranslate">{`👑 ${ld.name}`}</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="ap-actions">
          <button className="btn btn-gold" disabled={busy} onClick={onAuto}>
            Otomatis (slot kosong pertama)
          </button>
          <button className="btn" disabled={busy} onClick={onPickSlot}>
            Pilih slot di papan
          </button>
          <button className="btn" disabled={busy} onClick={onBench}>
            Ke daftar tunggu
          </button>
          {group && groupLeft > 1 && (
            <button className="btn" disabled={busy} onClick={() => onGroup(group)}>
              {`+ Seluruh party fix (${groupLeft})`}
            </button>
          )}
          <button className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
        </div>
      </div>
    </div>
  )
}

/** Kosongkan seluruh papan setelah dungeon/war selesai */
function ClearBoardModal({ count, inParty, leaders, attend, busy, onClose, onClear, onConfirmWar }) {
  const [keepLeaders, setKeepLeaders] = useState(false)
  const [sure, setSure] = useState(false)
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal clear-board" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>🧹 Kosongkan papan</h3>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <p>{`Semua ${count} pemain (${inParty} di party) dikeluarkan supaya semua bisa daftar ulang. Nama party tetap.`}</p>
        {leaders > 0 && (
          <label className="mp-row">
            <input type="checkbox" checked={keepLeaders} onChange={(e) => setKeepLeaders(e.target.checked)} />
            <span>{`Tetap simpan ${leaders} leader party`}</span>
          </label>
        )}
        <label className="mp-row">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          <span>Ya, dungeon / war sudah selesai</span>
        </label>
        <p className="muted small">Salah klik? Tombol ↶ Batalkan di bawah layar bisa mengembalikan pemain ke party semula.</p>
        <div className="mp-actions">
          <button className="btn btn-danger" disabled={busy || !sure} onClick={() => onClear(keepLeaders)}>
            {`Kosongkan (${count})`}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
        </div>
      </div>
    </div>
  )
}
