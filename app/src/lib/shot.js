/**
 * Foto satu elemen jadi PNG: salin ke clipboard (desktop), share (HP), atau unduh.
 * Harus dipanggil langsung dari klik supaya browser mengizinkan salin otomatis.
 * opts: { width, className, title, subtitle, fname, toast }
 */
export async function shareShot(el, { width, className = 'shot-capture', title, subtitle, fname = 'foto.png', toast } = {}) {
  if (!el) return
  if (width) el.style.width = `${width}px`
  el.classList.add(className)
  let head = null
  if (title) {
    head = document.createElement('div')
    head.className = 'shot-title'
    head.innerHTML = '<b></b><span></span>'
    head.querySelector('b').textContent = title
    head.querySelector('span').textContent = subtitle || ''
    el.prepend(head)
  }
  const bg = getComputedStyle(document.body).backgroundColor || '#15171d'
  const blobP = import('html-to-image')
    .then(({ toBlob }) => toBlob(el, { backgroundColor: bg, pixelRatio: 2, skipFonts: true, cacheBust: true }))
    .then((b) => {
      if (!b) throw new Error('gagal membuat gambar')
      return b
    })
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
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: title || fname }).catch(() => {})
      else download(blob)
    } else {
      const copied = copyP ? await copyP.then(() => true, () => false) : false
      if (copied) toast?.('Foto sudah disalin, tinggal Ctrl+V di Discord')
      else {
        download(blob)
        toast?.('Foto diunduh (browser tidak mengizinkan salin otomatis)')
      }
    }
  } catch (e) {
    toast?.(`Gagal mengambil foto: ${e.message || e}`, 'error')
  } finally {
    el.classList.remove(className)
    head?.remove()
    el.style.width = ''
  }
}
