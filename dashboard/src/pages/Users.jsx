import { useState, useEffect } from 'react'
import { apiFetch, getUser } from '../utils/api.js'

export default function Users() {
  const me = getUser()
  const [users, setUsers]         = useState([])
  const [features, setFeatures]   = useState([])
  const [loading, setLoading]     = useState(true)
  const [form, setForm]           = useState({ username: '', password: '' })
  const [showPass, setShowPass]   = useState(false)
  const [addError, setAddError]   = useState(null)
  const [adding, setAdding]       = useState(false)
  const [changePass, setChangePass] = useState({ old: '', new: '', show: false, error: null, ok: false })
  const [resetState, setResetState] = useState({}) // { [username]: { open, pass, show, loading, error, ok } }
  const [permState, setPermState] = useState({}) // { [username]: { open, saving, error, ok, overrides } }

  const load = () =>
    apiFetch('/api/auth/users')
      .then(r => r.json())
      .then(d => { setUsers(d.users || []); setLoading(false) })
      .catch(() => setLoading(false))

  const loadFeatures = () =>
    apiFetch('/api/auth/features')
      .then(r => r.json())
      .then(d => setFeatures(d.features || []))
      .catch(() => {})

  useEffect(() => { load(); loadFeatures() }, [])

  const addUser = async (e) => {
    e.preventDefault()
    setAddError(null)
    setAdding(true)
    try {
      const res  = await apiFetch('/api/auth/users', { method: 'POST', body: JSON.stringify(form) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal menambah user')
      const newUsername = form.username
      setForm({ username: '', password: '' })
      setPermState(p => ({
        ...p,
        [newUsername]: { open: true, saving: false, error: null, ok: false, overrides: {} },
      }))
      load()
    } catch (e) {
      setAddError(e.message)
    } finally {
      setAdding(false)
    }
  }

  const deleteUser = async (username) => {
    if (!confirm(`Hapus supervisor "${username}"?`)) return
    const res  = await apiFetch(`/api/auth/users/${username}`, { method: 'DELETE' })
    const data = await res.json()
    if (res.ok) load()
    else alert(data.detail || 'Gagal hapus user')
  }

  const toggleReset = (username) =>
    setResetState(p => ({
      ...p,
      [username]: p[username]?.open
        ? { open: false }
        : { open: true, pass: '', show: false, loading: false, error: null, ok: false },
    }))

  const doReset = async (username) => {
    const s = resetState[username]
    if (!s?.pass || s.pass.length < 6) {
      setResetState(p => ({ ...p, [username]: { ...p[username], error: 'Password minimal 6 karakter' } }))
      return
    }
    setResetState(p => ({ ...p, [username]: { ...p[username], loading: true, error: null } }))
    try {
      const res  = await apiFetch(`/api/auth/users/${username}/reset-password`, {
        method: 'POST', body: JSON.stringify({ new_password: s.pass }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal reset password')
      setResetState(p => ({ ...p, [username]: { ...p[username], loading: false, ok: true, pass: '' } }))
      setTimeout(() => setResetState(p => ({ ...p, [username]: { open: false } })), 1500)
    } catch (e) {
      setResetState(p => ({ ...p, [username]: { ...p[username], loading: false, error: e.message } }))
    }
  }

  const togglePerm = (username, user) => {
    setPermState(p => ({
      ...p,
      [username]: p[username]?.open
        ? { open: false }
        : { open: true, saving: false, error: null, ok: false,
            overrides: { ...(user.perm_overrides || {}) } },
    }))
  }

  const setPermOverride = (username, key, value) =>
    setPermState(p => ({
      ...p,
      [username]: { ...p[username], overrides: { ...p[username].overrides, [key]: value } },
    }))

  const savePerm = async (username) => {
    const s = permState[username]
    setPermState(p => ({ ...p, [username]: { ...p[username], saving: true, error: null, ok: false } }))
    try {
      const res  = await apiFetch(`/api/auth/users/${username}/permissions`, {
        method: 'PATCH', body: JSON.stringify({ overrides: s.overrides }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gagal simpan permissions')
      setPermState(p => ({ ...p, [username]: { ...p[username], saving: false, ok: true } }))
      load()
      setTimeout(() => setPermState(p => ({ ...p, [username]: { open: false } })), 1200)
    } catch (e) {
      setPermState(p => ({ ...p, [username]: { ...p[username], saving: false, error: e.message } }))
    }
  }

  const savePassword = async () => {
    setChangePass(p => ({ ...p, error: null, ok: false }))
    const res  = await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ old_password: changePass.old, new_password: changePass.new }),
    })
    const data = await res.json()
    if (res.ok) setChangePass(p => ({ ...p, old: '', new: '', ok: true }))
    else setChangePass(p => ({ ...p, error: data.detail || 'Gagal ubah password' }))
  }

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#6b7280', padding: '40px 0' }}>
      <div className="qr-spinner" style={{ width: 20, height: 20, borderWidth: 2 }} />
      <span>Memuat data pengguna...</span>
    </div>
  )

  return (
    <div style={{ maxWidth: 680 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ margin: 0 }}>Manajemen Admin</h2>
        <button
          onClick={async () => {
            if (!confirm('Reset SEMUA permission seluruh supervisor ke kosong (tidak ada akses)?\n\nSuperadmin tidak terpengaruh.')) return
            const res = await apiFetch('/api/auth/users/reset-all-permissions', { method: 'POST' })
            const data = await res.json()
            if (res.ok) {
              alert(`Permission ${data.affected} user berhasil direset. Mereka perlu login ulang agar efektif.`)
              load()
            } else {
              alert(data.detail || 'Gagal reset permission')
            }
          }}
          style={{
            padding: '7px 14px', background: '#fef2f2', color: '#dc2626',
            border: '1px solid #fecaca', borderRadius: 8, cursor: 'pointer',
            fontSize: 13, fontWeight: 600,
          }}
        >
          ⚠ Reset Semua Permission
        </button>
      </div>

      {/* Daftar user */}
      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 15, marginBottom: 12 }}>Daftar Pengguna ({users.length})</h3>
        {users.length === 0 ? (
          <p style={{ fontSize: 13, color: '#6b7280' }}>Belum ada supervisor.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead>
              <tr>
                {['Username', 'Role', 'Dibuat', ''].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '8px 12px',
                    background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.map(u => {
                const rs = resetState[u.username] || {}
                return (
                  <>
                    <tr key={u.id} style={{ borderBottom: rs.open ? 'none' : '1px solid #f3f4f6' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 500 }}>{u.username}</td>
                      <td style={{ padding: '10px 12px' }}>
                        <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99,
                          background: u.role === 'superadmin' ? '#ede9fe' : '#f3f4f6',
                          color: u.role === 'superadmin' ? '#7c3aed' : '#374151' }}>
                          {u.role}
                        </span>
                      </td>
                      <td style={{ padding: '10px 12px', color: '#6b7280', fontSize: 12 }}>
                        {u.created_at ? new Date(u.created_at).toLocaleDateString('id-ID') : '-'}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          <button onClick={() => togglePerm(u.username, u)}
                            style={{ background: permState[u.username]?.open ? '#f3f4f6' : '#ede9fe',
                                     color: '#7c3aed', fontSize: 12, padding: '4px 10px' }}>
                            {permState[u.username]?.open ? 'Batal' : '🔐 Peran'}
                          </button>
                          <button onClick={() => toggleReset(u.username)}
                            style={{ background: rs.open ? '#f3f4f6' : '#fef9c3',
                                     color: '#92400e', fontSize: 12, padding: '4px 10px' }}>
                            {rs.open ? 'Batal' : '🔑 Reset PW'}
                          </button>
                          <button onClick={() => deleteUser(u.username)}
                            style={{ background: '#fee2e2', color: '#dc2626', fontSize: 12, padding: '4px 12px' }}>
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                    {rs.open && (
                      <tr key={`${u.id}-reset`} style={{ borderBottom: '1px solid #f3f4f6' }}>
                        <td colSpan={4} style={{ padding: '8px 12px 12px', background: '#fffbeb' }}>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12, color: '#92400e', fontWeight: 500 }}>
                              Password baru untuk <strong>{u.username}</strong>:
                            </span>
                            <div style={{ position: 'relative' }}>
                              <input
                                type={rs.show ? 'text' : 'password'}
                                value={rs.pass || ''}
                                onChange={e => setResetState(p => ({ ...p, [u.username]: { ...p[u.username], pass: e.target.value, ok: false, error: null } }))}
                                placeholder="Min. 6 karakter"
                                style={{ border: '1px solid #d1d5db', borderRadius: 6,
                                         padding: '5px 32px 5px 8px', fontSize: 12, width: 180 }}
                              />
                              <button type="button" tabIndex={-1}
                                onClick={() => setResetState(p => ({ ...p, [u.username]: { ...p[u.username], show: !p[u.username]?.show } }))}
                                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)',
                                         background: 'none', fontSize: 13, padding: 0, color: '#6b7280' }}>
                                {rs.show ? '🙈' : '👁️'}
                              </button>
                            </div>
                            <button onClick={() => doReset(u.username)} disabled={rs.loading}
                              style={{ background: '#d97706', color: '#fff', fontSize: 12, padding: '5px 14px' }}>
                              {rs.loading ? '...' : 'Simpan'}
                            </button>
                            {rs.ok    && <span style={{ fontSize: 12, color: '#16a34a' }}>✓ Password berhasil direset</span>}
                            {rs.error && <span style={{ fontSize: 12, color: '#dc2626' }}>⚠ {rs.error}</span>}
                          </div>
                        </td>
                      </tr>
                    )}
                    {permState[u.username]?.open && (() => {
                      const ps = permState[u.username]
                      return (
                        <tr key={`${u.id}-perm`} style={{ borderBottom: '1px solid #f3f4f6' }}>
                          <td colSpan={4} style={{ padding: '12px 16px 16px', background: '#f5f3ff' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                              <div>
                                <span style={{ fontSize: 12, color: '#7c3aed', fontWeight: 600 }}>
                                  Akses menu untuk <strong>{u.username}</strong>
                                </span>
                              </div>
                              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', userSelect: 'none', color: '#7c3aed', fontWeight: 600 }}>
                                <input
                                  type="checkbox"
                                  checked={features.length > 0 && features.every(f => ps.overrides[f.key] === true)}
                                  onChange={e => {
                                    const all = features.reduce((acc, f) => ({ ...acc, [f.key]: e.target.checked }), {})
                                    setPermState(p => ({ ...p, [u.username]: { ...p[u.username], overrides: all } }))
                                  }}
                                  style={{ width: 14, height: 14, accentColor: '#7c3aed', cursor: 'pointer' }}
                                />
                                Pilih Semua
                              </label>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              {features.filter(f => f.group === 'menu').map(parent => {
                                const children = features.filter(f => f.parent === parent.key)
                                const parentVal = ps.overrides[parent.key] ?? false
                                return (
                                  <div key={parent.key}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 8,
                                      fontSize: 13, cursor: 'pointer', userSelect: 'none',
                                      padding: '3px 0' }}>
                                      <input type="checkbox" checked={parentVal}
                                        onChange={e => {
                                          const val = e.target.checked
                                          const updates = { [parent.key]: val }
                                          children.forEach(c => { updates[c.key] = val })
                                          setPermState(p => ({ ...p, [u.username]: { ...p[u.username], overrides: { ...p[u.username].overrides, ...updates } } }))
                                        }}
                                        style={{ width: 15, height: 15, accentColor: '#7c3aed', cursor: 'pointer', flexShrink: 0 }} />
                                      <span style={{ color: '#111827', fontWeight: 500 }}>{parent.label}</span>
                                    </label>
                                    {children.length > 0 && (
                                      <div style={{ paddingLeft: 24, borderLeft: '2px solid #e5e7eb', marginLeft: 7, marginBottom: 4 }}>
                                        {children.map(child => {
                                          const childVal = ps.overrides[child.key] ?? false
                                          const shortLabel = child.label.includes(' — ') ? child.label.split(' — ')[1] : child.label
                                          return (
                                            <label key={child.key} style={{ display: 'flex', alignItems: 'center', gap: 8,
                                              fontSize: 12, cursor: 'pointer', userSelect: 'none',
                                              padding: '2px 0', color: '#6b7280' }}>
                                              <input type="checkbox" checked={childVal}
                                                onChange={e => {
                                                  const val = e.target.checked
                                                  const newOverrides = { ...ps.overrides, [child.key]: val }
                                                  if (val) {
                                                    newOverrides[parent.key] = true
                                                  } else {
                                                    const anyChildChecked = children.some(s => s.key !== child.key && (newOverrides[s.key] ?? false))
                                                    newOverrides[parent.key] = anyChildChecked
                                                  }
                                                  setPermState(p => ({ ...p, [u.username]: { ...p[u.username], overrides: newOverrides } }))
                                                }}
                                                style={{ width: 13, height: 13, accentColor: '#7c3aed', cursor: 'pointer', flexShrink: 0 }} />
                                              <span>{shortLabel}</span>
                                            </label>
                                          )
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12 }}>
                              <button onClick={() => savePerm(u.username)} disabled={ps.saving}
                                style={{ background: '#7c3aed', color: '#fff', fontSize: 12, padding: '5px 16px' }}>
                                {ps.saving ? '...' : 'Simpan Akses'}
                              </button>
                              {ps.ok    && <span style={{ fontSize: 12, color: '#16a34a' }}>✓ Akses berhasil disimpan</span>}
                              {ps.error && <span style={{ fontSize: 12, color: '#dc2626' }}>⚠ {ps.error}</span>}
                            </div>
                          </td>
                        </tr>
                      )
                    })()}
                  </>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Tambah supervisor */}
      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 15, marginBottom: 12 }}>Tambah Supervisor</h3>
        <form onSubmit={addUser} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ flex: 1, minWidth: 160 }}>
            <label style={{ fontSize: 12, fontWeight: 500, display: 'block', marginBottom: 4 }}>Username</label>
            <input type="text" value={form.username} required
              onChange={e => setForm(p => ({ ...p, username: e.target.value }))}
              style={{ width: '100%', border: '1px solid #d1d5db', borderRadius: 6,
                       padding: '7px 10px', fontSize: 13, boxSizing: 'border-box' }} />
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <label style={{ fontSize: 12, fontWeight: 500, display: 'block', marginBottom: 4 }}>Password</label>
            <div style={{ position: 'relative' }}>
              <input type={showPass ? 'text' : 'password'} value={form.password} required minLength={6}
                onChange={e => setForm(p => ({ ...p, password: e.target.value }))}
                style={{ width: '100%', border: '1px solid #d1d5db', borderRadius: 6,
                         padding: '7px 36px 7px 10px', fontSize: 13, boxSizing: 'border-box' }} />
              <button type="button" onClick={() => setShowPass(p => !p)} tabIndex={-1}
                style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                         background: 'none', color: '#6b7280', fontSize: 14, padding: 0 }}>
                {showPass ? '🙈' : '👁️'}
              </button>
            </div>
          </div>
          <button type="submit" disabled={adding}
            style={{ background: '#2563eb', color: '#fff', padding: '7px 20px', whiteSpace: 'nowrap' }}>
            {adding ? 'Menambahkan...' : 'Tambah'}
          </button>
        </form>
        {addError && <p style={{ fontSize: 13, color: '#dc2626', marginTop: 8 }}>{addError}</p>}
      </div>

      {/* Ganti password sendiri */}
      <div className="card">
        <h3 style={{ fontSize: 15, marginBottom: 12 }}>Ganti Password Saya ({me?.username})</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 340 }}>
          {[
            { label: 'Password Lama', key: 'old' },
            { label: 'Password Baru', key: 'new' },
          ].map(f => (
            <div key={f.key}>
              <label style={{ fontSize: 12, fontWeight: 500, display: 'block', marginBottom: 4 }}>{f.label}</label>
              <div style={{ position: 'relative' }}>
                <input type={changePass.show ? 'text' : 'password'} value={changePass[f.key]}
                  onChange={e => setChangePass(p => ({ ...p, [f.key]: e.target.value }))}
                  style={{ width: '100%', border: '1px solid #d1d5db', borderRadius: 6,
                           padding: '7px 36px 7px 10px', fontSize: 13, boxSizing: 'border-box' }} />
                <button type="button" onClick={() => setChangePass(p => ({ ...p, show: !p.show }))} tabIndex={-1}
                  style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                           background: 'none', color: '#6b7280', fontSize: 14, padding: 0 }}>
                  {changePass.show ? '🙈' : '👁️'}
                </button>
              </div>
            </div>
          ))}
          {changePass.error && <p style={{ fontSize: 13, color: '#dc2626' }}>{changePass.error}</p>}
          {changePass.ok && <p style={{ fontSize: 13, color: '#16a34a' }}>✓ Password berhasil diubah.</p>}
          <button onClick={savePassword}
            style={{ background: '#1a1a2e', color: '#fff', alignSelf: 'flex-start', padding: '7px 20px' }}>
            Simpan Password
          </button>
        </div>
      </div>
    </div>
  )
}
