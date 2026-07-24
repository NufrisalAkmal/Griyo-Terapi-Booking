import { useEffect, useRef, useCallback, useState } from 'react'

function getWsUrl() {
  const proto  = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const token  = localStorage.getItem('wa_token') || ''
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`
}

export function useSocket(onMessage) {
  const wsRef      = useRef(null)
  const cbRef      = useRef(onMessage)
  const retryRef   = useRef(null)
  const pingRef    = useRef(null)   // single ping interval, cleaned on every reconnect
  const retryCount = useRef(0)
  const [connected, setConnected] = useState(false)
  cbRef.current = onMessage

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return

    // Clear old ping before creating new connection
    if (pingRef.current) { clearInterval(pingRef.current); pingRef.current = null }

    const ws = new WebSocket(getWsUrl())
    wsRef.current = ws

    ws.onopen = () => {
      setConnected(true)
      retryCount.current = 0
      if (retryRef.current) { clearTimeout(retryRef.current); retryRef.current = null }
      // Single ping interval owned by pingRef, not ws object
      pingRef.current = setInterval(() => {
        if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send('ping')
      }, 20_000)
    }

    ws.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data)
        cbRef.current?.(data)
      } catch (_) {}
    }

    ws.onclose = () => {
      setConnected(false)
      if (pingRef.current) { clearInterval(pingRef.current); pingRef.current = null }
      // Exponential backoff: 2s, 4s, 8s, max 30s
      const delay = Math.min(30000, 2000 * (2 ** retryCount.current))
      retryCount.current += 1
      retryRef.current = setTimeout(connect, delay)
    }

    ws.onerror = () => ws.close()
  }, [])

  useEffect(() => {
    connect()
    return () => {
      clearTimeout(retryRef.current)
      clearInterval(pingRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null // prevent reconnect on unmount
        wsRef.current.close()
      }
    }
  }, [connect])

  const send = useCallback((data) => {
    if (wsRef.current?.readyState === WebSocket.OPEN)
      wsRef.current.send(JSON.stringify(data))
  }, [])

  return { send, connected }
}
