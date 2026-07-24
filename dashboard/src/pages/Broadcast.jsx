import { useState, useEffect, useRef } from 'react'
import { apiFetch, hasPermission } from '../utils/api.js'

const STATUS_LABEL = {
  scheduled: { text: 'Dijadwalkan', color: '#2563eb', bg: '#eff6ff' },
  pending:   { text: 'Menunggu',    color: '#6b7280', bg: '#f3f4f6' },
  running:   { text: 'Berjalan',    color: '#d97706', bg: '#fffbeb' },
  completed: { text: 'Selesai',     color: '#16a34a', bg: '#dcfce7' },
  cancelled: { text: 'Dibatalkan',  color: '#dc2626', bg: '#fee2e2' },
  failed:    { text: 'Gagal',       color: '#dc2626', bg: '#fee2e2' },
}

const REC_STATUS = {
  pending:  { icon: '⏳', color: '#6b7280' },
  sent:     { icon: '✓',  color: '#16a34a' },
  failed:   { icon: '✗',  color: '#dc2626' },
  skipped:  { icon: '–',  color: '#9ca3af' },
}

const MIME_ACCEPT = '.pdf,.docx,.doc,.txt,.csv,.jpg,.jpeg,.png,.gif,.webp,.mp4,.mp3,.ogg'
const DEFAULT_MAX_FILE_MB = 10

export default function Broadcast() {
  const [tab, setTab]             = useState(() => hasPermission('broadcast_create') ? 'buat' : 'riwayat')
  const [devices, setDevices]     = useState([])
  const [contacts, setContacts]   = useState([])   // [{phone_number, contact_name, device_id}]
  const [selected, setSelected]   = useState(new Set())
  const [search, setSearch]         = useState('')
  const [filterDevice, setFilterDevice] = useState('')
  const [deviceId, setDeviceId]     = useState('')
  const [message, setMessage]     = useState('')
  const [maxFileMb, setMaxFileMb] = useState(DEFAULT_MAX_FILE_MB)
  const [file, setFile]           = useState(null)  // {base64, mimetype, filename, size, preview}
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [recipientSource, setRecipientSource] = useState('conversation') // 'conversation' | 'import'
  const [importedContacts, setImportedContacts] = useState([]) // [{phone, name}]
  const [importError, setImportError] = useState(null)
  const [importLoading, setImportLoading] = useState(false)
  const importInputRef = useRef(null)
  const [scheduleMode, setScheduleMode] = useState(false)
  const [scheduledAt, setScheduledAt]   = useState('')
  const [opHours, setOpHours]           = useState({ active: true, start: '08:00', end: '21:00' })

  const [jobs, setJobs]           = useState([])
  const [jobsLoading, setJobsLoading] = useState(false)
  const [expandedJob, setExpandedJob] = useState(null)
  const [jobDetail, setJobDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const fileInputRef = useRef(null)
  const pollRef      = useRef(null)

  useEffect(() => {
    loadDevicesAndContacts()
  }, [])

  useEffect(() => {
    if (tab === 'riwayat') {
      loadJobs()
      startPolling()
    } else {
      stopPolling()
    }
    return stopPolling
  }, [tab])

  async function loadDevicesAndContacts() {
    try {
      const [d, c, s] = await Promise.all([
        apiFetch('/api/devices').then(r => r.json()),
        apiFetch('/api/conversations').then(r => r.json()),
        apiFetch('/api/settings').then(r => r.json()),
      ])
      const connected = (d.devices || []).filter(x => x.status === 'connected')
      setDevices(connected)
      if (connected.length > 0) setDeviceId(connected[0].device_id)

      const all = []
      for (const dev of (c.devices || [])) {
        for (const contact of (dev.contacts || [])) {
          all.push({ phone_number: contact.phone_number, contact_name: contact.contact_name, device_id: dev.device_id })
        }
      }
      setContacts(all)

      const mb = parseFloat((s.settings || {}).broadcast_max_file_mb)
      if (mb > 0) setMaxFileMb(mb)
      const ss = s.settings || {}
      setOpHours({
        active: ss.operating_hours_active !== 'false',
        start:  ss.operating_hours_start || '08:00',
        end:    ss.operating_hours_end   || '21:00',
      })
    } catch (_) {}
  }

  async function loadJobs() {
    setJobsLoading(true)
    try {
      const d = await apiFetch('/api/broadcast').then(r => r.json())
      setJobs(d.jobs || [])
    } catch (_) {}
    finally { setJobsLoading(false) }
  }

  function startPolling() {
    stopPolling()
    pollRef.current = setInterval(async () => {
      try {
        const d = await apiFetch('/api/broadcast').then(r => r.json())
        setJobs(d.jobs || [])
      } catch (_) {}
    }, 3000)
  }

  function stopPolling() {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }

  async function loadJobDetail(jobId) {
    setDetailLoading(true)
    try {
      const d = await apiFetch(`/api/broadcast/${jobId}`).then(r => r.json())
      setJobDetail(d)
    } catch (_) {}
    finally { setDetailLoading(false) }
  }

  function toggleExpand(jobId) {
    if (expandedJob === jobId) {
      setExpandedJob(null); setJobDetail(null)
    } else {
      setExpandedJob(jobId); loadJobDetail(jobId)
    }
  }

  function handleFileChange(e) {
    const f = e.target.files?.[0]
    if (!f) return
    if (f.size > maxFileMb * 1024 * 1024) {
      setFormError(`File terlalu besar. Maksimal ${maxFileMb}MB.`); return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      const dataUrl = ev.target.result
      const base64  = dataUrl.split(',')[1]
      const preview = f.type.startsWith('image/') ? dataUrl : null
      setFile({ base64, mimetype: f.type, filename: f.name, size: f.size, preview })
      setFormError(null)
    }
    reader.readAsDataURL(f)
    e.target.value = ''
  }

  function downloadTemplate() {
    import('xlsx').then(XLSX => {
      const ws = XLSX.utils.aoa_to_sheet([
        ['phone', 'name'],
        ['628123456789', 'Budi Santoso'],
        ['628987654321', 'Siti Rahayu'],
      ])
      ws['!cols'] = [{ wch: 20 }, { wch: 25 }]
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Penerima')
      XLSX.writeFile(wb, 'template_broadcast.xlsx')
    })
  }

  function handleImportFile(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setImportError(null)
    setImportLoading(true)
    setImportedContacts([])

    const reader = new FileReader()
    reader.onload = ev => {
      const worker = new Worker(
        new URL('../workers/importWorker.js', import.meta.url),
        { type: 'module' }
      )
      worker.onmessage = ({ data }) => {
        worker.terminate()
        if (!data.success) {
          setImportError(data.error)
        } else {
          const notes = []
          if (data.skippedInvalid > 0) notes.push(`${data.skippedInvalid} nomor invalid dilewati`)
          if (data.skippedDup > 0)     notes.push(`${data.skippedDup} duplikat dihapus`)
          setImportError(notes.length ? `ℹ ${notes.join(', ')}.` : null)
          setImportedContacts(data.parsed)
        }
        setImportLoading(false)
      }
      worker.onerror = () => {
        worker.terminate()
        setImportError('Gagal membaca file. Pastikan format Excel atau CSV yang valid.')
        setImportLoading(false)
      }
      // Transfer ArrayBuffer ke worker (zero-copy)
      worker.postMessage({ buffer: ev.target.result }, [ev.target.result])
    }
    reader.readAsArrayBuffer(f)
    e.target.value = ''
  }

  const allDevices = [...new Set(contacts.map(c => c.device_id).filter(Boolean))]

  const filteredContacts = contacts.filter(c => {
    if (filterDevice && c.device_id !== filterDevice) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return c.phone_number.includes(q) || (c.contact_name || '').toLowerCase().includes(q)
  })

  function toggleSelect(phone) {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(phone) ? next.delete(phone) : next.add(phone)
      return next
    })
  }

  function selectAll() { setSelected(new Set(filteredContacts.map(c => c.phone_number))) }
  function clearAll()  { setSelected(new Set()) }

  async function submit() {
    setFormError(null)
    if (!deviceId) { setFormError('Pilih device pengirim'); return }
    if (recipientSource === 'import') {
      if (importedContacts.length === 0) { setFormError('Upload file Excel/CSV terlebih dahulu'); return }
    } else {
      if (selected.size === 0) { setFormError('Pilih minimal 1 penerima'); return }
    }
    if (!message.trim() && !file) { setFormError('Isi pesan atau lampirkan file'); return }
    if (scheduleMode) {
      if (!scheduledAt) { setFormError('Pilih waktu jadwal'); return }
      if (opHours.active) {
        const t = new Date(scheduledAt).toTimeString().slice(0, 5)
        if (t < opHours.start || t > opHours.end)
          { setFormError(`Waktu jadwal di luar jam operasional (${opHours.start}–${opHours.end})`); return }
      }
    }

    setSubmitting(true)
    try {
      const body = {
        device_id:      deviceId,
        phone_numbers:  recipientSource === 'conversation' ? [...selected] : null,
        contacts:       recipientSource === 'import' ? importedContacts : null,
        message:        message.trim() || null,
        media_base64:   file?.base64   || null,
        media_mimetype: file?.mimetype || null,
        media_filename: file?.filename || null,
        dry_run:        false,
        scheduled_at:   scheduleMode ? new Date(scheduledAt).toISOString() : null,
      }
      const res  = await apiFetch('/api/broadcast', { method: 'POST', body: JSON.stringify(body) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal membuat broadcast')

      // Reset form
      setMessage(''); setFile(null); setSelected(new Set()); setSearch('')
      setScheduleMode(false); setScheduledAt('')
      setImportedContacts([]); setImportError(null)
      setTab('riwayat')
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const [actionLoading, setActionLoading] = useState({})

  async function cancelJob(jobId, e) {
    e.stopPropagation()
    if (actionLoading[jobId]) return
    setActionLoading(p => ({ ...p, [jobId]: true }))
    await apiFetch(`/api/broadcast/${jobId}/cancel`, { method: 'POST' }).catch(() => {})
    await loadJobs()
    setActionLoading(p => ({ ...p, [jobId]: false }))
  }

  async function deleteJob(jobId, e) {
    e.stopPropagation()
    if (actionLoading[jobId]) return
    if (!confirm('Hapus riwayat broadcast ini?')) return
    setActionLoading(p => ({ ...p, [jobId]: true }))
    await apiFetch(`/api/broadcast/${jobId}`, { method: 'DELETE' }).catch(() => {})
    await loadJobs()
    setActionLoading(p => ({ ...p, [jobId]: false }))
    if (expandedJob === jobId) { setExpandedJob(null); setJobDetail(null) }
  }

  const iStyle = { fontSize: 13, color: '#6b7280' }

  return (
    <div style={{ maxWidth: 900 }}>
      <h2 style={{ marginBottom: 20 }}>📢 Broadcast</h2>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid #e5e7eb', marginBottom: 20 }}>
        {[{ id: 'buat', label: '✉ Buat Broadcast', perm: 'broadcast_create' }, { id: 'riwayat', label: '📋 Riwayat', perm: 'broadcast_history' }].filter(t => hasPermission(t.perm)).map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{
            padding: '8px 18px', fontSize: 13, fontWeight: tab === t.id ? 600 : 400,
            border: 'none', borderBottom: tab === t.id ? '2px solid #1a1a2e' : '2px solid transparent',
            background: 'none', cursor: 'pointer', color: tab === t.id ? '#111827' : '#6b7280',
            marginBottom: -1,
          }}>{t.label}</button>
        ))}
      </div>

      {/* ─ Tab Buat ─ */}
      {tab === 'buat' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

          {/* Device */}
          <div className="card">
            <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Device Pengirim</label>
            {devices.length === 0
              ? <p style={iStyle}>Tidak ada device terhubung. Hubungkan device terlebih dahulu di menu Perangkat CS.</p>
              : <select value={deviceId} onChange={e => setDeviceId(e.target.value)}
                  style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '7px 10px', fontSize: 13 }}>
                  {devices.map(d => <option key={d.device_id} value={d.device_id}>📱 {d.device_id}{d.wa_number ? ` — ${d.wa_number}` : ''}</option>)}
                </select>
            }
          </div>

          {/* Penerima */}
          <div className="card">
            {/* Toggle sumber */}
            <div style={{ display: 'flex', gap: 0, marginBottom: 14, border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden', width: 'fit-content' }}>
              {[['conversation','💬 Dari Percakapan'],['import','📊 Dari Excel/CSV']].map(([val, label]) => (
                <button key={val} onClick={() => setRecipientSource(val)} style={{
                  padding: '7px 16px', fontSize: 12, fontWeight: 600, border: 'none', cursor: 'pointer',
                  background: recipientSource === val ? '#1a1a2e' : '#f9fafb',
                  color: recipientSource === val ? '#fff' : '#6b7280',
                }}>{label}</button>
              ))}
            </div>

            {recipientSource === 'conversation' ? (<>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <label style={{ fontSize: 13, fontWeight: 600 }}>
                  Penerima <span style={{ color: '#2563eb' }}>({selected.size} dipilih)</span>
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={selectAll} style={{ fontSize: 11, color: '#2563eb', background: 'none', border: 'none', cursor: 'pointer' }}>Pilih Semua</button>
                  <button onClick={clearAll}  style={{ fontSize: 11, color: '#6b7280', background: 'none', border: 'none', cursor: 'pointer' }}>Kosongkan</button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <select
                  value={filterDevice} onChange={e => setFilterDevice(e.target.value)}
                  style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 12, background: '#fff', flexShrink: 0 }}
                >
                  <option value=''>Semua Device</option>
                  {allDevices.map(d => <option key={d} value={d}>📱 {d}</option>)}
                </select>
                <input
                  placeholder="Cari nama atau nomor..."
                  value={search} onChange={e => setSearch(e.target.value)}
                  style={{ flex: 1, border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 12, boxSizing: 'border-box' }}
                />
              </div>
              {contacts.length === 0
                ? <p style={iStyle}>Belum ada riwayat percakapan.</p>
                : <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {filteredContacts.map(c => (
                      <label key={c.phone_number} style={{
                        display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px',
                        borderRadius: 6, cursor: 'pointer',
                        background: selected.has(c.phone_number) ? '#eff6ff' : 'transparent',
                      }}>
                        <input type="checkbox" checked={selected.has(c.phone_number)}
                          onChange={() => toggleSelect(c.phone_number)} style={{ flexShrink: 0 }} />
                        <span style={{ fontSize: 13, fontWeight: 500, color: '#111827' }}>
                          {c.contact_name || `+${c.phone_number}`}
                        </span>
                        {c.contact_name && <span style={{ fontSize: 11, color: '#9ca3af' }}>+{c.phone_number}</span>}
                      </label>
                    ))}
                    {filteredContacts.length === 0 && <p style={{ ...iStyle, padding: '8px 0' }}>Tidak ditemukan.</p>}
                  </div>
              }
            </>) : (<>
              {/* Mode import Excel/CSV */}
              <div style={{ marginBottom: 10 }}>
                <p style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>
                  Upload file Excel (.xlsx) atau CSV dengan kolom <strong>phone</strong> (wajib) dan <strong>name</strong> (opsional).
                  Nomor format internasional tanpa + (contoh: <code>628123456789</code>).
                </p>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button onClick={() => !importLoading && importInputRef.current?.click()}
                    disabled={importLoading}
                    style={{ background: importLoading ? '#e5e7eb' : '#f3f4f6', border: '1px solid #d1d5db',
                             borderRadius: 7, padding: '7px 14px', fontSize: 13,
                             cursor: importLoading ? 'not-allowed' : 'pointer', color: '#374151' }}>
                    {importLoading ? '⏳ Membaca file...' : `📊 ${importedContacts.length > 0 ? 'Ganti File' : 'Upload Excel/CSV'}`}
                  </button>
                  <button onClick={downloadTemplate}
                    style={{ fontSize: 13, color: '#2563eb', background: '#eff6ff',
                             border: '1px solid #bfdbfe', borderRadius: 7, padding: '7px 14px', cursor: 'pointer' }}>
                    ⬇ Download Template
                  </button>
                  {importedContacts.length > 0 && (
                    <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 600 }}>
                      ✓ {importedContacts.length} nomor siap dikirim
                    </span>
                  )}
                  {importedContacts.length > 0 && (
                    <button onClick={() => setImportedContacts([])}
                      style={{ fontSize: 11, color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer' }}>
                      Hapus
                    </button>
                  )}
                </div>
                <input ref={importInputRef} type="file" accept=".xlsx,.xls,.csv"
                  onChange={handleImportFile} style={{ display: 'none' }} />
                {importError && (
                  <p style={{ fontSize: 12, color: importError.startsWith('ℹ') ? '#2563eb' : '#dc2626', marginTop: 6 }}>
                    {importError.startsWith('ℹ') ? importError : `⚠ ${importError}`}
                  </p>
                )}
              </div>
              {importedContacts.length > 0 && (
                <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 8 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                        <th style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 600, color: '#6b7280' }}>#</th>
                        <th style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 600, color: '#6b7280' }}>Nomor</th>
                        <th style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 600, color: '#6b7280' }}>Nama</th>
                        <th style={{ padding: '6px 10px' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {importedContacts.slice(0, 100).map((c, i) => (
                        <tr key={c.phone} style={{ borderBottom: '1px solid #f3f4f6' }}>
                          <td style={{ padding: '5px 10px', color: '#9ca3af' }}>{i + 1}</td>
                          <td style={{ padding: '5px 10px', color: '#111827' }}>+{c.phone}</td>
                          <td style={{ padding: '5px 10px', color: '#374151' }}>{c.name || '—'}</td>
                          <td style={{ padding: '5px 10px' }}>
                            <button onClick={() => setImportedContacts(p => p.filter((_, j) => j !== i))}
                              style={{ fontSize: 11, color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {importedContacts.length > 100 && (
                    <div style={{ padding: '6px 10px', fontSize: 11, color: '#6b7280', background: '#f9fafb',
                                  borderTop: '1px solid #e5e7eb', textAlign: 'center' }}>
                      + {importedContacts.length - 100} nomor lainnya (semua akan dikirim)
                    </div>
                  )}
                </div>
              )}
            </>)}
          </div>

          {/* Konten pesan */}
          <div className="card">
            <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 10 }}>Konten Pesan</label>

            <textarea
              value={message} onChange={e => setMessage(e.target.value)}
              rows={4} placeholder="Ketik pesan... (kosongkan jika hanya ingin kirim file)"
              style={{ width: '100%', border: '1px solid #d1d5db', borderRadius: 6, padding: '8px 10px',
                       fontSize: 13, resize: 'vertical', boxSizing: 'border-box', marginBottom: 8 }}
            />
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 12, lineHeight: 1.6 }}>
              Gunakan <code style={{ background: '#f3f4f6', padding: '1px 5px', borderRadius: 4 }}>{'{sapaan}'}</code> untuk sapaan otomatis jika penerima punya nama (format diatur di Settings → Pengiriman),
              atau <code style={{ background: '#f3f4f6', padding: '1px 5px', borderRadius: 4 }}>{'{nama}'}</code> untuk nama saja. Keduanya dikosongkan jika penerima tidak punya nama.
            </div>

            {/* File upload */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button onClick={() => fileInputRef.current?.click()}
                style={{ background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 7,
                         padding: '7px 14px', fontSize: 13, cursor: 'pointer', color: '#374151' }}>
                📎 {file ? 'Ganti File' : 'Lampirkan File'}
              </button>
              {file && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#f0fdf4',
                               border: '1px solid #bbf7d0', borderRadius: 7, padding: '5px 10px' }}>
                  {file.preview
                    ? <img src={file.preview} alt="" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4 }} />
                    : <span style={{ fontSize: 18 }}>📄</span>
                  }
                  <span style={{ fontSize: 12, color: '#374151' }}>{file.filename}</span>
                  <span style={{ fontSize: 11, color: '#9ca3af' }}>({(file.size / 1024 / 1024).toFixed(1)} MB)</span>
                  <button onClick={() => setFile(null)}
                    style={{ background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', fontSize: 16, padding: 0 }}>×</button>
                </div>
              )}
              <input ref={fileInputRef} type="file" accept={MIME_ACCEPT} onChange={handleFileChange} style={{ display: 'none' }} />
            </div>

            {message && file && (
              <p style={{ fontSize: 11, color: '#6b7280', marginTop: 8 }}>
                ℹ Teks akan dikirim sebagai caption di bawah file.
              </p>
            )}
          </div>

          {/* Preview & Submit */}
          {((recipientSource === 'conversation' ? selected.size > 0 : importedContacts.length > 0) || message || file) && (
            <div className="card" style={{ background: '#f8fafc' }}>
              <div style={{ fontSize: 13, color: '#374151', marginBottom: 12 }}>
                <strong>Kirim ke</strong>{' '}
                <strong style={{ color: '#2563eb' }}>
                  {recipientSource === 'import' ? importedContacts.length : selected.size} nomor
                </strong>
                {' '}via <strong>{deviceId}</strong>
                {message && <span> · pesan teks</span>}
                {file && <span> · file: {file.filename}</span>}
              </div>
              {/* Schedule toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={scheduleMode} onChange={e => setScheduleMode(e.target.checked)} />
                  Jadwalkan pengiriman
                </label>
                {scheduleMode && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={e => setScheduledAt(e.target.value)}
                      min={new Date(Date.now() + 60000).toISOString().slice(0, 16)}
                      style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '5px 8px', fontSize: 13 }}
                    />
                    {opHours.active && (
                      <span style={{ fontSize: 11, color: '#6b7280' }}>
                        Jam operasional: {opHours.start}–{opHours.end}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {formError && (
                <p style={{ fontSize: 13, color: '#dc2626', background: '#fee2e2', borderRadius: 6,
                             padding: '7px 12px', marginBottom: 10 }}>⚠ {formError}</p>
              )}
              <button onClick={submit} disabled={submitting || devices.length === 0}
                style={{
                  background: submitting || devices.length === 0 ? '#e5e7eb' : '#1a1a2e',
                  color: submitting || devices.length === 0 ? '#9ca3af' : '#fff',
                  padding: '9px 28px', borderRadius: 8, fontSize: 14, fontWeight: 600,
                  border: 'none', cursor: submitting ? 'not-allowed' : 'pointer',
                }}>
                {submitting ? '⏳ Menyimpan...' : scheduleMode ? '🕐 Jadwalkan Broadcast' : '▶ Mulai Broadcast'}
              </button>
            </div>
          )}
          {formError && selected.size === 0 && !message && !file && (
            <p style={{ fontSize: 13, color: '#dc2626' }}>⚠ {formError}</p>
          )}
        </div>
      )}

      {/* ─ Tab Riwayat ─ */}
      {tab === 'riwayat' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
            <button onClick={loadJobs} style={{ fontSize: 12, background: '#f3f4f6', border: '1px solid #e5e7eb',
                                                 borderRadius: 6, padding: '5px 12px', cursor: 'pointer', color: '#374151' }}>
              🔄 Refresh
            </button>
          </div>

          {jobsLoading && <p style={iStyle}>Memuat riwayat...</p>}
          {!jobsLoading && jobs.length === 0 && (
            <div style={{ textAlign: 'center', padding: '40px 0', color: '#9ca3af' }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>📭</div>
              <div style={{ fontSize: 13 }}>Belum ada broadcast.</div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {jobs.map(job => {
              const sl  = STATUS_LABEL[job.status] || STATUS_LABEL.pending
              const pct = job.total > 0 ? Math.round(((job.sent + job.failed + job.skipped) / job.total) * 100) : 0
              const isOpen = expandedJob === job.id
              return (
                <div key={job.id} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                  {/* Job header */}
                  <div onClick={() => toggleExpand(job.id)} style={{
                    display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px',
                    cursor: 'pointer', background: isOpen ? '#f8faff' : '#fff',
                  }}>
                    <span style={{
                      background: sl.bg, color: sl.color, fontSize: 11, fontWeight: 700,
                      padding: '2px 10px', borderRadius: 99, whiteSpace: 'nowrap', flexShrink: 0,
                    }}>{sl.text}</span>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: '#111827',
                                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {job.message
                          ? job.message.slice(0, 80) + (job.message.length > 80 ? '…' : '')
                          : job.media_filename || '(file)'}
                      </div>
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>
                        📱 {job.device_id} · {job.scheduled_at ? `🕐 ${new Date(job.scheduled_at).toLocaleString('id-ID')}` : new Date(job.created_at).toLocaleString('id-ID')}
                        {' · oleh '}{job.created_by}
                      </div>
                    </div>

                    {/* Progress */}
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontSize: 12, color: '#374151', fontWeight: 600 }}>
                        {job.sent}/{job.total}
                        {job.failed > 0 && <span style={{ color: '#dc2626' }}> · {job.failed} gagal</span>}
                        {job.skipped > 0 && <span style={{ color: '#9ca3af' }}> · {job.skipped} dilewati</span>}
                      </div>
                      {job.status === 'running' && (
                        <div style={{ width: 100, height: 4, background: '#e5e7eb', borderRadius: 2, marginTop: 4 }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: '#2563eb',
                                         borderRadius: 2, transition: 'width .3s' }} />
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      {job.status === 'running' && (
                        <button onClick={e => cancelJob(job.id, e)}
                          style={{ fontSize: 11, background: '#fee2e2', color: '#dc2626',
                                   border: '1px solid #fecaca', borderRadius: 6, padding: '3px 10px', cursor: 'pointer' }}>
                          Batalkan
                        </button>
                      )}
                      {job.status !== 'running' && (
                        <button onClick={e => deleteJob(job.id, e)}
                          style={{ fontSize: 11, background: 'none', color: '#9ca3af',
                                   border: '1px solid #e5e7eb', borderRadius: 6, padding: '3px 8px', cursor: 'pointer' }}>
                          🗑
                        </button>
                      )}
                      <span style={{ fontSize: 11, color: '#9ca3af', alignSelf: 'center' }}>
                        {isOpen ? '▲' : '▼'}
                      </span>
                    </div>
                  </div>

                  {/* Recipient detail */}
                  {isOpen && (
                    <div style={{ borderTop: '1px solid #e5e7eb', padding: '12px 16px',
                                   maxHeight: 320, overflowY: 'auto' }}>
                      {detailLoading
                        ? <p style={iStyle}>Memuat detail...</p>
                        : jobDetail?.recipients?.length
                          ? jobDetail.recipients.map((r, i) => {
                              const rs = REC_STATUS[r.status] || REC_STATUS.pending
                              return (
                                <div key={i} style={{
                                  display: 'flex', alignItems: 'center', gap: 10,
                                  padding: '5px 0', borderBottom: '1px solid #f3f4f6',
                                  fontSize: 13,
                                }}>
                                  <span style={{ color: rs.color, fontWeight: 700, width: 16, textAlign: 'center', flexShrink: 0 }}>{rs.icon}</span>
                                  <span style={{ flex: 1 }}>
                                    {r.contact_name || `+${r.phone_number}`}
                                    {r.contact_name && <span style={{ fontSize: 11, color: '#9ca3af', marginLeft: 6 }}>+{r.phone_number}</span>}
                                  </span>
                                  {r.error && <span style={{ fontSize: 11, color: '#dc2626' }}>{r.error}</span>}
                                  {r.sent_at && <span style={{ fontSize: 11, color: '#9ca3af' }}>
                                    {new Date(r.sent_at).toLocaleTimeString('id-ID')}
                                  </span>}
                                </div>
                              )
                            })
                          : <p style={iStyle}>Tidak ada data penerima.</p>
                      }
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
