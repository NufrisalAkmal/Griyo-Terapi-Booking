import { useState, useEffect, useRef, useCallback } from 'react'
import EmailEditor from 'react-email-editor'
import * as XLSX from 'xlsx'
import { apiFetch } from '../utils/api.js'
import { useSocket } from '../hooks/useSocket.js'

const STATUS_LABEL = {
  pending:   { label: 'Menunggu',    color: '#d97706' },
  running:   { label: 'Berjalan',    color: '#2563eb' },
  scheduled: { label: 'Terjadwal',   color: '#7c3aed' },
  completed: { label: 'Selesai',     color: '#16a34a' },
  failed:    { label: 'Gagal',       color: '#dc2626' },
  cancelled: { label: 'Dibatalkan',  color: '#6b7280' },
}

const fmt = (ts) => ts ? new Date(ts).toLocaleString('id-ID') : '-'

export default function EmailBroadcast() {
  const editorRef = useRef(null)
  const [tab, setTab] = useState('create')  // create | history
  const [subject, setSubject] = useState('')
  const [recipients, setRecipients] = useState([])   // [{email, name}]
  const [manualEmail, setManualEmail] = useState('')
  const [manualName, setManualName] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [attachment, setAttachment] = useState(null)  // {base64, filename, mimetype}
  const [sending, setSending] = useState(false)
  const [msg, setMsg] = useState(null)  // {type: 'ok'|'err', text}
  const [jobs, setJobs] = useState([])
  const [jobsLoading, setJobsLoading] = useState(false)
  const [expandedJob, setExpandedJob] = useState(null)
  const [jobDetail, setJobDetail] = useState({})
  const [progress, setProgress] = useState({})  // job_id → {sent,failed,skipped,total,status}

  // ── WebSocket progress ───────────────────────────────────────────────────
  useSocket('broadcast_progress', (data) => {
    setProgress(p => ({ ...p, [data.job_id]: data }))
    if (['completed','failed','cancelled'].includes(data.status)) {
      loadJobs()
    }
  })

  // ── load riwayat ─────────────────────────────────────────────────────────
  const loadJobs = useCallback(async () => {
    setJobsLoading(true)
    try {
      const res = await apiFetch('/api/email-broadcast')
      const data = await res.json()
      setJobs(Array.isArray(data) ? data : [])
    } catch (_) {}
    setJobsLoading(false)
  }, [])

  useEffect(() => { if (tab === 'history') loadJobs() }, [tab, loadJobs])

  // ── import Excel ─────────────────────────────────────────────────────────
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
        if (email && email.includes('@')) {
          parsed.push({ email, name: String(nameVal || '').trim() })
        }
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

  const removeRecipient = (email) => setRecipients(prev => prev.filter(r => r.email !== email))


  // ── attachment picker ─────────────────────────────────────────────────────
  const handleAttachment = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const base64 = ev.target.result.split(',')[1]
      setAttachment({ base64, filename: file.name, mimetype: file.type || 'application/octet-stream' })
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  // ── kirim broadcast ───────────────────────────────────────────────────────
  const handleSend = async () => {
    if (!subject.trim()) { setMsg({ type: 'err', text: 'Subject wajib diisi' }); return }
    if (recipients.length === 0) { setMsg({ type: 'err', text: 'Minimal 1 penerima' }); return }
    setSending(true); setMsg(null)
    editorRef.current?.editor?.exportHtml(async ({ html }) => {
      try {
        const body = { subject, html_body: html, recipients }
        if (scheduledAt) body.scheduled_at = new Date(scheduledAt).toISOString()
        if (attachment) {
          body.attachment_base64   = attachment.base64
          body.attachment_filename = attachment.filename
          body.attachment_mimetype = attachment.mimetype
        }
        const res = await apiFetch('/api/email-broadcast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = await res.json()
        if (res.ok) {
          setMsg({ type: 'ok', text: scheduledAt ? `Broadcast dijadwalkan (${recipients.length} penerima)` : `Broadcast dimulai (${recipients.length} penerima)` })
          setTab('history')
          loadJobs()
        } else {
          setMsg({ type: 'err', text: data.detail || 'Gagal membuat broadcast' })
        }
      } catch (e) { setMsg({ type: 'err', text: String(e) }) }
      setSending(false)
    })
  }

  // ── detail job ─────────────────────────────────────────────────────────────
  const loadDetail = async (jobId) => {
    if (expandedJob === jobId) { setExpandedJob(null); return }
    setExpandedJob(jobId)
    try {
      const res = await apiFetch(`/api/email-broadcast/${jobId}`)
      const data = await res.json()
      setJobDetail(prev => ({ ...prev, [jobId]: data }))
    } catch (_) {}
  }

  const cancelJob = async (jobId) => {
    await apiFetch(`/api/email-broadcast/${jobId}/cancel`, { method: 'POST' })
    loadJobs()
  }

  const deleteJob = async (jobId) => {
    if (!confirm('Hapus riwayat broadcast ini?')) return
    await apiFetch(`/api/email-broadcast/${jobId}`, { method: 'DELETE' })
    setJobs(prev => prev.filter(j => String(j.id) !== jobId))
  }

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 16px' }}>
      <h2 style={{ margin: '0 0 20px', fontSize: 22, fontWeight: 700 }}>Email Broadcast</h2>

      {/* Tab */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
        {['create', 'history'].map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: '8px 20px', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 600,
            background: tab === t ? '#2563eb' : '#f3f4f6', color: tab === t ? '#fff' : '#374151',
          }}>
            {t === 'create' ? 'Buat Broadcast' : 'Riwayat'}
          </button>
        ))}
      </div>

      {msg && (
        <div style={{
          padding: '10px 16px', borderRadius: 8, marginBottom: 16,
          background: msg.type === 'ok' ? '#dcfce7' : '#fee2e2',
          color: msg.type === 'ok' ? '#166534' : '#991b1b', fontSize: 14,
        }}>
          {msg.text}
        </div>
      )}

      {/* ── TAB: BUAT ── */}
      {tab === 'create' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Subject */}
          <div>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 14 }}>Subject Email</label>
            <input
              value={subject} onChange={e => setSubject(e.target.value)}
              placeholder="Masukkan subject email..."
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14, boxSizing: 'border-box' }}
            />
          </div>

          {/* Editor */}
          <div>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 14 }}>
              Isi Email <span style={{ fontWeight: 400, color: '#6b7280', fontSize: 13 }}>— gunakan <code>{'{sapaan}'}</code> untuk sapaan otomatis atau <code>{'{nama}'}</code> untuk nama saja (dikosongkan jika penerima tidak punya nama)</span>
            </label>
            <div style={{ border: '1px solid #d1d5db', borderRadius: 8, overflow: 'hidden' }}>
              <EmailEditor ref={editorRef} minHeight={520} locale="id-ID" />
            </div>
          </div>

          {/* Penerima */}
          <div>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 8, fontSize: 14 }}>
              Daftar Penerima <span style={{ fontWeight: 400, color: '#6b7280' }}>({recipients.length})</span>
            </label>
            <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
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
              <div style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 8 }}>
                {recipients.map((r, i) => (
                  <div key={r.email} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '6px 12px', borderBottom: i < recipients.length - 1 ? '1px solid #f3f4f6' : 'none',
                    fontSize: 13,
                  }}>
                    <span>{r.email}{r.name && <span style={{ color: '#6b7280', marginLeft: 8 }}>({r.name})</span>}</span>
                    <button onClick={() => removeRecipient(r.email)} style={{
                      background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: 16, lineHeight: 1,
                    }}>×</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Jadwal opsional */}
          <div>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 14 }}>
              Jadwal Kirim <span style={{ fontWeight: 400, color: '#6b7280' }}>(opsional — kosongkan untuk kirim sekarang)</span>
            </label>
            <input
              type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)}
              style={{ padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 13 }}
            />
          </div>

          {/* Attachment opsional */}
          <div>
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

          {/* Kirim */}
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={handleSend} disabled={sending} style={{
              padding: '12px 28px', background: sending ? '#93c5fd' : '#2563eb',
              color: '#fff', border: 'none', borderRadius: 10, cursor: sending ? 'not-allowed' : 'pointer',
              fontSize: 15, fontWeight: 700,
            }}>
              {sending ? 'Memproses...' : scheduledAt ? `Jadwalkan (${recipients.length} penerima)` : `Kirim Sekarang (${recipients.length} penerima)`}
            </button>
            {recipients.length > 0 && (
              <button onClick={() => setRecipients([])} style={{
                padding: '12px 20px', background: '#f3f4f6', color: '#374151',
                border: '1px solid #d1d5db', borderRadius: 10, cursor: 'pointer', fontSize: 14,
              }}>Reset Penerima</button>
            )}
          </div>
        </div>
      )}

      {/* ── TAB: RIWAYAT ── */}
      {tab === 'history' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
            <button onClick={loadJobs} style={{
              padding: '7px 16px', background: '#f3f4f6', border: '1px solid #d1d5db',
              borderRadius: 8, cursor: 'pointer', fontSize: 13,
            }}>↻ Refresh</button>
          </div>
          {jobsLoading ? (
            <div style={{ textAlign: 'center', color: '#9ca3af', padding: 40 }}>Memuat...</div>
          ) : jobs.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#9ca3af', padding: 40 }}>Belum ada riwayat broadcast email</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {jobs.map(job => {
                const pg = progress[String(job.id)]
                const cur = pg || job
                const st = STATUS_LABEL[cur.status] || STATUS_LABEL.pending
                const pct = cur.total > 0 ? Math.round(((cur.sent || 0) + (cur.failed || 0)) / cur.total * 100) : 0
                const isRunning = cur.status === 'running'
                return (
                  <div key={job.id} style={{ border: '1px solid #e5e7eb', borderRadius: 10, overflow: 'hidden' }}>
                    <div style={{ padding: '14px 16px', background: '#fff' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {job.subject}
                          </div>
                          <div style={{ fontSize: 12, color: '#6b7280' }}>
                            {cur.total} penerima · Oleh {job.created_by} · {fmt(job.created_at)}
                            {job.scheduled_at && ` · Dijadwalkan: ${fmt(job.scheduled_at)}`}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: st.color, background: st.color + '20', padding: '3px 10px', borderRadius: 20 }}>
                            {st.label}
                          </span>
                          {(cur.status === 'running' || cur.status === 'pending' || cur.status === 'scheduled') && (
                            <button onClick={() => cancelJob(String(job.id))} style={{
                              padding: '4px 10px', background: '#fee2e2', color: '#dc2626',
                              border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600,
                            }}>Batalkan</button>
                          )}
                          {!['running','pending','scheduled'].includes(cur.status) && (
                            <button onClick={() => deleteJob(String(job.id))} style={{
                              padding: '4px 10px', background: '#f3f4f6', color: '#6b7280',
                              border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12,
                            }}>Hapus</button>
                          )}
                          <button onClick={() => loadDetail(String(job.id))} style={{
                            padding: '4px 10px', background: '#eff6ff', color: '#2563eb',
                            border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12,
                          }}>
                            {expandedJob === String(job.id) ? 'Tutup' : 'Detail'}
                          </button>
                        </div>
                      </div>

                      {/* Progress bar */}
                      {(isRunning || cur.total > 0) && (
                        <div style={{ marginTop: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#6b7280', marginBottom: 4 }}>
                            <span>Terkirim: {cur.sent || 0} · Gagal: {cur.failed || 0} · Dilewati: {cur.skipped || 0}</span>
                            <span>{pct}%</span>
                          </div>
                          <div style={{ background: '#e5e7eb', borderRadius: 4, height: 6 }}>
                            <div style={{ background: '#2563eb', borderRadius: 4, height: 6, width: `${pct}%`, transition: 'width 0.3s' }} />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Detail penerima */}
                    {expandedJob === String(job.id) && jobDetail[String(job.id)] && (
                      <div style={{ borderTop: '1px solid #e5e7eb', background: '#f9fafb', padding: 12, maxHeight: 300, overflowY: 'auto' }}>
                        {jobDetail[String(job.id)].recipients?.map((r, i) => {
                          const rSt = STATUS_LABEL[r.status] || STATUS_LABEL.pending
                          return (
                            <div key={i} style={{
                              display: 'flex', justifyContent: 'space-between', fontSize: 12,
                              padding: '5px 8px', borderRadius: 6, marginBottom: 2,
                              background: r.status === 'sent' ? '#f0fdf4' : r.status === 'failed' ? '#fef2f2' : '#fff',
                            }}>
                              <span>{r.email}{r.name && <span style={{ color: '#9ca3af', marginLeft: 6 }}>({r.name})</span>}</span>
                              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                {r.error && <span style={{ color: '#dc2626', fontSize: 11 }}>{r.error}</span>}
                                <span style={{ color: rSt.color, fontWeight: 600 }}>{rSt.label}</span>
                                {r.sent_at && <span style={{ color: '#9ca3af' }}>{fmt(r.sent_at)}</span>}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
