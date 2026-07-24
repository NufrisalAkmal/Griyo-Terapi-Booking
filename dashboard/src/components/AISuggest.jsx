import { useState } from 'react'
import { apiFetch } from '../utils/api.js'

export default function AISuggest({ approvalId, phoneNumber, draft, reason, onResolved }) {
  const [text, setText] = useState(draft)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const resolve = async (action) => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetch(`/api/approve/${approvalId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, edited_text: text }),
      })
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      onResolved(approvalId)
    } catch (e) {
      setError('Gagal mengirim. Coba lagi.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="ai-suggest-box">
      <div className="ai-header">
        <span className="ai-badge">AI Suggest</span>
        {reason && <span className="ai-reason">{reason}</span>}
      </div>
      <textarea
        className="ai-draft"
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={loading}
      />
      <div className="ai-actions">
        <button className="btn-approve" onClick={() => resolve('approve')} disabled={loading}>
          Kirim
        </button>
        <button className="btn-edit" onClick={() => resolve('edited')} disabled={loading}>
          Kirim (edited)
        </button>
        <button className="btn-reject" onClick={() => resolve('reject')} disabled={loading}>
          Tolak
        </button>
      </div>
      {error && <p style={{ fontSize: 12, color: '#dc2626', marginTop: 6 }}>{error}</p>}
    </div>
  )
}
