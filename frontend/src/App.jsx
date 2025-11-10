import { useEffect, useMemo, useRef, useState } from 'react'
import logoUrl from './assets/bix-tech-logo.png'

const defaultSystem = 'Conversational SQL insights for the Northwind dataset.'

export default function App() {
  const [messages, setMessages] = useState([
    { role: 'assistant', content: 'Hi! I\'m the Bix SQL Agent. Ask me about your Northwind data.' },
  ])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [sessionId] = useState(() => {
    const key = 'nl2sql.sessionId'
    let sid = null
    try { sid = localStorage.getItem(key) } catch {}
    if (!sid) {
      try {
        sid = (self.crypto?.randomUUID && self.crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(16).slice(2)}`
      } catch {
        sid = `${Date.now()}-${Math.random().toString(16).slice(2)}`
      }
      try { localStorage.setItem(key, sid) } catch {}
    }
    return sid
  })
  const [collapseTick, setCollapseTick] = useState(0)
  const listRef = useRef(null)

  // API base: use Vite proxy in dev, or override with VITE_API_BASE
  const API_BASE = useMemo(() => import.meta?.env?.VITE_API_BASE || '/api', [])

  useEffect(() => {
    if (!listRef.current) return
    listRef.current.scrollTop = listRef.current.scrollHeight
  }, [messages, loading])

  async function sendMessage(e) {
    e?.preventDefault?.()
    const text = input.trim()
    if (!text || loading) return

    // Push user message
    setMessages((m) => [...m, { role: 'user', content: text }])
    setInput('')
    setLoading(true)

    // Streaming via SSE to show thinking/process and output
    const url = `${API_BASE}/ask/stream?question=${encodeURIComponent(text)}&session_id=${encodeURIComponent(sessionId)}`

    try {
      const es = new EventSource(url)

      // Track the assistant turn and its thinking trace
      let assistantIndex = null

      function ensureAssistant() {
        if (assistantIndex != null) return
        setMessages((prev) => {
          assistantIndex = prev.length
          return [
            ...prev,
            { role: 'assistant', content: '', meta: { trace: [] } },
          ]
        })
      }

      function setAssistant(fullText) {
        setMessages((prev) => {
          const next = [...prev]
          if (assistantIndex == null) {
            assistantIndex = next.length
            next.push({ role: 'assistant', content: fullText, meta: { trace: [] } })
          } else {
            const meta = next[assistantIndex]?.meta || { trace: [] }
            next[assistantIndex] = { role: 'assistant', content: fullText, meta }
          }
          return next
        })
      }

      function pushTrace(line) {
        setMessages((prev) => {
          const next = [...prev]
          if (assistantIndex == null) {
            assistantIndex = next.length
            next.push({ role: 'assistant', content: '', meta: { trace: [line] } })
          } else {
            const msg = next[assistantIndex] || { role: 'assistant', content: '', meta: { trace: [] } }
            const meta = msg.meta || { trace: [] }
            meta.trace = [...(meta.trace || []), line]
            next[assistantIndex] = { ...msg, meta }
          }
          return next
        })
      }

      es.addEventListener('start', () => {
        ensureAssistant()
      })

      es.addEventListener('tool_call', (ev) => {
        try {
          const data = JSON.parse(ev.data)
          const name = data?.name || 'tool'
          const args = data?.args
          const argStr = args ? JSON.stringify(args) : ''
          const short = argStr.length > 180 ? argStr.slice(0, 180) + '…' : argStr
          pushTrace(`Calling ${name} ${short}`)
        } catch {}
      })

      es.addEventListener('message', (ev) => {
        try {
          const data = JSON.parse(ev.data)
          const role = data?.role
          const content = data?.content || ''
          if (role === 'tool') {
            const short = content.length > 220 ? content.slice(0, 220) + '…' : content
            pushTrace(`Tool result\n${short}`)
          } else if (role === 'ai' || role === 'assistant' || role === 'message') {
            // Replace the full assistant text progressively
            setAssistant(content)
          } else if (role === 'human' || role === 'user' || role === 'system') {
            // Ignore user/system messages to avoid echoing the question
            return
          } else {
            // Unknown roles: ignore to avoid noise
            return
          }
        } catch {}
      })

      es.addEventListener('error', (ev) => {
        try {
          const data = JSON.parse(ev.data)
          pushTrace(`Error: ${data?.error || 'stream error'}`)
          setAssistant('')
        } catch {
          pushTrace('Error: stream error')
        }
        es.close()
        setLoading(false)
      })

      es.addEventListener('final', () => {
        es.close()
        setLoading(false)
      })
    } catch (err) {
      // Fallback to non-streaming if EventSource fails
      try {
        const res = await fetch(`${API_BASE}/ask`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: text, session_id: sessionId }),
        })
        if (!res.ok) {
          const errTxt = await res.text()
          throw new Error(`${res.status}: ${errTxt}`)
        }
        const data = await res.json()
        const answer = data?.answer ?? 'No answer produced.'
        setMessages((m) => [...m, { role: 'assistant', content: answer }])
      } catch (e2) {
        setMessages((m) => [
          ...m,
          { role: 'assistant', content: `Error: ${e2?.message || e2}` },
        ])
      } finally {
        setLoading(false)
      }
    }
  }

  return (
    <div className="app">
      <header className="header">
        <div className="header-top">
          <div className="brand">
            <img src={logoUrl} alt="Bix Tech logo" className="brand-logo" />
            <div className="brand-copy">
              <h1>Bix SQL Agent</h1>
              <p className="sub">{defaultSystem}</p>
            </div>
          </div>
          <div className="header-actions">
            <button type="button" className="btn" title="Collapse all thinking sections" onClick={() => setCollapseTick((x) => x + 1)}>
              Collapse steps
            </button>
          </div>
        </div>
      </header>

      <div className="chat" ref={listRef}>
        {messages.map((m, i) => (
          <Message key={i} role={m.role} content={m.content} meta={m.meta} collapseTick={collapseTick} />
        ))}
      </div>

      <form className="composer" onSubmit={sendMessage}>
        <input
          className="input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a question about your data…"
          disabled={loading}
        />
        <button className="send" type="submit" disabled={loading || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  )
}

function Message({ role, content, meta, collapseTick, muted = false }) {
  const detailsRef = useRef(null)

  useEffect(() => {
    // Collapse the thinking section if open
    if (detailsRef.current) {
      try { detailsRef.current.open = false } catch {}
    }
  }, [collapseTick])
  return (
    <div className={`msg ${role}`}>
      <div className={`bubble ${muted ? 'muted' : ''}`}>
        <div className="role">{role === 'user' ? 'You' : 'Assistant'}</div>
        <div className="content"><ContentWithLinks text={content} /></div>
        {role !== 'user' && meta?.trace && meta.trace.length > 0 && (
          <details className="thinking" ref={detailsRef}>
            <summary>Show steps ({meta.trace.length})</summary>
            <ul>
              {meta.trace.map((t, idx) => (
                <li key={idx}><ContentWithLinks text={t} /></li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  )
}

function ContentWithLinks({ text }) {
  // Detect image markdown and URLs; render images small and hide the link text.
  const urlRe = /((https?:\/\/|www\.)[^\s<]+)/gi
  const mdImgRe = /!\[([^\]]*)\]\(([^)]+)\)/g

  function normalize(href) {
    return href.startsWith('www.') ? `http://${href}` : href
  }

  function isImageUrl(href) {
    const full = normalize(href)
    if (full.startsWith('data:image/')) return true
    return /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(full)
  }

  function label(href) {
    const full = normalize(href)
    try {
      const u = new URL(full)
      const host = u.hostname
      const path = u.pathname && u.pathname !== '/' ? u.pathname : ''
      const maxLen = 22
      const pathShort = path.length > maxLen ? path.slice(0, maxLen) + '…' : path
      return host + pathShort
    } catch {
      const max = 28
      return href.length > max ? href.slice(0, max) + '…' : href
    }
  }

  // First, extract markdown images so we can render them explicitly
  const segments = [] // string | {img:{src,alt}}
  let idx = 0
  let im
  while ((im = mdImgRe.exec(text))) {
    const start = im.index
    if (start > idx) segments.push(text.slice(idx, start))
    const alt = im[1] || 'image'
    const src = normalize(im[2])
    segments.push({ img: { src, alt } })
    idx = start + im[0].length
  }
  if (idx < text.length) segments.push(text.slice(idx))

  // Then, within string segments, linkify and render image URLs as <img>
  const parts = []
  segments.forEach((seg, si) => {
    if (typeof seg !== 'string') {
      const { src, alt } = seg.img
      const node = (
        <a key={`mdimg-${si}`} href={src} target="_blank" rel="noreferrer" title={src}>
          <img className="inline-img" src={src} alt={alt} />
        </a>
      )
      parts.push(node)
      return
    }
    let last = 0
    let m
    while ((m = urlRe.exec(seg))) {
      const match = m[0]
      const start = m.index
      if (start > last) parts.push(seg.slice(last, start))
      const href = normalize(match)
      if (isImageUrl(href)) {
        parts.push(
          <a key={`img-${si}-${start}`} href={href} target="_blank" rel="noreferrer" title={href}>
            <img className="inline-img" src={href} alt="image" />
          </a>
        )
      } else {
        parts.push(
          <a
            key={`link-${si}-${start}`}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="link-mask"
            title={href}
          >
            {label(match)}
          </a>
        )
      }
      last = start + match.length
    }
    if (last < seg.length) parts.push(seg.slice(last))
  })

  // Preserve newlines
  const nodes = []
  parts.forEach((seg, i) => {
    if (typeof seg === 'string') {
      const lines = seg.split('\n')
      lines.forEach((ln, j) => {
        nodes.push(ln)
        if (j < lines.length - 1) nodes.push(<br key={`br-${i}-${j}`} />)
      })
    } else {
      nodes.push(seg)
    }
  })
  return <>{nodes}</>
}
