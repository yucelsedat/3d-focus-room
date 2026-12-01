import fs from 'fs'

// Sunucu (ya da içinde koştuğu terminal kapsamı) öldürülünce detached başlatılmış claude
// süreçleri sahipsiz kalıp çalışmayı sürdürür (2026-12-01: systemd-oomd terminal kapsamını
// öldürdü; üretici sahipsiz yazmaya devam etti, yeni Başla aynı oturumla İKİNCİ üreticiyi açtı).
// Aynı klasörde yeni oturum süreci doğmadan önce, ebeveyni init/systemd olan kalıcı
// (stream-json girdili) claude süreçleri kapatılır. Ebeveyni yaşayanlara (bu sunucunun kendi
// çocukları, VS Code vb.) dokunulmaz. Yalnız Linux.
export function killOrphanSessionsIn(cwd, { exclude = [] } = {}) {
  if (process.platform !== 'linux') return []
  let target
  try { target = fs.realpathSync(cwd) } catch { return [] }
  const killed = []
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d) || Number(d) === process.pid || exclude.includes(Number(d))) continue
    try {
      const cmd = fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0')
      if (!/(^|\/)claude$/.test(cmd[0] || '') || cmd[cmd.indexOf('--input-format') + 1] !== 'stream-json') continue
      if (fs.readlinkSync(`/proc/${d}/cwd`) !== target) continue
      const ppid = Number(fs.readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ')[1])
      if (ppid !== 1 && !/systemd/.test(fs.readFileSync(`/proc/${ppid}/cmdline`, 'utf8'))) continue
      try { process.kill(-Number(d), 'SIGTERM') } catch { process.kill(Number(d), 'SIGTERM') }   // detached → kendi grubu (MCP çocuklarıyla)
      killed.push(Number(d))
    } catch {}
  }
  if (killed.length) console.error(`[persist] sahipsiz oturum süreçleri kapatıldı (${target}): ${killed.join(', ')}`)
  return killed
}
