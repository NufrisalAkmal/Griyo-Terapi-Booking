import { useEffect, useRef, useState } from 'react'

const SENDER_LABEL = {
  customer:  { text: 'Customer',  color: '#6b7280' },
  human_cs:  { text: '👤 CS',     color: '#2563eb' },
  ai_agent:  { text: '🤖 AI',     color: '#7c3aed' },
}

function DebugPanel({ info }) {
  const [open, setOpen] = useState(false)

  const actionColor = info.action === 'sent' ? '#16a34a' : info.action === 'unhandled' ? '#dc2626' : '#6b7280'
  const actionLabel = info.action === 'sent' ? '✓ Terkirim' : info.action === 'unhandled' ? '✗ Unhandled' : info.action

  return (
    <div style={{ marginTop: 6 }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          fontSize: 10, padding: '2px 7px', borderRadius: 10, border: '1px solid #c4b5fd',
          background: open ? '#ede9fe' : '#f5f3ff', color: '#6d28d9', cursor: 'pointer',
          fontWeight: 600,
        }}
      >
        🔍 Debug {open ? '▲' : '▼'}
      </button>

      {open && (
        <div style={{
          marginTop: 6, padding: '8px 10px', borderRadius: 8, fontSize: 11,
          background: '#faf5ff', border: '1px solid #ddd6fe', lineHeight: 1.6,
        }}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 6, flexWrap: 'wrap' }}>
            <span>
              <span style={{ color: '#6b7280' }}>Action: </span>
              <span style={{ fontWeight: 700, color: actionColor }}>{actionLabel}</span>
            </span>
            {info.kb_confidence != null && (
              <span>
                <span style={{ color: '#6b7280' }}>KB confidence: </span>
                <span style={{ fontWeight: 700, color: info.kb_confidence >= 0.85 ? '#16a34a' : '#d97706' }}>
                  {(info.kb_confidence * 100).toFixed(1)}%
                </span>
              </span>
            )}
          </div>

          {info.tools?.length > 0 && (
            <div>
              <div style={{ fontWeight: 700, color: '#374151', marginBottom: 4 }}>Tool calls:</div>
              {info.tools.map((tc, i) => (
                <ToolCallRow key={i} tc={tc} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ToolCallRow({ tc }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ marginBottom: 4, padding: '4px 8px', background: '#fff', borderRadius: 6, border: '1px solid #ede9fe' }}>
      <div
        onClick={() => setOpen(o => !o)}
        style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
      >
        <span style={{ fontWeight: 600, color: '#5b21b6' }}>{tc.name}</span>
        <span style={{ fontSize: 10, color: '#9ca3af' }}>{open ? '▲' : '▼'}</span>
      </div>
      {open && (
        <div style={{ marginTop: 4 }}>
          {tc.args && Object.keys(tc.args).length > 0 && (
            <div>
              <span style={{ color: '#6b7280' }}>Args: </span>
              <pre style={{ margin: '2px 0', fontSize: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: '#374151' }}>
                {JSON.stringify(tc.args, null, 2)}
              </pre>
            </div>
          )}
          {tc.result != null && (
            <div style={{ marginTop: 2 }}>
              <span style={{ color: '#6b7280' }}>Result: </span>
              <pre style={{ margin: '2px 0', fontSize: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: '#374151', maxHeight: 160, overflowY: 'auto' }}>
                {typeof tc.result === 'string' ? tc.result : JSON.stringify(tc.result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function formatDateSeparator(ts) {
  const d = new Date(ts)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)

  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()

  if (sameDay(d, today)) return 'Hari ini'
  if (sameDay(d, yesterday)) return 'Kemarin'
  return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

function getDateKey(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export default function ChatWindow({ messages }) {
  const bottomRef  = useRef(null)
  const containerRef = useRef(null)
  const [atBottom, setAtBottom] = useState(true)

  const handleScroll = () => {
    const el = containerRef.current
    if (!el) return
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 60)
  }

  useEffect(() => {
    if (atBottom) bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, atBottom])

  if (!messages || messages.length === 0) {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        minHeight: 180, color: '#9ca3af', fontSize: 13, gap: 8,
      }}>
        <span style={{ fontSize: 32 }}>💬</span>
        <span>Belum ada pesan dalam percakapan ini.</span>
      </div>
    )
  }

  const seenDates = new Set()

  return (
    <div className="chat-window" ref={containerRef} onScroll={handleScroll}>
      {messages.map((m, i) => {
        const sender  = SENDER_LABEL[m.sender_type] || { text: m.sender_type, color: '#6b7280' }
        const time    = m.timestamp ? new Date(m.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '--:--'
        const key     = m.timestamp ? `${m.timestamp}-${i}` : i
        const dateKey = m.timestamp ? getDateKey(m.timestamp) : null
        const showSep = dateKey && !seenDates.has(dateKey)
        if (dateKey) seenDates.add(dateKey)

        return (
          <div key={key} style={{ display: 'contents' }}>
            {showSep && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                margin: '12px 0 8px', color: '#9ca3af', fontSize: 11,
              }}>
                <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
                <span style={{
                  padding: '2px 10px', borderRadius: 10,
                  background: '#f3f4f6', border: '1px solid #e5e7eb', whiteSpace: 'nowrap',
                }}>
                  {formatDateSeparator(m.timestamp)}
                </span>
                <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
              </div>
            )}
            <div className={`msg ${m.direction}`}>
              <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                {m.message || (
                  <span style={{ color: '#9ca3af', fontSize: 12 }}>
                    📎 <em>Media / lampiran</em>
                  </span>
                )}
              </div>
              <div className="meta" style={{ color: sender.color }}>
                {sender.text} · {time}
              </div>
              {m.debug_info && <DebugPanel info={m.debug_info} />}
            </div>
          </div>
        )
      })}
      <div ref={bottomRef} />
    </div>
  )
}
