import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

const PERF_INFO = [
  {
    metric: 'Customer Unik',
    rumus: 'COUNT(DISTINCT phone_number) dari pesan masuk',
    penjelasan: 'Jumlah nomor HP berbeda yang mengirim pesan dalam periode ini. Satu customer bisa kirim banyak pesan — tetap dihitung 1.',
  },
  {
    metric: 'Avg Response Time',
    rumus: 'AVG(waktu_balasan_pertama − waktu_pesan_masuk) / 60 menit',
    penjelasan: 'Rata-rata selisih waktu antara pesan masuk dari customer dan balasan pertama yang dikirim (oleh AI atau CS). Hanya menghitung balasan yang datang dalam 24 jam. Jika tidak ada balasan dalam 24 jam, tidak masuk kalkulasi.',
  },
  {
    metric: 'Belum Dibalas',
    rumus: 'COUNT DISTINCT phone_number yang tidak punya pesan keluar sama sekali dalam periode',
    penjelasan: 'Customer yang mengirim pesan tapi tidak ada satupun balasan keluar (dari AI maupun CS) dalam seluruh periode yang dipilih. Dinyatakan juga sebagai persentase dari total customer unik.',
  },
  {
    metric: 'AI Replies',
    rumus: 'COUNT pesan keluar WHERE sender_type = "ai_agent"',
    penjelasan: 'Jumlah pesan yang dikirim otomatis oleh AI agent. Persentase = AI replies ÷ total pesan keluar × 100.',
  },
  {
    metric: 'CS Replies',
    rumus: 'COUNT pesan keluar WHERE sender_type = "human_cs"',
    penjelasan: 'Jumlah pesan yang dikirim manual oleh supervisor/CS melalui dashboard.',
  },
]

const today   = new Date().toISOString().slice(0, 10)
const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)

const SENDER_LABEL = {
  customer:  { text: 'Customer',  color: '#6b7280' },
  human_cs:  { text: '👤 CS',     color: '#2563eb' },
  ai_agent:  { text: '🤖 AI',     color: '#7c3aed' },
}

export default function Reports() {
  const [dateFrom, setDateFrom]   = useState(weekAgo)
  const [dateTo, setDateTo]       = useState(today)
  const [deviceId, setDeviceId]   = useState('')
  const [devices, setDevices]     = useState([])
  const [rows, setRows]           = useState([])
  const [loading, setLoading]     = useState(false)
  const [tab, setTab]             = useState('summary')
  const [convs, setConvs]         = useState([])
  const [convLoading, setConvLoading] = useState(false)
  const [expanded, setExpanded]   = useState({})
  const [search, setSearch]       = useState('')
  const [aiStatus, setAiStatus]   = useState(null)
  const [perf, setPerf]           = useState([])
  const [perfLoading, setPerfLoading] = useState(false)
  const [peakHours, setPeakHours] = useState([])
  const [showPerfInfo, setShowPerfInfo] = useState(false)
  const [tokenRows, setTokenRows] = useState([])
  const [tokenLoading, setTokenLoading] = useState(false)
  const [unansweredModal, setUnansweredModal] = useState(null) // { device_id, rows } | null
  const [unansweredLoading, setUnansweredLoading] = useState(false)

  // Load device list + AI status
  useEffect(() => {
    apiFetch('/api/conversations')
      .then(r => r.json())
      .then(d => setDevices((d.devices || []).map(dev => dev.device_id)))
      .catch(() => {})
    apiFetch('/api/reports/ai-status')
      .then(r => r.json())
      .then(setAiStatus)
      .catch(() => {})
  }, [])

  const [filterError, setFilterError] = useState(null)

  const loadSummary = async (e) => {
    e?.preventDefault()
    setFilterError(null)
    if (dateFrom > dateTo) {
      setFilterError('Tanggal "Dari" tidak boleh lebih besar dari "Sampai".')
      return
    }
    setLoading(true)
    try {
      const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo })
      if (deviceId) params.set('device_id', deviceId)
      const res  = await apiFetch(`/api/reports/summary?${params}`)
      if (!res.ok) throw new Error()
      const data = await res.json()
      setRows(data.rows || [])
    } catch {
      setFilterError('Gagal memuat laporan. Coba lagi.')
    } finally {
      setLoading(false)
    }
  }

  const loadConversations = async () => {
    setConvLoading(true)
    try {
      const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo })
      if (deviceId) params.set('device_id', deviceId)
      const res  = await apiFetch(`/api/reports/conversations?${params}`)
      if (!res.ok) throw new Error()
      const data = await res.json()
      setConvs(data.conversations || [])
    } catch {
      setConvs([])
    } finally {
      setConvLoading(false)
    }
  }

  const loadPerformance = async () => {
    setPerfLoading(true)
    try {
      const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo })
      if (deviceId) params.set('device_id', deviceId)
      const [perfRes, peakRes] = await Promise.all([
        apiFetch(`/api/reports/performance?${params}`),
        apiFetch(`/api/reports/peak-hours?${params}`),
      ])
      const perfData = await perfRes.json()
      const peakData = await peakRes.json()
      setPerf(perfData.performance || [])
      setPeakHours(peakData.hours || [])
    } catch { setPerf([]) }
    finally { setPerfLoading(false) }
  }

  const loadTokenUsage = async () => {
    setTokenLoading(true)
    try {
      const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo })
      if (deviceId) params.set('device_id', deviceId)
      const res = await apiFetch(`/api/reports/token-usage?${params}`)
      if (!res.ok) throw new Error()
      const data = await res.json()
      setTokenRows(data.rows || [])
    } catch { setTokenRows([]) }
    finally { setTokenLoading(false) }
  }

  const openUnanswered = async (deviceId) => {
    setUnansweredLoading(true)
    setUnansweredModal({ device_id: deviceId, rows: [] })
    try {
      const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo, device_id: deviceId })
      const res  = await apiFetch(`/api/reports/unanswered?${params}`)
      const data = await res.json()
      setUnansweredModal({ device_id: deviceId, rows: data.unanswered || [] })
    } catch { setUnansweredModal({ device_id: deviceId, rows: [] }) }
    finally { setUnansweredLoading(false) }
  }

  const handleTabChange = (t) => {
    setTab(t)
    if (t === 'conversations' && convs.length === 0) loadConversations()
    if (t === 'performance' && perf.length === 0) loadPerformance()
    if (t === 'tokens') loadTokenUsage()
  }

  const total = rows.reduce((acc, r) => ({
    masuk:    acc.masuk    + (r.pesan_masuk   || 0),
    keluar:   acc.keluar   + (r.pesan_keluar  || 0),
    ai:       acc.ai       + (r.balasan_ai    || 0),
    cs:       acc.cs       + (r.balasan_cs    || 0),
  }), { masuk: 0, keluar: 0, ai: 0, cs: 0 })

  return (
    <div style={{ maxWidth: 960 }}>
      <h2 style={{ marginBottom: 16 }}>Laporan</h2>

      {/* AI Status banner */}
      {aiStatus && (
        <div className="card" style={{ marginBottom: 16, display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#374151' }}>AI Global</span>
            <span style={{
              background: aiStatus.global_ai_on ? '#dcfce7' : '#fee2e2',
              color: aiStatus.global_ai_on ? '#16a34a' : '#dc2626',
              fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 99,
            }}>
              {aiStatus.global_ai_on ? 'ON' : 'OFF'}
            </span>
          </div>
          <div style={{ fontSize: 13, color: '#374151' }}>
            Device aktif AI:
            <strong style={{ marginLeft: 6, color: aiStatus.active_devices > 0 ? '#16a34a' : '#dc2626' }}>
              {aiStatus.active_devices}/{aiStatus.total_devices}
            </strong>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {aiStatus.devices.map(d => (
              <span key={d.device_id} style={{
                fontSize: 11, padding: '2px 10px', borderRadius: 99, fontWeight: 600,
                background: d.effective ? '#dcfce7' : '#f3f4f6',
                color: d.effective ? '#16a34a' : '#9ca3af',
              }}>
                📱 {d.device_id} {d.effective ? '●' : '○'}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter */}
      <div className="card" style={{ marginBottom: 16 }}>
        <form onSubmit={loadSummary}
          style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Dari</label>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px' }} />
          </div>
          <div>
            <label style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Sampai</label>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px' }} />
          </div>
          <div>
            <label style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Device</label>
            <select value={deviceId} onChange={e => setDeviceId(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', background: '#fff' }}>
              <option value=''>Semua Device</option>
              {devices.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <button type="submit" style={{ background: '#2563eb', color: '#fff' }} disabled={loading}>
            {loading ? 'Loading...' : 'Tampilkan'}
          </button>
        </form>
        {filterError && <p style={{ fontSize: 13, color: '#dc2626', marginTop: 8 }}>{filterError}</p>}
      </div>

      {rows.length > 0 && (
        <>
          {/* Summary cards */}
          <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
            {[
              { label: 'Pesan Masuk',   value: total.masuk,  color: '#2563eb' },
              { label: 'Pesan Keluar',  value: total.keluar, color: '#16a34a' },
              { label: '👤 Balasan CS', value: total.cs,     color: '#2563eb' },
              { label: '🤖 Balasan AI', value: total.ai,     color: '#7c3aed' },
            ].map(s => (
              <div key={s.label} className="card" style={{ flex: 1, textAlign: 'center' }}>
                <div style={{ fontSize: 28, fontWeight: 700, color: s.color }}>{s.value}</div>
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>{s.label}</div>
              </div>
            ))}
          </div>

          {/* Tab */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            {[
              { key: 'summary',      label: 'Ringkasan Harian' },
              { key: 'performance',  label: '📊 Performa' },
              { key: 'conversations',label: 'Percakapan' },
              { key: 'tokens',       label: '🔢 Token AI' },
            ].map(t => (
              <button key={t.key} onClick={() => handleTabChange(t.key)}
                style={{
                  background: tab === t.key ? '#1a1a2e' : '#e5e7eb',
                  color: tab === t.key ? '#fff' : '#374151',
                  borderRadius: 6, padding: '6px 16px', fontSize: 13,
                }}>
                {t.label}
              </button>
            ))}
            {(tab === 'conversations' || tab === 'performance' || tab === 'tokens') && (
              <button
                onClick={tab === 'conversations' ? loadConversations : tab === 'performance' ? loadPerformance : loadTokenUsage}
                disabled={convLoading || perfLoading || tokenLoading}
                style={{ background: '#f3f4f6', color: '#374151', fontSize: 13, borderRadius: 6, padding: '6px 12px' }}>
                🔄 Refresh
              </button>
            )}
          </div>

          {/* Summary table */}
          {tab === 'summary' && (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Device</th>
                    <th>Masuk</th>
                    <th>Keluar</th>
                    <th>👤 CS</th>
                    <th>🤖 AI</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.tanggal}</td>
                      <td>{r.device_id}</td>
                      <td>{r.pesan_masuk}</td>
                      <td>{r.pesan_keluar}</td>
                      <td style={{ color: '#2563eb' }}>{r.balasan_cs || 0}</td>
                      <td style={{ color: '#7c3aed' }}>{r.balasan_ai || 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Performance */}
          {tab === 'performance' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {perfLoading && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#6b7280', fontSize: 13, padding: '8px 0' }}>
                  <div className="qr-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> Memuat data performa...
                </div>
              )}

              {/* Cara kalkulasi */}
              <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <button
                  onClick={() => setShowPerfInfo(p => !p)}
                  style={{
                    width: '100%', textAlign: 'left', background: 'none',
                    padding: '10px 16px', fontSize: 13, fontWeight: 600,
                    color: '#374151', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    borderBottom: showPerfInfo ? '1px solid #e5e7eb' : 'none',
                  }}
                >
                  <span>ℹ️ Cara Kalkulasi Metrik</span>
                  <span style={{ fontSize: 11, color: '#6b7280' }}>{showPerfInfo ? '▲ Tutup' : '▼ Lihat'}</span>
                </button>
                {showPerfInfo && (
                  <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {PERF_INFO.map(p => (
                      <div key={p.metric} style={{ borderLeft: '3px solid #2563eb', paddingLeft: 12 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: '#1a1a2e', marginBottom: 2 }}>
                          {p.metric}
                        </div>
                        <code style={{
                          fontSize: 11, background: '#f3f4f6', color: '#7c3aed',
                          padding: '2px 6px', borderRadius: 4, display: 'inline-block', marginBottom: 4,
                        }}>
                          {p.rumus}
                        </code>
                        <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.6 }}>
                          {p.penjelasan}
                        </div>
                      </div>
                    ))}
                    <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4, borderTop: '1px solid #f3f4f6', paddingTop: 8 }}>
                      Sumber data: tabel <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>conversations</code> di database.
                      Filter berlaku sesuai periode dan device yang dipilih.
                    </div>
                  </div>
                )}
              </div>

              {/* Per-device performance cards */}
              {perf.map(d => (
                <div key={d.device_id} className="card">
                  <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 14 }}>
                    📱 {d.device_id}
                  </div>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
                    {[
                      { label: 'Customer Unik',      value: d.unique_customers,                  color: '#2563eb' },
                      { label: 'Avg Response Time',  value: d.avg_response_min != null ? `${d.avg_response_min} mnt` : '-', color: '#16a34a' },
                      { label: 'Belum Dibalas', value: `${d.unanswered_count} (${d.unanswered_pct}%)`, color: d.unanswered_pct > 20 ? '#dc2626' : '#f59e0b', onClick: () => d.unanswered_count > 0 && openUnanswered(d.device_id) },
                      { label: '🤖 AI Replies',      value: `${d.ai_replies} (${d.ai_pct}%)`,   color: '#7c3aed' },
                      { label: '👤 CS Replies',      value: d.cs_replies,                        color: '#2563eb' },
                    ].map(m => (
                      <div key={m.label}
                        onClick={m.onClick}
                        style={{
                          flex: 1, minWidth: 120, background: '#f9fafb',
                          borderRadius: 8, padding: '10px 14px', textAlign: 'center',
                          cursor: m.onClick ? 'pointer' : 'default',
                          border: m.onClick ? '1px solid transparent' : 'none',
                          transition: 'border-color 0.15s',
                        }}
                        onMouseEnter={e => { if (m.onClick) e.currentTarget.style.borderColor = m.color }}
                        onMouseLeave={e => { if (m.onClick) e.currentTarget.style.borderColor = 'transparent' }}
                      >
                        <div style={{ fontSize: 20, fontWeight: 700, color: m.color }}>{m.value}</div>
                        <div style={{ fontSize: 11, color: '#6b7280', marginTop: 3 }}>
                          {m.label}{m.onClick ? ' ↗' : ''}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Response time quality indicator */}
                  {d.avg_response_min != null && (
                    <div style={{ fontSize: 13, color: '#6b7280' }}>
                      Kualitas respon:{' '}
                      <span style={{ fontWeight: 600, color:
                        d.avg_response_min < 2  ? '#16a34a' :
                        d.avg_response_min < 10 ? '#f59e0b' : '#dc2626'
                      }}>
                        {d.avg_response_min < 2  ? '🟢 Sangat Cepat' :
                         d.avg_response_min < 10 ? '🟡 Normal' : '🔴 Lambat'}
                        {' '}({d.avg_response_min} menit rata-rata)
                      </span>
                    </div>
                  )}
                </div>
              ))}

              {/* Peak hours chart */}
              {peakHours.length > 0 && (
                <div className="card">
                  <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 14 }}>
                    🕐 Distribusi Pesan per Jam
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 100 }}>
                    {peakHours.map(h => {
                      const maxVal = Math.max(...peakHours.map(x => x.masuk), 1)
                      const pct    = Math.round((h.masuk / maxVal) * 100)
                      return (
                        <div key={h.hour} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                          <div style={{
                            width: '100%', background: pct > 70 ? '#dc2626' : pct > 40 ? '#f59e0b' : '#93c5fd',
                            height: `${Math.max(pct, 2)}%`, borderRadius: '3px 3px 0 0',
                            minHeight: h.masuk > 0 ? 4 : 1, transition: 'height .3s'
                          }} title={`${h.hour}:00 — ${h.masuk} masuk`} />
                          {h.hour % 4 === 0 && (
                            <div style={{ fontSize: 9, color: '#6b7280' }}>{String(h.hour).padStart(2,'0')}</div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12 }}>
                    <span style={{ color: '#dc2626' }}>🔴 Peak</span>
                    <span style={{ color: '#f59e0b' }}>🟡 Ramai</span>
                    <span style={{ color: '#93c5fd' }}>🔵 Normal</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Token Usage */}
          {tab === 'tokens' && (
            <div className="card">
              {tokenLoading && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#6b7280', fontSize: 13, padding: '8px 0' }}>
                  <div className="qr-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> Memuat...
                </div>
              )}
              {!tokenLoading && tokenRows.length === 0 && (
                <div style={{ textAlign: 'center', padding: '24px 0', color: '#9ca3af', fontSize: 13 }}>
                  Belum ada data token pada periode ini.
                </div>
              )}
              {tokenRows.length > 0 && (
                <>
                  <table>
                    <thead>
                      <tr>
                        <th>Device</th>
                        <th style={{ textAlign: 'right' }}>Pesan AI</th>
                        <th style={{ textAlign: 'right' }}>Prompt Tokens</th>
                        <th style={{ textAlign: 'right' }}>Completion Tokens</th>
                        <th style={{ textAlign: 'right', color: '#7c3aed' }}>Total Tokens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tokenRows.map((r, i) => (
                        <tr key={i}>
                          <td>{r.device_id || '-'}</td>
                          <td style={{ textAlign: 'right' }}>{r.ai_messages?.toLocaleString('id-ID') || 0}</td>
                          <td style={{ textAlign: 'right', color: '#6b7280' }}>{Number(r.prompt_tokens || 0).toLocaleString('id-ID')}</td>
                          <td style={{ textAlign: 'right', color: '#6b7280' }}>{Number(r.completion_tokens || 0).toLocaleString('id-ID')}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: '#7c3aed' }}>{Number(r.total_tokens || 0).toLocaleString('id-ID')}</td>
                        </tr>
                      ))}
                      <tr style={{ borderTop: '2px solid #e5e7eb', fontWeight: 700 }}>
                        <td>Total</td>
                        <td style={{ textAlign: 'right' }}>{tokenRows.reduce((s, r) => s + (r.ai_messages || 0), 0).toLocaleString('id-ID')}</td>
                        <td style={{ textAlign: 'right', color: '#6b7280' }}>{tokenRows.reduce((s, r) => s + Number(r.prompt_tokens || 0), 0).toLocaleString('id-ID')}</td>
                        <td style={{ textAlign: 'right', color: '#6b7280' }}>{tokenRows.reduce((s, r) => s + Number(r.completion_tokens || 0), 0).toLocaleString('id-ID')}</td>
                        <td style={{ textAlign: 'right', color: '#7c3aed' }}>{tokenRows.reduce((s, r) => s + Number(r.total_tokens || 0), 0).toLocaleString('id-ID')}</td>
                      </tr>
                    </tbody>
                  </table>
                  <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 10 }}>
                    Token dihitung dari balasan AI yang berhasil terkirim dalam periode ini.
                  </p>
                </>
              )}
            </div>
          )}

          {/* Conversations */}
          {tab === 'conversations' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Search */}
              <input
                placeholder="Cari nama atau nomor..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{
                  border: '1px solid #d1d5db', borderRadius: 8,
                  padding: '8px 12px', fontSize: 14, width: '100%',
                }}
              />

              {convLoading && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#6b7280', fontSize: 13, padding: '8px 0' }}>
                  <div className="qr-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> Memuat percakapan...
                </div>
              )}
              {!convLoading && convs.length === 0 && (
                <div style={{ textAlign: 'center', padding: '24px 0', color: '#9ca3af' }}>
                  <div style={{ fontSize: 28, marginBottom: 8 }}>📭</div>
                  <div style={{ fontSize: 13 }}>Tidak ada percakapan dalam periode ini.</div>
                </div>
              )}
              {convs
                .filter(conv => {
                  if (!search.trim()) return true
                  const q = search.toLowerCase()
                  return (
                    conv.phone_number?.toLowerCase().includes(q) ||
                    conv.contact_name?.toLowerCase().includes(q)
                  )
                })
                .map((conv) => {
                const isOpen = expanded[conv.phone_number]
                const name   = conv.contact_name || `+${conv.phone_number}`
                const aiCount = conv.messages.filter(m => m.sender_type === 'ai_agent').length
                const csCount = conv.messages.filter(m => m.sender_type === 'human_cs').length
                return (
                  <div key={conv.phone_number} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    {/* Header kontak */}
                    <div
                      onClick={() => setExpanded(p => ({ ...p, [conv.phone_number]: !p[conv.phone_number] }))}
                      style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '10px 14px', cursor: 'pointer',
                        background: isOpen ? '#f0fdf4' : '#fff',
                        borderBottom: isOpen ? '1px solid #e5e7eb' : 'none',
                      }}
                    >
                      <div>
                        <span style={{ fontWeight: 600, fontSize: 14 }}>{name}</span>
                        {conv.contact_name && (
                          <span style={{ fontSize: 12, color: '#6b7280', marginLeft: 8 }}>+{conv.phone_number}</span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 12 }}>
                        <span>{conv.messages.length} pesan</span>
                        <span style={{ color: '#2563eb' }}>👤 {csCount}</span>
                        <span style={{ color: '#7c3aed' }}>🤖 {aiCount}</span>
                        <span>{isOpen ? '▲' : '▼'}</span>
                      </div>
                    </div>

                    {/* Bubble percakapan */}
                    {isOpen && (
                      <div style={{ padding: '10px 14px', maxHeight: 400, overflowY: 'auto',
                                    display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {conv.messages.map((m, i) => {
                          const sender = SENDER_LABEL[m.sender_type] || { text: m.sender_type, color: '#6b7280' }
                          const isOut  = m.direction === 'out'
                          return (
                            <div key={i} style={{ display: 'flex', flexDirection: 'column',
                                                   alignItems: isOut ? 'flex-end' : 'flex-start' }}>
                              <div style={{
                                background: isOut ? (m.sender_type === 'ai_agent' ? '#ede9fe' : '#dbeafe') : '#f3f4f6',
                                borderRadius: 10, padding: '6px 12px', maxWidth: '75%', fontSize: 13,
                                whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                              }}>
                                {m.message || (
                                  <span style={{ color: '#9ca3af', fontSize: 12 }}>
                                    📎 <em>Media / lampiran</em>
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 11, color: sender.color, marginTop: 2 }}>
                                {sender.text} · {new Date(m.timestamp).toLocaleString('id-ID')}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {rows.length === 0 && !loading && (
        <div className="card" style={{ color: '#6b7280', fontSize: 14 }}>
          Pilih periode dan device lalu klik Tampilkan.
        </div>
      )}

      {/* Modal Belum Dibalas */}
      {unansweredModal && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }} onClick={() => setUnansweredModal(null)}>
          <div style={{
            background: '#fff', borderRadius: 12, padding: 24, width: '100%', maxWidth: 620,
            maxHeight: '80vh', display: 'flex', flexDirection: 'column', gap: 16,
          }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>Belum Dibalas — {unansweredModal.device_id}</div>
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>{dateFrom} s/d {dateTo}</div>
              </div>
              <button onClick={() => setUnansweredModal(null)} style={{
                background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#6b7280', lineHeight: 1,
              }}>✕</button>
            </div>

            {unansweredLoading ? (
              <div style={{ textAlign: 'center', padding: 32, color: '#6b7280' }}>Memuat...</div>
            ) : unansweredModal.rows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 32, color: '#6b7280' }}>Tidak ada data.</div>
            ) : (
              <div style={{ overflowY: 'auto', flex: 1 }}>
                <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>
                  {unansweredModal.rows.length} customer belum dibalas
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: '#f9fafb' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid #e5e7eb', fontWeight: 600, color: '#374151' }}>Nomor</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid #e5e7eb', fontWeight: 600, color: '#374151' }}>Pesan Terakhir</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid #e5e7eb', fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>Waktu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unansweredModal.rows.map((r, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #f3f4f6' }}>
                        <td style={{ padding: '8px 10px', color: '#374151', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{r.phone_number}</td>
                        <td style={{ padding: '8px 10px', color: '#6b7280', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            title={r.last_message}>{r.last_message || '📎 Media'}</td>
                        <td style={{ padding: '8px 10px', color: '#9ca3af', whiteSpace: 'nowrap', fontSize: 11 }}>
                          {r.last_ts ? new Date(r.last_ts).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
