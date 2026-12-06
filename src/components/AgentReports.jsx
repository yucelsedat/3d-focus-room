import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore'

// Subagent rapor penceresi (salt okunur): subagent'ın Kodcu'ya döndürdüğü her rapor,
// en yenisi üstte. Subagent görev bitince kaybolur; soru Kodcu'ya alıntıyla gider.
// Rapor metni düz metin basılır — web'den gelen içerik HTML olarak yorumlanmasın.
export function AgentReports({ target, active, room }) {
  const slash = target.indexOf('/')
  const mediaId = target.slice(0, slash)
  const agent = target.slice(slash + 1)
  const unread = useStore(s => s.agentReportUnread[mediaId]?.[agent] || 0)
  const [reports, setReports] = useState(null)
  const [error, setError] = useState('')

  // Pencere açıkken yeni rapor gelirse (unread artar) listeyi tazele ve okundu say.
  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    fetch(`/api/roomsession/${mediaId}/reports?agent=${encodeURIComponent(agent)}`)
      .then(response => response.json())
      .then(data => {
        if (cancelled) return
        if (data.error) { setError(data.error); return }
        setReports(data.reports)
        useStore.getState().clearAgentReportUnread(mediaId, agent)
        fetch(`/api/roomsession/${mediaId}/reports/read`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent }),
        }).catch(() => {})
      })
      .catch(() => { if (!cancelled) setError('Raporlar yüklenemedi') })
    return () => { cancelled = true }
  }, [mediaId, agent, active, unread])

  const askKodcu = (report) => {
    const quote = report.content.split('\n').slice(0, 12).map(line => `> ${line}`).join('\n')
    const store = useStore.getState()
    store.requestKodcuDraft(mediaId, `${agent} raporu${report.task ? ` (${report.task})` : ''}:\n${quote}\n\n`)
    store.openAgentChat('Kodcu', mediaId, 'kodcu', room)
  }

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {error && <p style={{ margin: 0, color: '#fca5a5', font: '600 13px "DM Sans", system-ui, sans-serif' }}>{error}</p>}
      {!error && !reports && <p style={{ margin: 0, color: '#94a3b8', font: '13px "DM Sans", system-ui, sans-serif' }}>Raporlar yükleniyor…</p>}
      {reports?.length === 0 && (
        <p style={{ margin: 0, color: '#94a3b8', font: '13px/1.6 "DM Sans", system-ui, sans-serif' }}>
          {agent} henüz bir görev bitirmedi. Kodcu ona iş verdiğinde, bitirdiği her görevin raporu burada görünür.
        </p>
      )}
      {reports?.map(report => (
        <article key={report.id} style={{ border: `1px solid ${report.read ? '#26364c' : '#2563eb'}`, borderRadius: 10, background: '#111a2b', overflow: 'hidden' }}>
          <header style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '10px 14px', borderBottom: '1px solid #26364c' }}>
            <strong style={{ flex: 1, minWidth: 0, color: '#f1f5f9', font: '800 14px "DM Sans", system-ui, sans-serif' }}>{report.task || 'Görev'}</strong>
            <time style={{ color: '#94a3b8', font: '200 12px "DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap' }}>
              {new Date(`${String(report.createdAt).replace(' ', 'T')}${String(report.createdAt).includes('Z') ? '' : 'Z'}`).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}
            </time>
          </header>
          <div style={{ padding: '12px 14px', color: '#dbeafe', font: '13px/1.6 "JetBrains Mono", ui-monospace, monospace', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{report.content}</div>
          <footer style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 14px 12px' }}>
            <button type="button" onClick={() => askKodcu(report)} style={{ height: 30, padding: '0 12px', border: '1px solid #2dd4bf66', borderRadius: 6, color: '#99f6e4', background: '#0f766e33', font: '700 12px "DM Sans", system-ui, sans-serif', cursor: 'pointer' }}>
              Kodcu'ya sor
            </button>
          </footer>
        </article>
      ))}
    </div>
  )
}
