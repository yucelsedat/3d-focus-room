import React from 'react'
import { ChangeBox, RoundHeader, RoundHistory } from './RoundsPanel'
import { HarnessPanel } from './HarnessPanel'

// Temalar ve keyframe'ler: ./maTheme.js

// MultiAgent gövdesi (draft → planned → running → done) ve üst kontroller; useMultiAgent'ın
// döndürdüğü `ma` ile çalışır. Tema iki yerde farklı: eski tile (mor, 200 px/birim) ve
// Agent Setups sütunu (teal, 160 px/birim, Fraunces/DM Sans). `locked` → ortam onaylı
// değil: fikir yazılabilir ama Ekip Kur / Başlat kapalı (sunucu da aynı kapıyı uygular).

const ROLE_PALETTE = ['#60a5fa', '#4ade80', '#f59e0b', '#c084fc', '#f87171', '#2dd4bf']
const roleColor = (role) => {
  let n = 0
  for (const c of String(role)) n = (n + c.charCodeAt(0)) % ROLE_PALETTE.length
  return ROLE_PALETTE[n]
}

const fmtUsage = (u) =>
  `~${Math.round((u.output || 0) / 1000)}k üretim · ~${Math.round(((u.cacheRead || 0) + (u.cacheWrite || 0) + (u.input || 0)) / 1000)}k bağlam · ${u.calls} çağrı`

const btnStyle = (th, bg, fg, border) => ({
  padding: `${Math.round(10 * th.k)}px ${Math.round(14 * th.k)}px`, borderRadius: '8px', fontSize: `${Math.round(18 * th.k)}px`,
  fontWeight: th.wBold, fontFamily: th.font, cursor: 'pointer', border: `1px solid ${border || bg}`, background: bg, color: fg, pointerEvents: 'auto',
})

// Üst şerit kontrolleri: iterasyon / tamamlandı rozeti, ekip demosu, ekip görünürlüğü.
export function MultiAgentControls({ ma, th }) {
  const { c } = th
  const fs = (n) => `${Math.round(n * th.k)}px`
  const small = { padding: `${Math.round(4 * th.k)}px ${Math.round(10 * th.k)}px`, fontSize: fs(15) }
  const iter = ma.recall?.iteration || 0
  const maxIter = ma.recall?.maxIterations || ma.manifest?.maxIterations || 8
  return (
    <>
      {ma.uiState === 'running' && (
        <span style={{ color: c.accent2, fontSize: fs(17), fontFamily: th.mono, animation: 'maPulse 1.6s infinite' }}>iter {iter + 1}/{maxIter}</span>
      )}
      {ma.uiState === 'done' && <span style={{ color: c.ok, fontSize: fs(18), fontWeight: th.wBold }}>✓ tamamlandı</span>}
      {!ma.running && !ma.phase && (
        <button
          onClick={(e) => { e.stopPropagation(); ma.toggleDemo() }}
          title="Ekibin nasıl çalıştığını token harcamadan izle"
          style={{ ...btnStyle(th, ma.demo ? c.badBg : c.panel, ma.demo ? c.bad : c.accent2, ma.demo ? c.badLine : c.lineAccent), ...small }}
        >
          {ma.demo ? '■ Demoyu bitir' : '▶ Ekip demosu'}
        </button>
      )}
      <button
        onClick={(e) => { e.stopPropagation(); ma.setCrewVisible(!ma.showCrew) }}
        title={ma.showCrew ? 'Oda ekibini gizle' : 'Oda ekibini göster'}
        style={{ ...btnStyle(th, c.panel, ma.showCrew ? c.accent : c.dim, c.lineAccent), ...small }}
      >
        {ma.showCrew ? '👥 Ekip' : '👥 Gizli'}
      </button>
    </>
  )
}

// envMode (Agent Setups sütunu): fikir ve plan ortamdan gelir — fikir kutusu, Ekip Kur,
// Yeniden planla ve Yeni Proje yok; yalnız plan önizlemesi + Başla. `preview`: kaydedilmemiş
// öneri planı (Başla kilitliyken de görünsün diye).
export function MultiAgentBody({ ma, th, locked = null, envMode = false, preview = null }) {
  const { c } = th
  const fs = (n) => `${Math.round(n * th.k)}px`
  const btn = (bg, fg, border) => btnStyle(th, bg, fg, border)
  const stopKeys = (e) => e.stopPropagation()
  const { recall, phase, activeTasks, liveText, missingProfiles } = ma
  const manifest = (envMode && preview && !ma.running) ? preview : ma.manifest
  // Değişiklik turları yalnız envMode'da ve kaydedilmemiş ortam önizlemesi yokken.
  const rounds = envMode && !preview
  const round = rounds ? ma.round : null
  const roundPending = round?.status === 'planned'
  const undone = round?.status === 'undone'
  // Planlayıcı → üretici → değerlendirici planı: kendi görünümü (değişiklik turu koşarken değil).
  const harness = envMode && !!manifest?.harness && !(round && round.n > 0 && (roundPending || ma.running))
  const uiState = harness ? 'harness' : envMode && !ma.running
    ? (roundPending ? 'planned' : (recall?.status === 'met' || undone) && !preview ? 'done' : manifest ? 'planned' : 'empty')
    : ma.uiState
  // Durmuş/tavanı dolmuş/hatalı koşudan sonra da değişiklik istenebilir (devam yerine).
  const stalled = rounds && !roundPending && recall && ['stopped', 'maxed', 'error'].includes(recall.status)
  const tasks = recall?.tasks || []
  const doneCount = tasks.filter(t => t.status === 'done').length
  const iter = recall?.iteration || 0
  const maxIter = recall?.maxIterations || manifest?.maxIterations || 8
  const phaseLabel = phase === 'architecting' ? 'Mimar ekibi kuruyor…'
    : phase === 'orchestrating' ? 'Orkestratör sıradaki görevi seçiyor…'
    : phase === 'verifying' ? 'Bağımsız doğrulayıcı hedefi denetliyor…'
    : phase === 'working' ? 'Worker çalışıyor…' : null
  const panel = { background: c.panel, border: `1px solid ${c.line}`, borderRadius: '8px', padding: `${Math.round(8 * th.k)}px ${Math.round(12 * th.k)}px` }
  const label = { color: c.faint, fontSize: fs(14), fontFamily: th.mono, letterSpacing: '0.04em' }

  return (
    <>
      {ma.error && (
        <div style={{ padding: '6px 12px', background: 'rgba(248,113,113,0.12)', border: `1px solid ${c.badLine}`, borderRadius: 8, color: c.bad, fontSize: fs(16) }}>
          ⚠ {ma.error}
        </div>
      )}
      {locked && (
        <div style={{ padding: '8px 12px', border: `1px solid ${c.warn}55`, borderRadius: 8, color: c.warn, fontSize: fs(15), fontWeight: th.wBold, lineHeight: 1.4 }}>
          ⛔ {locked}
        </div>
      )}

      {uiState === 'harness' && (
        <HarnessPanel ma={ma} th={th} manifest={manifest} locked={locked} preview={preview} btn={btn} panel={panel} label={label} />
      )}

      {/* EMPTY (envMode) — plan henüz yok */}
      {uiState === 'empty' && (
        <p style={{ color: c.mute, fontSize: fs(17), fontWeight: th.wBody, margin: 0, lineHeight: 1.55 }}>
          <b style={{ color: c.accent, fontWeight: th.wBold }}>Fikir</b> sütununa projeni yaz ve <b style={{ color: c.accent, fontWeight: th.wBold }}>Ortamı öner →</b> de:
          ürün tanımı ve değerlendirme ölçütleri burada, üretici ile değerlendirici <b style={{ color: c.ink, fontWeight: th.wBold }}>Ajanlar</b> sütununda belirir.
          İnceleyip <b style={{ color: c.ink, fontWeight: th.wBold }}>Kaydet ve onayla</b> dedikten sonra <b style={{ color: c.accent, fontWeight: th.wBold }}>Başla</b> üretim ↔ değerlendirme turlarını çalıştırır.
        </p>
      )}

      {/* DRAFT — fikir girişi */}
      {uiState === 'draft' && (
        <>
          <p style={{ color: c.mute, fontSize: fs(17), fontWeight: th.wBody, margin: 0, lineHeight: 1.5 }}>
            Proje fikrini yaz; <b style={{ color: c.accent, fontWeight: th.wBold }}>mimar</b> stack'i ve ajan ekibini belirlesin.
            Ekip, hedef doğrulanana kadar projeyi otonom geliştirir.
          </p>
          <textarea
            value={ma.idea}
            onChange={e => ma.setIdea(e.target.value)}
            onKeyDown={stopKeys}
            placeholder="ör. Kitap okuma alışkanlığımı takip eden basit bir web uygulaması: kitap ekle, günlük sayfa gir, haftalık grafik göster"
            rows={5}
            disabled={phase === 'architecting'}
            style={{
              width: '100%', boxSizing: 'border-box', background: c.panel, border: `1px solid ${c.lineAccent}`, fontFamily: th.font,
              color: c.ink, borderRadius: '8px', padding: '10px 12px', fontSize: fs(17), fontWeight: th.wBody, resize: 'none', pointerEvents: 'auto',
              ...(th.k > 1 ? { flex: 1, minHeight: 0 } : {}), outline: 'none',
            }}
          />
          {phase === 'architecting' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ position: 'relative', height: '4px', background: c.chip, borderRadius: '2px', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', top: 0, width: '35%', height: '100%', background: c.accent2, borderRadius: '2px', animation: 'maBar 1.4s linear infinite' }} />
              </div>
              <p style={{ color: c.accent2, fontSize: fs(16), margin: 0 }}>🏛 Mimar ekibi kuruyor… (opus, tek sefer)</p>
              {liveText && <p style={{ color: c.faint, fontSize: fs(14), margin: 0, fontFamily: th.mono, whiteSpace: 'pre-wrap' }}>{liveText}</p>}
            </div>
          ) : (
            <button
              style={{ ...btn(c.primary, c.primaryInk), opacity: !ma.idea.trim() || locked ? 0.45 : 1, cursor: !ma.idea.trim() || locked ? 'not-allowed' : 'pointer' }}
              disabled={!ma.idea.trim() || !!locked} onClick={ma.buildTeam}
            >
              Ekip Kur →
            </button>
          )}
        </>
      )}

      {/* PLANNED — manifest kartları */}
      {uiState === 'planned' && manifest && (
        <>
          {roundPending && <RoundHeader ma={ma} th={th} />}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {(manifest.stack || []).map((s, i) => (
              <span key={i} style={{ background: c.chip, color: c.accent, borderRadius: '999px', padding: '3px 10px', fontSize: fs(15) }}>{s}</span>
            ))}
          </div>
          <div style={panel}>
            <div style={{ ...label, marginBottom: '3px' }}>DOĞRULANABİLİR HEDEF</div>
            <div style={{ color: c.ink, fontSize: fs(16), fontWeight: th.wBody, lineHeight: 1.45 }}>{manifest.goal}</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', ...(th.k > 1 ? { overflowY: 'auto', minHeight: 0 } : {}) }}>
            {manifest.team.map((m, i) => (
              <div key={i} style={{ background: c.panel, border: `1px solid ${roleColor(m.role)}33`, borderRadius: '8px', padding: '8px 10px' }}>
                <div style={{ color: roleColor(m.role), fontWeight: th.wBold, fontSize: fs(16) }}>{m.role}</div>
                <div style={{ color: c.faint, fontSize: fs(13), fontFamily: th.mono, marginBottom: '4px' }}>{m.agentProfile} · {m.model}</div>
                {m.tasks.map((t, j) => (
                  <div key={j} style={{ color: c.soft, fontSize: fs(14), fontWeight: th.wBody, lineHeight: 1.4 }}>
                    ○ {typeof t === 'string' ? t : <>{t.id && <span style={{ color: c.faint, fontSize: fs(12) }}>{t.id}</span>} {t.text}<ToolTags t={t} th={th} fs={fs} /></>}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {missingProfiles.length > 0 && (
            <div style={{ color: c.bad, fontSize: fs(15) }}>
              ⚠ Eksik agent profilleri: {missingProfiles.join(', ')} — .claude/agents/ altına ekle.
            </div>
          )}
          {recall && ['stopped', 'maxed', 'error'].includes(recall.status) && (
            <div style={{ color: c.warn, fontSize: fs(15) }}>
              ⏸ Önceki çalışma: iter {recall.iteration}/{recall.maxIterations} ({recall.status}
              {recall.status === 'error' && recall.lastError ? `: ${recall.lastError}` : ''}) — Başlat kaldığı yerden devam eder.
            </div>
          )}
          <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
            {!envMode && <button style={btn(c.panel, c.mute, c.line)} onClick={() => ma.setReplan(true)}>← Yeniden planla</button>}
            <button
              style={{ ...btn(c.primary, c.primaryInk), flex: 1, opacity: missingProfiles.length || locked ? 0.45 : 1, cursor: missingProfiles.length || locked ? 'not-allowed' : 'pointer' }}
              disabled={missingProfiles.length > 0 || !!locked}
              onClick={ma.startLoop}
            >
              {roundPending ? (round.scale === 'team' ? 'Onayla ve Başla →' : 'Uygula →') : envMode ? 'Başla →' : 'Başlat →'} ({manifest.maxIterations} iterasyon)
            </button>
          </div>
          {stalled && <RoundHistory ma={ma} th={th} />}
          {stalled && <ChangeBox ma={ma} th={th} />}
        </>
      )}

      {/* RUNNING — ilerleme */}
      {uiState === 'running' && (
        <>
          {round && round.n > 0 && (
            <div style={{ color: c.soft, fontSize: fs(15), fontWeight: th.wBody, lineHeight: 1.4 }}>
              <span style={{ ...label, marginRight: 6 }}>TUR {round.n}</span>{round.request}
            </div>
          )}
          <div style={{ position: 'relative', height: '6px', background: c.chip, borderRadius: '3px', overflow: 'hidden', flexShrink: 0 }}>
            <div style={{ width: `${Math.min(100, Math.round(iter / maxIter * 100))}%`, height: '100%', background: `linear-gradient(90deg,${c.primary},${c.accent})`, borderRadius: '3px', transition: 'width 0.4s' }} />
          </div>
          {phaseLabel && (
            <div style={{ color: c.accent2, fontSize: fs(16), animation: 'maPulse 1.6s infinite' }}>
              {phase === 'working' && activeTasks.length
                ? `⚡ ${activeTasks.map(a => a.role).join(' + ')} çalışıyor${activeTasks.length > 1 ? ' (paralel)' : ''}…`
                : phaseLabel}
            </div>
          )}
          {activeTasks.map(activeTask => (
            <div key={activeTask.role} style={{ ...panel, border: `1px solid ${roleColor(activeTask.role)}55` }}>
              <span style={{ color: roleColor(activeTask.role), fontWeight: th.wBold, fontSize: fs(16) }}>{activeTask.role}</span>
              <span style={{ color: c.soft, fontSize: fs(15) }}> → {activeTask.conflict ? 'birleştirme çakışmasını çözüyor' : activeTask.task}</span>
            </div>
          ))}
          {tasks.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', ...(th.k > 1 ? { overflowY: 'auto', minHeight: 0 } : {}) }}>
              <div style={label}>GÖREVLER ({doneCount}/{tasks.length})</div>
              {tasks.map((t, i) => {
                const isActive = t.status === 'pending' && activeTasks.some(activeTask =>
                  t.id && activeTask.taskId
                    ? t.id === activeTask.taskId
                    : t.role === activeTask.role && (t.task === activeTask.task || activeTask.task.includes(t.task))
                )
                return (
                  <div key={i} style={{ fontSize: fs(15), lineHeight: 1.5, color: t.status === 'done' ? c.ok : isActive ? c.warn : c.faint }}>
                    {t.status === 'done' ? '✅' : isActive ? '⚡' : '○'}{' '}
                    <span style={{ color: roleColor(t.role) }}>[{t.role}]</span> {t.task}<ToolTags t={t} th={th} fs={fs} />
                  </div>
                )
              })}
            </div>
          )}
          {liveText && (
            <p style={{ color: c.faint, fontSize: fs(13), margin: 0, fontFamily: th.mono, whiteSpace: 'pre-wrap' }}>{liveText}</p>
          )}
          {recall?.usage && <div style={{ color: c.faint, fontSize: fs(13), fontFamily: th.mono }}>tüketim: {fmtUsage(recall.usage)}</div>}
          <button style={{ ...btn(c.badBg, c.bad, c.badLine), marginTop: 'auto' }} onClick={ma.stopLoop}>⏹ Durdur</button>
        </>
      )}

      {/* DONE — tamamlandı */}
      {uiState === 'done' && (
        <>
          {undone ? (
            <div style={{ color: c.mute, fontSize: fs(20), fontWeight: th.wBold }}>
              ↩ Tur {round.n} geri alındı — dosyalar tur öncesine döndü
            </div>
          ) : (
            <div style={{ color: c.ok, fontSize: fs(20), fontWeight: th.wBold }}>
              ✓ {round && round.n > 0 ? `Tur ${round.n} tamamlandı` : 'Proje tamamlandı'} (iter {recall?.iteration}/{recall?.maxIterations})
            </div>
          )}
          {round && round.n > 0 && (
            <div style={{ color: c.ink, fontSize: fs(16), fontWeight: th.wBody, lineHeight: 1.4, textDecoration: undone ? 'line-through' : 'none' }}>{round.request}</div>
          )}
          {!undone && recall?.lastCheck?.reason && (
            <div style={{ color: c.soft, fontSize: fs(15), fontWeight: th.wBody, lineHeight: 1.5 }}>{recall.lastCheck.reason}</div>
          )}
          {!undone && recall?.review && (
            <div style={{ ...panel, ...(th.k > 1 ? { overflowY: 'auto', minHeight: 0 } : {}) }}>
              <div style={{ ...label, marginBottom: '4px' }}>CODE REVIEW ÖZETİ</div>
              <div style={{ color: c.review, fontSize: fs(15), fontWeight: th.wBody, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{recall.review}</div>
            </div>
          )}
          {!undone && tasks.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
              {tasks.map((t, i) => (
                <div key={i} style={{ fontSize: fs(14), color: c.ok }}>
                  ✅ <span style={{ color: roleColor(t.role) }}>[{t.role}]</span> {t.task}<ToolTags t={t} th={th} fs={fs} />
                </div>
              ))}
            </div>
          )}
          {!undone && recall?.usage && <div style={{ color: c.faint, fontSize: fs(13), fontFamily: th.mono }}>toplam tüketim: {fmtUsage(recall.usage)}</div>}
          {rounds && <RoundHistory ma={ma} th={th} />}
          {envMode
            ? (rounds
              ? <ChangeBox ma={ma} th={th} />
              : <div style={{ color: c.faint, fontSize: fs(14), marginTop: 'auto' }}>Kaydedilmemiş ortam değişikliği var — kaydedince yeni plan sıfırdan başlar.</div>)
            : <button style={{ ...btn(c.primary, c.primaryInk), marginTop: 'auto' }} onClick={() => ma.setReplan(true)}>Yeni Proje</button>}
        </>
      )}
    </>
  )
}

// Görevin skill/MCP'leri: atanan (soluk) → çağrıldı (✓ yeşil); atanmadan çağrılan (+) ayrıca.
// İsabet ölçümü: önerici neyi atadı, worker neyi gerçekten kullandı.
function ToolTags({ t, th, fs }) {
  const c = th.c
  const used = t.used || {}
  const items = []
  for (const [kind, sym] of [['skills', '⚑'], ['mcp', '⌁']]) {
    const assigned = t[kind] || [], u = used[kind] || []
    for (const x of assigned) items.push({ key: `${kind}:${x}`, text: `${sym} ${x}`, on: u.includes(x), extra: false })
    for (const x of u) if (!assigned.includes(x)) items.push({ key: `${kind}+${x}`, text: `${sym} ${x}`, on: true, extra: true })
  }
  // Görev bazlı model (önerici rolün modelinden farklı atadıysa) — rol başlığındaki modeli ezer.
  const model = typeof t.model === 'string' ? t.model.split(' ')[0] : null
  if (!items.length && !model) return null
  return (
    <span style={{ display: 'inline-flex', gap: '4px', flexWrap: 'wrap', marginLeft: '6px', verticalAlign: 'middle' }}>
      {model && (
        <span title="bu görev rolden farklı modelle koşar" style={{ fontFamily: th.mono, fontSize: fs(11), padding: '0 6px',
          borderRadius: '999px', lineHeight: 1.6, border: `1px solid ${c.accent}`, color: c.accent, fontWeight: th.wBold }}>
          {model}
        </span>
      )}
      {items.map(it => (
        <span key={it.key} title={it.extra ? 'atanmadan çağrıldı' : it.on ? 'atandı ve çağrıldı' : 'atandı, henüz çağrılmadı'}
          style={{ fontFamily: th.mono, fontSize: fs(11), padding: '0 6px', borderRadius: '999px', lineHeight: 1.6,
            border: `1px solid ${it.on ? c.ok : c.line}`, color: it.on ? c.ok : c.faint }}>
          {it.text}{it.on ? (it.extra ? ' +' : ' ✓') : ''}
        </span>
      ))}
    </span>
  )
}
