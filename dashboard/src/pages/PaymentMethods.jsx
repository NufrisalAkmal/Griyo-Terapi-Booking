import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

export default function PaymentMethods() {
  const [methods, setMethods] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState({ name: '', type: 'TRANSFER_BANK', account_number: '', account_name: '', instructions: '' })

  const load = () => apiFetch('/api/payment-methods?include_inactive=true').then(r => r.json()).then(d => setMethods(d.payment_methods || []))
  useEffect(() => { load() }, [])

  const openNew = () => { setEditId(null); setForm({ name: '', type: 'TRANSFER_BANK', account_number: '', account_name: '', instructions: '' }); setShowForm(true) }
  const openEdit = (m) => { setEditId(m.id); setForm(m); setShowForm(true) }
  const save = async () => {
    const url = editId ? `/api/payment-methods/${editId}` : '/api/payment-methods'
    const method = editId ? 'PUT' : 'POST'
    await apiFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    setShowForm(false); load()
  }
  const del = async (id) => { if (!confirm('Hapus metode bayar?')) return; await apiFetch(`/api/payment-methods/${id}`, { method: 'DELETE' }); load() }

  return (
    <div className="page">
      <div className="page-header"><h2>💳 Metode Pembayaran</h2><button className="btn btn-primary" onClick={openNew}>+ Tambah Metode</button></div>

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()} style={{ maxWidth: 500 }}>
            <div className="modal-header"><div style={{ fontWeight: 700 }}>{editId ? 'Edit Metode' : 'Tambah Metode'}</div><button onClick={() => setShowForm(false)} className="modal-close">✕</button></div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 16 }}>
              <input placeholder="Nama (contoh: BCA Transfer)" value={form.name} onChange={e => setForm({...form, name: e.target.value})} className="input" />
              <select className="input" value={form.type} onChange={e => setForm({...form, type: e.target.value})}>
                <option value="TRANSFER_BANK">Transfer Bank</option><option value="EWALLET">E-Wallet</option><option value="COD">COD</option><option value="QRIS">QRIS</option>
              </select>
              <input placeholder="Nomor Rekening" value={form.account_number} onChange={e => setForm({...form, account_number: e.target.value})} className="input" />
              <input placeholder="Atas Nama" value={form.account_name} onChange={e => setForm({...form, account_name: e.target.value})} className="input" />
              <textarea placeholder="Instruksi pembayaran (opsional)" value={form.instructions} onChange={e => setForm({...form, instructions: e.target.value})} className="input" rows={3} />
              <button className="btn btn-primary" onClick={save} style={{ marginTop: 8 }}>Simpan</button>
            </div>
          </div>
        </div>
      )}

      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Nama</th><th>Tipe</th><th>No. Rekening</th><th>Atas Nama</th><th>Status</th><th></th></tr></thead>
          <tbody>{methods.map(m => (
            <tr key={m.id}>
              <td><strong>{m.name}</strong></td>
              <td><span className="badge badge-blue">{m.type}</span></td>
              <td>{m.account_number || '-'}</td>
              <td>{m.account_name || '-'}</td>
              <td><span className={`badge ${m.is_active !== false ? 'badge-green' : 'badge-gray'}`}>{m.is_active !== false ? 'Aktif' : 'Nonaktif'}</span></td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="btn btn-small" onClick={() => openEdit(m)}>✏️</button>
                <button className="btn btn-small btn-danger" onClick={() => del(m.id)}>🗑️</button>
              </td>
            </tr>
          ))}
          {methods.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', color: '#9ca3af', padding: 24 }}>Belum ada metode pembayaran</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
