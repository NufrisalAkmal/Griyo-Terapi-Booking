import { useState, useEffect, useCallback, useRef } from 'react'
import ChatWindow from '../components/ChatWindow.jsx'
import { useSocket } from '../hooks/useSocket.js'
import { apiFetch } from '../utils/api.js'

function ContactRow({ c, isActive, blocking, onSelect, onBlock }) {
  const [hovered, setHovered] = useState(false)
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', alignItems: 'center',
        padding: '0 6px 0 14px',
        background: isActive ? '#f0fdf4' : hovered ? '#f9fafb' : 'transparent',
        borderLeft: isActive ? '3px solid #16a34a' : '3px solid transparent',
        transition: 'background .1s',
      }}
    >
      <div
        onClick={onSelect}
        style={{ flex: 1, padding: '9px 6px 9px 0', cursor: 'pointer', minWidth: 0 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <span style={{
            fontSize: 13, fontWeight: isActive ? 600 : 500,
            color: isActive ? '#15803d' : '#111827',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
          }}>
            {c.contact_name || `+${c.phone_number}`}
          </span>
          {c.ai_unhandled && (
            <span title="Belum ditangani — perlu balasan manual" style={{
              fontSize: 9, fontWeight: 700, color: '#92400e',
              background: '#fef3c7', border: '1px solid #fcd34d',
              borderRadius: 10, padding: '1px 5px', flexShrink: 0,
            }}>⚠</span>
          )}
        </div>
        <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 1 }}>
          {c.contact_name ? `+${c.phone_number}` : ' '}
        </div>
      </div>
      <button
        onClick={e => { e.stopPropagation(); onBlock() }}
        disabled={blocking}
        title="Blokir nomor ini"
        style={{
          background: 'none', border: 'none', cursor: 'pointer',
          fontSize: 13, padding: '4px 6px', borderRadius: 4, flexShrink: 0,
          color: '#dc2626', opacity: hovered ? 0.7 : 0,
          transition: 'opacity .15s',
        }}
        onMouseEnter={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.background = '#fee2e2' }}
        onMouseLeave={e => { e.currentTarget.style.opacity = hovered ? '0.7' : '0'; e.currentTarget.style.background = 'none' }}
      >
        🚫
      </button>
    </div>
  )
}

function EditNameInline({ phoneNumber, currentName, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(currentName || '')
  const inputRef = useRef(null)

  const open = () => { setVal(currentName || ''); setEditing(true); setTimeout(() => inputRef.current?.focus(), 50) }
  const cancel = () => setEditing(false)
  const save = async () => {
    try {
      const res = await apiFetch(`/api/conversations/${phoneNumber}/contact-name`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_name: val.trim() }),
      })
      if (res.ok) { onSaved(val.trim() || null); setEditing(false) }
    } catch { /* silent */ }
  }

  if (!editing) {
    return (
      <button onClick={open} title="Edit nama kontak" style={{
        background: 'none', border: 'none', cursor: 'pointer', padding: '2px 6px',
        fontSize: 12, color: '#9ca3af', borderRadius: 4,
      }}>✏</button>
    )
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 6 }}>
      <input
        ref={inputRef}
        value={val}
        onChange={e => setVal(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') cancel() }}
        placeholder="Nama kontak..."
        style={{ fontSize: 13, padding: '2px 8px', border: '1px solid #d1d5db', borderRadius: 6, width: 180 }}
      />
      <button onClick={save} style={{ fontSize: 12, padding: '2px 8px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 5, cursor: 'pointer' }}>Simpan</button>
      <button onClick={cancel} style={{ fontSize: 12, padding: '2px 8px', background: '#f3f4f6', color: '#374151', border: '1px solid #d1d5db', borderRadius: 5, cursor: 'pointer' }}>Batal</button>
    </span>
  )
}

export default function Conversations() {
  const [devices, setDevices]     = useState([])
  const [active, setActive]       = useState(null)
  const [messages, setMessages]   = useState([])
  const [collapsed, setCollapsed] = useState({})
  const [contactsError, setContactsError] = useState(null)
  const [msgError, setMsgError]   = useState(null)
  const [blocking, setBlocking]   = useState({})
  const [search, setSearch]       = useState('')

  const reloadTimerRef = useRef(null)

  const loadContacts = useCallback(() => {
    setContactsError(null)
    apiFetch('/api/conversations')
      .then(r => {
        if (!r.ok) throw new Error(`Server error ${r.status}`)
        return r.json()
      })
      .then(d => {
        const devs = d.devices || []
        setDevices(devs)
        setCollapsed(Object.fromEntries(devs.map(dev => [dev.device_id, true])))
      })
      .catch(err => setContactsError(err.message))
  }, [])

  // Debounced version — collapses rapid WS events into one fetch (300ms)
  const loadContactsDebounced = useCallback(() => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
    reloadTimerRef.current = setTimeout(loadContacts, 300)
  }, [loadContacts])

  useEffect(() => {
    loadContacts()
    return () => clearTimeout(reloadTimerRef.current)
  }, [loadContacts])

  const handleWsMessage = useCallback((data) => {
    if (data.type === 'new_message') {
      loadContactsDebounced()
      if (active?.phone_number === data.phone_number) {
        setMessages((prev) => [...prev, data])
      }
    }
    }, [active])

  const { connected } = useSocket(handleWsMessage)

  useEffect(() => {
    if (!active) return
    setMsgError(null)
    apiFetch(`/api/conversations/${active.phone_number}`)
      .then(r => {
        if (!r.ok) throw new Error(`Gagal memuat pesan (${r.status})`)
        return r.json()
      })
      .then(d => setMessages(d.messages || []))
      .catch(err => setMsgError(err.message))
  }, [active])

  const blockContact = async (phone, name) => {
    if (!confirm(`Blokir ${name || '+' + phone}?\nNomor ini tidak akan muncul lagi.`)) return
    setBlocking(p => ({ ...p, [phone]: true }))
    try {
      await apiFetch('/api/blocked-numbers', {
        method: 'POST',
        body: JSON.stringify({ phone_number: phone, reason: 'manual dari percakapan' }),
      })
      loadContacts()
      if (active?.phone_number === phone) setActive(null)
    } catch { alert('Gagal memblokir nomor') }
    finally { setBlocking(p => ({ ...p, [phone]: false })) }
  }

  const dismissEscalation = (phone) => {
    setEscalations((prev) => prev.filter((e) => e.phone_number !== phone))
  }

  return (
    <div style={{ display: 'flex', gap: 16, height: 'calc(100vh - 96px)' }}>
      {/* Sidebar kiri */}
      <div style={{ width: 280, flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
        <div className="card" style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          padding: 0, overflow: 'hidden',
        }}>
          {/* Header */}
          <div style={{
            padding: '12px 14px 8px',
            borderBottom: '1px solid #f3f4f6',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>Percakapan</span>
              <span style={{
                fontSize: 11, fontWeight: 600,
                color: connected ? '#16a34a' : '#9ca3af',
                display: 'flex', alignItems: 'center', gap: 4,
              }}>
                <span style={{
                  width: 6, height: 6, borderRadius: '50%',
                  background: connected ? '#16a34a' : '#d1d5db',
                  display: 'inline-block',
                }} />
                {connected ? 'Live' : 'Offline'}
              </span>
            </div>
            {/* Search */}
            <div style={{ position: 'relative' }}>
              <span style={{
                position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)',
                fontSize: 12, color: '#9ca3af', pointerEvents: 'none',
              }}>🔍</span>
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Cari nama atau nomor..."
                style={{
                  width: '100%', border: '1px solid #e5e7eb', borderRadius: 8,
                  padding: '6px 8px 6px 26px', fontSize: 12, boxSizing: 'border-box',
                  background: '#f9fafb', outline: 'none',
                }}
              />
            </div>
          </div>

          {/* Contact list — scrollable */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '6px 0' }}>
            {contactsError && (
              <div style={{ fontSize: 12, color: '#dc2626', padding: '8px 14px' }}>
                ⚠ {contactsError}
                <button onClick={loadContacts} style={{ marginLeft: 6, fontSize: 11, background: 'none', color: '#2563eb', padding: 0, cursor: 'pointer' }}>
                  Retry
                </button>
              </div>
            )}
            {!contactsError && devices.length === 0 && (
              <p style={{ fontSize: 13, color: '#9ca3af', padding: '16px 14px', textAlign: 'center' }}>
                Belum ada pesan masuk.
              </p>
            )}

            {devices.map((dev) => {
              const q = search.toLowerCase().trim()
              const filteredContacts = q
                ? dev.contacts.filter(c =>
                    c.phone_number?.includes(q) ||
                    (c.contact_name || '').toLowerCase().includes(q)
                  )
                : dev.contacts
              if (filteredContacts.length === 0) return null
              const unhandledCount = filteredContacts.filter(c => c.ai_unhandled).length
              return (
                <div key={dev.device_id} style={{ marginBottom: 4 }}>
                  {/* Device header */}
                  <div
                    onClick={() => setCollapsed(p => ({ ...p, [dev.device_id]: !p[dev.device_id] }))}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6,
                      padding: '5px 14px', cursor: 'pointer',
                      background: '#f8fafc',
                      borderTop: '1px solid #f1f5f9',
                      borderBottom: '1px solid #f1f5f9',
                    }}
                  >
                    <span style={{ fontSize: 11, color: '#6b7280', flex: 1, fontWeight: 600, letterSpacing: '0.03em' }}>
                      📱 {dev.device_id.toUpperCase()}
                    </span>
                    {unhandledCount > 0 && (
                      <span style={{
                        fontSize: 10, fontWeight: 700, color: '#92400e',
                        background: '#fef3c7', border: '1px solid #fcd34d',
                        borderRadius: 10, padding: '1px 6px',
                      }}>{unhandledCount} pending</span>
                    )}
                    <span style={{ fontSize: 10, color: '#9ca3af', marginLeft: 2 }}>
                      {collapsed[dev.device_id] ? '▶' : '▼'}
                    </span>
                  </div>

                  {!collapsed[dev.device_id] && filteredContacts.map((c) => {
                    const isActive = active?.phone_number === c.phone_number && active?.device_id === dev.device_id
                    return (
                      <ContactRow
                        key={c.phone_number}
                        c={c}
                        isActive={isActive}
                        blocking={blocking[c.phone_number]}
                        onSelect={() => setActive({ device_id: dev.device_id, phone_number: c.phone_number, contact_name: c.contact_name })}
                        onBlock={() => blockContact(c.phone_number, c.contact_name)}
                      />
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Chat area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {/* Escalation banners */}
        {escalations.map((e) => (
          <div key={e.phone_number} className="escalation-banner">
            🚨 Eskalasi dari <strong>{e.phone_number}</strong>: {e.reason}
            {' '}({e.priority})
            <button
              onClick={() => dismissEscalation(e.phone_number)}
              style={{ marginLeft: 12, fontSize: 12, background: '#f87171', color: '#fff' }}
            >
              Dismiss
            </button>
          </div>
        ))}

        {active ? (
          <div className="card" style={{
            flex: 1, display: 'flex', flexDirection: 'column',
            padding: 0, overflow: 'hidden', minHeight: 0,
          }}>
            {/* Header — simetris dengan panel kiri */}
            <div style={{ padding: '12px 14px', borderBottom: '1px solid #f3f4f6', flexShrink: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
              <span style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>
                {active.contact_name || `+${active.phone_number}`}
              </span>
              {active.contact_name && (
                <span style={{ fontSize: 12, color: '#6b7280' }}>+{active.phone_number}</span>
              )}
              <EditNameInline
                phoneNumber={active.phone_number}
                currentName={active.contact_name}
                onSaved={(newName) => {
                  setActive(prev => prev ? { ...prev, contact_name: newName } : prev)
                  setDevices(prev => prev.map(dev => ({
                    ...dev,
                    contacts: dev.contacts.map(c =>
                      c.phone_number === active.phone_number ? { ...c, contact_name: newName } : c
                    ),
                  })))
                }}
              />
              <span style={{ fontSize: 12, color: '#6b7280' }}>· {active.device_id}</span>
              {msgError && (
                <span style={{ fontSize: 12, color: '#dc2626', marginLeft: 4 }}>⚠ {msgError}</span>
              )}
            </div>

            {/* Chat area — fill sisa tinggi */}
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <ChatWindow messages={messages} />
            </div>

          </div>
        ) : (
          <div className="card" style={{ color: '#6b7280', fontSize: 14 }}>
            Pilih percakapan di kiri.
          </div>
        )}
      </div>
    </div>
  )
}
