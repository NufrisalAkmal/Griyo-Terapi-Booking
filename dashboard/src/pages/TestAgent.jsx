import { useState, useRef, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

const STEP_ICON = {
  tool_call:   { icon: '🔧', color: '#2563eb', bg: '#eff6ff', label: 'Tool dipanggil' },
  tool_result: { icon: '✅', color: '#16a34a', bg: '#f0fdf4', label: 'Hasil tool' },
  reasoning:   { icon: '💭', color: '#d97706', bg: '#fffbeb', label: 'Reasoning AI' },
}

const TOOL_LABEL = {
  read_conversation:      '📖 Baca riwayat percakapan',
  search_knowledge_base:  '📚 Cari Knowledge Base',
  get_customer_profile:   '👤 Ambil profil customer',
  classify_intent:        '🧠 Klasifikasi intent',
  request_human_approval: '🙋 Minta approval supervisor',
  send_whatsapp_message:  '📤 Kirim pesan',
  mark_as_unhandled:      '⚠ Tandai tidak tertangani',
  escalate_to_human:      '🚨 Eskalasi ke CS',
  log_action:             '📋 Catat log',
}

export default function TestAgent() {
  const [message, setMessage]         = useState('')
  const [phone, setPhone]             = useState('')
  const [deviceId, setDeviceId]       = useState('')
  const [devices, setDevices]         = useState([])
  const [loading, setLoading]         = useState(false)
  const [result, setResult]           = useState(null)
  const [history, setHistory]         = useState([])
  const [showPrompt, setShowPrompt]   = useState(false)
  const [expandedSteps, setExpandedSteps] = useState({})
  const [threshold, setThreshold]     = useState(null)
  const bottomRef = useRef(null)

  useEffect(() => {
    apiFetch('/api/settings').then(r => r.json()).then(d => {
      const v = parseFloat(d.settings?.confidence_auto_send)
      if (!isNaN(v)) setThreshold(v)
    }).catch(() => {})
  }, [])

  // Ambil skor confidence tertinggi dari hasil search_knowledge_base
  const extractKbConfidence = (steps) => {
    let best = null
    for (const step of steps || []) {
      if (step.type !== 'tool_result' || step.tool !== 'search_knowledge_base') continue
      try {
        const parsed = JSON.parse(step.output)
        for (const r of parsed.results || []) {
          if (typeof r.confidence === 'number' && (best === null || r.confidence > best)) best = r.confidence
        }
      } catch { /* output bukan JSON valid, skip */ }
    }
    return best
  }

  useEffect(() => {
    apiFetch('/api/devices').then(r => r.json()).then(d => {
      const connected = (d.devices || []).filter(x => x.status === 'connected')
      setDevices(connected)
      if (connected.length > 0) setDeviceId(connected[0].device_id)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [history])

  const run = async (e) => {
    e?.preventDefault()
    const msg = message.trim()
    if (!msg) return
    setLoading(true)
    setResult(null)
    const startTs = Date.now()
    try {
      const res  = await apiFetch('/api/test/agent', {
        method: 'POST',
        body: JSON.stringify({ message: msg, phone_number: phone || 'test-0000000000', device_id: deviceId }),
      })
      const data = await res.json()
      const elapsed = ((Date.now() - startTs) / 1000).toFixed(1)
      const kbConfidence = extractKbConfidence(data.steps)
      const entry = { ...data, message: msg, ts: new Date().toLocaleTimeString('id-ID'), elapsed, kbConfidence }
      setResult(entry)
      setHistory(h => [...h, entry])
      setMessage('')
    } catch (err) {
      setResult({ success: false, error: err.message, steps: [], message: msg })
    } finally {
      setLoading(false)
    }
  }

  const toggleStep = (key) => setExpandedSteps(p => ({ ...p, [key]: !p[key] }))

  const renderSteps = (steps, baseKey) => {
    if (!steps?.length) return (
      <div style={{ fontSize: 12, color: '#9ca3af', padding: '8px 0' }}>
        Tidak ada tool yang dipanggil — AI langsung menjawab dari pengetahuannya sendiri.
      </div>
    )
    return steps.map((step, i) => {
      const cfg = STEP_ICON[step.type] || STEP_ICON.tool_call
      const key = `${baseKey}-${i}`
      const isOpen = expandedSteps[key]
      const toolName = TOOL_LABEL[step.tool] || step.tool

      return (
        <div key={key} style={{
          border: `1px solid ${cfg.color}22`,
          borderLeft: `3px solid ${cfg.color}`,
          borderRadius: 8, marginBottom: 6, overflow: 'hidden',
          background: cfg.bg,
        }}>
          <button
            onClick={() => toggleStep(key)}
            style={{
              width: '100%', textAlign: 'left', background: 'none', border: 'none',
              padding: '7px 12px', cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 8,
            }}
          >
            <span style={{ fontSize: 14 }}>{cfg.icon}</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: cfg.color, flex: 1 }}>
              {cfg.label}: <span style={{ fontWeight: 400 }}>{toolName}</span>
            </span>
            <span style={{ fontSize: 10, color: '#9ca3af' }}>{isOpen ? '▲' : '▼ detail'}</span>
          </button>

          {isOpen && (
            <div style={{ padding: '0 12px 10px', borderTop: `1px solid ${cfg.color}22` }}>
              {step.type === 'tool_call' && step.input && (
                <div>
                  <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 600, marginTop: 6, marginBottom: 3 }}>
                    INPUT KE TOOL:
                  </div>
                  <pre style={{
                    fontSize: 11, background: '#fff', borderRadius: 6, padding: '6px 8px',
                    overflowX: 'auto', margin: 0, color: '#374151', whiteSpace: 'pre-wrap',
                    border: '1px solid #e5e7eb',
                  }}>
                    {JSON.stringify(step.input, null, 2)}
                  </pre>
                </div>
              )}
              {step.type === 'reasoning' && (
                <div>
                  <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 600, marginTop: 6, marginBottom: 3 }}>
                    PEMIKIRAN AI:
                  </div>
                  <pre style={{
                    fontSize: 11, background: '#fff', borderRadius: 6, padding: '6px 8px',
                    whiteSpace: 'pre-wrap', margin: 0, color: '#374151', border: '1px solid #e5e7eb',
                  }}>
                    {step.content}
                  </pre>
                </div>
              )}
              {step.type === 'tool_result' && (
                <div>
                  <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 600, marginTop: 6, marginBottom: 3 }}>
                    HASIL DARI TOOL:
                  </div>
                  <pre style={{
                    fontSize: 11, background: '#fff', borderRadius: 6, padding: '6px 8px',
                    overflowX: 'auto', margin: 0, color: '#374151', whiteSpace: 'pre-wrap',
                    maxHeight: 200, overflow: 'auto', border: '1px solid #e5e7eb',
                  }}>
                    {step.output}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )
    })
  }

  return (
    <div style={{ maxWidth: 900 }}>
      <h2 style={{ marginBottom: 4 }}>🧪 Uji Coba Reply AI</h2>
      <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
        Uji AI dengan kondisi nyata — semua pengaturan berlaku (persona, threshold, jam operasional, rate limit, delay).
        Pesan benar-benar dikirim ke nomor tujuan. Toggle aktif/nonaktif AI dilewati agar bisa diuji kapan saja.
      </p>

      {/* Config */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 3 }}>
              Device WA (pengirim)
            </label>
            <select value={deviceId} onChange={e => setDeviceId(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 12, width: 160 }}>
              {devices.length === 0
                ? <option value="">— tidak ada device —</option>
                : devices.map(d => <option key={d.device_id} value={d.device_id}>📱 {d.device_id}</option>)
              }
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 3 }}>
              Nomor HP "Customer" (simulasi)
            </label>
            <input value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g,''))}
              placeholder="628xxxxxxxxxx (kosong = nomor dummy)"
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '6px 10px', fontSize: 12, width: 220 }} />
          </div>

        </div>

        <div style={{ marginTop: 10, fontSize: 11, color: '#d97706', lineHeight: 1.6 }}>
          📤 Pesan akan benar-benar dikirim ke nomor di atas. Butuh device terhubung dan agent Node.js running.
        </div>
        {phone && (
          <div style={{ marginTop: 8, fontSize: 11, color: '#92400e', background: '#fffbeb',
                        border: '1px solid #fcd34d', borderRadius: 6, padding: '6px 10px' }}>
            ⚠️ Jangan isi nomor yang sama dengan nomor WA device CS — WA tidak bisa kirim ke diri sendiri.
            Gunakan nomor HP lain sebagai target test.
          </div>
        )}
      </div>

      {/* Riwayat hasil test */}
      {history.map((entry, idx) => (
        <div key={idx} style={{ marginBottom: 20 }}>
          {/* Pesan input */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
            <div style={{
              background: '#1a1a2e', color: '#e5e7eb',
              borderRadius: '14px 14px 4px 14px',
              padding: '10px 14px', maxWidth: '70%', fontSize: 13,
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {entry.message}
              <div style={{ fontSize: 10, color: '#6b7280', marginTop: 3, textAlign: 'right' }}>
                {entry.ts}
              </div>
            </div>
          </div>

          {/* Proses steps */}
          <div className="card" style={{ marginBottom: 8, padding: '12px 14px' }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              marginBottom: entry.steps?.length ? 10 : 0,
            }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#374151' }}>
                ⚙️ Proses Internal ({entry.steps?.length || 0} langkah · {entry.elapsed}s)
              </span>
              {entry.system_prompt && (
                <button onClick={() => setShowPrompt(p => p === idx ? null : idx)}
                  style={{ fontSize: 11, background: '#f3f4f6', color: '#6b7280',
                           padding: '2px 8px', borderRadius: 4 }}>
                  {showPrompt === idx ? 'Tutup Prompt' : '📄 Lihat System Prompt'}
                </button>
              )}
            </div>

            {showPrompt === idx && (
              <pre style={{
                fontSize: 11, background: '#0f172a', color: '#4ade80',
                borderRadius: 8, padding: 12, overflowY: 'auto', maxHeight: 250,
                whiteSpace: 'pre-wrap', marginBottom: 10, border: 'none',
              }}>
                {entry.system_prompt}
              </pre>
            )}

            {renderSteps(entry.steps, idx)}
          </div>

          {/* Response AI */}
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <div style={{
              width: 34, height: 34, borderRadius: '50%',
              background: entry.success ? '#ede9fe' : '#fee2e2',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 16, flexShrink: 0,
            }}>
              {entry.success ? '🤖' : '⚠️'}
            </div>
            <div style={{ flex: 1 }}>
              <div style={{
                background: entry.success ? '#f9fafb' : '#fef2f2',
                border: `1px solid ${entry.success ? '#e5e7eb' : '#fecaca'}`,
                borderRadius: '4px 14px 14px 14px',
                padding: '10px 14px', fontSize: 13, lineHeight: 1.8,
                color: '#111827', whiteSpace: 'pre-wrap',
              }}>
                {entry.success ? entry.response : `Error: ${entry.error}`}
              </div>
              <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {entry.kbConfidence !== null && entry.kbConfidence !== undefined && (
                  <div style={{
                    fontSize: 11, padding: '3px 8px', borderRadius: 4, display: 'inline-block',
                    background: threshold !== null && entry.kbConfidence >= threshold ? '#dcfce7' : '#fef3c7',
                    color: threshold !== null && entry.kbConfidence >= threshold ? '#16a34a' : '#b45309',
                    border: `1px solid ${threshold !== null && entry.kbConfidence >= threshold ? '#bbf7d0' : '#fde68a'}`,
                  }}>
                    🎯 Confidence KB: {entry.kbConfidence.toFixed(3)}
                    {threshold !== null && ` (threshold ${threshold})`}
                  </div>
                )}
                {entry.success && entry.response && !entry.response.startsWith('(') && (
                  <div style={{
                    fontSize: 11, padding: '3px 8px', borderRadius: 4, display: 'inline-block',
                    background: entry.wa_sent ? '#dcfce7' : '#fef2f2',
                    color: entry.wa_sent ? '#16a34a' : '#dc2626',
                    border: `1px solid ${entry.wa_sent ? '#bbf7d0' : '#fecaca'}`,
                  }}>
                    {entry.wa_sent ? '✓ Terkirim ke WA' : `✗ Gagal kirim WA${entry.wa_error ? `: ${entry.wa_error}` : ''}`}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ))}

      <div ref={bottomRef} />

      {/* Loading indicator */}
      {loading && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          background: '#f0f9ff', border: '1px solid #bae6fd',
          borderRadius: 10, padding: '12px 16px', marginBottom: 16,
        }}>
          <div className="qr-spinner" style={{ borderColor: '#bae6fd', borderTopColor: '#2563eb', width: 18, height: 18 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#0369a1' }}>AI sedang memproses...</div>
            <div style={{ fontSize: 11, color: '#6b7280' }}>
              Memanggil tools, mencari knowledge base, menyusun respons
            </div>
          </div>
        </div>
      )}

      {/* Input */}
      <form onSubmit={run}>
        <div style={{
          border: '1px solid #d1d5db', borderRadius: 12, overflow: 'hidden',
          background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.06)',
        }}>
          <textarea
            value={message}
            onChange={e => setMessage(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run() } }}
            placeholder="Ketik pesan test sebagai customer... (Enter kirim, Shift+Enter baris baru)"
            rows={3}
            disabled={loading}
            style={{
              width: '100%', border: 'none', outline: 'none', resize: 'none',
              padding: '12px 16px', fontSize: 14, fontFamily: 'inherit',
              background: 'transparent',
            }}
          />
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '8px 12px', borderTop: '1px solid #f3f4f6', background: '#fafafa',
          }}>
            <span style={{ fontSize: 11, color: '#d97706' }}>
              📤 Kirim sungguhan · semua settings aktif · toggle AI dilewati
            </span>
            <button type="submit" disabled={loading || !message.trim()} style={{
              background: loading || !message.trim() ? '#e5e7eb' : '#7c3aed',
              color: loading || !message.trim() ? '#9ca3af' : '#fff',
              padding: '6px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
              cursor: loading || !message.trim() ? 'not-allowed' : 'pointer',
            }}>
              {loading ? '⏳ Proses...' : '▶ Jalankan'}
            </button>
          </div>
        </div>
      </form>

      {history.length > 0 && (
        <button onClick={() => { setHistory([]); setResult(null) }}
          style={{ marginTop: 10, background: 'none', border: 'none',
                   fontSize: 12, color: '#9ca3af', cursor: 'pointer', padding: 0 }}>
          🗑 Hapus riwayat test
        </button>
      )}
    </div>
  )
}
