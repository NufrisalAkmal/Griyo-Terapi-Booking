import { useState, useEffect } from 'react'
import { Routes, Route, NavLink, Navigate } from 'react-router-dom'
import { getToken, getUser as _getUser, setUser as _persistUser, clearToken, apiFetch } from './utils/api.js'
import Login from './pages/Login.jsx'
import LandingPage from './pages/LandingPage.jsx'
import SubscriptionExpired from './pages/SubscriptionExpired.jsx'
import Conversations from './pages/Conversations.jsx'
import Settings from './pages/Settings.jsx'
import Users from './pages/Users.jsx'
import Devices from './pages/Devices.jsx'
import Blocklist from './pages/Blocklist.jsx'
import ApiSpec from './pages/ApiSpec.jsx'
import Equipment from './pages/Equipment.jsx'
import Transactions from './pages/Transactions.jsx'
import BookingSchedule from './pages/BookingSchedule.jsx'
import PaymentMethods from './pages/PaymentMethods.jsx'

const SUBSCRIPTION_MODE = import.meta.env.VITE_SUBSCRIPTION_MODE === 'true'
const SUPPORT_WA = import.meta.env.VITE_SUPPORT_WA || ''
const APP_NAME   = import.meta.env.VITE_APP_NAME   || 'Booking Alkes'

function NoAccess() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', height: '100%', gap: 12, color: '#6b7280' }}>
      <div style={{ fontSize: 40 }}>🔒</div>
      <div style={{ fontSize: 16, fontWeight: 600, color: '#374151' }}>Tidak Ada Akses</div>
      <div style={{ fontSize: 13 }}>Hubungi administrator untuk mendapatkan akses.</div>
    </div>
  )
}

const GUIDE_SECTIONS = [
  {
    icon: '💬', title: 'Pesan Masuk', color: '#2563eb', bg: '#eff6ff',
    items: [
      'Halaman utama platform. Semua pesan dari customer muncul di sini secara otomatis.',
      'Kolom kiri menampilkan daftar customer dikelompokkan per device. Klik nama customer untuk membuka percakapannya.',
      'Badge kuning ⚠ di samping nama menandakan bot tidak bisa menangani pertanyaan tersebut — perlu dibalas manual oleh CS.',
      'Indikator ● Live di kanan atas: hijau = koneksi real-time aktif, abu = offline (coba refresh).',
      'Tombol 🚫 untuk memblokir nomor muncul saat hover pada nama kontak.',
    ],
  },
  {
    icon: '🏥', title: 'Alat Kesehatan', color: '#059669', bg: '#ecfdf5',
    items: [
      'Kelola daftar alat kesehatan yang tersedia untuk disewa.',
      'Tambah, edit, atau hapus alat. Atur stok dan harga sewa per hari.',
      'Stok tersedia otomatis berkurang saat customer berhasil booking.',
    ],
  },
  {
    icon: '📦', title: 'Transaksi', color: '#7c3aed', bg: '#faf5ff',
    items: [
      'Daftar semua transaksi booking dari customer.',
      'Filter berdasarkan status: Menunggu Bayar, Dibayar, Diproses, Disewa, Selesai, Dibatalkan.',
      'Klik 👁️ untuk detail transaksi dan tombol untuk mengubah status.',
      'Alur status: Menunggu Bayar → Dibayar → Diproses → Disewa → Selesai.',
    ],
  },
  {
    icon: '📅', title: 'Jadwal Operasional', color: '#d97706', bg: '#fffbeb',
    items: [
      'Atur jam operasional layanan per hari atau tanggal spesifik.',
      'Bisa atur hari libur dengan toggle Buka/Tutup.',
    ],
  },
  {
    icon: '💳', title: 'Metode Bayar', color: '#0891b2', bg: '#ecfeff',
    items: [
      'Daftar metode pembayaran yang tersedia untuk customer.',
      'Tipe: Transfer Bank, E-Wallet, COD, QRIS.',
      'Customer akan memilih metode ini saat booking via WhatsApp.',
    ],
  },
  {
    icon: '📱', title: 'Perangkat CS', color: '#0891b2', bg: '#ecfeff',
    items: [
      'Daftar nomor WhatsApp yang terhubung ke platform. Setiap device mewakili satu nomor WA.',
      '● Terhubung (hijau): WA aktif, siap kirim/terima pesan.',
      '○ Terputus (merah): agent tidak running. Klik ▶ Start untuk reconnect.',
      '⏳ Menunggu Scan (kuning): scan QR via WA HP.',
      'Hapus device hanya bisa saat status Terputus. Riwayat percakapan tetap tersimpan.',
    ],
  },
  {
    icon: '🚫', title: 'Daftar Blokir', color: '#dc2626', bg: '#fef2f2',
    items: [
      'Nomor yang diblokir tidak muncul di Pesan Masuk.',
      'Blokir otomatis: platform mendeteksi dan memblokir nomor spam.',
      'Blokir manual dari sidebar Pesan Masuk (hover → 🚫).',
    ],
  },
  {
    icon: '⚙️', title: 'Pengaturan', color: '#374151', bg: '#f9fafb',
    items: [
      'Atur nama bot CS, jam operasional, dan pengiriman pesan.',
      'Simpan setelah perubahan — tidak perlu restart backend.',
    ],
  },
  {
    icon: '👥', title: 'Manajemen Admin', color: '#6d28d9', bg: '#f5f3ff',
    items: [
      'Hanya superadmin yang bisa mengakses menu ini.',
      'Atur akses per user: klik 🔐 Peran → centang fitur → Simpan.',
    ],
  },
  {
    icon: '🛡️', title: 'Tips Keamanan Nomor WA', color: '#0f766e', bg: '#f0fdfa',
    items: [
      'Gunakan nomor yang sudah aktif minimal 6 bulan.',
      'Mulai dengan volume rendah lalu naikkan bertahap.',
      'Distribusikan beban ke beberapa device jika volume tinggi.',
    ],
  },
  {
    icon: '⚠️', title: 'Masalah Umum & Solusi', color: '#dc2626', bg: '#fef2f2', warn: true,
    items: [
      'Indikator Live abu-abu → Refresh halaman (F5). Jika tetap, cek koneksi internet.',
      'Device Terputus → Klik ▶ Start, tunggu 30 detik.',
      'QR tidak muncul → Klik "Minta QR Baru", tunggu 30 detik.',
      'Bot tidak membalas → Cek device status ● Terhubung.',
      'Nomor WA kena Banned → JANGAN klik Start berulang. Tunggu 24–72 jam.',
    ],
  },
]

export default function App() {
  const [auth, setAuth]             = useState(() => !!getToken())
  const [showLogin, setShowLogin]   = useState(!SUBSCRIPTION_MODE)
  const [guideOpen, setGuideOpen]   = useState(false)
  const [subscription, setSubscription] = useState(null)
  const [user, setUser]             = useState(_getUser)

  const can = (key) => {
    if (!user) return false
    if (user.role === 'superadmin') return true
    return user.permissions?.[key] ?? false
  }

  const defaultPath = () => {
    if (can('conversations'))     return '/'
    if (can('equipment'))         return '/equipment'
    if (can('transactions'))      return '/transactions'
    if (can('booking_schedule'))  return '/schedule'
    if (can('payment_methods'))   return '/payment-methods'
    if (can('devices'))           return '/devices'
    if (can('blocklist'))         return '/blocklist'
    if (can('settings'))          return '/settings'
    if (user?.role === 'superadmin') return '/users'
    return null
  }

  const refreshMe = () => {
    if (!getToken()) return
    apiFetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.username) { _persistUser(d); setUser(d) } })
      .catch(() => {})
  }

  useEffect(() => {
    if (!auth) { setSubscription(null); setUser(null); return }
    refreshMe()
    apiFetch('/api/subscription')
      .then(r => r.ok ? r.json() : null)
      .then(d => d && setSubscription(d))
      .catch(() => {})
  }, [auth])

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refreshMe() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const handleLogin  = () => setAuth(true)
  const handleLogout = async () => {
    apiFetch('/auth/logout', { method: 'POST' }).catch(() => {})
    clearToken(); setAuth(false); setShowLogin(!SUBSCRIPTION_MODE) }

  if (!auth) {
    if (SUBSCRIPTION_MODE && !showLogin) {
      return <LandingPage onLogin={() => setShowLogin(true)} />
    }
    return <Login onLogin={handleLogin} onBack={SUBSCRIPTION_MODE ? () => setShowLogin(false) : null} />
  }

  if (subscription?.is_expired) {
    return <SubscriptionExpired expiry_date={subscription.expiry_date} onLogout={handleLogout} />
  }

  return (
    <div className="layout">
      <nav className="sidebar">
        <div className="sidebar-logo">
          <span className="sidebar-logo-icon">🏥</span>
          <div>
            <div className="sidebar-logo-title">{APP_NAME}</div>
            <div className="sidebar-logo-sub">Booking Alat Kesehatan</div>
          </div>
        </div>

        {/* Menu Utama */}
        {(can('conversations') || can('equipment') || can('transactions') || can('booking_schedule') || can('payment_methods')) && (
        <div className="sidebar-section">
          <div className="sidebar-label">Menu Utama</div>
          {can('conversations') && (
            <NavLink to="/" end className="sidebar-link">
              <span className="sidebar-icon">💬</span> Pesan Masuk
            </NavLink>
          )}
          {can('equipment') && (
            <NavLink to="/equipment" className="sidebar-link">
              <span className="sidebar-icon">🏥</span> Alat Kesehatan
            </NavLink>
          )}
          {can('transactions') && (
            <NavLink to="/transactions" className="sidebar-link">
              <span className="sidebar-icon">📦</span> Transaksi
            </NavLink>
          )}
          {can('booking_schedule') && (
            <NavLink to="/schedule" className="sidebar-link">
              <span className="sidebar-icon">📅</span> Jadwal Operasional
            </NavLink>
          )}
          {can('payment_methods') && (
            <NavLink to="/payment-methods" className="sidebar-link">
              <span className="sidebar-icon">💳</span> Metode Bayar
            </NavLink>
          )}
        </div>
        )}

        {/* Perangkat */}
        {(can('devices') || can('blocklist')) && (
        <div className="sidebar-section">
          <div className="sidebar-label">Perangkat</div>
          {can('devices') && (
            <NavLink to="/devices" className="sidebar-link">
              <span className="sidebar-icon">📱</span> Perangkat CS
            </NavLink>
          )}
          {can('blocklist') && (
            <NavLink to="/blocklist" className="sidebar-link">
              <span className="sidebar-icon">🚫</span> Daftar Blokir
            </NavLink>
          )}
        </div>
        )}

        {/* Sistem */}
        {(can('settings') || user?.role === 'superadmin') && (
        <div className="sidebar-section">
          <div className="sidebar-label">Sistem</div>
          {can('settings') && (
            <NavLink to="/settings" className="sidebar-link">
              <span className="sidebar-icon">⚙️</span> Pengaturan
            </NavLink>
          )}
          {user?.role === 'superadmin' && (
            <NavLink to="/users" className="sidebar-link">
              <span className="sidebar-icon">👥</span> Manajemen Admin
            </NavLink>
          )}
        </div>
        )}

        {/* User info + logout */}
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="sidebar-user-avatar">
              {(user?.username || '?')[0].toUpperCase()}
            </div>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.username}</div>
              <div className="sidebar-user-role">{user?.role}</div>
            </div>
          </div>
          <button
            className="sidebar-logout"
            onClick={handleLogout}
            onMouseEnter={e => e.currentTarget.style.background = '#3d1515'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
          >
            <span>⎋</span> Logout
          </button>
        </div>
      </nav>

      <main className="main">
        <Routes>
          <Route path="/" element={can('conversations') ? <Conversations /> : (defaultPath() ? <Navigate to={defaultPath()} replace /> : <NoAccess />)} />
          <Route path="/equipment" element={can('equipment') ? <Equipment /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/transactions" element={can('transactions') ? <Transactions /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/schedule" element={can('booking_schedule') ? <BookingSchedule /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/payment-methods" element={can('payment_methods') ? <PaymentMethods /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/devices" element={can('devices') ? <Devices /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/blocklist" element={can('blocklist') ? <Blocklist /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/settings" element={can('settings') ? <Settings /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="/users" element={user?.role === 'superadmin' ? <Users /> : <Navigate to={defaultPath() ?? '/'} replace />} />
          <Route path="*" element={<Navigate to={defaultPath() ?? '/'} replace />} />
        </Routes>
      </main>

      <div className="float-btns">
        {SUPPORT_WA && (
        <a
          href={`https://wa.me/${SUPPORT_WA}`}
          target="_blank"
          rel="noreferrer"
          className="float-btn float-btn-wa"
          title="Hubungi Admin via WA"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" width="22" height="22">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
            <path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.535 5.858L.057 23.776a.5.5 0 0 0 .614.638l6.094-1.597A11.946 11.946 0 0 0 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-1.891 0-3.667-.516-5.188-1.416l-.372-.22-3.863 1.013 1.033-3.772-.242-.389A9.953 9.953 0 0 1 2 12C2 6.477 6.477 2 12 2s10 4.477 10 10-4.477 10-10 10z"/>
          </svg>
        </a>
        )}
        <button
          className="float-btn float-btn-guide"
          title="Panduan Penggunaan"
          onClick={() => setGuideOpen(true)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="22" height="22">
            <circle cx="12" cy="12" r="10"/>
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        </button>
      </div>

      {guideOpen && (
        <div className="modal-overlay" onClick={() => setGuideOpen(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <div style={{ fontWeight: 700, fontSize: 15, color: '#111827' }}>📖 Panduan Penggunaan</div>
                <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>Panduan per menu</div>
              </div>
              <button onClick={() => setGuideOpen(false)} className="modal-close">✕</button>
            </div>
            <div className="modal-body">
              <div className="guide-grid">
                {GUIDE_SECTIONS.map(sec => (
                  <div key={sec.title} className="guide-card" style={{ borderLeftColor: sec.color }}>
                    <div className="guide-card-header">
                      <div className="guide-card-icon" style={{ background: sec.bg, color: sec.color }}>
                        {sec.icon}
                      </div>
                      <span className="guide-card-title" style={{ color: sec.color }}>{sec.title}</span>
                    </div>
                    <ul className="guide-list">
                      {sec.items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
