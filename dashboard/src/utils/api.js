// Centralized fetch dengan auto-inject token + redirect 401

export function getToken() {
  return localStorage.getItem('wa_token')
}

export function setToken(token) {
  localStorage.setItem('wa_token', token)
}

export function clearToken() {
  localStorage.removeItem('wa_token')
  localStorage.removeItem('wa_user')
}

export function hasPermission(key) {
  const user = getUser()
  if (!user) return false
  if (user.role === 'superadmin') return true
  return user.permissions?.[key] ?? false
}

export function getUser() {
  try { return JSON.parse(localStorage.getItem('wa_user') || 'null') }
  catch { return null }
}

export function setUser(user) {
  localStorage.setItem('wa_user', JSON.stringify(user))
}

export async function apiFetch(url, options = {}) {
  const token = getToken()
  const headers = {
    ...(options.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  // Jangan set Content-Type jika body adalah FormData (biar browser set boundary)
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    if (options.body) headers['Content-Type'] = 'application/json'
  }

  let res
  try {
    res = await fetch(url, { ...options, headers })
  } catch (err) {
    throw new Error(`Network error: ${err.message || 'Tidak bisa terhubung ke server'}`)
  }

  if (res.status === 401) {
    clearToken()
    window.location.href = '/login'
    throw new Error('Unauthorized')
  }

  return res
}
