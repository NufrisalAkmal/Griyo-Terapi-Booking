import { useState, useEffect, useRef } from 'react'
import { apiFetch } from '../utils/api.js'

const EXAMPLES = [
  'Topik apa yang paling sering ditanyakan customer dalam periode ini?',
  'Berapa banyak customer yang mengeluh atau komplain?',
  'Apakah ada customer yang belum mendapat balasan?',
  'Rangkum isi percakapan hari ini secara singkat.',
  'Siapa customer yang paling aktif minggu ini?',
]

const today   = new Date().toISOString().slice(0, 10)
const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)
const LS_KEY  = 'wa_analysis_history'
const MAX_SAVED = 50  // maks item tersimpan di localStorage

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]') }
  catch { return [] }
}
function saveTo(items) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(items.slice(-MAX_SAVED))) }
  catch {}
}

export default function AIAnalysis() {
  const [prompt, setPrompt]       = useState('')
  const [dateFrom, setDateFrom]   = useState(weekAgo)
  const [dateTo, setDateTo]       = useState(today)
  const [deviceId, setDeviceId]   = useState('')
  const [devices, setDevices]     = useState([])
  const [maxMsg, setMaxMsg]       = useState(300)
  const [loading, setLoading]     = useState(false)
  const [history, setHistory]     = useState(loadSaved)
  const [error, setError]         = useState(null)
  const [showHistory, setShowHistory] = useState(false)
  const bottomRef                 = useRef(null)

  useEffect(() => {
    apiFetch('/api/conversations')
      .then(r => r.json())
      .then(d => setDevices((d.devices || []).map(dev => dev.device_id)))
      .catch(() => {})
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [history])

  const submit = async (e) => {
    e?.preventDefault()
    const q = prompt.trim()
    if (!q) return
    setLoading(true)
    setError(null)
    try {
      const res  = await apiFetch('/api/analysis/query', {
        method: 'POST',
        body: JSON.stringify({
          prompt: q,
          date_from: dateFrom,
          date_to: dateTo,
          device_id: deviceId || null,
          max_messages: maxMsg,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal memproses pertanyaan')
      const newItem = {
        id: Date.now(),
        prompt: q,
        answer: data.answer,
        count: data.messages_analyzed,
        provider: data.provider,
        model: data.model,
        dateFrom, dateTo,
        ts: new Date().toLocaleString('id-ID'),
      }
      setHistory(h => {
        const next = [...h, newItem]
        saveTo(next)
        return next
      })
      setPrompt('')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const useExample = (ex) => setPrompt(ex)

  const deleteItem = (id) => {
    setHistory(h => {
      const next = h.filter(item => item.id !== id)
      saveTo(next)
      return next
    })
  }

  const clearAll = () => {
    setHistory([])
    saveTo([])
  }

  return (
    <div style={{
      display: 'flex', flexDirection: 'column',
      height: 'calc(100vh - 96px)', maxWidth: 860,
    }}>
      {/* Header — fixed */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4, flexShrink: 0 }}>
        <div>
          <h2 style={{ marginBottom: 4 }}>🔍 Tanya Analis AI</h2>
          <p style={{ fontSize: 13, color: '#6b7280' }}>
            Ajukan pertanyaan tentang percakapan. AI jawab berdasarkan data nyata.
          </p>
        </div>
        {history.length > 0 && (
          <button
            onClick={() => setShowHistory(s => !s)}
            style={{
              background: showHistory ? '#1a1a2e' : '#f3f4f6',
              color: showHistory ? '#4ade80' : '#374151',
              fontSize: 12, padding: '6px 14px', borderRadius: 8,
              border: '1px solid #e5e7eb', flexShrink: 0, marginTop: 2,
            }}
          >
            📋 Riwayat ({history.length})
          </button>
        )}
      </div>

      {/* Panel Riwayat */}
      {showHistory && history.length > 0 && (
        <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '10px 16px', borderBottom: '1px solid #e5e7eb', background: '#f9fafb',
          }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>
              Riwayat Pertanyaan ({history.length} tersimpan)
            </span>
            <button onClick={clearAll}
              style={{ fontSize: 11, color: '#dc2626', background: 'none', padding: '3px 8px',
                       border: '1px solid #fecaca', borderRadius: 6 }}>
              🗑 Hapus Semua
            </button>
          </div>
          <div style={{ maxHeight: 340, overflowY: 'auto' }}>
            {[...history].reverse().map(item => (
              <div key={item.id} style={{
                padding: '10px 16px', borderBottom: '1px solid #f3f4f6',
                display: 'flex', gap: 10, alignItems: 'flex-start',
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500, color: '#111827',
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.prompt}
                  </div>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 3 }}>
                    {item.ts} · {item.dateFrom} → {item.dateTo}
                    {item.model && ` · ${item.model}`}
                    {item.count != null && ` · ${item.count} pesan`}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    onClick={() => { setPrompt(item.prompt); setShowHistory(false) }}
                    style={{ fontSize: 11, background: '#eff6ff', color: '#2563eb',
                             padding: '3px 8px', border: '1px solid #bfdbfe', borderRadius: 6 }}
                  >
                    Ulangi
                  </button>
                  <button
                    onClick={() => deleteItem(item.id)}
                    style={{ fontSize: 11, background: 'none', color: '#9ca3af',
                             padding: '3px 6px', border: '1px solid #e5e7eb', borderRadius: 6 }}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter */}
      <div className="card" style={{ marginBottom: 16, flexShrink: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 10 }}>
          Filter Data
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label style={{ fontSize: 11, display: 'block', marginBottom: 3, color: '#6b7280' }}>Dari</label>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '5px 8px', fontSize: 12 }} />
          </div>
          <div>
            <label style={{ fontSize: 11, display: 'block', marginBottom: 3, color: '#6b7280' }}>Sampai</label>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '5px 8px', fontSize: 12 }} />
          </div>
          <div>
            <label style={{ fontSize: 11, display: 'block', marginBottom: 3, color: '#6b7280' }}>Device</label>
            <select value={deviceId} onChange={e => setDeviceId(e.target.value)}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '5px 8px', fontSize: 12, background: '#fff' }}>
              <option value=''>Semua Device</option>
              {devices.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, display: 'block', marginBottom: 3, color: '#6b7280' }}>Max Pesan</label>
            <select value={maxMsg} onChange={e => setMaxMsg(Number(e.target.value))}
              style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '5px 8px', fontSize: 12, background: '#fff' }}>
              <option value={100}>100 pesan</option>
              <option value={300}>300 pesan</option>
              <option value={500}>500 pesan</option>
              <option value={1000}>1000 pesan</option>
            </select>
          </div>
        </div>
      </div>

      {/* Contoh pertanyaan */}
      {history.length === 0 && (
        <div className="card" style={{ marginBottom: 16, flexShrink: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 8 }}>
            Contoh Pertanyaan
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {EXAMPLES.map((ex, i) => (
              <button
                key={i}
                onClick={() => useExample(ex)}
                style={{
                  textAlign: 'left', background: '#f9fafb', border: '1px solid #e5e7eb',
                  borderRadius: 8, padding: '8px 12px', fontSize: 13, color: '#374151',
                  cursor: 'pointer',
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#eff6ff'}
                onMouseLeave={e => e.currentTarget.style.background = '#f9fafb'}
              >
                💬 {ex}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Chat Q&A — scrollable */}
      {history.length > 0 && (
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 16, paddingRight: 4 }}>
          {history.map(item => (
            <div key={item.id}>
              {/* Pertanyaan */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-start', gap: 6, marginBottom: 6 }}>
                <button
                  onClick={() => deleteItem(item.id)}
                  title="Hapus item ini"
                  style={{ fontSize: 14, background: 'none', color: '#d1d5db', padding: '2px 4px',
                           border: 'none', flexShrink: 0, marginTop: 4 }}
                >
                  ×
                </button>
                <div style={{
                  background: '#1a1a2e', color: '#e5e7eb', borderRadius: '14px 14px 4px 14px',
                  padding: '10px 14px', maxWidth: '75%', fontSize: 13, lineHeight: 1.6,
                }}>
                  {item.prompt}
                  <div style={{ fontSize: 10, color: '#6b7280', marginTop: 4, textAlign: 'right' }}>
                    {item.dateFrom} → {item.dateTo} · {item.ts}
                  </div>
                </div>
              </div>
              {/* Jawaban */}
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div style={{
                  width: 32, height: 32, borderRadius: '50%', background: '#ede9fe',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 16, flexShrink: 0,
                }}>
                  🤖
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{
                    background: '#f9fafb', border: '1px solid #e5e7eb',
                    borderRadius: '4px 14px 14px 14px', padding: '10px 14px',
                    fontSize: 13, lineHeight: 1.8, color: '#111827',
                    whiteSpace: 'pre-wrap',
                  }}>
                    {item.answer}
                  </div>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
                    {item.count} pesan dianalisis
                    {item.model && ` · ${item.model}`}
                    {item.provider && ` · via ${item.provider}`}
                  </div>
                </div>
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>
      )}

      {/* Input — pinned bawah */}
      <form onSubmit={submit} style={{ flexShrink: 0 }}>
        <div style={{
          border: '1px solid #d1d5db', borderRadius: 12, overflow: 'hidden',
          background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.06)',
        }}>
          <textarea
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
            placeholder="Ketik pertanyaan Anda... (Enter untuk kirim, Shift+Enter baris baru)"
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
            <span style={{ fontSize: 11, color: '#9ca3af' }}>
              {dateFrom} → {dateTo}{deviceId ? ` · ${deviceId}` : ''} · max {maxMsg} pesan
            </span>
            <button
              type="submit"
              disabled={loading || !prompt.trim()}
              style={{
                background: loading || !prompt.trim() ? '#e5e7eb' : '#2563eb',
                color: loading || !prompt.trim() ? '#9ca3af' : '#fff',
                padding: '6px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
                cursor: loading || !prompt.trim() ? 'not-allowed' : 'pointer',
              }}
            >
              {loading ? '⏳ Menganalisis...' : '✈ Kirim'}
            </button>
          </div>
        </div>
        {error && (
          <p style={{ fontSize: 13, color: '#dc2626', marginTop: 8 }}>⚠ {error}</p>
        )}
      </form>

    </div>
  )
}
