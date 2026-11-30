import { newMemberHoursLeft, glReadyAt } from '../lib/util.js'

/** Label "Member baru": belum bisa ikut Guild League sampai 36 jam setelah masuk guild */
export default function NewMemberBadge({ m, short = false }) {
  const h = newMemberHoursLeft(m)
  if (!h) return null
  const until = glReadyAt(m).toLocaleString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return (
    <span className="pill pill-new" title={`Member baru: belum bisa ikut Guild League sampai ${until}`}>
      {short ? `🆕 ${h}j` : `🆕 Baru · GL ${h} jam lagi`}
    </span>
  )
}
