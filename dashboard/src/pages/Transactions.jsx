import { useState, useEffect } from 'react'
import { apiFetch } from '../utils/api.js'

const STATUS_FLOW = {
  'PENDING': { label: 'Pending', color: '#f59e0b', next: ['MENUNGGU_PEMBAYARAN', 'DIBATALKAN'] },
  'MENUNGGU_PEMBAYARAN': { label: 'Menunggu Bayar', color: '#f59e0b', next: ['DIBAYAR', 'DIBATALKAN'] },
  'DIBAYAR': { label: 'Dibayar', color: '#2563eb', next: ['DIPROSES', 'DIBATALKAN'] },
  'DIPROSES': { label: 'Diproses', color: '#7c3aed', next: ['DISEWA', 'DIBATALKAN'] },
  'DISEWA': { label: 'Disewa', color: '#0891b2', next: ['SELESAI'] },
  'SELESAI': { label: 'Selesai', color: '#16a34a', next: [] },
  'DIBATALKAN': { label: 'Dibatalkan', color: '#dc2626', next: [] },
}

export default function Transactions() {
  const [txs, setTxs] = useState([])
  const [statusFilter, setStatusFilter] = useState('')
  const [selected, setSelected] = useState(null)

  const load = () => {
    const url = statusFilter ? `/api/transactions?status=${statusFilter}` : '/api/transactions'
    apiFetch(url).then(r => r.json()).then(d => setTxs(d.transactions || []))
  }

  useEffect(() => { load() }, [statusFilter])

  const updateStatus = async (id, status) => {
    await apiFetch(`/api/transactions/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    setSelected(null)
    load()
  }

  return (
    <div className="page">
      <div className="page-header">
        <h2>📦 Transaksi</h2>
        <select className="input" style={{ width: 200 }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="">Semua Status</option>
          {Object.entries(STATUS_FLOW).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>

      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Kode</th><th>Customer</th><th>Status</th><th>Total</th><th>Waktu Sewa</th><th>Bukti</th><th>Dibuat</th><th></th></tr></thead>
          <tbody>
            {txs.map(tx => {
              const st = STATUS_FLOW[tx.status] || { label: tx.status, color: '#6b7280' }
              return (
                <tr key={tx.id}>
                  <td><strong>{tx.transaction_code}</strong></td>
                  <td>{tx.customer_name || tx.phone_number}</td>
                  <td><span className="badge" style={{ background: st.color + '20', color: st.color, border: `1px solid ${st.color}40` }}>{st.label}</span></td>
                  <td>Rp {Number(tx.total_amount).toLocaleString('id')}</td>
                  <td style={{ fontSize: 12 }}>
                    {tx.rental_start_date ? new Date(tx.rental_start_date).toLocaleString('id') : '-'}
                    {tx.rental_end_date ? ` → ${new Date(tx.rental_end_date).toLocaleString('id')}` : ''}
                  </td>
                  <td>{tx.payment_proof_path ? <span style={{ fontSize: 18 }}>📷</span> : '-'}</td>
                  <td style={{ fontSize: 12 }}>{tx.created_at ? new Date(tx.created_at).toLocaleString('id') : '-'}</td>
                  <td>
                    <button className="btn btn-small" onClick={() => setSelected(selected?.id === tx.id ? null : tx)}>👁️</button>
                  </td>
                </tr>
              )
            })}
            {txs.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', color: '#9ca3af', padding: 24 }}>Belum ada transaksi</td></tr>}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="modal-overlay" onClick={() => setSelected(null)}>
          <div className="modal-box" onClick={e => e.stopPropagation()} style={{ maxWidth: 600 }}>
            <div className="modal-header">
              <div><strong>{selected.transaction_code}</strong></div>
              <button onClick={() => setSelected(null)} className="modal-close">✕</button>
            </div>
            <div className="modal-body" style={{ padding: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
                <div><small style={{ color: '#6b7280' }}>Customer</small><div>{selected.customer_name || selected.phone_number}</div></div>
                <div><small style={{ color: '#6b7280' }}>Total</small><div style={{ fontWeight: 700 }}>Rp {Number(selected.total_amount).toLocaleString('id')}</div></div>
                <div><small style={{ color: '#6b7280' }}>Waktu Sewa</small><div>{selected.rental_start_date ? new Date(selected.rental_start_date).toLocaleString('id') : '-'} → {selected.rental_end_date ? new Date(selected.rental_end_date).toLocaleString('id') : '-'}</div></div>
                <div><small style={{ color: '#6b7280' }}>Alamat</small><div>{selected.delivery_address || '-'}</div></div>
              </div>

              {selected.payment_proof_path && (
                <div style={{ marginBottom: 16 }}>
                  <small style={{ color: '#6b7280' }}>Bukti Pembayaran</small>
                  <div style={{ marginTop: 4 }}>
                    <a href={selected.payment_proof_path} target="_blank" rel="noreferrer">
                      <img src={selected.payment_proof_path} alt="Bukti bayar" style={{ maxWidth: 300, maxHeight: 200, borderRadius: 8, border: '1px solid #e5e7eb' }} />
                    </a>
                  </div>
                </div>
              )}

              {selected.items && selected.items.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <small style={{ color: '#6b7280' }}>Item</small>
                  <table className="table" style={{ marginTop: 4 }}><thead><tr><th>Alat</th><th>Qty</th><th>Harga/hari</th><th>Subtotal</th></tr></thead><tbody>
                    {selected.items.map(item => <tr key={item.id}><td>{item.equipment_name}</td><td>{item.qty}</td><td>Rp {Number(item.price_per_day).toLocaleString('id')}</td><td>Rp {Number(item.subtotal).toLocaleString('id')}</td></tr>)}
                  </tbody></table>
                </div>
              )}

              <div>
                <small style={{ color: '#6b7280' }}>Status saat ini: <strong>{STATUS_FLOW[selected.status]?.label || selected.status}</strong></small>
                {STATUS_FLOW[selected.status]?.next.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    {STATUS_FLOW[selected.status].next.map(ns => (
                      <button key={ns} className="btn btn-small" style={{ background: STATUS_FLOW[ns].color + '20', color: STATUS_FLOW[ns].color, border: `1px solid ${STATUS_FLOW[ns].color}40` }}
                        onClick={() => updateStatus(selected.id, ns)}>
                        → {STATUS_FLOW[ns].label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
