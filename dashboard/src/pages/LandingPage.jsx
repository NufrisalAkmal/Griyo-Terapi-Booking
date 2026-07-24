import { useState } from 'react'

const SUPPORT_WA = import.meta.env.VITE_SUPPORT_WA || ''
const APP_NAME   = import.meta.env.VITE_APP_NAME   || 'SMTA'

const DEVICE_TIERS = [
  { label: '1–2 device',     price: 650000  },
  { label: '3–5 device',     price: 900000  },
  { label: '6 device ke atas', price: 1500000 },
]

const FEATURES = [
  {
    icon: '🤖',
    title: 'AI Auto-Reply',
    desc: 'AI merespons pesan customer secara otomatis sepanjang hari berdasarkan dokumen bisnis Anda, sehingga CS tidak perlu standby setiap saat.',
  },
  {
    icon: '📚',
    title: 'Knowledge Base RAG',
    desc: 'Unggah PDF, DOCX, atau TXT sebagai referensi AI. Jawaban diambil langsung dari dokumen Anda, bukan dari tebakan model.',
  },
  {
    icon: '🔑',
    title: 'BYOK: Pakai API Key Sendiri',
    desc: 'Anda menyambungkan API key OpenAI milik sendiri, atau menjalankan model lokal via Ollama. Biaya penggunaan AI langsung ke akun Anda, bukan ke kami.',
  },
  {
    icon: '📱',
    title: 'Multi-Device',
    desc: 'Sambungkan beberapa nomor sekaligus dan kelola seluruh percakapan dari satu tempat.',
  },
  {
    icon: '📊',
    title: 'Dashboard Real-time',
    desc: 'Semua percakapan masuk secara langsung. Balas manual kapan saja dan pantau performa CS tanpa perlu refresh halaman.',
  },
  {
    icon: '📢',
    title: 'Broadcast Pesan',
    desc: 'Kirim pesan teks, file, atau keduanya ke banyak kontak sekaligus. Import penerima dari Excel/CSV, jadwalkan waktu pengiriman, dan pantau progress real-time.',
  },
  {
    icon: '🛡️',
    title: 'Filter Spam Otomatis',
    desc: 'Nomor spam dan promosi judi diblokir sebelum masuk ke antrian CS, sehingga tim Anda hanya menangani customer yang sungguhan.',
  },
]

const PLAN = {
  name: 'Lisensi Platform',
  price: 500000,
  period: 'bulan',
  desc: 'Satu paket lengkap untuk CS berbasis AI. Anda membawa API key sendiri sehingga biaya penggunaan AI langsung tercatat di akun Anda.',
  items: [
    'Nomor tidak terbatas (device sendiri)',
    'AI auto-reply tanpa batas pesan',
    'BYOK: sambungkan API key OpenAI Anda sendiri',
    'Dukungan Ollama untuk model lokal dan gratis',
    'Knowledge base hingga 100 dokumen',
    'Dashboard supervisor real-time',
    'Laporan dan analitik lengkap',
    'Analisis percakapan berbasis AI',
    'Broadcast terjadwal ke banyak kontak — dari percakapan atau import Excel/CSV',
    'Filter spam dan blokir otomatis',
    'Manajemen multi-admin dengan kontrol akses per user',
  ],
  disclaimer: [
    'Nomor CS disediakan dan dikelola sendiri oleh pelanggan.',
    'Biaya penggunaan Online LLM (OpenAI, DeepSeek, Groq, dll) ditanggung sendiri oleh pelanggan sesuai pemakaian.',
  ],
}

function formatRupiah(n) {
  return 'Rp ' + n.toLocaleString('id-ID')
}

export default function LandingPage({ onLogin }) {
  const [tierIdx, setTierIdx] = useState(0)
  const tier = DEVICE_TIERS[tierIdx]

  return (
    <div style={{ fontFamily: 'inherit', color: '#111827', lineHeight: 1.6 }}>

      {/* Navbar */}
      <nav style={{
        position: 'sticky', top: 0, zIndex: 100,
        background: 'rgba(255,255,255,.95)', backdropFilter: 'blur(8px)',
        borderBottom: '1px solid #e5e7eb',
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '0 32px', height: 56,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 22 }}>💬</span>
          <span style={{ fontWeight: 700, fontSize: 15, color: '#1a1a2e' }}>{APP_NAME}</span>
        </div>
        <button
          onClick={onLogin}
          style={{
            background: '#1a1a2e', color: '#fff',
            padding: '7px 20px', borderRadius: 8,
            fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer',
          }}
        >
          Masuk
        </button>
      </nav>

      {/* Hero */}
      <section style={{
        background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 60%, #0f3460 100%)',
        color: '#fff', textAlign: 'center',
        padding: '80px 24px 96px',
      }}>
        <div style={{
          display: 'inline-block', background: 'rgba(255,255,255,.1)',
          border: '1px solid rgba(255,255,255,.2)',
          borderRadius: 99, padding: '4px 16px', fontSize: 12, fontWeight: 600,
          marginBottom: 24, color: '#a5b4fc',
        }}>
          AI-Powered Customer Service Platform
        </div>
        <h1 style={{ fontSize: 'clamp(28px, 5vw, 48px)', fontWeight: 800, margin: '0 0 20px', lineHeight: 1.2 }}>
          Customer Service Anda Berjalan<br />
          <span style={{ color: '#818cf8' }}>Otomatis 24 Jam</span>
        </h1>
        <p style={{ fontSize: 16, color: '#cbd5e1', maxWidth: 520, margin: '0 auto 36px', lineHeight: 1.7 }}>
          Platform customer service berbasis AI yang membalas pesan customer secara otomatis,
          cepat, dan konsisten sesuai knowledge base bisnis Anda.
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          {SUPPORT_WA && (
            <a
              href={`https://wa.me/${SUPPORT_WA}`}
              target="_blank"
              rel="noreferrer"
              style={{
                background: 'rgba(255,255,255,.1)', color: '#fff',
                padding: '12px 28px', borderRadius: 10,
                fontSize: 15, fontWeight: 600,
                border: '1px solid rgba(255,255,255,.2)',
                textDecoration: 'none',
              }}
            >
              💬 Hubungi Kami
            </a>
          )}
        </div>

        {/* Stats */}
        <div style={{
          display: 'flex', gap: 40, justifyContent: 'center', flexWrap: 'wrap',
          marginTop: 60, paddingTop: 40,
          borderTop: '1px solid rgba(255,255,255,.1)',
        }}>
          {[
            { val: '24/7', label: 'Aktif non-stop' },
            { val: '<2s', label: 'Rata-rata respon' },
            { val: '85%+', label: 'Auto-handled AI' },
          ].map(s => (
            <div key={s.label}>
              <div style={{ fontSize: 28, fontWeight: 800, color: '#818cf8' }}>{s.val}</div>
              <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 2 }}>{s.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section style={{ padding: '72px 24px', background: '#f9fafb' }}>
        <div style={{ maxWidth: 900, margin: '0 auto' }}>
          <div style={{ textAlign: 'center', marginBottom: 48 }}>
            <h2 style={{ fontSize: 28, fontWeight: 800, margin: '0 0 12px' }}>Semua yang Anda Butuhkan</h2>
            <p style={{ color: '#6b7280', fontSize: 15, margin: 0 }}>
              Satu platform lengkap mulai dari AI auto-reply hingga analitik mendalam.
            </p>
          </div>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: 20,
          }}>
            {FEATURES.map(f => (
              <div key={f.title} style={{
                background: '#fff', border: '1px solid #e5e7eb',
                borderRadius: 12, padding: '20px 22px',
              }}>
                <div style={{ fontSize: 28, marginBottom: 10 }}>{f.icon}</div>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>{f.title}</div>
                <p style={{ fontSize: 13, color: '#6b7280', margin: 0, lineHeight: 1.65 }}>{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section style={{ padding: '72px 24px', background: '#fff' }}>
        <div style={{ maxWidth: 480, margin: '0 auto', textAlign: 'center' }}>
          <div style={{ marginBottom: 40 }}>
            <h2 style={{ fontSize: 28, fontWeight: 800, margin: '0 0 12px' }}>Harga Transparan</h2>
            <p style={{ color: '#6b7280', fontSize: 15, margin: 0 }}>
              Satu paket, semua fitur. Tidak ada biaya tersembunyi.
            </p>
            <p style={{ color: '#9ca3af', fontSize: 13, margin: '8px 0 0' }}>
              Biaya penggunaan AI langsung ke akun OpenAI Anda, bukan ke kami.
            </p>
          </div>

          <div style={{
            border: '2px solid #818cf8', borderRadius: 16,
            overflow: 'hidden', boxShadow: '0 8px 32px rgba(129,140,248,.2)',
          }}>
            {/* Plan header */}
            <div style={{ background: '#1a1a2e', padding: '28px 32px', textAlign: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: 18, color: '#fff', marginBottom: 16 }}>
                {PLAN.name}
              </div>

              {/* Device dropdown */}
              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 6 }}>
                  Jumlah perangkat
                </label>
                <select
                  value={tierIdx}
                  onChange={e => setTierIdx(Number(e.target.value))}
                  style={{
                    background: 'rgba(255,255,255,.1)', color: '#fff',
                    border: '1px solid rgba(255,255,255,.2)', borderRadius: 8,
                    padding: '8px 14px', fontSize: 13, fontWeight: 600,
                    cursor: 'pointer', width: '100%', outline: 'none',
                  }}
                >
                  {DEVICE_TIERS.map((t, i) => (
                    <option key={i} value={i} style={{ background: '#1a1a2e', color: '#fff' }}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>mulai dari</span>
                <span style={{ fontSize: 36, fontWeight: 800, color: '#818cf8', lineHeight: 1 }}>
                  {formatRupiah(tier.price)}
                </span>
                <span style={{ fontSize: 13, color: '#94a3b8', marginBottom: 4 }}>/{PLAN.period}</span>
              </div>
              <p style={{ color: '#94a3b8', fontSize: 13, margin: '10px 0 0', lineHeight: 1.5 }}>
                {PLAN.desc}
              </p>
            </div>

            {/* Features list */}
            <div style={{ padding: '24px 32px', background: '#f8faff' }}>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, textAlign: 'left' }}>
                {PLAN.items.map((item, i) => (
                  <li key={i} style={{
                    display: 'flex', gap: 10, alignItems: 'flex-start',
                    padding: '7px 0',
                    borderBottom: i < PLAN.items.length - 1 ? '1px solid #e5e7eb' : 'none',
                    fontSize: 14, color: '#374151',
                  }}>
                    <span style={{ color: '#818cf8', fontWeight: 700, flexShrink: 0 }}>✓</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {/* CTA */}
            <div style={{ padding: '20px 32px 28px', background: '#f8faff' }}>
              {SUPPORT_WA && (
                <a
                  href={`https://wa.me/${SUPPORT_WA}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'block', width: '100%', background: '#16a34a', color: '#fff',
                    padding: '13px', borderRadius: 10, boxSizing: 'border-box',
                    fontSize: 15, fontWeight: 700, textDecoration: 'none', textAlign: 'center',
                  }}
                >
                  💬 Hubungi Kami
                </a>
              )}
              <div style={{
                marginTop: 16, padding: '10px 12px',
                background: '#f3f4f6', borderRadius: 8,
                fontSize: 11, color: '#6b7280', lineHeight: 1.6, textAlign: 'left',
              }}>
                {PLAN.disclaimer.map((d, i) => (
                  <div key={i} style={{ display: 'flex', gap: 6 }}>
                    <span style={{ flexShrink: 0 }}>*</span>
                    <span>{d}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer style={{
        background: '#1a1a2e', color: '#94a3b8',
        textAlign: 'center', padding: '28px 24px',
        fontSize: 13,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
          <span style={{ fontSize: 18 }}>💬</span>
          <span style={{ fontWeight: 700, color: '#e2e8f0' }}>{APP_NAME}</span>
        </div>
        <p style={{ margin: 0 }}>Platform customer service berbasis AI</p>
      </footer>
    </div>
  )
}
