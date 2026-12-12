// Konfigurasi per guild. Satu kode untuk semua guild; build memilih lewat __GUILD__ (default: bebas).
import bebasLogo from './assets/logo.webp'
import syndicateLogo from './assets/syndicate-logo.svg'

const GUILDS = {
  bebas: {
    id: 'bebas',
    name: 'BEBAS',
    supabaseUrl: 'https://fzjnccdbqzvrboplaqnn.supabase.co',
    supabaseKey: 'sb_publishable_fm56O0K2V9EbreleyWCR_g_jNRko-Pv',
    logo: bebasLogo,
    cfProject: 'guild-bebas',
    repo: 'KostELEGantE/GUILD-BEBAS-',
    discord: 'https://discord.gg/ex4R57YNw',
  },
  syndicate: {
    id: 'syndicate',
    name: 'SYNDICATE',
    supabaseUrl: 'https://dznfvwnpggwxwixckews.supabase.co',
    supabaseKey: 'sb_publishable_dYkFX4QhboQujDS8AIY_GQ_6OzX4fiL',
    logo: syndicateLogo,
    cfProject: 'guild-syndicate',
    repo: 'KostELEGantE/GUILD-SYNDICATE',
    discord: 'https://discord.gg/A53fbWUMNJ',
    // formula party Polarity Zone: officer + priest fix + priest rotasi + tank fix + rank damage Mirror World
    pzFormula: true,
    // halaman report carry dungeon Calamity Zone (Cursed Mausoleum)
    carryReport: true,
  },
}

/* global __GUILD__ */
const pick = typeof __GUILD__ !== 'undefined' ? __GUILD__ : 'bebas'
const GUILD = GUILDS[pick] || GUILDS.bebas
export default GUILD
