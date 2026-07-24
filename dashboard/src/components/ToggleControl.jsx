import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

// mode: 'global' | 'device'
export default function ToggleControl({ mode = 'global', deviceId = null, onToggle }) {
  const [enabled, setEnabled] = useState(true)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const url = mode === 'device' && deviceId
      ? `/api/toggle/ai/device/${encodeURIComponent(deviceId)}`
      : '/api/toggle/ai'
    apiFetch(url)
      .then(r => r.json())
      .then(d => setEnabled(d.ai_enabled))
      .catch(() => {})
  }, [mode, deviceId])

  const toggle = async () => {
    const next = !enabled
    setLoading(true)
    setEnabled(next) // optimistic
    try {
      const url = mode === 'device' && deviceId
        ? `/api/toggle/ai/device/${encodeURIComponent(deviceId)}`
        : '/api/toggle/ai'
      const res = await apiFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      })
      if (!res.ok) throw new Error()
      onToggle?.(next)
    } catch {
      setEnabled(!next) // rollback
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="toggle-wrap">
      <button
        className={`toggle-btn ${enabled ? 'on' : 'off'}`}
        onClick={toggle}
        disabled={loading}
        style={{ fontSize: 11, padding: '3px 10px' }}
      >
        {enabled ? 'ON' : 'OFF'}
      </button>
    </div>
  )
}
