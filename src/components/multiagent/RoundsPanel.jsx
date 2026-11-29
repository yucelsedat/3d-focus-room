import React, { useState, useEffect, useRef } from 'react'

// Agent Setups değişiklik turları (DEGISIKLIK-TURU-PLAN.md Aşama 3) — MultiAgentBody'nin
// envMode'unda kullanılır. Sunucu: POST /api/roomenv/:id/change, /rounds/:n/{cancel,undo}.
//   ChangeBox     koşu bitince "şunu değiştir" isteği (küçükse doğrudan koşar)
//   RoundHeader   planlanmış ama başlamamış tur: istek + planlayıcı gerekçesi + Vazgeç
//   RoundHistory  tur geçmişi; son biten turda iki adımlı "Geri al"

const STATUS = {
  met: { icon: '✓', key: 'ok', label: 'tamamlandı' },
  maxed: { icon: '⚠', key: 'warn', label: 'hedef karşılanmadı' },
  error: { icon: '✗', key: 'bad', label: 'hata' },
  stopped: { icon: '⏸', key: 'warn', label: 'durduruldu' },
  running: { icon: '⚡', key: 'accent2', label: 'çalışıyor' },
  planned: { icon: '○', key: 'mute', label: 'planlandı' },
  undone: { icon: '↩', key: 'faint', label: 'geri alındı' },
}
const FINISHED = new Set(['met', 'maxed', 'stopped', 'error'])
const kTok = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n || 0))

const useScale = (th) => ({
  fs: (n) => `${Math.round(n * th.k)}px`,
  pad: (v, h) => `${Math.round(v * th.k)}px ${Math.round(h * th.k)}px`,
})
const button = (th, bg, fg, border) => ({
  padding: `${Math.round(10 * th.k)}px ${Math.round(14 * th.k)}px`, borderRadius: 8, fontSize: `${Math.round(18 * th.k)}px`,
  fontWeight: th.wBold, fontFamily: th.font, cursor: 'pointer', border: `1px solid ${border || bg}`, background: bg, color: fg, pointerEvents: 'auto',
})
const labelStyle = (th) => ({ color: th.c.faint, fontSize: `${Math.round(14 * th.k)}px`, fontFamily: th.mono, letterSpacing: '0.04em' })

export function ChangeBox({ ma, th }) {
  const { c } = th
  const { fs } = useScale(th)
  const [text, setText] = useState('')
  const busy = ma.changing === 'request'
  const disabled = busy || ma.running || !text.trim()
  const submit = async () => {
    if (disabled) return
    if (await ma.requestChange(text.trim())) setText('')
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'auto', paddingTop: 10, borderTop: `1px solid ${c.line}` }}>
      <div style={labelStyle(th)}>DEĞİŞİKLİK İSTE</div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit() }}
        placeholder="ör. Başlığı 'Odak Sayacı' yap · Sayaca +5 dk butonu ekle · 10:10 yerine 10:010 yazıyor, düzelt"
        rows={3}
        disabled={busy}
        style={{
          width: '100%', boxSizing: 'border-box', background: c.panel, border: `1px solid ${c.lineAccent}`, fontFamily: th.font,
          color: c.ink, borderRadius: 8, padding: '10px 12px', fontSize: fs(16), fontWeight: th.wBody, resize: 'none', outline: 'none', pointerEvents: 'auto',
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ color: c.faint, fontSize: fs(13), lineHeight: 1.4, flex: 1 }}>
          {busy ? 'İstek değerlendiriliyor… büyük istekte planlayıcı ekibe görev dağıtır (~10–40 sn).'
            : 'Küçük istek tek ajana gider ve hemen uygulanır; büyük istek ekibe planlanır, onayınla başlar.'}
        </span>
        <button
          style={{ ...button(th, c.primary, c.primaryInk), opacity: disabled ? 0.45 : 1, cursor: disabled ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' }}
          disabled={disabled} onClick={submit} title="Ctrl+Enter"
        >
          {busy ? 'Planlanıyor…' : 'Değişiklik iste →'}
        </button>
      </div>
    </div>
  )
}

// Planlanmış, henüz başlamamış tur. Başla butonu MultiAgentBody'nin kendi satırında
// ("Onayla ve Başla"); burada istek, gerekçe ve Vazgeç.
export function RoundHeader({ ma, th }) {
  const { c } = th
  const { fs, pad } = useScale(th)
  const r = ma.round
  if (!r) return null
  return (
    <div style={{ background: c.panel, border: `1px solid ${c.lineAccent}`, borderRadius: 8, padding: pad(8, 12), display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={labelStyle(th)}>TUR {r.n} · {r.scale === 'team' ? 'EKİP PLANI' : 'TEK AJAN'}</span>
        <button
          onClick={() => ma.cancelRound(r.n)} disabled={!!ma.changing}
          style={{ marginLeft: 'auto', background: 'none', border: 'none', color: c.mute, fontSize: fs(14), fontFamily: th.font, fontWeight: th.wBold, cursor: 'pointer', pointerEvents: 'auto', padding: 0 }}
        >
          {ma.changing === 'cancel' ? 'Vazgeçiliyor…' : '✕ Vazgeç'}
        </button>
      </div>
      <div style={{ color: c.ink, fontSize: fs(17), fontWeight: th.wBold, lineHeight: 1.4 }}>{r.request}</div>
      {r.why && <div style={{ color: c.soft, fontSize: fs(14), fontWeight: th.wBody, lineHeight: 1.45 }}>{r.why}</div>}
    </div>
  )
}

export function RoundHistory({ ma, th }) {
  const { c } = th
  const { fs } = useScale(th)
  const [confirm, setConfirm] = useState(null)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const rounds = ma.rounds || []
  if (!rounds.some(r => r.n > 0)) return null
  const last = rounds.reduce((a, r) => (r.n > a.n ? r : a), rounds[0])
  const canUndo = (r) => r.n > 0 && r.n === last.n && FINISHED.has(r.status) && r.startCommit && r.endCommit && !ma.running
  const askUndo = (n) => {
    if (confirm === n) { clearTimeout(timer.current); setConfirm(null); ma.undoRound(n); return }
    setConfirm(n)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setConfirm(null), 4000)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div style={labelStyle(th)}>TURLAR</div>
      {[...rounds].sort((a, b) => b.n - a.n).map(r => {
        const st = STATUS[r.status] || STATUS.planned
        const out = r.usage?.output
        return (
          <div key={r.n} style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: fs(14), lineHeight: 1.5, color: r.status === 'undone' ? c.faint : c.soft }}>
            <span style={{ color: c[st.key] || c.mute, width: '1.1em', flexShrink: 0 }} title={st.label}>{st.icon}</span>
            <span style={{ fontFamily: th.mono, color: c.faint, flexShrink: 0 }}>Tur {r.n}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: r.status === 'undone' ? 'line-through' : 'none', fontWeight: th.wBody }}
              title={r.request || 'İlk plan'}>
              {r.n === 0 ? 'İlk plan' : r.request}
            </span>
            {out > 0 && <span style={{ fontFamily: th.mono, color: c.faint, fontSize: fs(12), flexShrink: 0 }}>~{kTok(out)} üretim</span>}
            {canUndo(r) && (
              <button
                onClick={() => askUndo(r.n)} disabled={!!ma.changing}
                title="Bu turun dosya değişikliklerini geri getir (yeni commit; geçmiş kalır)"
                style={{ background: confirm === r.n ? c.badBg : 'none', border: `1px solid ${confirm === r.n ? c.badLine : c.line}`, borderRadius: 6,
                  color: confirm === r.n ? c.bad : c.mute, fontSize: fs(12), fontFamily: th.font, fontWeight: th.wBold, cursor: 'pointer', pointerEvents: 'auto', padding: '1px 8px', flexShrink: 0 }}
              >
                {ma.changing === 'undo' ? 'Geri alınıyor…' : confirm === r.n ? 'Emin misin? ↩' : '↩ Geri al'}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
