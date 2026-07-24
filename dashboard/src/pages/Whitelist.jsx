import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

export default function Whitelist() {
  const [list, setList]       = useState([])
  const [loading, setLoading] = useState(true)
  const [phone, setPhone]     = useState('')
  const [adding, setAdding]   = useState(false)
  const [error, setError]     = useState(null)

  const load = () =>
    apiFetch('/api/whitelist')
      .then(r => r.json())
      .then(d => { setList(d.numbers || []); setLoading(false) })
      .catch(() => setLoading(false))

  useEffect(() => { load() }, [])

  const add = async (e) => {
    e.preventDefault()
    const p = phone.replace(/\D/g, '')
    if (!p) return
    setError(null)
    setAdding(true)
    try {
      const res  = await apiFetch('/api/whitelist', {
        method: 'POST',
        body: JSON.stringify({ phone_number: p }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal menambah')
      setPhone(''); setList(data.numbers || [])
    } catch (err) { setError(err.message) }
    finally { setAdding(false) }
  }

  const remove = async (p) => {
    if (!confirm(`Hapus ${p} dari whitelist number?`)) return
    const res  = await apiFetch(`/api/whitelist/${p}`, { method: 'DELETE' })
    const data = await res.json()
    setList(data.numbers || [])
  }

  return (
    <div style={{ maxWidth: 560, margin: '0 auto' }}>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>Whitelist Number</h2>
      <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
        Nomor dalam daftar ini selalu mendapat balasan AI — mengabaikan toggle AI global dan per device.
        Setiap percakapan menyimpan debug info (tool calls, KB confidence) yang bisa dilihat di Pesan Masuk.
      </p>

      {/* Form tambah */}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>Tambah Nomor Testing</h3>
        <form onSubmit={add} style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            value={phone}
            onChange={e => setPhone(e.target.value.replace(/\D/g, ''))}
            placeholder="628xxxxxxxxxx"
            maxLength={15}
            style={{
              flex: 1, border: '1px solid #d1d5db', borderRadius: 8,
              padding: '8px 12px', fontSize: 13, outline: 'none',
              fontFamily: 'monospace',
            }}
          />
          <button
            type="submit"
            disabled={adding || phone.length < 10}
            style={{
              padding: '8px 16px', borderRadius: 8, border: 'none',
              background: (adding || phone.length < 10) ? '#a78bfa' : '#7c3aed', color: '#fff',
              fontWeight: 600, fontSize: 13, cursor: (adding || phone.length < 10) ? 'not-allowed' : 'pointer',
            }}
          >
            {adding ? 'Menambah...' : '+ Tambah'}
          </button>
        </form>
        {phone.length > 0 && phone.length < 10 && (
          <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>
            Nomor terlalu pendek — format internasional tanpa + (contoh: 628123456789)
          </p>
        )}
        {phone.length >= 10 && (
          <p style={{ fontSize: 11, color: '#6b7280', marginTop: 6 }}>
            Akan ditambah sebagai: <strong>+{phone}</strong>
          </p>
        )}
        {error && <p style={{ fontSize: 12, color: '#dc2626', marginTop: 8 }}>{error}</p>}
      </div>

      {/* Daftar */}
      <div className="card">
        <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>
          Nomor Testing ({list.length})
        </h3>
        {loading ? (
          <p style={{ fontSize: 13, color: '#9ca3af' }}>Memuat...</p>
        ) : list.length === 0 ? (
          <p style={{ fontSize: 13, color: '#9ca3af', textAlign: 'center', padding: '16px 0' }}>
            Belum ada nomor whitelist.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {list.map(p => (
              <div key={p} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '8px 12px', background: '#faf5ff', borderRadius: 8,
                border: '1px solid #ede9fe',
              }}>
                <div>
                  <span style={{ fontWeight: 600, fontSize: 13, color: '#374151' }}>+{p}</span>
                  <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 700, color: '#5b21b6', background: '#ede9fe', border: '1px solid #c4b5fd', borderRadius: 10, padding: '1px 6px' }}>🧪 Testing</span>
                </div>
                <button
                  onClick={() => remove(p)}
                  style={{
                    background: 'none', border: '1px solid #fca5a5', borderRadius: 6,
                    color: '#dc2626', fontSize: 12, padding: '3px 10px', cursor: 'pointer',
                  }}
                >
                  Hapus
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Info */}
      <div style={{
        marginTop: 16, padding: '10px 14px', background: '#fefce8',
        border: '1px solid #fde68a', borderRadius: 8, fontSize: 12, color: '#92400e',
      }}>
        ⚠ Nomor whitelist tetap menerima balasan AI meski toggle dimatikan.
        Gunakan untuk testing saja — jangan masukkan nomor customer nyata.
      </div>
    </div>
  )
}
