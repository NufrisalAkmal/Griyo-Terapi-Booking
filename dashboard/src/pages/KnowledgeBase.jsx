import { useState, useEffect, useRef } from 'react'
import { apiFetch } from '../utils/api.js'

export default function KnowledgeBase() {
  const [docs, setDocs] = useState([])
  const [docsLoading, setDocsLoading] = useState(true)
  const [status, setStatus] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [deleting, setDeleting] = useState({})
  const [preview, setPreview] = useState(null)
  const [previewLoading, setPreviewLoading] = useState(null)
  const [embedStatus, setEmbedStatus] = useState(null)
  const [reindexing, setReindexing] = useState(false)
  const fileRef = useRef()

  const openPreview = (sourceName) => {
    setPreviewLoading(sourceName)
    apiFetch(`/api/kb/${encodeURIComponent(sourceName)}/preview`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`Server error ${r.status}`)))
      .then(d => setPreview(d))
      .catch(err => setStatus(`✗ Gagal memuat preview: ${err.message}`))
      .finally(() => setPreviewLoading(null))
  }

  const load = () => {
    setDocsLoading(true)
    apiFetch('/api/kb')
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`Server error ${r.status}`)))
      .then(d => setDocs(d.documents || []))
      .catch(err => setStatus(`✗ Gagal memuat dokumen: ${err.message}`))
      .finally(() => setDocsLoading(false))
  }

  const loadEmbedStatus = () =>
    apiFetch('/api/kb/embed-status')
      .then(r => r.ok ? r.json() : null)
      .then(d => d && setEmbedStatus(d))
      .catch(() => {})

  useEffect(() => { load(); loadEmbedStatus() }, [])

  const reindex = async () => {
    if (!confirm('Re-index semua dokumen dengan config embedding saat ini? Proses ini mungkin memakan waktu.')) return
    setReindexing(true)
    setStatus('Re-indexing semua dokumen...')
    try {
      const res  = await apiFetch('/api/kb/reindex', { method: 'POST' })
      const data = await res.json()
      if (res.ok) {
        const errMsg = data.errors?.length ? ` (${data.errors.length} gagal)` : ''
        setStatus(`✓ Re-index selesai — ${data.reindexed} dokumen diproses${errMsg}`)
        loadEmbedStatus()
      } else {
        setStatus(`✗ Re-index gagal: ${data.detail || res.status}`)
      }
    } catch (err) {
      setStatus(`✗ Re-index error: ${err.message}`)
    } finally {
      setReindexing(false)
    }
  }

  const MAX_SIZE = 20 * 1024 * 1024 // 20MB

  const uploadFile = async (file) => {
    if (!file) return
    const allowed = ['pdf', 'docx', 'txt', 'md', 'csv']
    const ext = file.name.split('.').pop().toLowerCase()
    if (!allowed.includes(ext)) {
      setStatus(`✗ Format tidak didukung: .${ext}. Gunakan PDF, DOCX, atau TXT.`)
      return
    }
    if (file.size > MAX_SIZE) {
      setStatus(`✗ File terlalu besar (${(file.size/1024/1024).toFixed(1)}MB). Maksimal 20MB.`)
      return
    }
    setUploading(true)
    setStatus(`Mengupload ${file.name}...`)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('uploaded_by', 'supervisor')
      const res  = await apiFetch('/api/kb/upload-file', { method: 'POST', body: form })
      const data = await res.json()
      if (res.ok) {
        setStatus(`✓ ${data.chunks} chunk terindex — ${data.source}`)
        load()
      } else {
        setStatus(`✗ ${data.detail || 'Upload gagal'}`)
      }
    } catch (err) {
      setStatus(`✗ Upload error: ${err.message}`)
    } finally {
      setUploading(false)
    }
  }

  const onFileChange = (e) => uploadFile(e.target.files[0])
  const onDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    uploadFile(e.dataTransfer.files[0])
  }

  const remove = async (name) => {
    if (!confirm(`Hapus "${name}"?`)) return
    setDeleting(p => ({ ...p, [name]: true }))
    try {
      const res = await apiFetch(`/api/kb/${encodeURIComponent(name)}`, { method: 'DELETE' })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        setStatus(`✗ Gagal hapus: ${d.detail || res.status}`)
        return
      }
      setStatus(`✓ "${name}" dihapus.`)
      load()
    } catch (err) {
      setStatus(`✗ Gagal hapus: ${err.message}`)
    } finally {
      setDeleting(p => ({ ...p, [name]: false }))
    }
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <h2 style={{ marginBottom: 16 }}>Knowledge Base</h2>

      {embedStatus?.mismatch && (
        <div style={{
          marginBottom: 16, padding: '12px 16px', borderRadius: 10,
          background: '#fef3c7', border: '1px solid #fcd34d',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
        }}>
          <div style={{ fontSize: 13, color: '#92400e', flex: 1 }}>
            <strong>⚠ Mismatch Embedding</strong> — dokumen diindex dengan provider <code>{embedStatus.stored.provider}</code>,
            sekarang config menggunakan <code>{embedStatus.current.provider}</code>.
            Hasil pencarian AI mungkin tidak akurat. Re-index semua dokumen untuk memperbaiki.
          </div>
          <button
            onClick={reindex}
            disabled={reindexing}
            style={{
              padding: '7px 16px', borderRadius: 8, border: 'none', cursor: reindexing ? 'not-allowed' : 'pointer',
              background: reindexing ? '#d97706' : '#b45309', color: '#fff', fontWeight: 600, fontSize: 13, flexShrink: 0,
            }}
          >
            {reindexing ? '⏳ Re-indexing...' : '↺ Re-index Sekarang'}
          </button>
        </div>
      )}

      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ marginBottom: 12, fontSize: 15 }}>Upload Dokumen</h3>

        {/* Drop zone */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => fileRef.current.click()}
          style={{
            border: `2px dashed ${dragging ? '#2563eb' : '#d1d5db'}`,
            borderRadius: 10,
            padding: '32px 16px',
            textAlign: 'center',
            cursor: 'pointer',
            background: dragging ? '#eff6ff' : '#f9fafb',
            transition: 'all .15s',
          }}
        >
          <div style={{ fontSize: 32, marginBottom: 8 }}>📄</div>
          <div style={{ fontSize: 14, fontWeight: 500 }}>
            {uploading ? 'Mengupload...' : 'Klik atau drag & drop file di sini'}
          </div>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>
            Format didukung: PDF, DOCX, TXT, MD, CSV
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,.csv"
            style={{ display: 'none' }}
            onChange={onFileChange}
            disabled={uploading}
          />
        </div>

        {status && (
          <p style={{
            fontSize: 13, marginTop: 10,
            color: status.startsWith('✗') ? '#dc2626' : '#16a34a'
          }}>
            {status}
          </p>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginBottom: 12, fontSize: 15 }}>Dokumen Terindex ({docs.length})</h3>
        <div className="kb-list">
          {docsLoading && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', color: '#6b7280', fontSize: 13 }}>
              <div className="qr-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> Memuat dokumen...
            </div>
          )}
          {!docsLoading && docs.length === 0 && (
            <div style={{ textAlign: 'center', padding: '24px 0', color: '#9ca3af' }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>📭</div>
              <div style={{ fontSize: 13 }}>Belum ada dokumen. Upload file di atas untuk mulai.</div>
            </div>
          )}
          {docs.map((d) => (
            <div key={d.source_name} className="kb-item">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 500, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  📄 {d.source_name}
                </div>
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                  {d.uploaded_by || 'system'} · {new Date(d.updated_at).toLocaleDateString('id-ID')}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button
                  onClick={() => openPreview(d.source_name)}
                  disabled={previewLoading === d.source_name}
                  style={{ background: '#eff6ff', color: '#2563eb', fontSize: 12, transition: 'background .15s' }}
                >
                  {previewLoading === d.source_name ? 'Memuat...' : '👁 Preview'}
                </button>
                <button
                  onClick={() => remove(d.source_name)}
                  disabled={deleting[d.source_name]}
                  style={{ background: deleting[d.source_name] ? '#f3f4f6' : '#fee2e2',
                           color: deleting[d.source_name] ? '#9ca3af' : '#dc2626',
                           fontSize: 12, transition: 'background .15s' }}
                >
                  {deleting[d.source_name] ? 'Menghapus...' : 'Hapus'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {preview && (
        <div
          onClick={() => setPreview(null)}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="card"
            style={{ maxWidth: 640, width: '90%', maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ fontSize: 15, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                📄 {preview.source_name}
              </h3>
              <button onClick={() => setPreview(null)} style={{ background: '#f3f4f6', color: '#374151', fontSize: 12 }}>Tutup</button>
            </div>
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>
              {preview.content_length.toLocaleString('id-ID')} karakter
            </div>
            <pre style={{
              fontSize: 12, background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8,
              padding: '10px 12px', overflow: 'auto', whiteSpace: 'pre-wrap', color: '#374151', margin: 0, flex: 1,
            }}>
              {preview.preview || '(dokumen kosong)'}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
}
