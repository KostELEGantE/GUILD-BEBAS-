import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, q } from './lib/supabase.js'
import { debounce } from './lib/util.js'

const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

export function AppProvider({ session, children }) {
  const [profile, setProfile] = useState(null)
  const [members, setMembers] = useState([])
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [toasts, setToasts] = useState([])
  const toastId = useRef(0)

  const toast = useCallback((msg, type = 'ok') => {
    // diblokir saat sedang membuka website -> muat ulang profil untuk menampilkan layar blokir
    if (type === 'err' && /diblokir oleh moderator/i.test(String(msg))) {
      supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle().then(({ data }) => data && setProfile(data))
    }
    const id = ++toastId.current
    setToasts((t) => [...t, { id, msg, type }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'err' ? 6000 : 3500)
  }, [])

  const loadProfile = useCallback(async () => {
    const data = await q(supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle())
    setProfile(data)
  }, [session.user.id])

  const loadMembers = useCallback(async () => {
    const data = await q(
      supabase.from('members').select('*, owner:profiles(display_name, avatar_url)').order('name'),
    )
    setMembers(data)
  }, [])

  // pengaturan guild (akses papan GL)
  const [settings, setSettings] = useState({ gl_access: 'char' })
  const loadSettings = useCallback(async () => {
    try {
      const { data } = await supabase.from('guild_settings').select('*').eq('id', 1).maybeSingle()
      if (data) setSettings(data)
    } catch {}
  }, [])

  // antrian verifikasi karakter (mode private): milik sendiri, atau semua untuk moderator
  const [claimRequests, setClaimRequests] = useState([])
  const loadClaims = useCallback(async () => {
    try {
      const { data } = await supabase.from('claim_requests').select('*, owner:profiles(display_name, avatar_url)').order('created_at')
      setClaimRequests(data || [])
    } catch {}
  }, [])

  const loadGroups = useCallback(async () => {
    const data = await q(supabase.from('groups').select('*, group_members(member_id, added_at)').order('name'))
    setGroups(data)
  }, [])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const prof = await q(supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle())
        if (alive) setProfile(prof)
        if (prof?.banned_at) return // akun diblokir: data guild tidak dimuat
        await Promise.all([loadMembers(), loadGroups().catch(() => {}), loadSettings(), loadClaims()])
      } catch (e) {
        if (alive) toast(e.message, 'err')
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [loadProfile, loadMembers, loadGroups, loadSettings, loadClaims, toast])

  // Realtime: party fix, klaim karakter, role, ganti nama, import -> langsung terlihat semua orang
  useEffect(() => {
    const reGroups = debounce(() => loadGroups().catch(() => {}), 200)
    const reMembers = debounce(() => loadMembers().catch(() => {}), 300)
    const ch = supabase
      .channel('guild-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members' }, reGroups)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, reGroups)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, reMembers)
      .subscribe()
    const resync = () => {
      if (document.visibilityState === 'visible') {
        reGroups()
        reMembers()
      }
    }
    document.addEventListener('visibilitychange', resync)
    window.addEventListener('online', resync)
    return () => {
      reGroups.cancel()
      reMembers.cancel()
      document.removeEventListener('visibilitychange', resync)
      window.removeEventListener('online', resync)
      supabase.removeChannel(ch)
    }
  }, [loadGroups, loadMembers])

  const groupByMember = useMemo(() => {
    const map = new Map()
    for (const g of groups) for (const gm of g.group_members || []) map.set(gm.member_id, g)
    return map
  }, [groups])

  const myMembers = members.filter((m) => m.user_id === session.user.id && m.active)
  // semua karakter milik akun ini, termasuk yang sudah "Bukan member" (tidak ada di import member terakhir)
  const myAllMembers = members.filter((m) => m.user_id === session.user.id)
  const isAdminP = !!profile?.is_admin
  /** Boleh membuka papan Guild League? (diatur moderator di menu Admin) */
  const glAccess = settings?.gl_access || 'char'
  /** Mode bergabung: open = bebas, private = daftar karakter perlu verifikasi moderator */
  const joinMode = settings?.join_mode || 'open'
  const canViewGuild = isAdminP || joinMode !== 'private' || myMembers.length > 0
  const canSeeGL =
    isAdminP || glAccess === 'all' || (glAccess === 'import' ? myMembers.some((m) => m.last_import_at) : myMembers.length > 0)

  // karakter yang sedang dipakai (satu login bisa punya beberapa akun game)
  const activeKey = `activeChar:${session.user.id}`
  const [activeId, setActiveIdState] = useState(() => {
    try {
      return Number(localStorage.getItem(activeKey)) || null
    } catch {
      return null
    }
  })
  const setActiveId = useCallback(
    (id) => {
      setActiveIdState(id)
      try {
        localStorage.setItem(activeKey, String(id))
      } catch {}
    },
    [activeKey],
  )
  const activeMember = myMembers.find((m) => m.id === activeId) || myMembers[0] || null

  const value = {
    session,
    user: session.user,
    profile,
    isAdmin: !!profile?.is_admin,
    isSuper: !!profile?.is_super,
    isMonitor: !!profile?.is_monitor,
    members,
    myMembers,
    myAllMembers,
    activeMember,
    settings,
    reloadSettings: loadSettings,
    glAccess,
    canSeeGL,
    joinMode,
    canViewGuild,
    claimRequests,
    reloadClaims: loadClaims,
    setActiveId,
    loading,
    toast,
    reloadMembers: loadMembers,
    groups,
    groupByMember,
    reloadGroups: loadGroups,
    reloadProfile: loadProfile,
  }

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

/** Jalankan aksi async dengan pesan error/sukses otomatis */
export function useAction() {
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  const run = useCallback(
    async (fn, okMsg) => {
      setBusy(true)
      try {
        const r = await fn()
        if (okMsg) toast(okMsg)
        return r
      } catch (e) {
        toast(e.message || String(e), 'err')
        return undefined
      } finally {
        setBusy(false)
      }
    },
    [toast],
  )
  return [run, busy]
}
