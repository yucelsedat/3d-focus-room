import React from 'react'
import { ChangeBox, RoundHistory } from './RoundsPanel'

// Planlayıcı → Üretici → Değerlendirici görünümü (server/harness.js). MultiAgentBody, manifest
// `harness` taşıyorsa ve değişiklik turu koşmuyorsa bunu gösterir.
//   planned: ürün tanımı + ölçütler + akış → Başla
//   running: etkin ajan (üretici / değerlendirici) + tur tur puanlar
//   done:    son puanlar (geçti ya da tur sınırı doldu) + değişiklik isteği

const fmtUsage = (u) =>
  `~${Math.round((u.output || 0) / 1000)}k üretim · ~${Math.round(((u.cacheRead || 0) + (u.cacheWrite || 0) + (u.input || 0)) / 1000)}k bağlam · ${u.calls} çağrı`

const ROLE_TR = { uretici: 'Üretici', degerlendirici: 'Değerlendirici' }

function ScoreRow({ criteria, ev, th, fs }) {
  const { c } = th
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
      {criteria.map(cr => {
        const v = ev?.scores?.[cr.id]
        const ok = v != null && v >= cr.threshold
        return (
          <span key={cr.id} title={cr.description}
            style={{ fontFamily: th.mono, fontSize: fs(13), padding: '1px 8px', borderRadius: '999px',
              border: `1px solid ${v == null ? c.line : ok ? c.ok : c.bad}`, color: v == null ? c.faint : ok ? c.ok : c.bad }}>
            {cr.name} {v ?? '–'}/{cr.threshold}
          </span>
        )
      })}
    </div>
  )
}

function Rounds({ recall, criteria, th, fs, label }) {
  const { c } = th
  const rounds = (recall?.harness?.rounds || []).filter(Boolean)
  if (!rounds.length) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <div style={label}>TURLAR</div>
      {rounds.map(r => (
        <div key={r.round} style={{ display: 'flex', flexDirection: 'column', gap: '4px', borderLeft: `2px solid ${r.eval ? (r.eval.pass ? c.ok : c.warn) : c.line}`, paddingLeft: '8px' }}>
          <div style={{ color: c.soft, fontSize: fs(14), fontWeight: th.wBold }}>
            Tur {r.round} · {r.build ? 'üretim ✓' : 'üretim…'} · {r.eval ? (r.eval.pass ? 'değerlendirme: GEÇTİ' : `değerlendirme: kaldı (${r.eval.failing.length})`) : 'değerlendirme bekliyor'}
          </div>
          {r.eval && <ScoreRow criteria={criteria} ev={r.eval} th={th} fs={fs} />}
          {r.eval?.summary && <div style={{ color: c.faint, fontSize: fs(13), lineHeight: 1.45 }}>{r.eval.summary}</div>}
          {r.qa && <div style={{ color: c.faint, fontSize: fs(12), fontFamily: th.mono }}>{r.qa}</div>}
        </div>
      ))}
    </div>
  )
}

export function HarnessPanel({ ma, th, manifest, locked, preview, btn, panel, label }) {
  const { c } = th
  const fs = (n) => `${Math.round(n * th.k)}px`
  const { recall, activeTasks, liveText, missingProfiles } = ma
  const criteria = manifest.criteria || []
  const maxIter = recall?.maxIterations || manifest.maxIterations || 3
  const state = ma.running ? 'running'
    : (!preview && recall && ['met', 'maxed'].includes(recall.status)) ? 'done' : 'planned'
  const scroll = th.k > 1 ? { overflowY: 'auto', minHeight: 0 } : {}
  const gen = manifest.team?.[0]
  const ev = manifest.evaluator

  if (state === 'planned') return (
    <>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {(manifest.stack || []).map((s, i) => (
          <span key={i} style={{ background: c.chip, color: c.accent, borderRadius: '999px', padding: '3px 10px', fontSize: fs(15) }}>{s}</span>
        ))}
      </div>
      <div style={{ ...panel, flex: 1, ...scroll }}>
        <div style={{ ...label, marginBottom: '4px' }}>ÜRÜN TANIMI</div>
        <div style={{ color: c.soft, fontSize: fs(14), fontWeight: th.wBody, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{manifest.spec}</div>
      </div>
      <div style={panel}>
        <div style={{ ...label, marginBottom: '4px' }}>DEĞERLENDİRME ÖLÇÜTLERİ · biri bile eşiğin altındaysa tur kalır</div>
        {criteria.map(cr => (
          <div key={cr.id} style={{ fontSize: fs(14), lineHeight: 1.45, marginBottom: '3px' }}>
            <b style={{ color: c.ink, fontWeight: th.wBold }}>{cr.name}</b>
            <span style={{ color: c.accent, fontFamily: th.mono, fontSize: fs(13) }}> ≥ {cr.threshold}/10</span>
            <span style={{ color: c.faint }}> — {cr.description}</span>
          </div>
        ))}
      </div>
      <div style={{ color: c.mute, fontSize: fs(14), fontFamily: th.mono }}>
        üretici ({gen?.model || 'opus'}) → değerlendirici ({ev?.model || 'opus'}, Playwright) · en fazla {maxIter} tur
      </div>
      {missingProfiles.length > 0 && (
        <div style={{ color: c.bad, fontSize: fs(15) }}>⚠ Eksik ajan profilleri: {missingProfiles.join(', ')} — Ajanlar sütununa ekle ya da yeniden öner.</div>
      )}
      {recall?.status === 'running' && !preview && (
        <div style={{ color: c.warn, fontSize: fs(15), lineHeight: 1.45 }}>
          ⏸ Koşu yarıda kesildi (sunucu kapandı ya da yeniden başladı) — tur {recall.iteration + 1}/{recall.maxIterations}.
          Başla kaldığı yerden devam eder; yarım kalmış eski üretici süreci varsa önce kapatılır.
        </div>
      )}
      {recall && ['stopped', 'error'].includes(recall.status) && !preview && (
        <div style={{ color: c.warn, fontSize: fs(15) }}>
          ⏸ Önceki çalışma: tur {recall.iteration}/{recall.maxIterations} ({recall.status}
          {recall.status === 'error' && recall.lastError ? `: ${recall.lastError}` : ''}) — Başla kaldığı yerden devam eder.
        </div>
      )}
      <button
        style={{ ...btn(c.primary, c.primaryInk), opacity: missingProfiles.length || locked ? 0.45 : 1, cursor: missingProfiles.length || locked ? 'not-allowed' : 'pointer' }}
        disabled={missingProfiles.length > 0 || !!locked} onClick={ma.startLoop}
      >
        Başla → (en fazla {maxIter} üretim + değerlendirme turu)
      </button>
    </>
  )

  if (state === 'running') {
    const iter = recall?.iteration || 0
    return (
      <>
        <div style={{ position: 'relative', height: '6px', background: c.chip, borderRadius: '3px', overflow: 'hidden', flexShrink: 0 }}>
          <div style={{ width: `${Math.min(100, Math.round(iter / maxIter * 100))}%`, height: '100%', background: `linear-gradient(90deg,${c.primary},${c.accent})`, borderRadius: '3px', transition: 'width 0.4s' }} />
        </div>
        {activeTasks.map(t => (
          <div key={t.role} style={{ ...panel, border: `1px solid ${c.lineAccent}` }}>
            <span style={{ color: c.accent, fontWeight: th.wBold, fontSize: fs(16), animation: 'maPulse 1.6s infinite' }}>⚡ {ROLE_TR[t.role] || t.role}</span>
            <span style={{ color: c.soft, fontSize: fs(15) }}> → {t.task}</span>
          </div>
        ))}
        <div style={scroll}><Rounds recall={recall} criteria={criteria} th={th} fs={fs} label={label} /></div>
        {liveText && <p style={{ color: c.faint, fontSize: fs(13), margin: 0, fontFamily: th.mono, whiteSpace: 'pre-wrap' }}>{liveText}</p>}
        {recall?.usage && <div style={{ color: c.faint, fontSize: fs(13), fontFamily: th.mono }}>tüketim: {fmtUsage(recall.usage)}</div>}
        <button style={{ ...btn(c.badBg, c.bad, c.badLine), marginTop: 'auto' }} onClick={ma.stopLoop}>⏹ Durdur</button>
      </>
    )
  }

  const met = recall.status === 'met'
  return (
    <>
      <div style={{ color: met ? c.ok : c.warn, fontSize: fs(20), fontWeight: th.wBold }}>
        {met ? `✓ Bütün ölçütler eşiği geçti (tur ${recall.iteration}/${recall.maxIterations})`
          : `Tur sınırı doldu (${recall.iteration}/${recall.maxIterations}) — son puanlar aşağıda`}
      </div>
      <div style={scroll}><Rounds recall={recall} criteria={criteria} th={th} fs={fs} label={label} /></div>
      {recall?.usage && <div style={{ color: c.faint, fontSize: fs(13), fontFamily: th.mono }}>toplam tüketim: {fmtUsage(recall.usage)}</div>}
      <RoundHistory ma={ma} th={th} />
      <ChangeBox ma={ma} th={th} />
    </>
  )
}
