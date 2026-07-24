import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

export default function ApiSpec() {
  const [spec, setSpec]     = useState(null)
  const [error, setError]   = useState('')
  const [copied, setCopied] = useState({})

  useEffect(() => {
    apiFetch('/api/otp/spec')
      .then(r => r.ok ? r.json() : r.json().then(d => { throw new Error(d.detail || 'Gagal memuat spec') }))
      .then(setSpec)
      .catch(e => setError(e.message))
  }, [])

  const copy = (key, text) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(p => ({ ...p, [key]: true }))
      setTimeout(() => setCopied(p => ({ ...p, [key]: false })), 2000)
    })
  }

  const CodeBlock = ({ id, code }) => (
    <div style={{ position: 'relative', background: '#1e1e2e', borderRadius: 8, marginTop: 8 }}>
      <button
        onClick={() => copy(id, code)}
        style={{
          position: 'absolute', top: 8, right: 8, background: copied[id] ? '#16a34a' : '#374151',
          color: '#fff', border: 'none', borderRadius: 6, padding: '3px 10px', fontSize: 11,
          cursor: 'pointer', transition: 'background .2s',
        }}
      >
        {copied[id] ? '✓ Disalin' : 'Salin'}
      </button>
      <pre style={{
        margin: 0, padding: '14px 16px', fontSize: 12, color: '#a6e3a1',
        overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
        fontFamily: 'ui-monospace, monospace',
      }}>{code}</pre>
    </div>
  )

  if (error) return (
    <div style={{ padding: 24 }}>
      <div className="card" style={{ color: '#dc2626', padding: 20 }}>{error}</div>
    </div>
  )

  if (!spec) return <div style={{ padding: 24, color: '#6b7280' }}>Memuat dokumentasi...</div>

  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 20, fontWeight: 700 }}>Integrasi API</h2>
      <p style={{ margin: '0 0 24px', fontSize: 13, color: '#6b7280' }}>{spec.info.description}</p>

      {/* Auth */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12, color: '#111827' }}>Autentikasi</div>
        <div style={{ fontSize: 13, color: '#374151', marginBottom: 8 }}>
          Semua request harus menyertakan header:
        </div>
        <CodeBlock id="auth-header" code={`X-API-Key: <nilai OTP_API_KEY dari .env server>`} />
        <div style={{ marginTop: 12, fontSize: 12, color: '#6b7280' }}>
          Base URL: <code style={{ background: '#f3f4f6', padding: '2px 6px', borderRadius: 4 }}>{spec.base_url}</code>
        </div>
      </div>

      {/* Endpoints */}
      {spec.endpoints.map((ep, i) => (
        <div key={i} className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <span style={{
              background: ep.method === 'POST' ? '#dcfce7' : '#dbeafe',
              color:      ep.method === 'POST' ? '#16a34a' : '#2563eb',
              fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 6,
            }}>{ep.method}</span>
            <code style={{ fontWeight: 700, fontSize: 14 }}>{ep.path}</code>
            <span style={{ fontSize: 13, color: '#6b7280' }}>{ep.summary}</span>
          </div>

          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#374151' }}>{ep.description}</p>

          {ep.request_body && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Request Body</div>
              <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8, padding: '10px 14px' }}>
                {Object.entries(ep.request_body).map(([k, v]) => (
                  <div key={k} style={{ display: 'flex', gap: 8, marginBottom: 4, fontSize: 12 }}>
                    <code style={{ color: '#2563eb', minWidth: 140 }}>{k}</code>
                    <span style={{ color: '#6b7280' }}>{v}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {ep.response_200 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Response 200</div>
              <CodeBlock
                id={`resp-${i}`}
                code={JSON.stringify(ep.response_200, null, 2)}
              />
            </div>
          )}

          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Contoh curl</div>
            <CodeBlock id={`curl-${i}`} code={ep.example_curl} />
          </div>
        </div>
      ))}

      {/* Error codes */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12, color: '#111827' }}>Kode Error</div>
        {Object.entries(spec.error_codes).map(([code, desc]) => (
          <div key={code} style={{ display: 'flex', gap: 12, marginBottom: 6, fontSize: 13 }}>
            <span style={{
              background: '#fee2e2', color: '#dc2626', fontWeight: 700,
              padding: '2px 8px', borderRadius: 6, minWidth: 36, textAlign: 'center',
            }}>{code}</span>
            <span style={{ color: '#374151' }}>{desc}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
