import { useState, useEffect, useRef } from 'react'
import { apiFetch } from '../utils/api.js'

const MIME_ACCEPT = '.pdf,.docx,.doc,.txt,.csv,.jpg,.jpeg,.png,.gif,.webp,.mp4,.mp3,.ogg'
const DEFAULT_MAX_FILE_MB = 10

export default function TestBroadcast() {
  const [devices, setDevices]   = useState([])
  const [deviceId, setDeviceId] = useState('')
  const [phone, setPhone]       = useState('')
  const [message, setMessage]   = useState('')
  const [file, setFile]         = useState(null)
  const [loading, setLoading]   = useState(false)
  const [result, setResult]     = useState(null)
  const [error, setError]       = useState(null)
  const [maxFileMb, setMaxFileMb] = useState(DEFAULT_MAX_FILE_MB)
  const [scheduleMode, setScheduleMode] = useState(false)
  const [scheduledAt, setScheduledAt]   = useState('')
  const [opHours, setOpHours]           = useState({ active: true, start: '08:00', end: '21:00' })
  const fileInputRef             = useRef(null)

  useEffect(() => {
    Promise.all([
      apiFetch('/api/devices').then(r => r.json()),
      apiFetch('/api/settings').then(r => r.json()),
    ]).then(([d, s]) => {
      const connected = (d.devices || []).filter(x => x.status === 'connected')
      setDevices(connected)
      if (connected.length > 0) setDeviceId(connected[0].device_id)
      const ss = s.settings || {}
      const mb = parseFloat(ss.broadcast_max_file_mb)
      if (mb > 0) setMaxFileMb(mb)
      setOpHours({
        active: ss.operating_hours_active !== 'false',
        start:  ss.operating_hours_start || '08:00',
        end:    ss.operating_hours_end   || '21:00',
      })
    }).catch(() => {})
  }, [])

  function handleFile(e) {
    const f = e.target.files?.[0]
    if (!f) return
    if (f.size > maxFileMb * 1024 * 1024) { setError(`File terlalu besar. Maksimal ${maxFileMb}MB.`); return }
    const reader = new FileReader()
    reader.onload = ev => {
      const dataUrl = ev.target.result
      const preview = f.type.startsWith('image/') ? dataUrl : null
      setFile({ base64: dataUrl.split(',')[1], mimetype: f.type, filename: f.name, size: f.size, preview })
      setError(null)
    }
    reader.readAsDataURL(f)
    e.target.value = ''
  }

  async function send() {
    setError(null); setResult(null)
    if (!deviceId)         { setError('Pilih device pengirim'); return }
    if (phone.length < 7)  { setError('Isi nomor HP tujuan yang valid'); return }
    if (!message.trim() && !file) { setError('Isi pesan atau lampirkan file'); return }
    if (scheduleMode) {
      if (!scheduledAt) { setError('Pilih waktu jadwal'); return }
      if (opHours.active) {
        const t = new Date(scheduledAt).toTimeString().slice(0, 5)
        if (t < opHours.start || t > opHours.end)
          { setError(`Waktu jadwal di luar jam operasional (${opHours.start}–${opHours.end})`); return }
      }
    }

    setLoading(true)
    try {
      const res  = await apiFetch('/api/broadcast', {
        method: 'POST',
        body: JSON.stringify({
          device_id:      deviceId,
          phone_numbers:  [phone],
          message:        message.trim() || null,
          media_base64:   file?.base64   || null,
          media_mimetype: file?.mimetype || null,
          media_filename: file?.filename || null,
          dry_run:        false,
          scheduled_at:   scheduleMode ? new Date(scheduledAt).toISOString() : null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal mengirim')

      // Jika dijadwalkan, langsung tampil info — tidak perlu poll
      if (data.scheduled_at) {
        setResult({ status: 'scheduled', scheduledAt: data.scheduled_at, phone, message: message.trim(), file: file?.filename })
        setScheduleMode(false); setScheduledAt('')
        return
      }

      // Poll sampai selesai (timeout 3 menit)
      const jobId = data.job_id
      let done = false
      const pollDeadline = Date.now() + 3 * 60 * 1000
      while (!done) {
        if (Date.now() > pollDeadline) {
          setError('Timeout — job tidak selesai dalam 3 menit. Cek tab Riwayat di Broadcast.')
          break
        }
        await new Promise(r => setTimeout(r, 1500))
        const jr  = await apiFetch(`/api/broadcast/${jobId}`).then(r => r.json())
        const job = jr.job
        if (['completed','failed','cancelled'].includes(job.status)) {
          const rec = jr.recipients?.[0]
          const recError = rec?.error
            || (!rec ? 'Recipient tidak ditemukan di DB — pastikan backend sudah direstart'
                : rec.status === 'failed' ? 'Gagal kirim (error kosong — cek log backend)'
                : rec.status !== 'sent' ? `Status tidak terduga: ${rec.status || 'NULL'}`
                : null)
          setResult({
            status:  rec?.status,
            error:   recError,
            message: message.trim(),
            file:    file?.filename,
            phone:   phone,
          })
          done = true
        }
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const inputStyle = { border: '1px solid #d1d5db', borderRadius: 6, padding: '7px 10px', fontSize: 13 }

  return (
    <div style={{ maxWidth: 620 }}>
      <h2 style={{ marginBottom: 4 }}>🧪 Uji Coba Broadcast</h2>
      <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 24 }}>
        Kirim pesan broadcast ke 1 nomor untuk memverifikasi tampilan pesan dan file sebelum broadcast ke banyak penerima.
        Semua pengaturan pengiriman (delay, humanlike) tetap berlaku.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

        {/* Device & nomor */}
        <div className="card">
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 5 }}>Device Pengirim</label>
              {devices.length === 0
                ? <p style={{ fontSize: 12, color: '#9ca3af' }}>Tidak ada device terhubung.</p>
                : <select value={deviceId} onChange={e => setDeviceId(e.target.value)} style={inputStyle}>
                    {devices.map(d => <option key={d.device_id} value={d.device_id}>📱 {d.device_id}{d.wa_number ? ` — ${d.wa_number}` : ''}</option>)}
                  </select>
              }
            </div>
            <div style={{ flex: 1, minWidth: 180 }}>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 5 }}>Nomor HP Tujuan</label>
              <input
                type="text"
                value={phone}
                onChange={e => setPhone(e.target.value.replace(/\D/g, ''))}
                placeholder="628xxxxxxxxxx"
                style={{ ...inputStyle, width: '100%', boxSizing: 'border-box' }}
              />
            </div>
          </div>
          {phone && (
            <div style={{ marginTop: 10, fontSize: 11, color: '#92400e', background: '#fffbeb',
                          border: '1px solid #fcd34d', borderRadius: 6, padding: '6px 10px' }}>
              ⚠️ Jangan isi nomor yang sama dengan nomor WA device CS — WA tidak bisa kirim ke diri sendiri.
            </div>
          )}
        </div>

        {/* Konten */}
        <div className="card">
          <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 8 }}>Pesan</label>
          <textarea
            value={message} onChange={e => setMessage(e.target.value)} rows={4}
            placeholder="Ketik pesan... (kosongkan jika hanya kirim file)"
            style={{ ...inputStyle, width: '100%', resize: 'vertical', boxSizing: 'border-box', marginBottom: 12 }}
          />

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
                  ? <img src={file.preview} alt="" style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4 }} />
                  : <span style={{ fontSize: 16 }}>📄</span>
                }
                <span style={{ fontSize: 12, color: '#374151' }}>{file.filename}</span>
                <span style={{ fontSize: 11, color: '#9ca3af' }}>({(file.size / 1024 / 1024).toFixed(1)} MB)</span>
                <button onClick={() => setFile(null)}
                  style={{ background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', fontSize: 16, padding: 0 }}>×</button>
              </div>
            )}
            <input ref={fileInputRef} type="file" accept={MIME_ACCEPT} onChange={handleFile} style={{ display: 'none' }} />
          </div>

          {message && file && (
            <p style={{ fontSize: 11, color: '#6b7280', marginTop: 8 }}>
              ℹ Teks akan dikirim sebagai caption di bawah file.
            </p>
          )}
        </div>

        {/* Error */}
        {error && (
          <p style={{ fontSize: 13, color: '#dc2626', background: '#fee2e2', borderRadius: 8,
                       padding: '8px 12px' }}>⚠ {error}</p>
        )}

        {/* Schedule toggle */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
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

        {/* Send button */}
        <button onClick={send} disabled={loading || devices.length === 0}
          style={{
            background: loading || devices.length === 0 ? '#e5e7eb' : '#7c3aed',
            color: loading || devices.length === 0 ? '#9ca3af' : '#fff',
            padding: '10px 28px', borderRadius: 8, fontSize: 14, fontWeight: 600,
            border: 'none', cursor: loading ? 'not-allowed' : 'pointer', width: 'fit-content',
          }}>
          {loading ? '⏳ Menyimpan...' : scheduleMode ? '🕐 Jadwalkan Uji Coba' : '▶ Kirim Uji Coba'}
        </button>

        {/* Result */}
        {result && result.status === 'scheduled' && (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '14px 16px' }}>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6, color: '#2563eb' }}>
              🕐 Dijadwalkan
            </div>
            <div style={{ fontSize: 13, color: '#374151', lineHeight: 1.6 }}>
              <div>Ke: <strong>+{result.phone}</strong></div>
              <div>Waktu: {new Date(result.scheduledAt).toLocaleString('id-ID')}</div>
              {result.message && <div>Pesan: {result.message.slice(0, 100)}</div>}
              {result.file && <div>File: {result.file}</div>}
              <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4 }}>
                Job tersimpan — lihat progres di menu Broadcast → Riwayat.
              </div>
            </div>
          </div>
        )}
        {result && result.status !== 'scheduled' && (
          <div style={{
            background: result.status === 'sent' ? '#f0fdf4' : '#fef2f2',
            border: `1px solid ${result.status === 'sent' ? '#bbf7d0' : '#fecaca'}`,
            borderRadius: 10, padding: '14px 16px',
          }}>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6,
                           color: result.status === 'sent' ? '#16a34a' : '#dc2626' }}>
              {result.status === 'sent' ? '✓ Berhasil Dikirim' : '✗ Gagal'}
            </div>
            <div style={{ fontSize: 13, color: '#374151', lineHeight: 1.6 }}>
              <div>Ke: <strong>+{result.phone}</strong></div>
              {result.message && <div>Pesan: {result.message.slice(0, 100)}{result.message.length > 100 ? '…' : ''}</div>}
              {result.file && <div>File: {result.file}</div>}
              {result.error && result.status !== 'sent' && <div style={{ color: '#dc2626' }}>Error: {result.error}</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
