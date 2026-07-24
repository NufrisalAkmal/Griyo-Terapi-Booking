import { useState, useEffect } from 'react'
import { apiFetch, getUser, hasPermission } from '../utils/api.js'

const TABS = [
  { id: 'umum',        label: 'Umum',         icon: '⚙' },
  { id: 'operasional', label: 'Operasional',  icon: '🕐' },
]

const fieldWrap = { marginBottom: 16 }
const labelStyle = { display: 'block', fontWeight: 600, fontSize: 13, color: '#374151', marginBottom: 4 }
const descStyle = { fontSize: 12, color: '#6b7280', margin: '0 0 8px 0' }

export default function Settings() {
  const me = getUser()
  const [tab, setTab] = useState(() => TABS.find(t => hasPermission('settings_' + t.id))?.id || 'umum')
  const [values, setValues] = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null)
  const [resetting, setResetting] = useState(false)

  useEffect(() => {
    apiFetch('/api/settings')
      .then(r => r.json())
      .then(d => { setValues(d.settings || {}); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])

  const set = (key, val) => setValues(p => ({ ...p, [key]: val }))

  const save = async () => {
    setSaving(true); setStatus(null)
    try {
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      if (res.ok) setStatus({ ok: true, msg: 'Pengaturan disimpan.' })
      else setStatus({ ok: false, msg: `Gagal: ${(await res.json()).detail || res.status}` })
    } catch { setStatus({ ok: false, msg: 'Network error' }) }
    finally { setSaving(false) }
  }

  const label = (text) => <label style={labelStyle}>{text}</label>
  const field = (key, placeholder, type = 'text') => (
    <input className="input" type={type} value={values[key] || ''}
      onChange={e => set(key, e.target.value)} placeholder={placeholder} />
  )

  if (loading) return <div className="page"><p style={{ color: '#9ca3af' }}>Memuat...</p></div>

  return (
    <div className="page" style={{ maxWidth: 700 }}>
      <div className="page-header"><h2>⚙️ Pengaturan</h2></div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 0, borderBottom: '2px solid #e5e7eb', marginBottom: 20 }}>
        {TABS.filter(t => hasPermission('settings_' + t.id)).map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            style={{
              padding: '8px 16px', cursor: 'pointer', background: 'none',
              border: 'none', borderBottom: tab === t.id ? '2px solid #2563eb' : '2px solid transparent',
              fontWeight: tab === t.id ? 700 : 500, fontSize: 13, color: tab === t.id ? '#2563eb' : '#6b7280',
              marginBottom: -2, transition: 'all .15s',
            }}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'umum' && (
        <div>
          <div className="card">
            <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 16, color: '#111827' }}>Bot CS</h3>
            <div style={fieldWrap}>
              {label('Nama Bot CS')}
              <p style={descStyle}>Nama yang digunakan bot saat memperkenalkan diri ke customer via WhatsApp</p>
              {field('persona_name', 'contoh: Sari')}
            </div>
            <div style={fieldWrap}>
              {label('Deskripsi Karakter')}
              <p style={descStyle}>Karakter bot yang tampil di pesan pembuka</p>
              <textarea className="input" rows={2} value={values['persona_description'] || ''}
                onChange={e => set('persona_description', e.target.value)}
                placeholder="contoh: Staf customer service yang helpful dan sabar." />
            </div>
          </div>
        </div>
      )}

      {tab === 'operasional' && (
        <div>
          <div className="card">
            <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 16, color: '#111827' }}>Jam Operasional</h3>
            <div style={fieldWrap}>
              {label('Jam Buka')}
              <p style={descStyle}>Bot aktif mulai jam ini (format HH:MM)</p>
              {field('operating_hours_start', '08:00')}
            </div>
            <div style={fieldWrap}>
              {label('Jam Tutup')}
              <p style={descStyle}>Bot nonaktif setelah jam ini (format HH:MM)</p>
              {field('operating_hours_end', '21:00')}
            </div>
            <div style={fieldWrap}>
              {label('Rate Limit per Jam')}
              <p style={descStyle}>Maksimal pesan bot ke satu nomor dalam 1 jam</p>
              {field('rate_limit_per_hour', '60')}
            </div>
            <div style={fieldWrap}>
              {label('Durasi Minimal Sewa (jam)')}
              <p style={descStyle}>Minimal durasi booking alat dalam jam</p>
              {field('min_booking_hours', '2')}
            </div>
          </div>
        </div>
      )}

      {/* Status + Save */}
      {status && (
        <div style={{
          padding: '8px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13,
          background: status.ok ? '#ecfdf5' : '#fef2f2', color: status.ok ? '#065f46' : '#991b1b',
          border: `1px solid ${status.ok ? '#a7f3d0' : '#fecaca'}`,
        }}>{status.ok ? '✅' : '⚠'} {status.msg}</div>
      )}

      <button className="btn btn-primary" onClick={save} disabled={saving}
        style={{ marginRight: 8 }}>
        {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
      </button>
    </div>
  )
}
