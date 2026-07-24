const SUPPORT_WA = import.meta.env.VITE_SUPPORT_WA || ''
const APP_NAME   = import.meta.env.VITE_APP_NAME   || 'WA CS Platform'

const fmtDateInd = (iso) => {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  const bulan = ['','Januari','Februari','Maret','April','Mei','Juni',
                 'Juli','Agustus','September','Oktober','November','Desember']
  return `${d} ${bulan[m]} ${y}`
}

export default function SubscriptionExpired({ expiry_date, onLogout }) {
  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #1e1b4b 100%)',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      padding: 24,
    }}>
      <div style={{
        background: '#fff', borderRadius: 16, padding: '48px 40px', maxWidth: 480, width: '100%',
        textAlign: 'center', boxShadow: '0 25px 50px rgba(0,0,0,0.4)',
      }}>
        <div style={{ fontSize: 56, marginBottom: 16 }}>🔒</div>

        <h1 style={{ fontSize: 22, fontWeight: 700, color: '#dc2626', margin: '0 0 8px' }}>
          Langganan Telah Berakhir
        </h1>

        <p style={{ fontSize: 14, color: '#6b7280', margin: '0 0 24px', lineHeight: 1.6 }}>
          Masa langganan <strong>{APP_NAME}</strong> Anda telah berakhir
          {expiry_date ? <> pada <strong>{fmtDateInd(expiry_date)}</strong></> : ''}.
          Akses ke semua fitur dinonaktifkan sementara.
        </p>

        <div style={{
          background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10,
          padding: '16px 20px', marginBottom: 28, textAlign: 'left',
        }}>
          <div style={{ fontWeight: 600, color: '#991b1b', fontSize: 13, marginBottom: 6 }}>
            Untuk melanjutkan layanan:
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, color: '#7f1d1d', fontSize: 13, lineHeight: 1.8 }}>
            <li>Hubungi admin/penyedia layanan</li>
            <li>Lakukan pembayaran perpanjangan</li>
            <li>Akses akan dipulihkan setelah konfirmasi</li>
          </ul>
        </div>

        {SUPPORT_WA && (
          <a
            href={`https://wa.me/${SUPPORT_WA}?text=${encodeURIComponent(`Halo, saya ingin memperpanjang langganan ${APP_NAME}.`)}`}
            target="_blank"
            rel="noreferrer"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 10,
              background: '#16a34a', color: '#fff', borderRadius: 8,
              padding: '12px 24px', fontWeight: 600, fontSize: 14,
              textDecoration: 'none', marginBottom: 16, width: '100%',
              justifyContent: 'center', boxSizing: 'border-box',
            }}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
              <path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.535 5.858L.057 23.776a.5.5 0 0 0 .614.638l6.094-1.597A11.946 11.946 0 0 0 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-1.891 0-3.667-.516-5.188-1.416l-.372-.22-3.863 1.013 1.033-3.772-.242-.389A9.953 9.953 0 0 1 2 12C2 6.477 6.477 2 12 2s10 4.477 10 10-4.477 10-10 10z"/>
            </svg>
            Hubungi Admin via WhatsApp
          </a>
        )}

        <button
          onClick={onLogout}
          style={{
            background: 'none', border: '1px solid #d1d5db', color: '#6b7280',
            borderRadius: 8, padding: '10px 24px', fontSize: 13, cursor: 'pointer',
            width: '100%', boxSizing: 'border-box',
          }}
        >
          Keluar
        </button>
      </div>
    </div>
  )
}
