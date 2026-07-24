import { useState } from 'react'
import EmailEditor from 'react-email-editor'
import { useRef } from 'react'
import * as XLSX from 'xlsx'
import { apiFetch } from '../utils/api.js'

export default function TestEmailBroadcast() {
  const editorRef = useRef(null)
  const [subject, setSubject] = useState('')
  const [recipients, setRecipients] = useState([])
  const [manualEmail, setManualEmail] = useState('')
  const [manualName, setManualName] = useState('')
  const [attachment, setAttachment] = useState(null)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState(null)  // {sent, failed, results}
  const [error, setError] = useState(null)

  const handleAttachment = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const dataUrl = ev.target.result
      const base64 = dataUrl.split(',')[1]
      setAttachment({ base64, filename: file.name, mimetype: file.type || 'application/octet-stream' })
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const handleExcel = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const wb = XLSX.read(ev.target.result, { type: 'binary' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1 })
      const parsed = []
      for (let i = 1; i < rows.length; i++) {
        const [emailVal, nameVal] = rows[i]
        const email = String(emailVal || '').trim()
        if (email && email.includes('@')) parsed.push({ email, name: String(nameVal || '').trim() })
      }
      setRecipients(prev => {
        const existing = new Set(prev.map(r => r.email))
        return [...prev, ...parsed.filter(r => !existing.has(r.email))]
      })
    }
    reader.readAsBinaryString(file)
    e.target.value = ''
  }

  const addManual = () => {
    const email = manualEmail.trim()
    if (!email || !email.includes('@')) return
    if (recipients.find(r => r.email === email)) return
    setRecipients(prev => [...prev, { email, name: manualName.trim() }])
    setManualEmail('')
    setManualName('')
  }

  const handleTest = () => {
    if (!subject.trim()) { setError('Subject wajib diisi'); return }
    if (recipients.length === 0) { setError('Tambahkan minimal 1 penerima'); return }
    setTesting(true); setError(null); setResult(null)
    editorRef.current?.editor?.exportHtml(async ({ html }) => {
      try {
        const res = await apiFetch('/api/email-broadcast/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipients, subject, html_body: html,
            ...(attachment && {
              attachment_base64: attachment.base64,
              attachment_filename: attachment.filename,
              attachment_mimetype: attachment.mimetype,
            }),
          }),
        })
        const data = await res.json()
        if (res.ok) setResult(data)
        else setError(data.detail || 'Gagal kirim uji coba')
      } catch (e) { setError(String(e)) }
      setTesting(false)
    })
  }

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: '24px 16px' }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 22, fontWeight: 700 }}>Uji Coba Email Broadcast</h2>
      <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 24 }}>
        Kirim email uji coba tanpa disimpan ke riwayat broadcast.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Subject */}
        <div className="card">
          <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 14 }}>Subject Email</label>
          <input
            value={subject} onChange={e => setSubject(e.target.value)}
            placeholder="Masukkan subject email..."
            style={{ width: '100%', padding: '10px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14, boxSizing: 'border-box' }}
          />
        </div>

        {/* Editor */}
        <div className="card">
          <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 14 }}>
            Isi Email <span style={{ fontWeight: 400, color: '#6b7280', fontSize: 13 }}>— gunakan <code>{'{sapaan}'}</code> untuk sapaan otomatis atau <code>{'{nama}'}</code> untuk nama saja</span>
          </label>
          <div style={{ border: '1px solid #d1d5db', borderRadius: 8, overflow: 'hidden' }}>
            <EmailEditor ref={editorRef} minHeight={480} />
          </div>
        </div>

        {/* Penerima */}
        <div className="card">
          <label style={{ display: 'block', fontWeight: 600, marginBottom: 8, fontSize: 14 }}>
            Penerima Uji Coba <span style={{ fontWeight: 400, color: '#6b7280' }}>({recipients.length})</span>
          </label>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <label style={{
              padding: '8px 14px', background: '#f3f4f6', border: '1px solid #d1d5db',
              borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 500,
            }}>
              Import Excel (.xlsx)
              <input type="file" accept=".xlsx,.xls,.csv" onChange={handleExcel} style={{ display: 'none' }} />
            </label>
            <span style={{ fontSize: 12, color: '#9ca3af', alignSelf: 'center' }}>Kolom A: email, Kolom B: nama</span>
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <input
              value={manualEmail} onChange={e => setManualEmail(e.target.value)}
              placeholder="email@contoh.com"
              style={{ flex: 2, padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 13 }}
              onKeyDown={e => e.key === 'Enter' && addManual()}
            />
            <input
              value={manualName} onChange={e => setManualName(e.target.value)}
              placeholder="Nama (opsional)"
              style={{ flex: 1, padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 13 }}
              onKeyDown={e => e.key === 'Enter' && addManual()}
            />
            <button onClick={addManual} style={{
              padding: '8px 16px', background: '#2563eb', color: '#fff',
              border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600,
            }}>Tambah</button>
          </div>
          {recipients.length > 0 && (
            <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, maxHeight: 200, overflowY: 'auto' }}>
              {recipients.map((r, i) => (
                <div key={r.email} style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '6px 12px', borderBottom: i < recipients.length - 1 ? '1px solid #f3f4f6' : 'none', fontSize: 13,
                }}>
                  <span>{r.email}{r.name && <span style={{ color: '#6b7280', marginLeft: 8 }}>({r.name})</span>}</span>
                  <button onClick={() => setRecipients(prev => prev.filter(x => x.email !== r.email))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: 16 }}>×</button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Attachment opsional */}
        <div className="card">
          <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 14 }}>
            Lampiran <span style={{ fontWeight: 400, color: '#6b7280' }}>(opsional)</span>
          </label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label style={{
              padding: '8px 14px', background: '#f3f4f6', border: '1px solid #d1d5db',
              borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 500,
            }}>
              Pilih File
              <input type="file" onChange={handleAttachment} style={{ display: 'none' }} />
            </label>
            {attachment
              ? <span style={{ fontSize: 13, color: '#374151' }}>
                  📎 {attachment.filename}
                  <button onClick={() => setAttachment(null)} style={{
                    marginLeft: 8, background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 13,
                  }}>×</button>
                </span>
              : <span style={{ fontSize: 12, color: '#9ca3af' }}>Belum ada lampiran</span>
            }
          </div>
        </div>

        {/* Error / Result */}
        {error && (
          <div style={{ padding: '10px 16px', borderRadius: 8, background: '#fee2e2', color: '#991b1b', fontSize: 14 }}>
            {error}
          </div>
        )}
        {result && (
          <div style={{ padding: 16, borderRadius: 8, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, color: '#166534' }}>
              Hasil: {result.sent} terkirim, {result.failed} gagal dari {recipients.length} penerima
            </div>
            {result.results?.map((r, i) => (
              <div key={i} style={{ fontSize: 12, color: r.status === 'sent' ? '#166534' : '#dc2626', marginBottom: 2 }}>
                {r.status === 'sent' ? '✓' : '✗'} {r.email}{r.error && ` — ${r.error}`}
              </div>
            ))}
          </div>
        )}

        {/* Kirim */}
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={handleTest} disabled={testing} style={{
            padding: '12px 28px', background: testing ? '#93c5fd' : '#059669',
            color: '#fff', border: 'none', borderRadius: 10,
            cursor: testing ? 'not-allowed' : 'pointer', fontSize: 15, fontWeight: 700,
          }}>
            {testing ? 'Mengirim...' : `Kirim Uji Coba (${recipients.length} penerima)`}
          </button>
          {recipients.length > 0 && (
            <button onClick={() => setRecipients([])} style={{
              padding: '12px 20px', background: '#f3f4f6', color: '#374151',
              border: '1px solid #d1d5db', borderRadius: 10, cursor: 'pointer', fontSize: 14,
            }}>Reset Penerima</button>
          )}
        </div>
      </div>
    </div>
  )
}
