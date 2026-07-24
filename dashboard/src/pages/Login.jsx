import { useState, useEffect, useRef } from 'react'
import ReCAPTCHA from 'react-google-recaptcha'
import { setToken, setUser } from '../utils/api.js'

export default function Login({ onLogin, onBack = null }) {
  const [username, setUsername]       = useState('')
  const [password, setPassword]       = useState('')
  const [showPass, setShowPass]       = useState(false)
  const [error, setError]             = useState(null)
  const [loading, setLoading]         = useState(false)
  const [recaptchaEnabled, setRecaptchaEnabled] = useState(false)
  const recaptchaRef = useRef(null)

  useEffect(() => {
    fetch('/api/auth/config')
      .then(r => r.json())
      .then(d => setRecaptchaEnabled(d.recaptcha_enabled))
      .catch(() => {})
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    setError(null)

    let recaptchaToken = null
    if (recaptchaEnabled) {
      recaptchaToken = recaptchaRef.current?.getValue()
      if (!recaptchaToken) {
        setError('Selesaikan verifikasi reCAPTCHA terlebih dahulu.')
        return
      }
    }

    setLoading(true)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, recaptcha_token: recaptchaToken }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.detail || 'Login gagal')
      }
      const data = await res.json()
      setToken(data.access_token)
      setUser({ username: data.username, role: data.role, permissions: data.permissions || {} })
      onLogin()
    } catch (e) {
      setError(e.message)
      recaptchaRef.current?.reset()
    } finally {
      setLoading(false)
    }
  }

  const SITE_KEY = import.meta.env.VITE_RECAPTCHA_SITE_KEY
  const APP_NAME = import.meta.env.VITE_APP_NAME || 'WA CS Platform'

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center',
      justifyContent: 'center', background: '#f5f5f5',
    }}>
      <div style={{
        background: '#fff', borderRadius: 12, padding: '40px 36px',
        boxShadow: '0 4px 24px rgba(0,0,0,.08)', width: '100%', maxWidth: 380,
      }}>
        {onBack && (
          <button
            onClick={onBack}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: '#f3f4f6', border: '1px solid #e5e7eb',
              borderRadius: 7, padding: '7px 14px', marginBottom: 24,
              fontSize: 13, fontWeight: 500, color: '#374151',
              cursor: 'pointer', width: '100%', justifyContent: 'center',
            }}
          >
            Beranda
          </button>
        )}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>💬</div>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: '#1a1a2e' }}>{APP_NAME}</h1>
          <p style={{ fontSize: 13, color: '#6b7280', marginTop: 4 }}>Login untuk melanjutkan</p>
        </div>

        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ fontSize: 13, fontWeight: 500, display: 'block', marginBottom: 4 }}>
              Username
            </label>
            <input
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              required
              autoFocus
              style={{
                width: '100%', border: '1px solid #d1d5db', borderRadius: 8,
                padding: '10px 12px', fontSize: 14, boxSizing: 'border-box',
              }}
            />
          </div>

          <div>
            <label style={{ fontSize: 13, fontWeight: 500, display: 'block', marginBottom: 4 }}>
              Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                style={{
                  width: '100%', border: '1px solid #d1d5db', borderRadius: 8,
                  padding: '10px 40px 10px 12px', fontSize: 14, boxSizing: 'border-box',
                }}
              />
              <button
                type="button"
                onClick={() => setShowPass(p => !p)}
                style={{
                  position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                  background: 'none', color: '#6b7280', fontSize: 16, padding: '0 4px',
                }}
                tabIndex={-1}
              >
                {showPass ? '🙈' : '👁️'}
              </button>
            </div>
          </div>

          {recaptchaEnabled && SITE_KEY && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <ReCAPTCHA ref={recaptchaRef} sitekey={SITE_KEY} />
            </div>
          )}

          {error && (
            <p style={{
              fontSize: 13, color: '#dc2626', background: '#fee2e2',
              borderRadius: 6, padding: '8px 12px', margin: 0,
            }}>
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              background: '#1a1a2e', color: '#fff', padding: '11px',
              borderRadius: 8, fontSize: 14, fontWeight: 600, marginTop: 4,
            }}
          >
            {loading ? 'Logging in...' : 'Login'}
          </button>
        </form>
      </div>
    </div>
  )
}
