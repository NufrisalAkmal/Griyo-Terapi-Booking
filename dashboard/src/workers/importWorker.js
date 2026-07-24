import * as XLSX from 'xlsx'

const PHONE_HEADERS = ['phone','nomor','no','hp','telepon','no_hp','phone_number']
const NAME_HEADERS  = ['name','nama','contact','contact_name']

self.onmessage = (e) => {
  const { buffer } = e.data
  try {
    const wb   = XLSX.read(buffer, { type: 'array' })
    const ws   = wb.Sheets[wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })

    const header   = (rows[0] || []).map(h => String(h).toLowerCase().trim())
    const phoneIdx = header.findIndex(h => PHONE_HEADERS.includes(h))
    const nameIdx  = header.findIndex(h => NAME_HEADERS.includes(h))

    if (phoneIdx === -1) {
      self.postMessage({ success: false, error: 'Kolom "phone" atau "nomor" tidak ditemukan.' })
      return
    }

    const parsed = []
    const seen = new Set()
    let skippedInvalid = 0, skippedDup = 0

    for (let i = 1; i < rows.length; i++) {
      const row      = rows[i]
      const rawPhone = String(row[phoneIdx] || '').replace(/\D/g, '')
      if (rawPhone.length < 7) { skippedInvalid++; continue }
      if (seen.has(rawPhone))  { skippedDup++;     continue }
      seen.add(rawPhone)
      parsed.push({ phone: rawPhone, name: nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '' })
    }

    if (parsed.length === 0) {
      self.postMessage({ success: false, error: 'Tidak ada nomor valid ditemukan.' })
      return
    }

    self.postMessage({ success: true, parsed, skippedInvalid, skippedDup })
  } catch (err) {
    self.postMessage({ success: false, error: 'Gagal membaca file. Pastikan format Excel atau CSV yang valid.' })
  }
}
