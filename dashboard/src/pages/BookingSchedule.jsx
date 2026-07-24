import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

const DAYS = ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU']

export default function BookingSchedule() {
  const [schedules, setSchedules] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState({ day_of_week: 'SENIN', specific_date: '', open_time: '08:00', close_time: '21:00', is_open: true, note: '' })

  const load = () => apiFetch('/api/schedule').then(r => r.json()).then(d => setSchedules(d.schedules || []))

  useEffect(() => { load() }, [])

  const openNew = () => { setEditId(null); setForm({ day_of_week: 'SENIN', specific_date: '', open_time: '08:00', close_time: '21:00', is_open: true, note: '' }); setShowForm(true) }
  const openEdit = (s) => { setEditId(s.id); setForm({ ...s, specific_date: s.specific_date ? s.specific_date.slice(0, 10) : '' }); setShowForm(true) }

  const save = async () => {
    const body = { ...form }
    if (!body.specific_date) body.specific_date = null
    const url = editId ? `/api/schedule/${editId}` : '/api/schedule'
    await apiFetch(url, { method: editId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    setShowForm(false); load()
  }

  const del = async (id) => { if (!confirm('Hapus jadwal ini?')) return; await apiFetch(`/api/schedule/${id}`, { method: 'DELETE' }); load() }

  return (
    <div className="page">
      <div className="page-header"><h2>📅 Jadwal Operasional</h2><button className="btn btn-primary" onClick={openNew}>+ Tambah Jadwal</button></div>

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()} style={{ maxWidth: 450 }}>
            <div className="modal-header"><div style={{ fontWeight: 700 }}>{editId ? 'Edit Jadwal' : 'Tambah Jadwal'}</div><button onClick={() => setShowForm(false)} className="modal-close">✕</button></div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 16 }}>
              <select className="input" value={form.day_of_week || ''} onChange={e => setForm({...form, day_of_week: e.target.value})}>
                <option value="">-- Hari --</option>
                {DAYS.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
              <input placeholder="Atau tanggal spesifik (YYYY-MM-DD)" value={form.specific_date} onChange={e => setForm({...form, specific_date: e.target.value})} className="input" />
              <div style={{ display: 'flex', gap: 8 }}><input placeholder="Buka" value={form.open_time} onChange={e => setForm({...form, open_time: e.target.value})} className="input" style={{ flex: 1 }} /><input placeholder="Tutup" value={form.close_time} onChange={e => setForm({...form, close_time: e.target.value})} className="input" style={{ flex: 1 }} /></div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={form.is_open} onChange={e => setForm({...form, is_open: e.target.checked})} /> Buka</label>
              <input placeholder="Catatan (opsional)" value={form.note} onChange={e => setForm({...form, note: e.target.value})} className="input" />
              <button className="btn btn-primary" onClick={save} style={{ marginTop: 8 }}>Simpan</button>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <table className="table">
          <thead><tr><th>Hari</th><th>Tanggal Spesifik</th><th>Jam Buka</th><th>Jam Tutup</th><th>Status</th><th>Catatan</th><th></th></tr></thead>
          <tbody>
            {schedules.map(s => (
              <tr key={s.id}>
                <td><strong>{s.day_of_week || '-'}</strong></td>
                <td>{s.specific_date ? new Date(s.specific_date).toLocaleDateString('id') : '-'}</td>
                <td>{s.open_time}</td><td>{s.close_time}</td>
                <td><span className={`badge ${s.is_open ? 'badge-green' : 'badge-gray'}`}>{s.is_open ? 'Buka' : 'Tutup'}</span></td>
                <td style={{ fontSize: 12, color: '#6b7280' }}>{s.note || '-'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn btn-small" onClick={() => openEdit(s)}>✏️</button>
                  <button className="btn btn-small btn-danger" onClick={() => del(s.id)}>🗑️</button>
                </td>
              </tr>
            ))}
            {schedules.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', color: '#9ca3af', padding: 24 }}>Belum ada jadwal</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
