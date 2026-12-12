import { useMemo, useState } from 'react'
import { useApp } from '../context.jsx'
import GroupChip from './GroupChip.jsx'
import { ROLES, fmtNum, isOnline } from '../lib/util.js'
import JobIcon from './JobIcon.jsx'

/** Modal untuk admin memilih member yang dimasukkan ke slot */
/**
 * priorityGroupIds: party fix yang anggotanya sudah ada di party ini -> sisa anggotanya tampil paling atas,
 * dan bisa dimasukkan sekaligus (onPickGroup) lewat nama grup.
 */
/**
 * forGroupId: dipakai di halaman Party fix. Semua pemain tampil (hanya nama + label party fix);
 * yang sudah punya party fix lain ditandai dan tidak bisa dipilih.
 */
export default function MemberPicker({ title, excludeIds, onlyIf, recommend, recommendTitle, onPick, onClose, priorityGroupIds, onPickGroup, forGroupId }) {
  const { members, groupByMember, groups } = useApp()
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [tab, setTab] = useState('players') // players | groups

  const list = useMemo(() => {
    const s = search.trim().toLowerCase()
    return members
      .filter((m) => m.active && !excludeIds.has(m.id) && (!onlyIf || onlyIf(m)))
      .filter((m) => !role || m.role === role)
      .filter((m) => !s || m.name.toLowerCase().includes(s) || (m.class || '').toLowerCase().includes(s))
      .sort((a, b) =>
        forGroupId
          ? Number(!!groupByMember.get(a.id)) - Number(!!groupByMember.get(b.id)) || (b.gear_score || 0) - (a.gear_score || 0)
          : (b.gear_score || 0) - (a.gear_score || 0),
      )
  }, [members, excludeIds, onlyIf, search, role, forGroupId, groupByMember])

  // sisa anggota party fix yang sudah mulai mengisi party ini
  const prio = useMemo(() => {
    if (!priorityGroupIds?.size) return []
    const by = new Map()
    for (const m of list) {
      const g = groupByMember.get(m.id)
      if (!g || !priorityGroupIds.has(g.id)) continue
      ;(by.get(g.id) ?? by.set(g.id, { g, items: [] }).get(g.id)).items.push(m)
    }
    return [...by.values()]
  }, [list, priorityGroupIds, groupByMember])
  // semua party fix yang masih punya anggota belum masuk party
  const groupBlocks = useMemo(() => {
    const avail = new Map(members.filter((m) => m.active && !excludeIds.has(m.id)).map((m) => [m.id, m]))
    return (groups || [])
      .map((g) => ({ g, items: (g.group_members || []).map((x) => avail.get(x.member_id)).filter(Boolean), total: g.group_members?.length ?? 0 }))
      .filter((b) => b.items.length)
      .filter((b) => !search.trim() || b.g.name.toLowerCase().includes(search.trim().toLowerCase()) || b.items.some((m) => m.name.toLowerCase().includes(search.trim().toLowerCase())))
      .sort((a, b) => (priorityGroupIds?.has(b.g.id) ? 1 : 0) - (priorityGroupIds?.has(a.g.id) ? 1 : 0) || b.items.length - a.items.length)
  }, [groups, members, excludeIds, search, priorityGroupIds])
  // rekomendasi formula minggu ini (Polarity) yang belum masuk party, urut sesuai formula
  const recs = useMemo(() => {
    if (!recommend?.length) return []
    const inList = new Map(list.map((m) => [m.id, m]))
    return recommend.filter((r) => inList.has(r.id)).map((r) => ({ ...r, m: inList.get(r.id) }))
  }, [recommend, list])
  const recIds = new Set(recs.map((r) => r.id))
  const prioIds = new Set(prio.flatMap((b) => b.items.map((m) => m.id)))
  const rest = list.filter((m) => !prioIds.has(m.id) && !recIds.has(m.id))

  // satu login bisa punya beberapa akun game: tandai supaya admin tahu
  const byOwner = useMemo(() => {
    const map = new Map()
    for (const x of members) if (x.user_id && x.active) map.set(x.user_id, [...(map.get(x.user_id) || []), x])
    return map
  }, [members])
  const siblings = (m) => (m.user_id ? (byOwner.get(m.user_id) || []).filter((x) => x.id !== m.id) : [])

  const item = (m) => {
    const sib = siblings(m)
    const onBoard = sib.filter((x) => excludeIds.has(x.id))
    const g = groupByMember.get(m.id)
    if (forGroupId)
      return (
        <button key={m.id} className={`picker-item ${g ? 'is-taken' : ''}`} disabled={!!g} onClick={() => onPick(m.id)} title={g ? `Sudah di party fix "${g.name}"` : undefined}>
          <JobIcon m={m} />
          <span className="grow">
            <b className="notranslate">{m.name}</b>
          </span>
          {g ? <GroupChip g={g} /> : <span className="pill pill-green">Belum punya party fix</span>}
          <span className="small muted">GS {fmtNum(m.gear_score)}</span>
          {isOnline(m.online_status) && <span className="online-dot" title="Online saat import terakhir" />}
        </button>
      )
    return (
    <button key={m.id} className="picker-item" onClick={() => onPick(m.id)}>
      <JobIcon m={m} />
      <span className="grow">
        <b>{m.name}</b>
        <span className="small muted">
          {' '}
          · {m.class} · {m.role}
        </span>
      </span>
      {sib.length > 0 && (
        <span
          className={`multi-acct ${onBoard.length ? 'is-warn' : ''}`}
          title={`Pemilik yang sama juga punya: ${sib.map((x) => x.name).join(', ')}${onBoard.length ? `\nSudah di papan ini: ${onBoard.map((x) => x.name).join(', ')}` : ''}`}
        >
          {onBoard.length ? `⚠ akun lain sudah masuk: ${onBoard.map((x) => x.name).join(', ')}` : `👥 ${sib.length + 1} akun: ${sib.map((x) => x.name).join(', ')}`}
        </span>
      )}
      <GroupChip g={groupByMember.get(m.id)} />
      <span className="small muted">GS {fmtNum(m.gear_score)}</span>
      {isOnline(m.online_status) && <span className="online-dot" title="Online saat import terakhir" />}
    </button>
    )
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="row gap-sm">
          <input autoFocus placeholder="Cari nama / class…" value={search} onChange={(e) => setSearch(e.target.value)} className="grow" />
          {!onlyIf && (
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Semua role</option>
              {ROLES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          )}
        </div>
        {onPickGroup && (
          <div className="tabs picker-tabs">
            <button className={tab === 'players' ? 'active' : ''} onClick={() => setTab('players')}>
              Pemain
            </button>
            <button className={tab === 'groups' ? 'active' : ''} onClick={() => setTab('groups')}>
              {`Party fix (${groupBlocks.length})`}
            </button>
          </div>
        )}
        {tab === 'groups' && onPickGroup ? (
          <div className="picker-list">
            {groupBlocks.length === 0 && <p className="muted small pad">Semua anggota party fix sudah masuk party.</p>}
            {groupBlocks.map((b) => (
              <div key={b.g.id} className="picker-prio picker-group">
                <div className="picker-prio-head">
                  <b className="notranslate">{b.g.name}</b>
                  <span className="small muted">{`${b.items.length}/${b.total} belum masuk party`}</span>
                  <div className="grow" />
                  <button className="btn btn-sm btn-gold" onClick={() => onPickGroup(b.items.map((m) => m.id))}>
                    {`+ Masukkan semua (${b.items.length})`}
                  </button>
                </div>
                {b.items.map(item)}
              </div>
            ))}
          </div>
        ) : (
        <div className="picker-list">
          {list.length === 0 && <p className="muted small pad">Tidak ada member yang cocok (atau semua sudah masuk party).</p>}
          {recs.length > 0 && (
            <div className="picker-prio picker-rec">
              <div className="picker-prio-head">
                <b className="small">{recommendTitle ? `${recommendTitle} · ${recs.length}` : `⭐ Rekomendasi minggu ini · ${recs.length} belum masuk party`}</b>
              </div>
              {recs.map((r) => (
                <div key={r.id} className="picker-rec-row">
                  {item(r.m)}
                  <span className={`pz-tag ${r.cls || ''}`}>{`${r.label || ''}${r.rank != null ? ` #${r.rank}` : ''}`}</span>
                </div>
              ))}
            </div>
          )}
          {recs.length > 0 && (prio.length > 0 || rest.length > 0) && <div className="picker-sep small muted">Lainnya</div>}
          {prio.map((b) => (
            <div key={b.g.id} className="picker-prio">
              <div className="picker-prio-head">
                <span className="small muted">Party fix yang sudah mengisi party ini</span>
                <div className="grow" />
                {onPickGroup && (
                  <button className="btn btn-sm btn-gold" onClick={() => onPickGroup(b.items.map((m) => m.id))}>
                    {`+ Semua ${b.g.name} (${b.items.length})`}
                  </button>
                )}
              </div>
              {b.items.map(item)}
            </div>
          ))}
          {prio.length > 0 && rest.length > 0 && <div className="picker-sep small muted">Lainnya</div>}
          {rest.map(item)}
        </div>
        )}
      </div>
    </div>
  )
}
