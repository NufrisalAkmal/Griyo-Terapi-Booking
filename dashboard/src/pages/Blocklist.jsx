import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

export default function Blocklist() {
  const [list, setList]         = useState([])
  const [loading, setLoading]   = useState(true)
  const [phone, setPhone]       = useState('')
  const [reason, setReason]     = useState('')
  const [adding, setAdding]     = useState(false)
  const [error, setError]       = useState(null)
  const [search, setSearch]     = useState('')

  // Keywords
  const [keywords, setKeywords]       = useState([])
  const [kwLoading, setKwLoading]     = useState(true)
  const [kwInput, setKwInput]         = useState('')
  const [kwAdding, setKwAdding]       = useState(false)
  const [patterns, setPatterns]       = useState([])
  const [showPatterns, setShowPatterns] = useState(false)

  const load = () =>
    apiFetch('/api/blocked-numbers')
      .then(r => r.json())
      .then(d => { setList(d.blocked || []); setLoading(false) })
      .catch(() => setLoading(false))

  const loadKeywords = () =>
    apiFetch('/api/spam-keywords')
      .then(r => r.json())
      .then(d => { setKeywords(d.keywords || []); setKwLoading(false) })
      .catch(() => setKwLoading(false))

  const loadPatterns = () =>
    apiFetch('/api/spam-patterns')
      .then(r => r.json())
      .then(d => setPatterns(d.patterns || []))
      .catch(() => {})

  useEffect(() => { load(); loadKeywords(); loadPatterns() }, [])

  const block = async (e) => {
    e.preventDefault()
    setError(null)
    setAdding(true)
    try {
      const res  = await apiFetch('/api/blocked-numbers', {
        method: 'POST',
        body: JSON.stringify({ phone_number: phone.replace(/\D/g, ''), reason }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal memblokir')
      setPhone(''); setReason(''); load()
    } catch (err) { setError(err.message) }
    finally { setAdding(false) }
  }

  const unblock = async (ph) => {
    if (!confirm(`Buka blokir ${ph}?`)) return
    await apiFetch(`/api/blocked-numbers/${ph}`, { method: 'DELETE' })
    load()
  }

  const addKeyword = async (e) => {
    e.preventDefault()
    const kw = kwInput.trim().toLowerCase()
    if (!kw || keywords.includes(kw)) return
    setKwAdding(true)
    try {
      const res  = await apiFetch('/api/spam-keywords', {
        method: 'POST',
        body: JSON.stringify({ keyword: kw }),
      })
      if (res.ok) { setKwInput(''); loadKeywords() }
    } catch { /* ignore */ }
    finally { setKwAdding(false) }
  }

  const removeKeyword = async (kw) => {
    await apiFetch(`/api/spam-keywords/${encodeURIComponent(kw)}`, { method: 'DELETE' })
    loadKeywords()
  }

  const fmt = ts => ts ? new Date(ts).toLocaleString('id-ID') : '-'
  const filtered = list.filter(r =>
    !search || r.phone_number.includes(search) || (r.reason || '').toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div style={{ maxWidth: 760 }}>
      <h2 style={{ marginBottom: 4 }}>🚫 Blokir & Filter Spam</h2>
      <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
        Nomor yang diblokir tidak akan dibalas AI. Keyword aktif memblokir otomatis jika pesan mengandung kata tersebut.
      </p>

      {/* Pattern bawaan */}
      <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
        <button
          onClick={() => setShowPatterns(p => !p)}
          style={{
            width: '100%', textAlign: 'left', background: 'none', border: 'none',
            padding: '12px 16px', cursor: 'pointer', fontSize: 13,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}
        >
          <span>
            <strong>🛡 Filter Bawaan</strong>
            <span style={{ fontSize: 12, color: '#6b7280', marginLeft: 8 }}>
              {patterns.length} pattern aktif — selalu berjalan, tidak bisa dinonaktifkan
            </span>
          </span>
          <span style={{ fontSize: 11, color: '#6b7280' }}>{showPatterns ? '▲ Tutup' : '▼ Lihat'}</span>
        </button>

        {showPatterns && (
          <div style={{ borderTop: '1px solid #f3f4f6' }}>
            {patterns.map((p, i) => (
              <div key={i} style={{
                padding: '10px 16px', borderBottom: '1px solid #f9fafb',
                display: 'flex', gap: 12, alignItems: 'flex-start',
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 2 }}>
                    {p.label}
                  </div>
                  <div style={{ fontSize: 11, color: '#6b7280' }}>
                    Contoh: <em>{p.contoh}</em>
                  </div>
                </div>
                <code style={{
                  fontSize: 10, background: '#f3f4f6', color: '#7c3aed',
                  padding: '2px 6px', borderRadius: 4, flexShrink: 0,
                  maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap', display: 'block',
                }}>
                  {p.pattern}
                </code>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Keyword Management */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>🔍 Keyword Tambahan</div>
        <p style={{ fontSize: 12, color: '#6b7280', marginBottom: 12 }}>
          Tambahkan kata-kata spesifik selain filter bawaan di atas. Pesan yang mengandung keyword ini akan otomatis diblokir.
        </p>

        <form onSubmit={addKeyword} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input
            value={kwInput}
            onChange={e => setKwInput(e.target.value)}
            placeholder="Contoh: promo, giveaway, klik disini..."
            style={{ flex: 1, border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 13 }}
          />
          <button type="submit" disabled={kwAdding || !kwInput.trim()}
            style={{ background: '#f59e0b', color: '#fff', padding: '6px 16px', fontSize: 13, flexShrink: 0 }}>
            {kwAdding ? '...' : '+ Tambah'}
          </button>
        </form>

        {kwLoading && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#6b7280', fontSize: 12 }}>
            <div className="qr-spinner" style={{ width: 14, height: 14, borderWidth: 2 }} /> Memuat...
          </div>
        )}
        {!kwLoading && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {keywords.length === 0 && (
              <span style={{ fontSize: 12, color: '#9ca3af' }}>Belum ada keyword kustom.</span>
            )}
            {keywords.map(kw => (
              <div key={kw} style={{
                display: 'flex', alignItems: 'center', gap: 4,
                background: '#fef3c7', border: '1px solid #fde68a',
                borderRadius: 99, padding: '3px 10px 3px 12px', fontSize: 12, color: '#92400e',
              }}>
                {kw}
                <button onClick={() => removeKeyword(kw)}
                  title={`Hapus keyword "${kw}"`}
                  style={{ background: 'none', border: 'none', cursor: 'pointer',
                           fontSize: 14, color: '#d97706', padding: '0 2px', lineHeight: 1,
                           borderRadius: '50%', transition: 'background .1s' }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#fcd34d'; e.currentTarget.style.color = '#92400e' }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = '#d97706' }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Form blokir manual */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12 }}>Blokir Nomor Manual</div>
        <form onSubmit={block} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label style={{ fontSize: 11, display: 'block', marginBottom: 3, color: '#6b7280' }}>Nomor HP</label>
            <input value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, ''))}
              placeholder="6281234567890"
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 13, width: 170 }} />
            {phone.length > 0 && phone.length < 10 && (
              <p style={{ fontSize: 11, color: '#dc2626', marginTop: 3 }}>Nomor terlalu pendek</p>
            )}
            {phone.length >= 10 && (
              <p style={{ fontSize: 11, color: '#6b7280', marginTop: 3 }}>+<strong>{phone}</strong></p>
            )}
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <label style={{ fontSize: 11, display: 'block', marginBottom: 3, color: '#6b7280' }}>Alasan (opsional)</label>
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Spam, penipuan, dll"
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 13, width: '100%' }} />
          </div>
          <button type="submit" disabled={adding || phone.length < 10}
            style={{ background: (adding || phone.length < 10) ? '#fca5a5' : '#dc2626', color: '#fff', padding: '6px 18px', fontSize: 13, cursor: (adding || phone.length < 10) ? 'not-allowed' : 'pointer' }}>
            {adding ? 'Memblokir...' : '+ Blokir'}
          </button>
        </form>
        {error && <p style={{ fontSize: 13, color: '#dc2626', marginTop: 8 }}>⚠ {error}</p>}
      </div>

      {/* Daftar nomor diblokir */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #f3f4f6',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{list.length} nomor diblokir</span>
          <input placeholder="Cari nomor atau alasan..." value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '5px 10px', fontSize: 12, width: 220 }} />
        </div>

        {loading && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 16, color: '#6b7280', fontSize: 13 }}>
            <div className="qr-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> Memuat...
          </div>
        )}
        {!loading && filtered.length === 0 && (
          <div style={{ padding: '24px 16px', textAlign: 'center', color: '#9ca3af' }}>
            <div style={{ fontSize: 28, marginBottom: 8 }}>{search ? '🔍' : '✅'}</div>
            <div style={{ fontSize: 13 }}>
              {search ? `Tidak ada hasil untuk "${search}".` : 'Belum ada nomor yang diblokir.'}
            </div>
          </div>
        )}
        {filtered.map(r => (
          <div key={r.phone_number} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '10px 16px', borderBottom: '1px solid #f9fafb', gap: 12,
          }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>+{r.phone_number}</span>
                <span style={{
                  fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 99,
                  background: r.blocked_by === 'system' ? '#fee2e2' : '#fef3c7',
                  color: r.blocked_by === 'system' ? '#dc2626' : '#92400e',
                }}>
                  {r.blocked_by === 'system' ? 'AUTO' : r.blocked_by}
                </span>
              </div>
              <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>
                {r.reason || '—'} · {fmt(r.blocked_at)}
              </div>
            </div>
            <button onClick={() => unblock(r.phone_number)}
              style={{ background: '#f3f4f6', color: '#374151', fontSize: 12, padding: '4px 12px', flexShrink: 0 }}>
              Buka Blokir
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
