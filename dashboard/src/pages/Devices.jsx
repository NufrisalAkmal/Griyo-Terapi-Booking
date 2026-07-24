import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiFetch, getUser } from '../utils/api.js'
import { useSocket } from '../hooks/useSocket.js'

const OWNER = import.meta.env.VITE_OWNER_USERNAME

const QR_TTL = 20
const now = () => Date.now()

const fmtDateInd = (iso) => {
  if (!iso) return iso
  const [y, m, d] = iso.split('-').map(Number)
  const bulan = ['','Januari','Februari','Maret','April','Mei','Juni',
                 'Juli','Agustus','September','Oktober','November','Desember']
  return `${d} ${bulan[m]} ${y}`
}

const STATUS_STYLE = {
  connected:      { label: '● Terhubung',      color: '#16a34a', bg: '#dcfce7' },
  disconnected:   { label: '○ Terputus',        color: '#dc2626', bg: '#fee2e2' },
  waiting_scan:   { label: '⏳ Menunggu Scan', color: '#d97706', bg: '#fef3c7' },
  banned:         { label: '🚫 Banned/Conflict', color: '#7c3aed', bg: '#ede9fe' },
}

export default function Devices() {
  const navigate = useNavigate()
  const [devices, setDevices]   = useState([])
  const [qrMap, setQrMap]       = useState({})
  const [history, setHistory]   = useState({})
  const [expanded, setExpanded] = useState({})
  const [loading, setLoading]   = useState(true)
  const [newId, setNewId]       = useState('')
  const [adding, setAdding]     = useState(false)
  const [actionLoading, setActionLoading] = useState({})
  const [logs, setLogs]         = useState({})
  const [logsOpen, setLogsOpen] = useState({})
  const [qrTs, setQrTs]         = useState({})   // device_id → timestamp (ms) QR diterima
  const [tick, setTick]         = useState(0)    // increment tiap detik untuk re-render
  const [subscription, setSubscription] = useState(null)
  // pair code states dihapus — login hanya via QR
  const tickRef                 = useRef()

  // Single global tick untuk semua QR countdown
  useEffect(() => {
    tickRef.current = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(tickRef.current)
  }, [])

  const setQrReceived = (deviceId, tsMs = null) => {
    setQrTs(p => ({ ...p, [deviceId]: tsMs ?? now() }))
  }

  const getQrSisa = (deviceId) => {
    const ts = qrTs[deviceId]
    if (!ts) return 0
    return Math.max(0, QR_TTL - Math.floor((now() - ts) / 1000))
  }

  const load = () =>
    apiFetch('/api/devices')
      .then(r => r.json())
      .then(d => {
        const devs = d.devices || []
        setDevices(devs)
        setLoading(false)
        // Load QR dari DB jika status waiting_scan
        devs.forEach(dev => {
          if (dev.status === 'waiting_scan') {
            const ts = dev.qr_updated ? new Date(dev.qr_updated).getTime() : 0
            if (dev.qr_data) {
              // Selalu tampilkan QR dari DB — countdown akan tunjukkan expired/valid
              setQrMap(p => ({ ...p, [dev.device_id]: dev.qr_data }))
              setQrReceived(dev.device_id, ts)
            }
            // Auto-request QR baru jika expired atau tidak ada
            const ageMs = now() - ts
            if (ageMs >= QR_TTL * 1000 || !dev.qr_data) {
              setTimeout(() => {
                apiFetch(`/api/devices/${dev.device_id}/request-qr`, { method: 'POST' }).catch(() => {})
              }, 500)
            }
          }
        })
      })
      .catch(() => setLoading(false))

  const loadSubscription = () =>
    apiFetch('/api/subscription')
      .then(r => r.json())
      .then(d => setSubscription(d))
      .catch(() => {})

  useEffect(() => { load(); loadSubscription() }, [])

  const loadHistory = async (deviceId) => {
    if (history[deviceId]) return
    const res  = await apiFetch(`/api/devices/${deviceId}/history`)
    const data = await res.json()
    setHistory(p => ({ ...p, [deviceId]: data.history || [] }))
  }

  const toggle = (deviceId) => {
    setExpanded(p => {
      const next = { ...p, [deviceId]: !p[deviceId] }
      if (next[deviceId]) loadHistory(deviceId)
      return next
    })
  }

  // WebSocket: terima QR dan status update real-time
  const handleWs = useCallback((data) => {
    if (data.type === 'device_qr') {
      setQrMap(p => ({ ...p, [data.device_id]: data.qr }))
      setQrReceived(data.device_id)
      // QR berhasil tiba — clear loading state
      setActionLoading(p => p[data.device_id] === 'qr' ? { ...p, [data.device_id]: null } : p)
      setDevices(p => {
        const exists = p.find(d => d.device_id === data.device_id)
        if (exists) return p.map(d => d.device_id === data.device_id ? { ...d, status: 'waiting_scan' } : d)
        return [...p, { device_id: data.device_id, status: 'waiting_scan' }]
      })
    }
    if (data.type === 'device_status') {
      setDevices(p => p.map(d =>
        d.device_id === data.device_id ? { ...d, status: data.status,
          connected_at:    data.status === 'connected'    ? new Date().toISOString() : d.connected_at,
          disconnected_at: data.status === 'disconnected' ? new Date().toISOString() : d.disconnected_at,
        } : d
      ))
      if (data.status === 'connected') {
        setQrMap(p => { const n = {...p}; delete n[data.device_id]; return n })
        setQrTs(p =>  { const n = {...p}; delete n[data.device_id]; return n })
      }
      // Refresh history jika expanded
      setHistory(p => { const n = {...p}; delete n[data.device_id]; return n })
      if (expanded[data.device_id]) loadHistory(data.device_id)
    }
  }, [expanded])

  useSocket(handleWs)

  const addDevice = async (e) => {
    e.preventDefault()
    if (!newId.trim()) return
    setAdding(true)
    const res  = await apiFetch(`/api/devices/${newId.trim()}/register`, { method: 'POST' })
    if (!res.ok) {
      const data = await res.json()
      alert(data.detail || 'Gagal mendaftarkan device')
      setAdding(false)
      return
    }
    setNewId('')
    setAdding(false)
    load()
    loadSubscription()
  }

  const deviceAction = async (deviceId, action) => {
    setActionLoading(p => ({ ...p, [deviceId]: action }))
    try {
      const res  = await apiFetch(`/api/devices/${deviceId}/${action}`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) alert(data.detail || `Gagal ${action}`)
    } catch { alert(`Gagal ${action} device`) }
    finally { setActionLoading(p => ({ ...p, [deviceId]: null })) }
  }

  const deleteDevice = async (deviceId) => {
    if (!confirm(`Hapus device "${deviceId}"?\n\nRiwayat percakapan akan TETAP tersimpan di database dan bisa dilihat di Laporan.`)) return
    try {
      const res  = await apiFetch(`/api/devices/${deviceId}`, { method: 'DELETE' })
      const data = await res.json()
      if (res.ok) {
        if (data.conversations_kept > 0) {
          alert(`Device dihapus. ${data.conversations_kept} riwayat percakapan tetap tersimpan.`)
        }
        load()
        loadSubscription()
      } else {
        alert(data.detail || 'Gagal hapus device')
      }
    } catch { alert('Gagal hapus device') }
  }

  const requestQr = async (deviceId) => {
    setActionLoading(p => ({ ...p, [deviceId]: 'qr' }))
    try {
      await apiFetch(`/api/devices/${deviceId}/request-qr`, { method: 'POST' })
    } catch { /* backend unreachable — tetap tunjukkan loading */ }
    // JANGAN clear loading di sini — QR baru datang via WebSocket 10-30 detik kemudian.
    // Timeout 60s sebagai fallback jika WS tidak kirim QR.
    setTimeout(() => {
      setActionLoading(p => p[deviceId] === 'qr' ? { ...p, [deviceId]: null } : p)
    }, 60_000)
  }

  const hardReset = async (deviceId) => {
    if (!confirm(`Hard reset "${deviceId}"?\n\nAgent akan di-restart dan session dihapus. Perlu scan QR ulang.`)) return
    setActionLoading(p => ({ ...p, [deviceId]: 'hard-reset' }))
    try {
      const res  = await apiFetch(`/api/devices/${deviceId}/hard-reset`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) alert(data.detail || 'Gagal hard reset')
    } catch { alert('Gagal hard reset device') }
    finally { setActionLoading(p => ({ ...p, [deviceId]: null })) }
  }

  const toggleOtpFlag = async (deviceId) => {
    setActionLoading(p => ({ ...p, [deviceId]: 'otp' }))
    try {
      const res  = await apiFetch(`/api/devices/${deviceId}/otp-flag`, { method: 'PATCH' })
      const data = await res.json()
      if (res.ok) {
        setDevices(p => p.map(d => d.device_id === deviceId ? { ...d, is_otp_device: data.is_otp_device } : { ...d, is_otp_device: data.is_otp_device ? false : d.is_otp_device }))
      } else {
        alert(data.detail || 'Gagal mengubah flag OTP')
      }
    } catch { alert('Gagal mengubah flag OTP') }
    finally { setActionLoading(p => ({ ...p, [deviceId]: null })) }
  }

  const viewLogs = async (deviceId) => {
    const next = !logsOpen[deviceId]
    setLogsOpen(p => ({ ...p, [deviceId]: next }))
    if (next) {
      const res  = await apiFetch(`/api/devices/${deviceId}/logs`)
      const data = await res.json()
      setLogs(p => ({ ...p, [deviceId]: data.logs || '' }))
    }
  }

  const fmt = (ts) => ts ? new Date(ts).toLocaleString('id-ID') : '-'

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#6b7280', padding: '40px 0' }}>
      <div className="qr-spinner" style={{ width: 20, height: 20, borderWidth: 2 }} />
      <span>Memuat device...</span>
    </div>
  )

  const sub = subscription
  const limitReached = sub?.limit_reached
  const canAdd = !limitReached && !sub?.is_expired

  return (
    <div style={{ maxWidth: 760 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2>Perangkat</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          {getUser()?.role === 'superadmin' && (
            <button
              onClick={() => navigate('/otp-docs')}
              style={{ background: '#ede9fe', color: '#7c3aed', fontSize: 13, border: '1px solid #c4b5fd' }}
            >
              🔌 Docs OTP API
            </button>
          )}
          <button onClick={() => { load(); loadSubscription() }} style={{ background: '#f3f4f6', color: '#374151', fontSize: 13 }}>
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* Banner kadaluarsa langganan */}
      {sub?.is_expired && (
        <div style={{
          background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8,
          padding: '12px 16px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <span style={{ fontSize: 18 }}>⚠️</span>
          <div>
            <div style={{ fontWeight: 600, color: '#dc2626', fontSize: 13 }}>Langganan Kadaluarsa</div>
            <div style={{ fontSize: 12, color: '#b91c1c' }}>
              Masa langganan berakhir pada {fmtDateInd(sub.expiry_date)}. Tambah device diblokir — hubungi penyedia layanan untuk perpanjangan.
            </div>
          </div>
        </div>
      )}

      {/* Banner mendekati kadaluarsa */}
      {!sub?.is_expired && sub?.days_remaining != null && sub.days_remaining <= (sub.warning_days ?? 14) && (
        <div style={{
          background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 8,
          padding: '12px 16px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <span style={{ fontSize: 18 }}>🔔</span>
          <div style={{ fontSize: 13, color: '#92400e' }}>
            Langganan berakhir dalam <strong>{sub.days_remaining} hari</strong> ({fmtDateInd(sub.expiry_date)}). Segera perpanjang agar layanan tidak terganggu.
          </div>
        </div>
      )}

      {/* Tambah device baru */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Tambah Device</h3>
          {sub && (
            <span style={{
              fontSize: 12, color: limitReached ? '#dc2626' : '#6b7280',
              background: limitReached ? '#fee2e2' : '#f3f4f6',
              padding: '2px 10px', borderRadius: 99, fontWeight: 500,
            }}>
              {sub.device_count} / {sub.max_devices > 0 ? sub.max_devices : '∞'} device
            </span>
          )}
        </div>
        {limitReached && (
          <div style={{ fontSize: 12, color: '#dc2626', marginBottom: 10 }}>
            Batas maksimal {sub.max_devices} device tercapai. Hapus device lama untuk mendaftarkan yang baru.
          </div>
        )}
        <form onSubmit={addDevice} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <input
            value={newId}
            onChange={e => setNewId(e.target.value.replace(/[^a-zA-Z0-9\-]/g, ''))}
            placeholder="device-02"
            required
            disabled={!canAdd}
            style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '7px 12px', fontSize: 13, width: 180, opacity: canAdd ? 1 : 0.5 }}
          />
          <button type="submit" disabled={adding || !canAdd}
            style={{ background: canAdd ? '#2563eb' : '#9ca3af', color: '#fff', padding: '7px 16px', fontSize: 13, cursor: canAdd ? 'pointer' : 'not-allowed' }}>
            {adding ? 'Mendaftarkan...' : '+ Daftar'}
          </button>
          <span style={{ fontSize: 12, color: '#6b7280' }}>
            Setelah daftar, jalankan agent di server dengan DEVICE_ID yang sama
          </span>
        </form>
      </div>

      {devices.length === 0 && (
        <div className="card" style={{ textAlign: 'center', padding: '32px 16px', color: '#9ca3af' }}>
          <div style={{ fontSize: 36, marginBottom: 10 }}>📱</div>
          <div style={{ fontWeight: 600, fontSize: 14, color: '#374151', marginBottom: 6 }}>Belum ada device terdaftar</div>
          <div style={{ fontSize: 13 }}>Daftarkan device baru menggunakan form di atas, lalu jalankan agent untuk menghubungkan perangkat.</div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {devices.map(dev => {
          const st      = STATUS_STYLE[dev.status] || STATUS_STYLE.disconnected
          const qr      = qrMap[dev.device_id]
          const isOpen  = expanded[dev.device_id]
          const hist    = history[dev.device_id] || []

          return (
            <div key={dev.device_id} className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {/* Header */}
              <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '14px 16px',
                borderBottom: (qr || isOpen) ? '1px solid #e5e7eb' : 'none',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontSize: 20 }}>📱</span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 15 }}>{dev.device_id}</div>
                    {dev.wa_number && (
                      <div style={{ fontSize: 12, color: '#2563eb', fontWeight: 500, marginTop: 1 }}>
                        +{dev.wa_number}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: '#6b7280', marginTop: 1 }}>
                      {dev.status === 'connected'
                        ? `Terhubung sejak ${fmt(dev.connected_at)}`
                        : dev.status === 'disconnected' && dev.disconnected_at
                        ? `Terputus ${fmt(dev.disconnected_at)}`
                        : 'Menunggu scan QR'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{
                    fontSize: 12, fontWeight: 600, padding: '3px 12px', borderRadius: 99,
                    background: st.bg, color: st.color,
                  }}>
                    {st.label}
                  </span>

                  {/* Start / Stop — hanya di production (systemd) */}
                  {dev.status === 'disconnected' && (
                    <button
                      onClick={() => deviceAction(dev.device_id, 'start')}
                      disabled={!!actionLoading[dev.device_id]}
                      style={{ background: '#dcfce7', color: '#16a34a', fontSize: 12, padding: '4px 12px' }}
                    >
                      {actionLoading[dev.device_id] === 'start' ? '...' : '▶ Start'}
                    </button>
                  )}
                  {dev.status === 'connected' && (
                    <button
                      onClick={() => deviceAction(dev.device_id, 'stop')}
                      disabled={!!actionLoading[dev.device_id]}
                      style={{ background: '#fee2e2', color: '#dc2626', fontSize: 12, padding: '4px 12px' }}
                    >
                      {actionLoading[dev.device_id] === 'stop' ? '...' : '■ Stop'}
                    </button>
                  )}
                  {/* Rerun — hanya owner */}
                  {getUser()?.username === OWNER && (
                    <button
                      onClick={() => hardReset(dev.device_id)}
                      disabled={!!actionLoading[dev.device_id]}
                      style={{ background: '#fff7ed', color: '#c2410c', fontSize: 12, padding: '4px 10px', border: '1px solid #fed7aa' }}
                    >
                      {actionLoading[dev.device_id] === 'hard-reset' ? '...' : '↺ Rerun'}
                    </button>
                  )}

                  {/* OTP device toggle — superadmin only.
                      Tampil di device OTP aktif (untuk nonaktifkan)
                      atau di semua device jika belum ada OTP device. */}
                  {getUser()?.role === 'superadmin' && (dev.is_otp_device || !devices.some(d => d.is_otp_device)) && (
                    <button
                      onClick={() => toggleOtpFlag(dev.device_id)}
                      disabled={!!actionLoading[dev.device_id]}
                      title={dev.is_otp_device ? 'Device OTP aktif — klik untuk nonaktifkan' : 'Jadikan device OTP'}
                      style={{
                        background: dev.is_otp_device ? '#ede9fe' : '#f3f4f6',
                        color:      dev.is_otp_device ? '#7c3aed' : '#9ca3af',
                        fontSize: 12, padding: '4px 10px',
                        border: dev.is_otp_device ? '1px solid #c4b5fd' : '1px solid #e5e7eb',
                        fontWeight: dev.is_otp_device ? 700 : 400,
                      }}
                    >
                      {actionLoading[dev.device_id] === 'otp' ? '...' : (dev.is_otp_device ? '🔑 OTP ✓' : '🔑')}
                    </button>
                  )}

                  <button onClick={() => toggle(dev.device_id)}
                    style={{ background: '#f3f4f6', color: '#374151', fontSize: 12, padding: '4px 10px' }}>
                    {isOpen ? '▲' : '▼ Riwayat'}
                  </button>
                  <button onClick={() => viewLogs(dev.device_id)}
                    style={{ background: '#1a1a2e', color: '#4ade80', fontSize: 12, padding: '4px 10px' }}>
                    {logsOpen[dev.device_id] ? '✕ Log' : '📋 Log'}
                  </button>
                  {dev.status === 'disconnected' && (
                    <button onClick={() => deleteDevice(dev.device_id)}
                      style={{ background: '#fee2e2', color: '#dc2626', fontSize: 12, padding: '4px 10px' }}>
                      🗑
                    </button>
                  )}
                </div>
              </div>

              {/* Banner banned */}
              {dev.status === 'banned' && (
                <div style={{
                  padding: '12px 16px', background: '#faf5ff', borderBottom: '1px solid #e9d5ff',
                  display: 'flex', gap: 12, alignItems: 'flex-start',
                }}>
                  <span style={{ fontSize: 20 }}>🚫</span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: '#7c3aed', marginBottom: 3 }}>
                      Nomor Banned atau Conflict
                    </div>
                    <p style={{ fontSize: 12, color: '#6b4fa0', lineHeight: 1.6, margin: 0 }}>
                      Platform mendeteksi aktivitas tidak wajar. AI otomatis dinonaktifkan untuk nomor ini.
                      Buka aplikasi di HP dan pastikan nomor masih aktif.
                      Jika ban sementara (biasanya 24–72 jam), tunggu sampai pulih lalu klik <strong>Start</strong>.
                    </p>
                  </div>
                </div>
              )}

              {/* QR Code */}
              {(qr || dev.status === 'waiting_scan') && (
                <div style={{ padding: 16, display: 'flex', gap: 20, alignItems: 'flex-start',
                              borderBottom: isOpen ? '1px solid #e5e7eb' : 'none', background: '#fffbeb' }}>
                  {(() => {
                    const sisa    = getQrSisa(dev.device_id)
                    const expired = !qr || sisa === 0
                    const pct     = Math.round((sisa / QR_TTL) * 100)
                    return (
                      <>
                        <div style={{ position: 'relative', flexShrink: 0, width: 200, height: 200 }}>
                          {qr ? (
                            <img src={qr} alt="QR Code" style={{
                              width: 200, height: 200, borderRadius: 8,
                              border: `3px solid ${expired ? '#dc2626' : '#fbbf24'}`,
                              opacity: expired ? 0.3 : 1,
                              transition: 'opacity .3s',
                            }} />
                          ) : (
                            /* Placeholder saat QR sedang digenerate */
                            <div style={{
                              width: 200, height: 200, borderRadius: 8,
                              border: '3px dashed #fbbf24', background: '#fffbeb',
                              display: 'flex', flexDirection: 'column',
                              alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12,
                            }}>
                              <div style={{ fontSize: 28 }}>⚙️</div>
                              <span style={{ fontSize: 12, fontWeight: 600, color: '#92400e', textAlign: 'center' }}>
                                Generating QR...
                              </span>
                              <div style={{ fontSize: 11, color: '#6b7280', textAlign: 'center', lineHeight: 1.6 }}>
                                Sedang memuat.<br/>Tunggu 10–30 detik.
                              </div>
                              <div className="qr-spinner" />
                            </div>
                          )}
                          {expired && (
                            <div style={{
                              position: 'absolute', inset: 0, display: 'flex',
                              flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                              background: 'rgba(0,0,0,.6)', borderRadius: 8, gap: 10,
                            }}>
                              {actionLoading[dev.device_id] === 'qr' ? (
                                <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
                                  <div className="qr-spinner qr-spinner-white" />
                                  <span style={{ color: '#fff', fontSize: 12, fontWeight: 600 }}>Generating QR Baru...</span>
                                  <span style={{ color: '#d1d5db', fontSize: 11 }}>Tunggu 10–30 detik</span>
                                </div>
                              ) : (
                                <>
                                  <span style={{ color: '#fff', fontSize: 13, fontWeight: 600 }}>QR Expired</span>
                                  <button
                                    onClick={() => requestQr(dev.device_id)}
                                    style={{ background: '#fbbf24', color: '#1a1a2e', fontSize: 12,
                                             fontWeight: 700, padding: '6px 14px', borderRadius: 6 }}
                                  >
                                    🔄 Minta QR Baru
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                          {/* Countdown bar */}
                          {!expired && (
                            <div style={{ marginTop: 6, height: 4, background: '#e5e7eb', borderRadius: 2 }}>
                              <div style={{
                                height: '100%', borderRadius: 2, transition: 'width 1s linear',
                                width: `${pct}%`,
                                background: pct > 50 ? '#16a34a' : pct > 25 ? '#f59e0b' : '#dc2626',
                              }} />
                            </div>
                          )}
                          {!expired && (
                            <p style={{ fontSize: 11, color: '#6b7280', textAlign: 'center', marginTop: 3 }}>
                              Expires dalam {sisa}s
                            </p>
                          )}
                        </div>

                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
                            ⏳ Scan QR Ini
                          </div>
                          <ol style={{ fontSize: 13, color: '#374151', paddingLeft: 16, lineHeight: 1.8 }}>
                            <li>Buka aplikasi pesan di HP</li>
                            <li>Titik tiga → Perangkat Tertaut</li>
                            <li>Tautkan Perangkat</li>
                            <li>Arahkan kamera ke QR ini</li>
                          </ol>
                          <p style={{ fontSize: 12, color: '#6b7280', marginTop: 8 }}>
                            QR baru otomatis datang tiap ~20 detik saat agent running.
                          </p>
                          {!expired && (
                            <button
                              onClick={() => requestQr(dev.device_id)}
                              disabled={actionLoading[dev.device_id] === 'qr'}
                              style={{ marginTop: 8, background: '#f3f4f6', color: '#374151',
                                       fontSize: 12, padding: '5px 12px' }}
                            >
                              {actionLoading[dev.device_id] === 'qr' ? '⚙️ Generating... (10–30 detik)' : '🔄 Generate QR Baru'}
                            </button>
                          )}

                        </div>
                      </>
                    )
                  })()}
                </div>
              )}

              {/* Logs */}
              {logsOpen[dev.device_id] && (
                <div style={{ padding: '12px 16px', borderTop: '1px solid #e5e7eb' }}>
                  <pre style={{
                    background: '#0f172a', color: '#4ade80', fontSize: 11,
                    borderRadius: 8, padding: 12, maxHeight: 250, overflowY: 'auto',
                    whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: 0,
                  }}>
                    {logs[dev.device_id] || 'Tidak ada log.'}
                  </pre>
                </div>
              )}

              {/* Riwayat koneksi */}
              {isOpen && (
                <div style={{ padding: '12px 16px' }}>
                  <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: '#374151' }}>
                    Riwayat Koneksi
                  </p>
                  {hist.length === 0 ? (
                    <p style={{ fontSize: 13, color: '#6b7280' }}>Belum ada riwayat.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {hist.map((h, i) => {
                        const hst = STATUS_STYLE[h.status] || STATUS_STYLE.disconnected
                        return (
                          <div key={i} style={{
                            display: 'flex', justifyContent: 'space-between',
                            fontSize: 13, padding: '6px 10px', background: '#f9fafb', borderRadius: 6,
                          }}>
                            <span style={{ color: hst.color, fontWeight: 500 }}>{hst.label}</span>
                            {h.note && <span style={{ color: '#6b7280', fontSize: 12 }}>{h.note}</span>}
                            <span style={{ color: '#9ca3af', fontSize: 12 }}>{fmt(h.created_at)}</span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
