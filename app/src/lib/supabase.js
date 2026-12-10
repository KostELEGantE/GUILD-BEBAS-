import { createClient } from '@supabase/supabase-js'
import GUILD from '../guild.js'

// Nilai bawaan = project Supabase "ragnarok-guild". Bisa ditimpa lewat file .env
// (lihat .env.example). Publishable key memang aman berada di browser; data dilindungi RLS.
const url = import.meta.env.VITE_SUPABASE_URL || GUILD.supabaseUrl
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || GUILD.supabaseKey

if (!url || !key) {
  // Tampil di console bila file .env belum diisi
  console.error('VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY belum diisi di file .env')
}

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
})

/** Panggil RPC dan lempar error berbahasa manusia */
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}

/** Jalankan query supabase dan lempar error bila gagal */
export async function q(promise) {
  const { data, error } = await promise
  if (error) throw new Error(error.message)
  return data
}

/**
 * Ambil SEMUA baris, halaman per halaman. Server Supabase membatasi 1.000 baris per permintaan,
 * jadi query yang bisa tumbuh besar (hasil war, absen, slot party) wajib lewat sini.
 * make(from, to) harus mengembalikan query baru dengan urutan tetap (.order) dan .range(from, to).
 */
export async function qAll(make, page = 1000) {
  const out = []
  for (let from = 0; ; from += page) {
    const rows = await q(make().range(from, from + page - 1))
    out.push(...rows)
    if (rows.length < page) return out
  }
}
