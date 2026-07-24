import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

export default function Equipment() {
  const [items, setItems] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState({ name: '', code: '', category: '', description: '', price_per_hour: 0, stock_total: 0, stock_available: 0, image_path: '' })

  const load = () => apiFetch('/api/equipment?include_inactive=true').then(r => r.json()).then(d => setItems(d.equipment || []))

  useEffect(() => { load() }, [])

  const openNew = () => { setEditId(null); setForm({ name: '', code: '', category: '', description: '', price_per_hour: 0, stock_total: 0, stock_available: 0, image_path: '' }); setShowForm(true) }
  const openEdit = (item) => { setEditId(item.id); setForm(item); setShowForm(true) }
  const save = async () => {
    const url = editId ? `/api/equipment/${editId}` : '/api/equipment'
    const method = editId ? 'PUT' : 'POST'
    await apiFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    setShowForm(false); load()
  }
  const del = async (id) => { if (!confirm('Hapus alat ini?')) return; await apiFetch(`/api/equipment/${id}`, { method: 'DELETE' }); load() }

  return (
    <div className="page">
      <div className="page-header"><h2>🏥 Alat Kesehatan</h2><button className="btn btn-primary" onClick={openNew}>+ Tambah Alat</button></div>
      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()} style={{ maxWidth: 500 }}>
            <div className="modal-header"><div style={{ fontWeight: 700 }}>{editId ? 'Edit Alat' : 'Tambah Alat'}</div><button onClick={() => setShowForm(false)} className="modal-close">✕</button></div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 16 }}>
              <input placeholder="Nama alat" value={form.name} onChange={e => setForm({...form, name: e.target.value})} className="input" />
              <input placeholder="Kode alat" value={form.code} onChange={e => setForm({...form, code: e.target.value})} className="input" />
              <input placeholder="Kategori" value={form.category} onChange={e => setForm({...form, category: e.target.value})} className="input" />
              <textarea placeholder="Deskripsi" value={form.description} onChange={e => setForm({...form, description: e.target.value})} className="input" rows={3} />
              <div style={{ display: 'flex', gap: 8 }}>
                  <input placeholder="Harga/jam" type="number" value={form.price_per_hour} onChange={e => setForm({...form, price_per_hour: +e.target.value})} className="input" style={{ flex: 1 }} />
                <input placeholder="Stok total" type="number" value={form.stock_total} onChange={e => setForm({...form, stock_total: +e.target.value})} className="input" style={{ flex: 1 }} />
                <input placeholder="Stok tersedia" type="number" value={form.stock_available} onChange={e => setForm({...form, stock_available: +e.target.value})} className="input" style={{ flex: 1 }} />
              </div>
              <button className="btn btn-primary" onClick={save} style={{ marginTop: 8 }}>Simpan</button>
            </div>
          </div>
        </div>
      )}
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Nama</th><th>Kode</th><th>Kategori</th><th>Harga/jam</th><th>Stok</th><th>Tersedia</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {items.map(item => (
              <tr key={item.id}>
                <td><strong>{item.name}</strong></td>
                <td>{item.code}</td>
                <td>{item.category}</td>
                <td>Rp {Number(item.price_per_hour || item.price_per_day || 0).toLocaleString('id')}</td>
                <td>{item.stock_total}</td>
                <td><span style={{ color: item.stock_available > 0 ? '#16a34a' : '#dc2626', fontWeight: 600 }}>{item.stock_available}</span></td>
                <td><span className={`badge ${item.is_active !== false ? 'badge-green' : 'badge-gray'}`}>{item.is_active !== false ? 'Aktif' : 'Nonaktif'}</span></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn btn-small" onClick={() => openEdit(item)}>✏️</button>
                  <button className="btn btn-small btn-danger" onClick={() => del(item.id)}>🗑️</button>
                </td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', color: '#9ca3af', padding: 24 }}>Belum ada alat kesehatan</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
