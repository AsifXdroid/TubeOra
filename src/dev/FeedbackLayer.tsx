import { useCallback, useEffect, useRef, useState } from 'react'
import { devBridgeUrl, isDevBridge } from '../api/youtube'

/**
 * Dev-only long-press feedback layer (live preview builds only; mounted
 * from main.tsx behind import.meta.env.DEV, so it never ships in the APK).
 *
 * Long-press any element -> a comment sheet opens with the context of
 * what was pressed (screen, element, text, position). Sending posts to
 * the dev bridge /api/feedback, which appends to feedback.jsonl for Yue.
 */

type PressContext = {
  screen: string
  element: string
  text: string
  x: number
  y: number
  pageX: number
  pageY: number
  viewport: string
  videoTitle: string
}

type FixNotice = { id: string; title: string; detail: string; fixed_at?: string }

const HOLD_MS = 550
const MOVE_CANCEL_PX = 12

function describeElement(el: Element | null): { element: string; text: string } {
  if (!el) return { element: 'unknown', text: '' }
  const tag = el.tagName.toLowerCase()
  const aria = el.getAttribute('aria-label') || ''
  const role = el.getAttribute('role') || ''
  const own = (el as HTMLElement).innerText?.trim().replace(/\s+/g, ' ').slice(0, 80) || ''
  // Nearest meaningful ancestor text (card / button / shelf) for context.
  let anc = ''
  let node: Element | null = el
  for (let i = 0; i < 5 && node; i++) {
    const t = (node as HTMLElement).innerText?.trim().replace(/\s+/g, ' ')
    if (t && t.length > own.length) {
      anc = t.slice(0, 140)
      break
    }
    node = node.parentElement
  }
  const parts = [tag, role && `role=${role}`, aria && `aria="${aria}"`].filter(Boolean)
  return { element: parts.join(' '), text: anc || own }
}

function currentScreen(): string {
  // Active bottom-nav label, else first big heading, else document title.
  const active = document.querySelector('[aria-current="page"], [data-active="true"]')
  const activeText = (active as HTMLElement | null)?.innerText?.trim()
  if (activeText) return activeText.slice(0, 40)
  const h = document.querySelector('h1, h2')
  const ht = (h as HTMLElement | null)?.innerText?.trim()
  if (ht) return ht.slice(0, 40)
  return document.title || 'TubeOra'
}

function currentVideoTitle(): string {
  const v = document.querySelector('video')
  if (!v) return ''
  const t = document.querySelector('[data-video-title]')
  return t?.getAttribute('data-video-title') || ''
}

export default function FeedbackLayer() {
  const [press, setPress] = useState<PressContext | null>(null)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [ring, setRing] = useState<{ x: number; y: number } | null>(null)
  const [notices, setNotices] = useState<FixNotice[]>([])

  // Fix notices: on load, fetch what Yue fixed; show unacknowledged ones
  // in a popup. OK marks them read (localStorage), so each shows once.
  useEffect(() => {
    if (!isDevBridge) return
    let acked: string[] = []
    try {
      acked = JSON.parse(localStorage.getItem('tubeora-fixed-acked') || '[]')
    } catch {
      acked = []
    }
    const base = devBridgeUrl ?? ''
    fetch(`${base}/api/fixed`)
      .then((r) => (r.ok ? r.json() : []))
      .then((items: FixNotice[]) => {
        const fresh = (items || []).filter((n) => n && n.id && !acked.includes(n.id))
        if (fresh.length) setNotices(fresh)
      })
      .catch(() => {})
  }, [])

  const ackNotices = () => {
    try {
      const acked: string[] = JSON.parse(localStorage.getItem('tubeora-fixed-acked') || '[]')
      const merged = Array.from(new Set([...acked, ...notices.map((n) => n.id)]))
      localStorage.setItem('tubeora-fixed-acked', JSON.stringify(merged))
    } catch {
      /* ignore */
    }
    setNotices([])
  }
  const timer = useRef<number | null>(null)
  const start = useRef<{ x: number; y: number; el: Element | null } | null>(null)
  const suppressClick = useRef(false)

  const cancelHold = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    start.current = null
    setRing(null)
  }, [])

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (press) return
      const target = e.target as Element
      if (target.closest('[data-feedback-ui]')) return
      start.current = { x: e.clientX, y: e.clientY, el: target }
      setRing({ x: e.clientX, y: e.clientY })
      timer.current = window.setTimeout(() => {
        const s = start.current
        if (!s) return
        suppressClick.current = true
        const { element, text } = describeElement(s.el)
        setPress({
          screen: currentScreen(),
          element,
          text,
          x: Math.round(s.x),
          y: Math.round(s.y),
          pageX: Math.round(s.x + window.scrollX),
          pageY: Math.round(s.y + window.scrollY),
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          videoTitle: currentVideoTitle(),
        })
        setComment('')
        setSent(false)
        setError('')
        setRing(null)
        if (navigator.vibrate) navigator.vibrate(30)
      }, HOLD_MS)
    }
    const onMove = (e: PointerEvent) => {
      const s = start.current
      if (!s) return
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_CANCEL_PX) cancelHold()
    }
    const onUp = () => cancelHold()
    const onClick = (e: MouseEvent) => {
      if (suppressClick.current) {
        suppressClick.current = false
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const onContext = (e: Event) => {
      if (start.current || press) e.preventDefault()
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('contextmenu', onContext, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('contextmenu', onContext, true)
    }
  }, [press, cancelHold])

  const send = async () => {
    if (!press || !comment.trim()) return
    setSending(true)
    setError('')
    try {
      const base = devBridgeUrl ?? ''
      const res = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          comment: comment.trim(),
          screen: press.screen,
          element: press.element,
          text: press.text,
          x: press.x,
          y: press.y,
          pageX: press.pageX,
          pageY: press.pageY,
          viewport: press.viewport,
          videoTitle: press.videoTitle,
          userAgent: navigator.userAgent,
          sent_at: new Date().toISOString(),
        }),
      })
      if (!res.ok) throw new Error(`bridge ${res.status}`)
      setSent(true)
      window.setTimeout(() => setPress(null), 900)
    } catch (e) {
      setError(`Could not send (${e instanceof Error ? e.message : 'network'}). Try again.`)
    } finally {
      setSending(false)
    }
  }

  return (
    <div data-feedback-ui>
      <style>{`
        @keyframes fb-ring { from { transform: translate(-50%,-50%) scale(.4); opacity:.9 } to { transform: translate(-50%,-50%) scale(1); opacity:1 } }
        .fb-ring { position:fixed; width:56px; height:56px; border-radius:50%; border:3px solid #ff3b30; background:rgba(255,59,48,.15); z-index:9998; pointer-events:none; animation: fb-ring ${HOLD_MS}ms linear forwards; }
        .fb-sheet { position:fixed; left:0; right:0; bottom:0; z-index:9999; background:rgba(18,19,24,.96); backdrop-filter:blur(16px); border-top:1px solid rgba(255,255,255,.14); border-radius:20px 20px 0 0; padding:16px 16px calc(16px + env(safe-area-inset-bottom)); color:#fff; font-family:system-ui,sans-serif; }
        .fb-ctx { font-size:12px; color:rgba(255,255,255,.65); margin:4px 0 10px; line-height:1.5; }
        .fb-ta { width:100%; box-sizing:border-box; min-height:84px; border-radius:12px; border:1px solid rgba(255,255,255,.2); background:rgba(255,255,255,.06); color:#fff; padding:12px; font-size:16px; resize:vertical; }
        .fb-row { display:flex; gap:10px; margin-top:12px; }
        .fb-btn { flex:1; min-height:48px; border-radius:999px; border:0; font-size:15px; font-weight:600; cursor:pointer; }
        .fb-send { background:#ff3b30; color:#fff; }
        .fb-cancel { background:rgba(255,255,255,.1); color:#fff; }
        .fb-modal-wrap { position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,.55); display:flex; align-items:flex-end; justify-content:center; }
        .fb-modal { width:100%; max-width:480px; background:rgba(18,19,24,.98); border-top:1px solid rgba(255,255,255,.14); border-radius:20px 20px 0 0; padding:18px 16px calc(18px + env(safe-area-inset-bottom)); color:#fff; font-family:system-ui,sans-serif; max-height:70vh; overflow-y:auto; }
        .fb-fix { border:1px solid rgba(255,255,255,.12); background:rgba(255,255,255,.05); border-radius:14px; padding:12px 14px; margin-top:10px; }
      `}</style>
      {ring && <div className="fb-ring" style={{ left: ring.x, top: ring.y }} />}
      {notices.length > 0 && (
        <div className="fb-modal-wrap" role="dialog" aria-label="Fixed updates">
          <div className="fb-modal">
            <div style={{ fontSize: 17, fontWeight: 700 }}>Fixed ✓</div>
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,.65)', marginTop: 4 }}>
              These are fixed in this version. Please check them, and long-press anything that still looks wrong.
            </div>
            {notices.map((n) => (
              <div key={n.id} className="fb-fix">
                <div style={{ fontSize: 15, fontWeight: 600 }}>{n.title}</div>
                <div style={{ fontSize: 13.5, color: 'rgba(255,255,255,.8)', marginTop: 3, lineHeight: 1.5 }}>{n.detail}</div>
              </div>
            ))}
            <div className="fb-row">
              <button className="fb-btn fb-send" onClick={ackNotices}>
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {press && (
        <div className="fb-sheet" role="dialog" aria-label="Comment for Yue">
          <div style={{ fontSize: 16, fontWeight: 700 }}>Comment for Yue</div>
          <div className="fb-ctx">
            Screen: {press.screen} · Element: {press.element}
            {press.text ? ` · “${press.text}”` : ''}
            {press.videoTitle ? ` · Video: ${press.videoTitle}` : ''}
          </div>
          {sent ? (
            <div style={{ fontSize: 15, padding: '10px 0' }}>Sent ✓ Yue will see it with this context.</div>
          ) : (
            <>
              <textarea
                className="fb-ta"
                placeholder="What should change here?"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                autoFocus
              />
              {error && <div style={{ color: '#ff8a80', fontSize: 13, marginTop: 8 }}>{error}</div>}
              <div className="fb-row">
                <button className="fb-btn fb-cancel" onClick={() => setPress(null)}>
                  Cancel
                </button>
                <button className="fb-btn fb-send" onClick={send} disabled={sending || !comment.trim()}>
                  {sending ? 'Sending…' : 'Send to Yue'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
