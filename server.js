import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import os from 'os';
import cors from 'cors';
import net from 'net';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { once } from 'events';
import { randomUUID, createHash } from 'crypto';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@prisma/client';
import { ROOM_CONFIGS, getDoorInstanceIds, encodeWallId, decodeWallId, defaultFloorTexture } from './src/utils/roomConfig.js';
import { getGifFrames } from './server/gifFrames.js';
import * as Quota from './server/quotaLedger.js';
// Aşama 2: tüm claude spawn argv/env'leri tek kaynaktan (server/sessions/spawnProfiles.js).
import * as Spawn from './server/sessions/spawnProfiles.js';
import { killOrphanSessionsIn } from './server/sessions/orphans.js';
import { cliModel, VERIFY_MODEL, PARTIAL_STREAM_TILES } from './server/sessions/spawnProfiles.js';
import { libIdsIn, registerLibraryRoutes, sweepRoomBooks } from './server/library.js';
import { registerCityRoutes, syncCityRoomDisconnect, syncCityRoomName, syncCityRoomParent } from './server/city.js';
import { disconnectRoomPair } from './server/roomRelationships.js';
import { deleteRooms } from './server/roomDeletion.js';
import { restoreCityRoomDiagrams } from './server/cityRoomMove.js';
import * as maGit from './server/maGit.js';
import * as RoomEnv from './server/roomEnv.js';
import * as Rounds from './server/maRounds.js';
import * as Harness from './server/harness.js';
import { startApp, playwrightMcpServer } from './server/harnessApp.js';
import { agentModelOf, agentEffortOf, AGENT_MODELS, DEFAULT_AGENT_MODEL } from './src/utils/roomEnv.js';
import { normalizeTaskGraph, pickWave } from './server/maGraph.js';
import { sanitizeTimeline, createEmptyTimeline, sanitizeTimelineName, noteToText, itemAssetUrls, TL_LIMITS } from './src/utils/timelineModel.js';
import { normalizeEffortSetting, isEffortLevel } from './src/utils/effort.js';
import { DEFAULT_MODEL } from './src/utils/models.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename).replace('/src/server', '');

// ─── Prisma ───────────────────────────────────────────────────────────────────
const DB_PATH = path.join(__dirname, 'prisma/dev.db');
const adapter = new PrismaBetterSqlite3({ url: 'file:' + DB_PATH });
const prisma = new PrismaClient({ adapter });

// Serialize media row → frontend shape (position/rotation arrays, id as number)
function serializeMedia(m) {
  return {
    id: Number(m.id),
    tileId: m.tileId,
    type: m.type,
    url: m.url ?? undefined,
    content: m.content ?? undefined,
    width: m.width,
    height: m.height,
    position: [m.posX, m.posY, m.posZ],
    rotation: [m.rotX, m.rotY, m.rotZ, m.rotOrder],
    syncGroupId: m.syncGroupId ?? undefined,
    syncCount: m.syncCount ?? undefined,
  };
}

// ─── Sync-kopya (senkron canvas) yardımcıları ─────────────────────────────────
// Aynı syncGroupId'yi taşıyan canvas satırları ortak items/bg paylaşır; varlık
// dosyaları (resim/mp3/pdf) grup içinde ortaktır, bu yüzden silme referans bilinçlidir.

// Satırlara grup üye sayısını (syncCount) ekleyip serialize eder — tek groupBy sorgusu.
async function serializeWithSync(rows) {
  const gids = [...new Set(rows.map(m => m.syncGroupId).filter(Boolean))];
  const counts = new Map();
  if (gids.length) {
    const grouped = await prisma.media.groupBy({ by: ['syncGroupId'], where: { syncGroupId: { in: gids } }, _count: { _all: true } });
    for (const g of grouped) counts.set(g.syncGroupId, g._count._all);
  }
  return rows.map(m => serializeMedia({ ...m, syncCount: m.syncGroupId ? counts.get(m.syncGroupId) : undefined }));
}

// Tek üyesi kalan grupların bağını çöz. groupIds verilmezse tüm gruplar taranır.
// Dönüş: grubu çözülen (artık senkronsuz) satırların id'leri.
async function cleanupSyncGroups(groupIds) {
  const where = groupIds ? { syncGroupId: { in: groupIds.filter(Boolean) } } : { syncGroupId: { not: null } };
  if (groupIds && !groupIds.filter(Boolean).length) return [];
  const grouped = await prisma.media.groupBy({ by: ['syncGroupId'], where, _count: { _all: true } });
  const lonely = grouped.filter(g => g._count._all < 2).map(g => g.syncGroupId);
  if (!lonely.length) return [];
  const rows = await prisma.media.findMany({ where: { syncGroupId: { in: lonely } }, select: { id: true } });
  await prisma.media.updateMany({ where: { syncGroupId: { in: lonely } }, data: { syncGroupId: null } });
  return rows.map(r => r.id);
}

// İçerik JSON'undan gelen /uploads yollarını sil. Yol public/uploads dışına
// çıkıyorsa (../ ile) dokunulmaz: içerik istemciden gelir, güvenilmez.
const UPLOADS_ROOT = path.join(__dirname, 'public', 'uploads') + path.sep;
function unlinkUploads(urls) {
  for (const url of urls) {
    const fp = path.resolve(path.join(__dirname, 'public', url));
    if (!fp.startsWith(UPLOADS_ROOT)) continue;
    try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
  }
}

// /uploads altındaki dosyayı yeni adla çoğalt (clone / senkron ayırma).
function copyUpload(srcUrl) {
  if (!srcUrl?.startsWith('/uploads/')) return srcUrl;
  const srcPath = path.join(__dirname, 'public', srcUrl);
  if (!fs.existsSync(srcPath)) return srcUrl;
  const ext = path.extname(srcUrl);
  const dir = path.dirname(srcUrl);
  const newFilename = `clone-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
  fs.copyFileSync(srcPath, path.join(__dirname, 'public', dir, newFilename));
  return `${dir}/${newFilename}`;
}

// Canvas içeriğindeki öğe dosyalarını (url + coverUrl) çoğaltıp yeni içerik döndür.
function copyCanvasAssets(content) {
  if (!content) return content;
  try {
    const parsed = JSON.parse(content);
    const items = (parsed.items || []).map(ci => ({
      ...ci,
      ...(ci.url ? { url: copyUpload(ci.url) } : {}),
      ...(ci.coverUrl ? { coverUrl: copyUpload(ci.coverUrl) } : {}),
      ...(ci.type === 'note' && Array.isArray(ci.images) ? { images: ci.images.map(copyUpload) } : {}),
    }));
    return JSON.stringify({ ...parsed, items });
  } catch { return content; }
}

// ─── Express setup ────────────────────────────────────────────────────────────
const app = express();
const port = Number(process.env.PORT) || 5001;

app.use(cors());
// Büyük gövdeler 100 kB varsayılanını aşabilir. Global parser'dan ÖNCE bağlanmalı: gövde burada
// okununca global parser isteği atlar (req._body).
app.use('/api/timelines', express.json({ limit: '5mb' }));
// Kitaplık blokları uzun Markdown taşıyabilir
app.use('/api/library', express.json({ limit: '5mb' }));
app.use(express.json());

// Kitaplık (all-books): ana sayfanın defterleri — server/library.js
registerLibraryRoutes(app, prisma);

// Yüklenen dosyaları (kapak görselleri, medya) statik olarak sun.
// Kart kodu API + coverImage ile bu URL'lere doğrudan istek atıyor;
// bu olmadan /uploads/... 404 döner ve kapak resmi siyah görünür.
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));

// Kimlik yoklaması: mobil uygulama yerel ağı tararken (focus-room-mobile reposu: src/api/discovery.js)
// 5001 portunda gerçekten bu sunucunun olduğunu buradan anlar.
app.get('/api/ping', (req, res) => {
  res.json({ app: 'focus-room', ok: true });
});

// GIF kareleri (mobil istemci için): expo-gl GIF oynatamaz. GIF bir kez çözülür,
// her kare public/uploads/gif-frames/<key>/ altına ayrı dosya olarak yazılır.
// Üretim arka planda sürer; yanıttaki `ready` o ana kadar hazır kare sayısıdır.
// ?src=/uploads/... — yalnız uploads klasörü içi kabul edilir (bkz. server/gifFrames.js).
app.get('/api/gif-frames', async (req, res) => {
  try {
    res.json(await getGifFrames(path.join(__dirname, 'public'), String(req.query.src || '')));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Ensure upload dirs exist
const ensureDir = (dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};
ensureDir('public/uploads/images');
ensureDir('public/uploads/videos');
ensureDir('public/uploads/slides');
ensureDir('public/uploads/audio');
ensureDir('public/uploads/pdf');

// ─── Active room ──────────────────────────────────────────────────────────────
let activeRoomId   = 'default';
let activeRoomType = 'room';

// /canvas sayfasının canvas'ı sıradan bir Media satırıdır (kopyala/kes/senkron aynı
// hattan çalışsın diye); Media.roomId zorunlu olduğundan gizli bir sistem odasında durur.
// Bu oda oda listelerinde görünmez ve aktifleştirilemez.
const CANVAS_PAGE_ROOM_ID = '__canvas_page__';
const VISIBLE_ROOMS = { id: { not: CANVAS_PAGE_ROOM_ID } };

// ─── AI Session tracking ─────────────────────────────────────────────────────
// Use standalone claude CLI (not CLAUDE_CODE_EXECPATH which is the VS Code extension's
// internal binary and doesn't work when spawned outside the VS Code context)
const CLAUDE_CLI = (() => {
  const candidates = [
    '/home/sedat/.local/bin/claude',
    process.env.CLAUDE_CODE_EXECPATH,
    'claude',
  ]
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c
  }
  return 'claude'
})()

// ─── MCP profilleri: session tipine göre izole edilmiş MCP kapsamı ────────────
// roomchat     → context7 + exa + tavily  (araştırma odaklı sohbet)
// roomsession  → context7 only            (proje/kod asistanı)
// ai-session   → context7 only            (standalone sohbet tile)
// bluprint     → --strict-mcp-config      (minimal; sadece dosya/proje analizi)
// verify       → --strict-mcp-config      (ucuz doğrulama ajanı, MCP yük istemez)
// API key repoya girmesin diye tüm ayarlar global ~/.claude.json'dan okunur.
const MIN_MCP_PATH      = path.join(os.tmpdir(), 'focus-room-min-mcp.json')
const ROOMCHAT_MCP_PATH = path.join(os.tmpdir(), 'focus-room-roomchat-mcp.json')
const _NO_MCP = ['--strict-mcp-config']
const _MCP_PROFILES = (() => {
  try {
    const globalCfg = path.join(os.homedir(), '.claude.json')
    const cfg = JSON.parse(fs.readFileSync(globalCfg, 'utf8'))
    const servers = cfg.mcpServers || {}
    const ctx7 = servers.context7
    if (!ctx7) {
      console.error('[mcp] context7 bulunamadı, tüm profiller MCP kapalı başlıyor')
      return { roomchat: _NO_MCP, default: _NO_MCP }
    }
    // context7 only → roomsession, ai-session
    fs.writeFileSync(MIN_MCP_PATH, JSON.stringify({ mcpServers: { context7: ctx7 } }))
    const defaultArgs = ['--strict-mcp-config', '--mcp-config', MIN_MCP_PATH]
    // context7 + exa + tavily → roomchat
    const roomchatServers = { context7: ctx7 }
    if (servers.exa)    roomchatServers.exa    = servers.exa
    if (servers.tavily) roomchatServers.tavily = servers.tavily
    fs.writeFileSync(ROOMCHAT_MCP_PATH, JSON.stringify({ mcpServers: roomchatServers }))
    const roomchatArgs = ['--strict-mcp-config', '--mcp-config', ROOMCHAT_MCP_PATH]
    console.error(`[mcp] profiller: roomchat=[ctx7+exa+tavily], default=[ctx7], bluprint/verify=[kapalı]`)
    return { roomchat: roomchatArgs, default: defaultArgs }
  } catch (err) {
    console.error('[mcp] MCP profilleri hazırlanamadı, tüm MCP kapatılıyor:', err.message)
    return { roomchat: _NO_MCP, default: _NO_MCP }
  }
})()
// type: 'roomchat' | 'roomsession' | 'bluprint' | 'verify' | 'ai-session'
//       | 'architect' | 'orchestrate' (multiagent tek-atış ajanları — MCP yükü istemez)
//       | 'multiagent' (worker'lar — kod yazan rolün MCP tanım/RAM yüküne ihtiyacı yok)
// Aşama 2: spawnProfiles.js'in yan etkili bağımlılıkları (fonksiyon bildirimleri hoisted).
const SPAWN_CTX = { mcpArgs: (t) => mcpArgs(t), permissionArgs: (m) => permissionArgs(m) }

function mcpArgs(type) {
  if (type === 'roomchat')  return _MCP_PROFILES.roomchat
  if (type === 'bluprint')  return _NO_MCP
  if (type === 'verify')    return _NO_MCP
  if (type === 'architect' || type === 'orchestrate') return _NO_MCP
  if (type === 'multiagent') return _NO_MCP
  return _MCP_PROFILES.default   // roomsession, ai-session, bilinmeyen
}

// ─── Boot-time: auto-migrate JSON → SQLite if DB is empty ────────────────────
async function bootMigrate() {
  const count = await prisma.room.count();
  if (count === 0) {
    const ROOMS_META = path.join(__dirname, 'public/data/rooms.json');
    if (fs.existsSync(ROOMS_META)) {
      console.log('[server] DB empty, running JSON→SQLite migration...');
      const { default: migrate } = await import('./prisma/migrate.js');
      await migrate();
    } else {
      // Fresh start: create default room
      await prisma.room.create({
        data: { id: 'default', name: 'Varsayılan Oda' },
      });
      await prisma.floor.create({
        data: { roomId: 'default', texture: 'zemin.jpg' },
      });
      console.log('[server] Created default room in DB');
    }
  }
}

async function ensureAgentPositionTable() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AgentPosition" (
    "mediaId" BIGINT NOT NULL PRIMARY KEY,
    "x" REAL NOT NULL,
    "y" REAL NOT NULL,
    "z" REAL NOT NULL,
    CONSTRAINT "AgentPosition_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AgentWorkCount" (
    "mediaId" BIGINT NOT NULL,
    "agent" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY ("mediaId", "agent"),
    CONSTRAINT "AgentWorkCount_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AgentReport" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "mediaId" BIGINT NOT NULL,
    "agent" TEXT NOT NULL,
    "task" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" DATETIME,
    CONSTRAINT "AgentReport_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AgentReport_mediaId_agent_idx" ON "AgentReport" ("mediaId", "agent")`)
}

// Kodcu (roomsession oturumu) işi: agent '' = Kodcu'nun tamamladığı tur, aksi halde
// bitirdiği subagent görevinin profil adı. Raw SQL: üretilmiş Prisma istemcisine bağımlı değil.
function bumpAgentWork(sessionKey, agent) {
  const [tile, mediaId] = sessionKey.split(':')
  if (tile !== 'roomsession' || !/^\d+$/.test(mediaId || '')) return
  prisma.$executeRaw`INSERT INTO "AgentWorkCount" ("mediaId", "agent", "count") VALUES (${BigInt(mediaId)}, ${agent}, 1)
    ON CONFLICT ("mediaId", "agent") DO UPDATE SET "count" = "count" + 1`
    .catch(e => console.error('[work-count]', e.message))
}

// Arka plan subagent'ı (Agent run_in_background): rapor, task_notification'ın output_file'ındaki
// (subagent'ın jsonl kaydı) son asistan metnidir. summary yalnız 'Agent "x" finished' der.
async function finalAgentText(outputFile) {
  try {
    const lines = (await fs.promises.readFile(outputFile, 'utf8')).trim().split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      let ev
      try { ev = JSON.parse(lines[i]) } catch { continue }
      if (ev.type !== 'assistant') continue
      const text = (ev.message?.content || []).filter(part => part?.type === 'text').map(part => part.text).join('\n\n').trim()
      if (text) return text
    }
  } catch {}
  return ''
}

// Agent aracı arka planda başlatılınca hemen bu yer tutucu döner; iş task_notification ile biter.
// shortcut: metin eşleşmesi, CLI yer tutucu metnini değiştirirse tool_use_result.status'a geç.
const isAsyncAgentLaunch = (content) => {
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part?.text || '').join('') : ''
  return text.startsWith('Async agent launched')
}

const REPORT_MAX_CHARS = 20000
const REPORTS_KEPT = 30

// Subagent'ın Kodcu'ya döndürdüğü rapor (Task tool_result) — kullanıcı da okusun diye saklanır.
// Ek token yok: metin zaten üretilmiş. Profil başına son REPORTS_KEPT rapor kalır.
function saveAgentReport(sessionKey, agent, task, content) {
  const [tile, mediaId] = sessionKey.split(':')
  if (tile !== 'roomsession' || !/^\d+$/.test(mediaId || '')) return
  const text = (typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(part => part?.type === 'text').map(part => part.text).join('\n\n')
    : '').trim()
  if (!text) return
  const id = BigInt(mediaId)
  const body = text.length > REPORT_MAX_CHARS ? `${text.slice(0, REPORT_MAX_CHARS)}\n\n… (rapor kısaltıldı)` : text
  prisma.$executeRaw`INSERT INTO "AgentReport" ("mediaId", "agent", "task", "content") VALUES (${id}, ${agent}, ${String(task || '').slice(0, 300)}, ${body})`
    .then(() => prisma.$executeRaw`DELETE FROM "AgentReport" WHERE "mediaId" = ${id} AND "agent" = ${agent}
      AND "id" NOT IN (SELECT "id" FROM "AgentReport" WHERE "mediaId" = ${id} AND "agent" = ${agent} ORDER BY "id" DESC LIMIT ${REPORTS_KEPT})`)
    .catch(e => console.error('[agent-report]', e.message))
}

// ─── Multer ───────────────────────────────────────────────────────────────────
// Yüklenen dosya adında path traversal'ı (../ vb.) engelle: dizin bileşenlerini
// at, yalnızca temel adı kullan. Normal dosya adları değişmeden korunur.
const safeName = (originalname) => path.basename(originalname || 'file');

// Dosya adı diskte/URL'de ASCII'ye indirgenir: Türkçe harfler karşılıklarına (ş→s,
// ı→i …), kalan aksanlar sadeleşir, ASCII dışı ve URL'i bozan karakterler _ olur.
// Kullanıcıya gösterilen başlık bundan değil, orijinal UTF-8 addan (safeName) türetilir.
const TR_ASCII = { 'ı': 'i', 'İ': 'I', 'ğ': 'g', 'Ğ': 'G', 'ş': 's', 'Ş': 'S', 'ç': 'c', 'Ç': 'C', 'ö': 'o', 'Ö': 'O', 'ü': 'u', 'Ü': 'U' };
const diskName = (originalname) => {
  const base = safeName(originalname)
    .replace(/[ıİğĞşŞçÇöÖüÜ]/g, (ch) => TR_ASCII[ch])
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // é→e, â→a
    .replace(/[^\x20-\x7E]/g, '_')                      // kalan ASCII dışı
    .replace(/[#?%&]/g, '_')                             // URL'i bozan karakterler
    .trim();
  return base || 'file';
};

// multer 2.x dosya adını varsayılan olarak latin1 çözer; tarayıcı UTF-8 gönderdiği için
// Türkçe adlar bozulur ("şarkı" → "ÅŸarkÄ±"). Tüm yükleyiciler bu ayarı paylaşır.
const MULTER_UTF8 = { defParamCharset: 'utf8' };

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let type = 'images';
    if (file.mimetype.startsWith('video/')) {
      type = 'videos';
    }
    cb(null, `public/uploads/${type}/`);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${diskName(file.originalname)}`);
  }
});
const upload = multer({ storage, ...MULTER_UTF8 });

const uploadCover = multer({
  ...MULTER_UTF8,
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'public/uploads/images/'),
    filename: (req, file, cb) => cb(null, `cover-${Date.now()}-${diskName(file.originalname)}`),
  }),
});

const canvasUpload = multer({
  ...MULTER_UTF8,
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'public/uploads/images/'),
    // Toplu paste'te aynı isimli dosyalar aynı ms'de gelebilir → rastgele ek ile çakışmayı önle
    filename: (req, file, cb) => cb(null, `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${diskName(file.originalname)}`),
  }),
});

const canvasAudioUpload = multer({
  ...MULTER_UTF8,
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'public/uploads/audio/'),
    // Toplu paste'te aynı isimli dosyalar aynı ms'de gelebilir → rastgele ek ile çakışmayı önle
    filename: (req, file, cb) => cb(null, `canvas-audio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${diskName(file.originalname)}`),
  }),
});

const canvasPdfUpload = multer({
  ...MULTER_UTF8,
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'public/uploads/pdf/'),
    // Toplu paste'te aynı isimli dosyalar aynı ms'de gelebilir → rastgele ek ile çakışmayı önle
    filename: (req, file, cb) => cb(null, `canvas-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${diskName(file.originalname)}`),
  }),
  fileFilter: (req, file, cb) => cb(null, file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '')),
});

// roomsession tile'ın dosya/klasör yükleyicisi: dosyalar belleğe alınır, sonra
// odanın proje klasörüne (room-projects/<roomId>/) klasör yapısı korunarak yazılır.
const roomFileUpload = multer({
  ...MULTER_UTF8,
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 }, // dosya başına 200MB
});

app.post('/api/upload-cover', uploadCover.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Dosya yüklenmedi' });
  const url = `/uploads/images/${req.file.filename}`;
  res.json({ url });
});

// ─── Special door helpers ─────────────────────────────────────────────────────

// İstemci (OuterWalls.jsx / Player.jsx) ile senkron olmalı.
// layer 1 = 1. bahçe duvarı: oda duvarından 10 tile ileride (±30) → 60 tile grid.
// layer 2 = 2. bahçe duvarı: 1. duvardan 10 tile ileride (±40) → 80 tile grid.
const OUTER_CONFIG  = { gx: 60, gz: 60, wh: 6 };
const OUTER2_CONFIG = { gx: 80, gz: 80, wh: 6 };

// Duvar katmanına göre grid config'i döndürür (0=iç oda, 1=bahçe1, 2=bahçe2)
function configForLayer(layer, roomType) {
  if (layer === 2) return OUTER2_CONFIG;
  if (layer === 1) return OUTER_CONFIG;
  return ROOM_CONFIGS[roomType] ?? ROOM_CONFIGS[activeRoomType] ?? ROOM_CONFIGS.room;
}

// ─── Rooms API ────────────────────────────────────────────────────────────────

function serializeRoom(r) {
  return {
    id: r.id,
    name: r.name,
    roomType: r.roomType ?? 'room',
    coverImage: r.coverImage ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lastActiveAt: r.lastActiveAt,
    categories: (r.categories ?? []).map(rc => rc.category),
    parent: r.parent ? { id: r.parent.id, name: r.parent.name } : null,
    children: (r.children ?? []).map(c => ({ id: c.id, name: c.name })),
  };
}

const roomInclude = {
  categories: { include: { category: true } },
  parent: true,
  children: true,
};

registerCityRoutes(app, prisma, VISIBLE_ROOMS);

app.get('/api/rooms', async (req, res) => {
  // Son aktif olan oda en başta: oda her aktifleştiğinde (activate) lastActiveAt
  // güncellenir, böylece liste bir "son kullanılan" kuyruğu gibi davranır.
  const rooms = await prisma.room.findMany({
    where: VISIBLE_ROOMS,
    orderBy: { lastActiveAt: 'desc' },
    include: roomInclude,
  });
  res.json(rooms.map(serializeRoom));
});

app.post('/api/rooms', async (req, res) => {
  const { name, categoryNames = [], parentId = null, roomType = 'room' } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'İsim gerekli' });

  const id = `room-${randomUUID()}`;
  const type = ROOM_CONFIGS[roomType] ? roomType : 'room';

  const categories = await Promise.all(
    categoryNames.map(n => prisma.category.upsert({ where: { name: n }, update: {}, create: { name: n } }))
  );

  if (parentId && !await prisma.room.findFirst({ where: { AND: [{ id: parentId }, VISIBLE_ROOMS] }, select: { id: true } })) {
    return res.status(404).json({ error: 'Üst oda bulunamadı' });
  }
  await prisma.$transaction(async tx => {
    await tx.room.create({ data: { id, name: name.trim(), parentId: parentId || null, roomType: type } });
    await tx.floor.create({ data: { roomId: id, texture: defaultFloorTexture(type) } });
    for (const category of categories) await tx.roomCategory.create({ data: { roomId: id, categoryId: category.id } });
    await syncCityRoomParent(tx, id, parentId || null, { create: true });
  });

  const room = await prisma.room.findUnique({ where: { id }, include: roomInclude });
  res.json(serializeRoom(room));
});

app.post('/api/rooms/:id/activate', async (req, res) => {
  const { id } = req.params;
  const existing = await prisma.room.findUnique({ where: { id } });
  if (!existing || id === CANVAS_PAGE_ROOM_ID) return res.status(404).json({ error: 'Oda bulunamadı' });

  // lastActiveAt'i güncelle → oda ana sayfada en başa geçer (son kullanılan kuyruğu).
  // { touch: false }: istemci kendi ziyaret geçmişini tutuyor (mobil, cihazda) —
  // web'in "son kullanılan" sırası başka istemcinin ziyaretleriyle değişmesin.
  const touch = req.body?.touch !== false;
  const room = touch
    ? await prisma.room.update({
        where: { id },
        data: { lastActiveAt: new Date() },
        include: roomInclude,
      })
    : await prisma.room.findUnique({ where: { id }, include: roomInclude });

  activeRoomId   = id;
  activeRoomType = room.roomType ?? 'room';
  console.log(`[server] Active room → ${id} (${room.name}) type=${activeRoomType}`);
  res.json({ ok: true, room: serializeRoom(room) });
});

app.put('/api/rooms/:id/name', async (req, res) => {
  const { id } = req.params;
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'İsim gerekli' });

  const room = await prisma.room.findUnique({ where: { id } });
  if (!room) return res.status(404).json({ error: 'Oda bulunamadı' });

  const updated = await prisma.$transaction(async tx => {
    const current = await tx.room.findUnique({ where: { id } });
    if (!current) return null;
    const result = await tx.room.update({ where: { id }, data: { name: name.trim() } });
    await syncCityRoomName(tx, id, current.name, result.name);
    return result;
  });
  if (!updated) return res.status(404).json({ error: 'Oda bulunamadı' });
  res.json(updated);
});

// Bir oda silinince DB cascade'i + yüklenen medya dosyaları temizleniyor; ama
// odanın izole disk artefaktları (graf, roomsession projesi, blueprint ve bunların
// ~/.claude/projects altındaki JSONL geçmişleri) öksüz kalıyordu. Bu fonksiyon o
// klasörleri de siler. Hepsi best-effort: olmayan/erişilemeyen yol sessizce atlanır.
function removeRoomDiskArtifacts(roomId) {
  stopRoomServer(roomId);   // ProjectView dev server'ını klasör silinmeden önce öldür
  const dirs = [
    roomGraphDir(roomId),
    roomProjectDir(roomId),       // .recall checkpoint'leri de bunun altında
    maWorktreeRoot(roomId),       // multiagent görev worktree'leri (proje klasörü dışında)
    roomBlueprintDir(roomId),
    roomProjectJsonlDir(roomId),  // ~/.claude/projects/<cwd-key>/ roomsession geçmişi
    roomBlueprintJsonlDir(roomId),
  ];
  for (const dir of dirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

// Disk artefaktlarını silmeden ÖNCE çağrılır. Oda silinirken hâlâ çalışan otonom
// loop'lar ve havuzdaki canlı process'ler, cwd'leri (room-projects/room-blueprints)
// silinince klasörü yeniden yaratıp checkpoint yazarak temizliği boşa çıkarır —
// ayrıca havuzda ölü mediaId kayıtları sızar. Bu yüzden ilgili mediaId'ler için
// loop'u abort edip havuz oturumlarını dispose ederiz (process kill).
function stopRoomBackgroundWork(mediaIds) {
  for (const mid of mediaIds) {
    const key = String(mid);
    const loop = loopPool.get(key);
    if (loop) { try { loop.abort(); } catch {} loopPool.delete(key); }
    for (const prefix of ['roomsession', 'bluprint', 'roomchat', 'ai-session']) {
      sessionPool.evict(`${prefix}:${key}`);
    }
    sessionPool.evictPrefix(`multiagent:${key}:`);   // rol bazlı oturum ailesi
    sessionPool.evictPrefix(`multiagent:${key}~warm:`);   // değişiklik turu sıcak oturumları
  }
}

app.delete('/api/rooms/:id', async (req, res) => {
  const result = await prisma.$transaction(tx => deleteRooms(tx, req.params.id, {
    cascade: req.query.cascade === 'true',
    protectedIds: new Set(['default', CANVAS_PAGE_ROOM_ID]),
  }));
  if (result.error) return res.status(result.status).json({ error: result.error });

  const { deletedIds, cityBuildings, mediaItems } = result;
  if (deletedIds.includes(activeRoomId)) {
    activeRoomId = 'default';
    activeRoomType = 'room';
  }
  const terminals = await Promise.allSettled(mediaItems.filter(media => media.type === 'roomsession')
    .map(media => stopTerminalsForMedia(media.id, media.roomId)));
  for (const terminal of terminals) {
    if (terminal.status === 'rejected') console.error('[room delete] terminal:', terminal.reason);
  }
  stopRoomBackgroundWork(mediaItems.map(media => media.id));

  const uploads = [...new Set(mediaItems.map(media => media.url).filter(url => url?.startsWith('/uploads/')))];
  if (uploads.length) {
    try {
      const retained = await prisma.media.findMany({ where: { url: { in: uploads } }, select: { url: true } });
      const inUse = new Set(retained.map(media => media.url));
      unlinkUploads(uploads.filter(url => !inUse.has(url)));
    } catch (error) {
      console.error('[room delete] uploads:', error.message);
    }
  }
  await cleanupSyncGroups().catch(error => console.error('[room delete] sync groups:', error.message));
  for (const roomId of deletedIds) removeRoomDiskArtifacts(roomId);
  const releasedBooks = await releaseRoomBooks(mediaItems.flatMap(media => libIdsIn(media.content)));
  res.json({ ok: true, deletedIds, releasedBooks, cityBuildings });
});

app.get('/api/rooms/:id/details', async (req, res) => {
  const room = await prisma.room.findUnique({
    where: { id: req.params.id },
    include: roomInclude,
  });
  if (!room) return res.status(404).json({ error: 'Oda bulunamadı' });
  res.json(serializeRoom(room));
});

// ─── helper: collect all ancestor IDs ────────────────────────────────────────
async function getAllAncestors(roomId, db) {
  const visited = new Set();
  let currentId = roomId;
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const room = await db.room.findUnique({ where: { id: currentId }, select: { parentId: true } });
    currentId = room?.parentId;
  }
  return visited;
}

app.get('/api/worlds', async (req, res) => {
  const worlds = await prisma.room.findMany({
    where: { parentId: null, ...VISIBLE_ROOMS },
    orderBy: { createdAt: 'asc' },
    include: roomInclude,
  });
  res.json(worlds.map(serializeRoom));
});

// ─── Timeline API ─────────────────────────────────────────────────────────────
// Çoklu, isimli timeline'lar. İçerik saf modelden geçer (sanitizeTimeline);
// yazma iyimser eşzamanlılıkla: PUT, okunan rev ile gelir, uyuşmazsa 409 +
// güncel içerik döner (iki sekme birbirinin değişikliğini sessizce ezmesin).

function parseTimeline(raw) {
  try { return sanitizeTimeline(JSON.parse(raw)); } catch { return null; }
}

const timelineMeta = (t) => {
  const doc = parseTimeline(t.content);
  return {
    id: t.id, name: t.name, rev: t.rev, createdAt: t.createdAt, updatedAt: t.updatedAt,
    noteCount: doc ? doc.items.filter(i => i.type === 'note').length : 0,
  };
};

app.get('/api/timelines', async (req, res) => {
  const rows = await prisma.timeline.findMany({ orderBy: { updatedAt: 'desc' } });
  res.json(rows.map(timelineMeta));
});

app.post('/api/timelines', async (req, res) => {
  const name = sanitizeTimelineName(req.body?.name) || 'Yeni timeline';
  const id = `tl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const t = await prisma.timeline.create({ data: { id, name, content: JSON.stringify(createEmptyTimeline()), rev: 1 } });
  res.json(timelineMeta(t));
});

app.get('/api/timelines/:id', async (req, res) => {
  const t = await prisma.timeline.findUnique({ where: { id: req.params.id } });
  if (!t) return res.status(404).json({ error: 'Timeline bulunamadı' });
  res.json({ id: t.id, name: t.name, rev: t.rev, content: parseTimeline(t.content) || createEmptyTimeline() });
});

app.put('/api/timelines/:id', async (req, res) => {
  const { id } = req.params;
  const { content, rev } = req.body ?? {};
  const clean = sanitizeTimeline(content);
  if (!clean || !Number.isInteger(rev) || rev < 1) return res.status(400).json({ error: 'Geçersiz timeline verisi' });
  const json = JSON.stringify(clean);
  if (json.length > TL_LIMITS.bytes) return res.status(413).json({ error: 'Timeline çok büyük' });
  const r = await prisma.timeline.updateMany({ where: { id, rev }, data: { content: json, rev: { increment: 1 } } });
  if (r.count) return res.json({ rev: rev + 1 });
  const cur = await prisma.timeline.findUnique({ where: { id } });
  if (!cur) return res.status(404).json({ error: 'Timeline bulunamadı' });
  res.status(409).json({ code: 'rev-mismatch', error: 'Timeline başka yerde güncellendi', rev: cur.rev, content: parseTimeline(cur.content) });
});

app.patch('/api/timelines/:id', async (req, res) => {
  const name = sanitizeTimelineName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'İsim gerekli' });
  const r = await prisma.timeline.updateMany({ where: { id: req.params.id }, data: { name } });
  if (!r.count) return res.status(404).json({ error: 'Timeline bulunamadı' });
  res.json({ id: req.params.id, name });
});

// Silinen timeline'ın yüklenmiş dosyaları da silinir (canvas tile silme davranışı).
// Başka yüzeye yapıştırılan öğelerin dosyaları yapıştırırken çoğaltıldığı için ortak değildir.
app.delete('/api/timelines/:id', async (req, res) => {
  const t = await prisma.timeline.findUnique({ where: { id: req.params.id } });
  if (!t) return res.status(404).json({ error: 'Timeline bulunamadı' });
  await prisma.timeline.delete({ where: { id: t.id } });
  const doc = parseTimeline(t.content);
  if (doc) unlinkUploads(doc.items.flatMap(itemAssetUrls));
  res.json({ ok: true });
});

app.put('/api/rooms/:id/cover-image', async (req, res) => {
  const { id } = req.params;
  const { coverImage } = req.body;
  const room = await prisma.room.findUnique({ where: { id } });
  if (!room) return res.status(404).json({ error: 'Oda bulunamadı' });
  const updated = await prisma.room.update({ where: { id }, data: { coverImage: coverImage || null } });
  res.json({ ok: true, coverImage: updated.coverImage });
});

app.put('/api/rooms/:id/settings', async (req, res) => {
  const { id } = req.params;
  const { name, categoryNames, parentId, coverImage } = req.body;

  const failure = await prisma.$transaction(async (tx) => {
    const room = await tx.room.findUnique({ where: { id } });
    if (!room) return { status: 404, error: 'Oda bulunamadı' };
    if (parentId) {
      if (!await tx.room.findFirst({ where: { AND: [{ id: parentId }, VISIBLE_ROOMS] } })) {
        return { status: 404, error: 'Üst oda bulunamadı' };
      }
      if (parentId === id || (await getAllAncestors(parentId, tx)).has(id)) {
        return { status: 400, error: 'Bu bağlantı oda ağacında döngü oluşturur' };
      }
    }

    const data = {};
    if (name && name.trim()) data.name = name.trim();
    if (parentId !== undefined) data.parentId = parentId || null;
    if (coverImage !== undefined) data.coverImage = coverImage || null;
    if (Object.keys(data).length) await tx.room.update({ where: { id }, data });
    if (data.name && data.name !== room.name) await syncCityRoomName(tx, id, room.name, data.name);
    if (parentId !== undefined && data.parentId !== room.parentId) await syncCityRoomParent(tx, id, data.parentId);

    if (Array.isArray(categoryNames)) {
      await tx.roomCategory.deleteMany({ where: { roomId: id } });
      const cats = await Promise.all(
        categoryNames.map(n => tx.category.upsert({ where: { name: n }, update: {}, create: { name: n } }))
      );
      for (const c of cats) await tx.roomCategory.create({ data: { roomId: id, categoryId: c.id } });
    }
  });

  if (failure) return res.status(failure.status).json({ error: failure.error });
  const updated = await prisma.room.findUnique({ where: { id }, include: roomInclude });
  res.json(serializeRoom(updated));
});

// ─── Categories API ───────────────────────────────────────────────────────────

app.get('/api/categories', async (req, res) => {
  const cats = await prisma.category.findMany({ orderBy: { name: 'asc' } });
  res.json(cats);
});

app.post('/api/categories', async (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'İsim gerekli' });
  const cat = await prisma.category.upsert({
    where: { name: name.trim() },
    update: {},
    create: { name: name.trim() },
  });
  res.json(cat);
});

// ─── Floor API ────────────────────────────────────────────────────────────────

app.get('/api/floor', async (req, res) => {
  let floor = await prisma.floor.findUnique({ where: { roomId: activeRoomId } });
  if (!floor) {
    floor = await prisma.floor.create({ data: { roomId: activeRoomId, texture: 'zemin.jpg' } });
  }
  res.json({ texture: floor.texture });
});

app.post('/api/floor', async (req, res) => {
  const { texture } = req.body;
  const floor = await prisma.floor.upsert({
    where: { roomId: activeRoomId },
    update: { texture },
    create: { roomId: activeRoomId, texture },
  });
  res.json({ texture: floor.texture });
});

app.get('/api/floor-textures', (req, res) => {
  const dir = 'public/textures';
  const files = fs.readdirSync(dir)
    .filter(f => /\.(png|jpg|jpeg|webp)$/i.test(f) && f !== 'duvar.jpg');
  res.json(files);
});

// ─── Doors API ────────────────────────────────────────────────────────────────

app.get('/api/doors', async (req, res) => {
  const doors = await prisma.door.findMany({ where: { roomId: activeRoomId } });
  res.json(doors.map(d => ({ id: d.doorId, layer: d.layer })));
});

app.post('/api/doors', async (req, res) => {
  const { ids, layer = 0 } = req.body;
  for (const doorId of ids) {
    await prisma.door.upsert({
      where: { roomId_doorId_layer: { roomId: activeRoomId, doorId: parseInt(doorId), layer } },
      update: {},
      create: { roomId: activeRoomId, doorId: parseInt(doorId), layer },
    });
  }
  const doors = await prisma.door.findMany({ where: { roomId: activeRoomId } });
  res.json(doors.map(d => ({ id: d.doorId, layer: d.layer })));
});

app.delete('/api/doors', async (req, res) => {
  const { ids, layer = 0 } = req.body;
  await prisma.door.deleteMany({
    where: { roomId: activeRoomId, doorId: { in: ids.map(Number) }, layer },
  });
  const doors = await prisma.door.findMany({ where: { roomId: activeRoomId } });
  res.json(doors.map(d => ({ id: d.doorId, layer: d.layer })));
});

// ─── Special Doors API ───────────────────────────────────────────────────────

function serializeSpecialDoor(sd, roomConfig) {
  const config = sd.layer > 0
    ? configForLayer(sd.layer)
    : (roomConfig ?? ROOM_CONFIGS[activeRoomType] ?? ROOM_CONFIGS.room);
  return {
    id: sd.id,
    anchorId: sd.anchorId,
    targetRoomId: sd.targetRoomId,
    targetRoomName: sd.target.name,
    layer: sd.layer,
    instanceIds: getDoorInstanceIds(sd.anchorId, config),
  };
}

app.get('/api/special-doors', async (req, res) => {
  const doors = await prisma.specialDoor.findMany({
    where: { roomId: activeRoomId },
    include: { target: { select: { id: true, name: true } } },
  });
  res.json(doors.map(sd => serializeSpecialDoor(sd)));
});

app.post('/api/special-doors', async (req, res) => {
  const { anchorId, childRoomName, layer = 0, roomType = 'room' } = req.body;
  if (!childRoomName?.trim()) return res.status(400).json({ error: 'Oda adı gerekli' });

  const childId = `room-${randomUUID()}`;
  const sourceId = activeRoomId;
  const childType = ROOM_CONFIGS[roomType] ? roomType : 'room';
  const parentConfig = configForLayer(layer);
  const childConfig  = ROOM_CONFIGS[childType];

  // Back door: opposite face in child's coordinate system, j clamped to child face width
  const { face: pFace, j: pJ } = decodeWallId(anchorId, parentConfig);
  const oppFace = [1, 0, 3, 2][pFace];
  const childFaceWidth = oppFace < 2 ? childConfig.gx : childConfig.gz;
  const childJ = Math.min(pJ, childFaceWidth - 2);
  const childReturnAnchorId = encodeWallId(0, oppFace, childJ, childConfig);

  await prisma.$transaction(async tx => {
    await tx.room.create({ data: { id: childId, name: childRoomName.trim(), parentId: sourceId, roomType: childType } });
    await tx.floor.create({ data: { roomId: childId, texture: defaultFloorTexture(childType) } });
    await tx.specialDoor.create({ data: { roomId: sourceId, anchorId, targetRoomId: childId, layer } });
    await tx.specialDoor.create({ data: { roomId: childId, anchorId: childReturnAnchorId, targetRoomId: sourceId, layer: 0 } });
    await syncCityRoomParent(tx, childId, sourceId, { create: true });
  });

  const child = await prisma.room.findUnique({ where: { id: childId }, include: roomInclude });
  const parentSpecialDoors = await prisma.specialDoor.findMany({
    where: { roomId: sourceId },
    include: { target: { select: { id: true, name: true } } },
  });
  res.json({
    childRoom: serializeRoom(child),
    specialDoors: parentSpecialDoors.map(sd => serializeSpecialDoor(sd)),
  });
});

app.delete('/api/special-doors/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(400).json({ error: 'Geçersiz kapı' });
  const found = await prisma.$transaction(async tx => {
    const door = await tx.specialDoor.findUnique({ where: { id } });
    if (!door) return false;
    const reverse = { roomId: door.targetRoomId, targetRoomId: door.roomId };
    await tx.specialDoor.deleteMany({ where: { OR: [{ id }, reverse] } });
    const remaining = await tx.specialDoor.findFirst({
      where: { OR: [reverse, { roomId: door.roomId, targetRoomId: door.targetRoomId }] },
      select: { id: true },
    });
    if (!remaining) {
      const changed = await tx.room.updateMany({
        where: {
          OR: [
            { id: door.targetRoomId, parentId: door.roomId },
            { id: door.roomId, parentId: door.targetRoomId },
          ],
        },
        data: { parentId: null },
      });
      if (changed.count) await syncCityRoomDisconnect(tx, door.roomId, door.targetRoomId);
    }
    return true;
  });
  if (!found) return res.status(404).json({ error: 'Bulunamadı' });
  const allRooms = await prisma.room.findMany({ where: VISIBLE_ROOMS, include: roomInclude });
  res.json({ success: true, rooms: allRooms.map(serializeRoom) });
});

app.post('/api/special-doors/link', async (req, res) => {
  const { anchorId, targetRoomId, linkType, layer = 0 } = req.body;
  if (!targetRoomId) return res.status(400).json({ error: 'Oda seçilmedi' });

  const sourceId = activeRoomId;
  const failure = await prisma.$transaction(async tx => {
    const target = await tx.room.findFirst({ where: { AND: [{ id: targetRoomId }, VISIBLE_ROOMS] } });
    if (!target) return { status: 404, error: 'Oda bulunamadı' };
    const childId = linkType === 'parent' ? sourceId : targetRoomId;
    const parentId = linkType === 'parent' ? targetRoomId : sourceId;
    if (childId === parentId || (await getAllAncestors(parentId, tx)).has(childId)) {
      return { status: 400, error: 'Bu bağlantı oda ağacında döngü oluşturur' };
    }
    if (linkType === 'child' || linkType === 'parent') {
      await tx.room.update({ where: { id: childId }, data: { parentId } });
      await syncCityRoomParent(tx, childId, parentId);
    }
    await tx.specialDoor.create({ data: { roomId: sourceId, anchorId, targetRoomId, layer } });
  });
  if (failure) return res.status(failure.status).json({ error: failure.error });

  const updatedDoors = await prisma.specialDoor.findMany({
    where: { roomId: sourceId },
    include: { target: { select: { id: true, name: true } } },
  });
  const allRooms = await prisma.room.findMany({ where: VISIBLE_ROOMS, include: roomInclude });
  res.json({
    specialDoors: updatedDoors.map(sd => serializeSpecialDoor(sd)),
    rooms: allRooms.map(serializeRoom),
  });
});

// ─── Room Links API (bağlantı kapıları) ──────────────────────────────────────
// Özel kapıdan farkı: parent/child hiyerarşisi kurmaz. İki odayı eşit düzeyde bağlar,
// bir oda birden çok odaya bağlanabilir ve kapı yalnızca bağlantıyı kuran odada görünür.
// Karşı oda da kapı açarsa ters yönde ikinci bir RoomLink satırı oluşur; oyuncu o zaman
// karşı kapının önüne çıkar (spawn mantığı Player.jsx'te özel kapıyla ortak).

function serializeRoomLink(link, roomConfig) {
  const config = link.layer > 0
    ? configForLayer(link.layer)
    : (roomConfig ?? ROOM_CONFIGS[activeRoomType] ?? ROOM_CONFIGS.room);
  return {
    id: link.id,
    anchorId: link.anchorId,
    targetRoomId: link.targetRoomId,
    targetRoomName: link.target.name,
    layer: link.layer,
    instanceIds: getDoorInstanceIds(link.anchorId, config),
  };
}

const linkInclude = { target: { select: { id: true, name: true } } };

const roomLinksOf = (roomId) =>
  prisma.roomLink.findMany({ where: { roomId }, include: linkInclude });

// Aynı duvar noktasında hem özel kapı hem bağlantı kapısı olmasın
async function anchorOccupied(roomId, anchorId, layer) {
  const [sd, link] = await Promise.all([
    prisma.specialDoor.findFirst({ where: { roomId, anchorId, layer } }),
    prisma.roomLink.findFirst({ where: { roomId, anchorId, layer } }),
  ]);
  return Boolean(sd || link);
}

app.get('/api/room-links', async (req, res) => {
  const links = await roomLinksOf(activeRoomId);
  res.json(links.map(link => serializeRoomLink(link)));
});

// Bağlantılı odalar: bir odanın hangi odalarla bağlantısı olduğu (iki yön birleşik)
app.get('/api/rooms/:id/links', async (req, res) => {
  const { id } = req.params;
  const links = await prisma.roomLink.findMany({
    where: { OR: [{ roomId: id }, { targetRoomId: id }] },
    include: { room: { select: { id: true, name: true } }, target: { select: { id: true, name: true } } },
  });
  const linked = new Map();
  for (const l of links) {
    const other = l.roomId === id ? l.target : l.room;
    if (!other || other.id === id) continue;
    const entry = linked.get(other.id) ?? { id: other.id, name: other.name, outgoing: false, incoming: false };
    if (l.roomId === id) entry.outgoing = true; else entry.incoming = true;
    linked.set(other.id, entry);
  }
  res.json([...linked.values()]);
});

// Yeni oda + bağlantı kapısı. Yeni odada karşı duvara geri bağlantı kapısı da açılır
// (çift yönlü), ama parentId kurulmaz: oda ağacında bağımsız kalır.
app.post('/api/room-links', async (req, res) => {
  const { anchorId, roomName, layer = 0, roomType = 'room' } = req.body;
  if (!roomName?.trim()) return res.status(400).json({ error: 'Oda adı gerekli' });
  const sourceId = activeRoomId;
  if (await anchorOccupied(sourceId, anchorId, layer)) {
    return res.status(400).json({ error: 'Bu duvarda zaten bir kapı var' });
  }

  const newId = `room-${randomUUID()}`;
  const newType = ROOM_CONFIGS[roomType] ? roomType : 'room';
  const sourceConfig = configForLayer(layer);
  const newConfig    = ROOM_CONFIGS[newType];

  // Geri kapı: yeni odanın karşı duvarında, j yeni odanın duvar genişliğine sığdırılır
  const { face: sFace, j: sJ } = decodeWallId(anchorId, sourceConfig);
  const oppFace = [1, 0, 3, 2][sFace];
  const newFaceWidth = oppFace < 2 ? newConfig.gx : newConfig.gz;
  const newJ = Math.min(sJ, newFaceWidth - 2);
  const returnAnchorId = encodeWallId(0, oppFace, newJ, newConfig);

  await prisma.$transaction(async tx => {
    await tx.room.create({ data: { id: newId, name: roomName.trim(), roomType: newType } });
    await tx.floor.create({ data: { roomId: newId, texture: defaultFloorTexture(newType) } });
    await tx.roomLink.create({ data: { roomId: sourceId, anchorId, targetRoomId: newId, layer } });
    await tx.roomLink.create({ data: { roomId: newId, anchorId: returnAnchorId, targetRoomId: sourceId, layer: 0 } });
    await syncCityRoomParent(tx, newId, null, { create: true, nearRoomId: sourceId });
  });

  const created = await prisma.room.findUnique({ where: { id: newId }, include: roomInclude });
  const links = await roomLinksOf(sourceId);
  res.json({
    linkedRoom: serializeRoom(created),
    roomLinks: links.map(link => serializeRoomLink(link)),
  });
});

// Mevcut odaya bağla — tek yönlü: kapı yalnızca bu odada açılır.
app.post('/api/room-links/link', async (req, res) => {
  const { anchorId, targetRoomId, layer = 0 } = req.body;
  if (!targetRoomId) return res.status(400).json({ error: 'Oda seçilmedi' });
  if (targetRoomId === activeRoomId) return res.status(400).json({ error: 'Oda kendine bağlanamaz' });
  const target = await prisma.room.findUnique({ where: { id: targetRoomId }, select: { id: true } });
  if (!target) return res.status(404).json({ error: 'Oda bulunamadı' });
  if (await anchorOccupied(activeRoomId, anchorId, layer)) {
    return res.status(400).json({ error: 'Bu duvarda zaten bir kapı var' });
  }

  await prisma.roomLink.create({ data: { roomId: activeRoomId, anchorId, targetRoomId, layer } });
  const links = await roomLinksOf(activeRoomId);
  res.json({ roomLinks: links.map(link => serializeRoomLink(link)) });
});

// Bağlantıyı kaldır: iki oda arasındaki bağlantı her iki yönde de silinir,
// karşı odadaki kapı da kapanır (tercih: "bağlantı tamamen silinsin").
app.delete('/api/room-links/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  const link = await prisma.roomLink.findUnique({ where: { id } });
  if (!link) return res.status(404).json({ error: 'Bulunamadı' });

  await prisma.roomLink.deleteMany({
    where: {
      OR: [
        { roomId: link.roomId, targetRoomId: link.targetRoomId },
        { roomId: link.targetRoomId, targetRoomId: link.roomId },
      ],
    },
  });
  const links = await roomLinksOf(activeRoomId);
  res.json({ success: true, roomLinks: links.map(l => serializeRoomLink(l)) });
});

// İki oda arasındaki tüm bağları koparır (mobil oda menüsü "Bağlantıyı sil"):
// iki yöndeki özel kapılar ve bağlantı kapıları + aralarındaki parent/child ilişkisi.
// Odalar ve içerikleri kalır; aktif odaya bağlı değildir (odalar açıkça verilir).
app.post('/api/rooms/:id/disconnect', async (req, res) => {
  const { id } = req.params;
  const otherId = req.body?.otherId;
  if (!otherId || otherId === id) return res.status(400).json({ error: 'Bağlantısı silinecek oda gerekli' });
  const [a, b] = await Promise.all([
    prisma.room.findUnique({ where: { id } }),
    prisma.room.findUnique({ where: { id: otherId } }),
  ]);
  if (!a || !b) return res.status(404).json({ error: 'Oda bulunamadı' });

  const removed = await prisma.$transaction(async tx => {
    const counts = await disconnectRoomPair(tx, id, otherId);
    await syncCityRoomDisconnect(tx, id, otherId);
    return counts;
  });
  const allRooms = await prisma.room.findMany({ where: VISIBLE_ROOMS, orderBy: { lastActiveAt: 'desc' }, include: roomInclude });
  res.json({
    success: true,
    removed,
    rooms: allRooms.map(serializeRoom),
  });
});

// ─── Media API ────────────────────────────────────────────────────────────────

app.get('/api/media', async (req, res) => {
  const media = await prisma.media.findMany({ where: { roomId: activeRoomId } });
  res.json(await serializeWithSync(media));
});

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    const { tileId, type, width, height, position, rotation, url } = req.body;
    // Mobil istemci odayı açıkça gönderir: sunucunun aktif odası bilgisayardaki web
    // arayüzünde başka odaya geçilince değişir. Gönderilmezse eski davranış.
    const roomId = req.body.roomId || activeRoomId;

    let mediaUrl = url;
    if (req.file) {
      const folder = req.file.mimetype.startsWith('video/') ? 'videos' : 'images';
      mediaUrl = `/uploads/${folder}/${req.file.filename}`;
    }

    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const id = BigInt(Date.now());

    const media = await prisma.media.create({
      data: {
        id,
        roomId,
        tileId,
        type,
        url: mediaUrl || null,
        width: parseFloat(width) || 1,
        height: parseFloat(height) || 1,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[upload] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Yerel diskteki bir HTML dosyasını (örn. html-slides skill çıktısı) slayt tile'a
// alır: dosyayı public/uploads/slides/ altına kopyalar ve type='slide' Media yaratır.
// Yerel tek-kullanıcılık uygulama olduğundan mutlak yol okuması kabul edilir.
app.post('/api/slide-from-path', async (req, res) => {
  try {
    const { tileId, filePath, width, height, position, rotation } = req.body;
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'Dosya yolu gerekli' });
    }

    const srcPath = filePath.trim();
    if (!/\.html?$/i.test(srcPath)) {
      return res.status(400).json({ error: 'Yalnızca .html/.htm dosyaları desteklenir' });
    }
    if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
      return res.status(400).json({ error: 'Dosya bulunamadı: ' + srcPath });
    }

    const baseName = path.basename(srcPath);
    const fileName = `${Date.now()}-${baseName}`;
    const destPath = path.join(__dirname, 'public', 'uploads', 'slides', fileName);
    fs.copyFileSync(srcPath, destPath);

    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const id = BigInt(Date.now());

    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId,
        type: 'slide',
        url: `/uploads/slides/${fileName}`,
        width: parseFloat(width) || 1,
        height: parseFloat(height) || 1,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[slide-from-path] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fetch-url', async (req, res) => {
  const { url } = req.body;
  if (!url || !url.startsWith('http')) {
    return res.status(400).json({ error: 'Geçerli bir URL girin' });
  }

  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MediaFetcher/1.0)' }
    });

    if (!response.ok) {
      return res.status(502).json({ error: `Kaynak sunucu hatası: HTTP ${response.status}` });
    }

    const contentType = response.headers.get('content-type') || '';
    const isVideo = contentType.startsWith('video/');
    const folder = isVideo ? 'videos' : 'images';

    let ext = 'jpg';
    try {
      const urlExt = path.extname(new URL(url).pathname).replace('.', '');
      if (urlExt) {
        ext = urlExt.toLowerCase().split('?')[0];
      } else {
        const ctExt = contentType.split('/')[1]?.split(';')[0];
        if (ctExt) ext = ctExt === 'jpeg' ? 'jpg' : ctExt;
      }
    } catch {}

    const filename = `${Date.now()}-fetched.${ext}`;
    const destPath = path.join(__dirname, 'public', 'uploads', folder, filename);

    const buffer = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(destPath, buffer);

    res.json({
      localUrl: `/uploads/${folder}/${filename}`,
      type: isVideo ? 'video' : 'image',
    });
  } catch (err) {
    console.error('[fetch-url] error:', err.message);
    res.status(500).json({ error: `İndirme hatası: ${err.message}` });
  }
});

app.post('/api/add-text', async (req, res) => {
  try {
    const { tileId, content, width, height, position, rotation } = req.body;
    // Mobil istemci odayı açıkça gönderir (bkz. /api/upload); yoksa eski davranış
    const roomId = req.body.roomId || activeRoomId;
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const id = BigInt(Date.now());

    const media = await prisma.media.create({
      data: {
        id,
        roomId,
        tileId,
        type: 'markdown',
        content,
        width: parseFloat(width) || 1,
        height: parseFloat(height) || 1,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[add-text] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/canvas', async (req, res) => {
  try {
    const { tileId, width, height, position, rotation, bg = '#1a1a2e' } = req.body;
    // Mobil istemci odayı açıkça gönderir (bkz. /api/upload); yoksa eski davranış
    const roomId = req.body.roomId || activeRoomId;
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const id = BigInt(Date.now());
    const content = JSON.stringify({ items: [], bg });

    const media = await prisma.media.create({
      data: {
        id,
        roomId,
        tileId,
        type: 'canvas',
        url: null,
        content,
        width: parseFloat(width) || 8,
        height: parseFloat(height) || 4.5,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[canvas] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// /canvas sayfasının canvas'ı: yoksa (ilk açılış ya da "Kes" ile bir duvara taşındıysa)
// boş olarak oluşturulur. Eşzamanlı ilk istekler (StrictMode çift effect) tek satır üretsin
// diye oluşturma tek bir promise'te toplanır.
let canvasPagePending = null;
async function ensureCanvasPage() {
  const existing = await prisma.media.findFirst({ where: { roomId: CANVAS_PAGE_ROOM_ID, type: 'canvas' }, orderBy: { id: 'asc' } });
  if (existing) return existing;
  await prisma.room.upsert({
    where: { id: CANVAS_PAGE_ROOM_ID },
    update: {},
    create: { id: CANVAS_PAGE_ROOM_ID, name: 'Canvas sayfası', roomType: 'canvas-page' },
  });
  return prisma.media.create({
    data: {
      id: BigInt(Date.now()),
      roomId: CANVAS_PAGE_ROOM_ID,
      tileId: 'canvas-page',
      type: 'canvas',
      url: null,
      content: JSON.stringify({ items: [], bg: '#1a1a2e' }),
      width: 8, height: 4.5,
      posX: 0, posY: 0, posZ: 0,
      rotX: 0, rotY: 0, rotZ: 0,
    },
  });
}

app.get('/api/canvas-page', async (req, res) => {
  try {
    canvasPagePending ??= ensureCanvasPage().finally(() => { canvasPagePending = null; });
    const [media] = await serializeWithSync([await canvasPagePending]);
    res.json(media);
  } catch (err) {
    console.error('[canvas-page] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/header', async (req, res) => {
  try {
    const { tileId, width, height, position, rotation, bg = '#1a1a2e', color = '#ffffff', text = '' } = req.body;
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const id = BigInt(Date.now());
    const content = JSON.stringify({ text, bg, color });

    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId,
        type: 'header',
        url: null,
        content,
        width: parseFloat(width) || 4,
        height: parseFloat(height) || 1,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[header] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Sticky note tile — duvarda renkli yapışkan not. content: { text, color }.
// Metin/punto sığdırma tamamen istemcide; burada yalnız girdi temizlenir.
const STICKY_MAX_CHARS = 1000;
const STICKY_DEFAULT_COLOR = '#fde96b';
function stickyContent(text, color) {
  const t = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').slice(0, STICKY_MAX_CHARS) : '';
  const c = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : STICKY_DEFAULT_COLOR;
  return JSON.stringify({ text: t, color: c });
}

app.post('/api/sticky', async (req, res) => {
  try {
    const { tileId, width, height, position, rotation, color, text } = req.body;
    if (!tileId) return res.status(400).json({ error: 'tileId gerekli' });
    let pos, rot;
    try { pos = JSON.parse(position); rot = JSON.parse(rotation) } catch { return res.status(400).json({ error: 'Geçersiz konum/rotasyon' }) }
    if (!Array.isArray(pos) || !Array.isArray(rot)) return res.status(400).json({ error: 'Geçersiz konum/rotasyon' });
    const size = v => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 4 };

    const media = await prisma.media.create({
      data: {
        id: BigInt(Date.now()),
        roomId: activeRoomId,
        tileId,
        type: 'sticky',
        url: null,
        content: stickyContent(text, color),
        width: size(width),
        height: size(height),
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[sticky] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Defter tile — kitaplıktaki bir defterin duvardaki görünümü. İçerik yalnızca referanstır:
// { notebook: 'lib:<ShelfBook.id>' }; defterin sayfaları kitaplıkta (ShelfBook) durur, tile
// kopyalanınca da aynı deftere bakar. Varsayılan boyut metin tile'ı gibi 4 × 5.
// notebook gönderilmezse eski yerel defter (content: { pages: [...] }) oluşturulur — eski
// istemciler bozulmasın; eski tile'lar syncRoomDefterRaw ile raw/'a izdüşmeye devam eder.
app.post('/api/defter', async (req, res) => {
  try {
    const { tileId, width, height, position, rotation, notebook } = req.body;
    const roomId = req.body.roomId || activeRoomId;
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const id = BigInt(Date.now());
    let content;
    if (notebook !== undefined) {
      if (typeof notebook !== 'string' || !/^lib:\d{1,12}$/.test(notebook)) {
        return res.status(400).json({ error: 'Geçersiz defter' });
      }
      content = JSON.stringify({ notebook });
    } else {
      content = JSON.stringify({ pages: [{ title: '', blocks: [] }] });
    }

    const media = await prisma.media.create({
      data: {
        id,
        roomId,
        tileId,
        type: 'defter',
        url: null,
        content,
        width: parseFloat(width) || (notebook ? 4 : 6),
        height: parseFloat(height) || (notebook ? 5 : 4),
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
      },
    });

    res.json(serializeMedia(media));
  } catch (err) {
    console.error('[defter] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/canvas/:id/upload', canvasUpload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Dosya yok' });
  res.json({ url: `/uploads/images/${req.file.filename}` });
});

app.post('/api/canvas/:id/upload-audio', canvasAudioUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Dosya yok' });
  const url = `/uploads/audio/${req.file.filename}`;
  let title = '', artist = '', duration = 0, coverUrl = '';
  try {
    const { parseFile } = await import('music-metadata');
    const meta = await parseFile(req.file.path);
    title    = meta.common.title || '';
    artist   = meta.common.artist || '';
    duration = meta.format.duration || 0;
    const pic = meta.common.picture?.[0];
    if (pic) {
      const ext = pic.format?.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
      const coverName = `canvas-audio-cover-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      fs.writeFileSync(path.join(__dirname, 'public/uploads/images', coverName), pic.data);
      coverUrl = `/uploads/images/${coverName}`;
    }
  } catch (err) {
    console.error('[canvas upload-audio] ID3 parse hatası:', err.message);
  }
  // Başlık yoksa dosya adından türet (uzantısız, tire/alt çizgi → boşluk)
  if (!title) {
    title = safeName(req.file.originalname).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  }
  res.json({ url, title, artist, duration, coverUrl });
});

app.post('/api/canvas/:id/upload-pdf', canvasPdfUpload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'PDF dosyası yok' });
  const url = `/uploads/pdf/${req.file.filename}`;
  const size = req.file.size || 0;
  // Sayfa sayısı: sıkıştırılmamış sayfa sözlüklerini say (/Type /Page, /Pages hariç).
  // Object stream'li PDF'lerde sayfalar sıkıştırılmış olabilir → 0 döner, kart sayfa sayısını gizler.
  let pages = 0;
  try {
    const raw = fs.readFileSync(req.file.path, 'latin1');
    pages = (raw.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
  } catch (err) {
    console.error('[canvas upload-pdf] sayfa sayımı hatası:', err.message);
  }
  const title = safeName(req.file.originalname).replace(/\.pdf$/i, '').trim() || 'Belge';
  res.json({ url, title, size, pages });
});

// Farklı canvas'a yapıştırırken resim dosyalarını kopyalar
app.post('/api/canvas/copy-images', (req, res) => {
  const { urls } = req.body;
  const mapping = {};
  for (const srcUrl of (urls || [])) {
    if (!srcUrl?.startsWith('/uploads/')) continue;
    const srcPath = path.join(__dirname, 'public', srcUrl);
    if (!fs.existsSync(srcPath)) continue;
    const folder = srcUrl.startsWith('/uploads/audio/') ? 'audio' : srcUrl.startsWith('/uploads/pdf/') ? 'pdf' : 'images';
    const ext = path.extname(srcUrl);
    const newFilename = `canvas-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
    fs.copyFileSync(srcPath, path.join(__dirname, 'public', 'uploads', folder, newFilename));
    mapping[srcUrl] = `/uploads/${folder}/${newFilename}`;
  }
  res.json({ mapping });
});

app.put('/api/media/:id', async (req, res) => {
  let id;
  try { id = BigInt(req.params.id) } catch { return res.status(400).json({ error: 'Geçersiz ID' }) }
  const { width, height, content } = req.body;

  const existing = await prisma.media.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Not found' });

  const data = {};
  if (width !== undefined) data.width = parseFloat(width) || existing.width;
  if (height !== undefined) data.height = parseFloat(height) || existing.height;
  if (content !== undefined) data.content = content;

  const updated = await prisma.media.update({ where: { id }, data });

  // Senkron canvas: items/bg'yi gruptaki diğer satırlara yay; her kopyanın kendi pan/zoom'u korunur.
  let syncSiblings = [];
  if (updated.type === 'canvas' && updated.syncGroupId && content !== undefined) {
    let incoming = null;
    try { incoming = JSON.parse(content) } catch {}
    if (incoming) {
      const siblings = await prisma.media.findMany({ where: { syncGroupId: updated.syncGroupId, id: { not: id } } });
      syncSiblings = await prisma.$transaction(siblings.map(sib => {
        let own = {};
        try { own = JSON.parse(sib.content || '{}') } catch {}
        const merged = { ...own, items: incoming.items || [], bg: incoming.bg };
        return prisma.media.update({ where: { id: sib.id }, data: { content: JSON.stringify(merged) } });
      }));
    }
  }

  // Defter içeriği tek doğruluk kaynağıdır: içerik her değiştiğinde raw/'u saved=true
  // bloklardan bildirimsel yeniden izdüşür. Deterministik ad → aynı blok tekrar
  // kaydedilse bile duplicate olmaz; silinen/düzenlenip saved'i düşen bloklar raw'dan da
  // düşer. syncRoomDefterRaw fonksiyon bildirimi olduğundan hoist edilir (aşağıda tanımlı).
  if (updated.type === 'defter' && content !== undefined) {
    try { await syncRoomDefterRaw(updated.roomId) }
    catch (e) { console.error('[defter] raw sync failed:', e.message) }
  }
  const [out, ...sibs] = await serializeWithSync([updated, ...syncSiblings]);
  res.json(sibs.length ? { ...out, syncSiblings: sibs } : out);
});

app.post('/api/media/clone', async (req, res) => {
  const { sourceId, tileId, position, rotation } = req.body;
  // Mobil yapıştırırken bulunduğu odayı açıkça gönderir (web başka odaya geçince
  // global activeRoomId değişir); gönderilmezse eski davranış.
  const roomId = req.body.roomId || activeRoomId;
  // mode: 'copy' (bağımsız derin kopya) | 'sync' (senkron kopya, yalnız canvas) | 'move' (kesilen senkron canvas, bağ korunur)
  const mode = ['sync', 'move'].includes(req.body.mode) ? req.body.mode : 'copy';
  let source;
  try {
    source = await prisma.media.findUnique({ where: { id: BigInt(sourceId) } });
  } catch { return res.status(400).json({ error: 'Geçersiz ID' }); }
  if (!source) return res.status(404).json({ error: 'Kaynak bulunamadı' });
  if (mode === 'sync' && source.type !== 'canvas') return res.status(400).json({ error: 'Sync-kopya yalnızca canvas için' });

  const pos = JSON.parse(position);
  const rot = JSON.parse(rotation);

  // Senkron kopya ve senkron taşıma dosyaları paylaşır; normal kopya çoğaltır.
  const shareAssets = mode === 'sync' || (mode === 'move' && source.syncGroupId);
  let syncGroupId = null;
  if (mode === 'sync') {
    syncGroupId = source.syncGroupId || randomUUID();
    if (!source.syncGroupId) source = await prisma.media.update({ where: { id: source.id }, data: { syncGroupId } });
  } else if (mode === 'move') {
    syncGroupId = source.syncGroupId;
  }

  const newUrl = shareAssets ? source.url : copyUpload(source.url);
  const newContent = shareAssets || source.type !== 'canvas' ? source.content : copyCanvasAssets(source.content);

  const media = await prisma.media.create({
    data: {
      id: BigInt(Date.now()),
      roomId,
      tileId,
      type: source.type,
      url: newUrl,
      content: newContent,
      width: source.width,
      height: source.height,
      posX: parseFloat(pos[0]), posY: parseFloat(pos[1]), posZ: parseFloat(pos[2]),
      rotX: parseFloat(rot[0]), rotY: parseFloat(rot[1]), rotZ: parseFloat(rot[2]),
      rotOrder: String(rot[3] || 'XYZ'),
      syncGroupId,
    },
  });
  const [out, src] = await serializeWithSync([media, source]);
  res.json(mode === 'sync' ? { ...out, source: src } : out);
});

// Senkron grubun üyeleri (oda adlarıyla) — grup listesi / odaya git için.
app.get('/api/media/:id/sync-group', async (req, res) => {
  let id;
  try { id = BigInt(req.params.id) } catch { return res.status(400).json({ error: 'Geçersiz ID' }) }
  const item = await prisma.media.findUnique({ where: { id } });
  if (!item) return res.status(404).json({ error: 'Not found' });
  if (!item.syncGroupId) return res.json({ members: [] });
  const members = await prisma.media.findMany({
    where: { syncGroupId: item.syncGroupId },
    include: { room: { select: { name: true } } },
    orderBy: { id: 'asc' },
  });
  res.json({
    members: members.map(m => ({
      id: Number(m.id), roomId: m.roomId,
      roomName: m.roomId === CANVAS_PAGE_ROOM_ID ? 'Canvas sayfası' : (m.room?.name ?? m.roomId),
      isCanvasPage: m.roomId === CANVAS_PAGE_ROOM_ID,
      isCurrentRoom: m.roomId === activeRoomId, isSelf: m.id === id,
    })),
  });
});

// Tek kopyayı gruptan ayır: dosyalarını çoğaltır (artık paylaşmaz), bağı çözer.
app.post('/api/media/:id/unsync', async (req, res) => {
  let id;
  try { id = BigInt(req.params.id) } catch { return res.status(400).json({ error: 'Geçersiz ID' }) }
  const item = await prisma.media.findUnique({ where: { id } });
  if (!item) return res.status(404).json({ error: 'Not found' });
  const gid = item.syncGroupId;
  if (!gid) return res.json({ media: serializeMedia(item), siblings: [] });

  const updated = await prisma.media.update({ where: { id }, data: { syncGroupId: null, content: copyCanvasAssets(item.content) } });
  // Grubu çözülen son üye de (artık senkronsuz) kardeş olarak döner → istemci border'ını düşürür.
  const cleared = await cleanupSyncGroups([gid]);
  const siblings = await prisma.media.findMany({ where: { OR: [{ syncGroupId: gid }, { id: { in: cleared } }] } });
  res.json({ media: serializeMedia(updated), siblings: await serializeWithSync(siblings) });
});

// Grubu tümden dağıt: ilk üye dosyaları korur, diğerleri kendi kopyalarını alır; hepsi bağımsızlaşır.
app.post('/api/media/:id/unsync-all', async (req, res) => {
  let id;
  try { id = BigInt(req.params.id) } catch { return res.status(400).json({ error: 'Geçersiz ID' }) }
  const item = await prisma.media.findUnique({ where: { id } });
  if (!item) return res.status(404).json({ error: 'Not found' });
  if (!item.syncGroupId) return res.json({ members: [serializeMedia(item)] });

  const members = await prisma.media.findMany({ where: { syncGroupId: item.syncGroupId }, orderBy: { id: 'asc' } });
  const updated = await prisma.$transaction(members.map((m, i) => prisma.media.update({
    where: { id: m.id },
    data: { syncGroupId: null, ...(i === 0 ? {} : { content: copyCanvasAssets(m.content) }) },
  })));
  res.json({ members: updated.map(serializeMedia) });
});

app.delete('/api/media/:id', async (req, res) => {
  let id;
  try { id = BigInt(req.params.id) } catch { return res.status(400).json({ error: 'Geçersiz ID' }) }
  const item = await prisma.media.findUnique({ where: { id } });
  if (!item) return res.status(404).json({ error: 'Not found' });

  // Senkron canvas'ın dosyaları kardeşleriyle ortak: grupta başka üye kaldıysa dokunma.
  const sharedWithSiblings = item.syncGroupId
    ? (await prisma.media.count({ where: { syncGroupId: item.syncGroupId, id: { not: id } } })) > 0
    : false;

  if (item.type === 'canvas' && item.content && !sharedWithSiblings) {
    try {
      const parsed = JSON.parse(item.content);
      unlinkUploads((parsed.items || []).flatMap(itemAssetUrls));
    } catch {}
  }

  if (item.url && item.url.startsWith('/uploads/')) {
    const filePath = path.join(__dirname, 'public', item.url);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }

  if (item.type === 'session') removeSessionRecall(String(id));   // öksüz recall checkpoint'i bırakma
  if (item.type === 'roomsession') await stopTerminalsForMedia(id, item.roomId)

  // Loop'lu tile silinirken çalışan runner'ı durdur ve havuz oturumlarını kapat —
  // yoksa runner recall yazmaya (ve harcamaya) devam eder, havuzda ölü kayıt sızar.
  if (item.type === 'roomsession' || item.type === 'multiagent' || item.type === 'roomenv') {
    const key = String(id);
    const loop = loopPool.get(key);
    if (loop) { try { loop.abort(); } catch {} loopPool.delete(key); }
    sessionPool.evict(`roomsession:${key}`);
    sessionPool.evictPrefix(`multiagent:${key}:`);
    sessionPool.evictPrefix(`multiagent:${key}~warm:`);
    if (item.type === 'multiagent' || item.type === 'roomenv') maGit.dropMediaWorktrees(roomProjectDir(item.roomId), maWorktreeRoot(item.roomId), key);
  }

  // ProjectView: dev server oda başına tek — bu odada BAŞKA projectview tile
  // kalmadıysa server'ı durdur (öksüz dev process bırakma).
  if (item.type === 'projectview') {
    const others = await prisma.media.count({ where: { roomId: item.roomId, type: 'projectview', id: { not: id } } });
    if (others === 0) stopRoomServer(item.roomId);
  }

  await prisma.media.delete({ where: { id } });

  // Odaya özgü defter: ona bakan son tile (ya da kart) duvardan kalktıysa içindekilerle silinir
  const releasedBooks = await releaseRoomBooks(libIdsIn(item.content));

  // Kalan kardeşleri güncel syncCount'la döndür (tek kalan üyenin bağı çözülür).
  let siblings = [];
  if (item.syncGroupId) {
    const cleared = await cleanupSyncGroups([item.syncGroupId]);
    const rows = await prisma.media.findMany({ where: { OR: [{ syncGroupId: item.syncGroupId }, { id: { in: cleared } }] } });
    siblings = await serializeWithSync(rows);
  }
  res.json({ success: true, siblings, releasedBooks });
});

// YouTube oEmbed meta proxy (title + thumbnail — avoids browser CORS)
app.get('/api/youtube-meta', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url gerekli' });
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`);
    if (!r.ok) return res.status(r.status).json({ error: 'oEmbed hatası' });
    const d = await r.json();
    res.json({ title: d.title || '', thumbnail_url: d.thumbnail_url || '', author_name: d.author_name || '' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Harici görsel proxy — CORS'suz görselleri canvas'ta indirme / panoya kopyalama için
// sunucu üzerinden getirir. Yalnızca http(s) ve image/* yanıtlar, en fazla 25MB.
const IMAGE_PROXY_MAX = 25 * 1024 * 1024;
app.get('/api/image-proxy', async (req, res) => {
  let target;
  try { target = new URL(String(req.query.url || '')); } catch { return res.status(400).json({ error: 'Geçersiz url' }); }
  if (!/^https?:$/.test(target.protocol)) return res.status(400).json({ error: 'Yalnızca http(s)' });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(target, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': LINK_META_UAS[1], 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8' },
    });
    const contentType = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\//i.test(contentType)) {
      r.body?.cancel?.().catch?.(() => {});
      return res.status(502).json({ error: r.ok ? 'Görsel değil' : `HTTP ${r.status}` });
    }
    if (Number(r.headers.get('content-length')) > IMAGE_PROXY_MAX) {
      r.body?.cancel?.().catch?.(() => {});
      return res.status(413).json({ error: 'Görsel çok büyük' });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > IMAGE_PROXY_MAX) return res.status(413).json({ error: 'Görsel çok büyük' });
    res.set('Content-Type', contentType).send(buf);
  } catch (err) {
    res.status(502).json({ error: err.name === 'AbortError' ? 'Zaman aşımı' : err.message });
  } finally {
    clearTimeout(timer);
  }
});

// Generic link meta proxy — Open Graph title + image for any URL (avoids CORS)
// Bazı siteler bot UA'yı engeller (Medium), bazıları tarayıcı UA'yı (Cloudflare
// fingerprint uyuşmazlığı) — biri boş dönerse diğeriyle tekrar denenir.
const LINK_META_UAS = [
  'Mozilla/5.0 (compatible; FocusRoomBot/1.0; +link-preview)',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];

const decodeHtmlEntities = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
  .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(+d); } catch { return ''; } })
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// HTML'in başını (</head>'e kadar, en fazla ~200KB) ham bayt olarak indirip
// doğru charset ile decode eder. HTML olmayan yanıtlarda (görsel vs.) null döner.
async function fetchHtmlHead(url, userAgent) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': userAgent,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'tr-TR,tr;q=0.9,en-US,en;q=0.8',
      },
    });
    const contentType = r.headers.get('content-type') || '';
    if (!r.ok || (contentType && !/text\/html|application\/xhtml/i.test(contentType))) {
      r.body?.cancel?.().catch?.(() => {});
      return null;
    }
    const chunks = [];
    let total = 0;
    const reader = r.body?.getReader?.();
    if (reader) {
      const probe = new TextDecoder();
      let probed = '';
      while (total < 200000) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
        probed += probe.decode(value, { stream: true });
        if (/<\/head>/i.test(probed)) break;
      }
      reader.cancel().catch(() => {});
    } else {
      chunks.push(new Uint8Array(await r.arrayBuffer()));
    }
    const buf = Buffer.concat(chunks);
    let html = buf.toString('utf8');
    let charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1]
      || html.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || '';
    if (charset && !/^utf-?8$/i.test(charset)) {
      try { html = new TextDecoder(charset).decode(buf); } catch {}
    }
    return html.slice(0, 200000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseLinkMeta(html, target) {
  const pick = (names) => {
    for (const name of names) {
      const re = new RegExp(
        `<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, 'i');
      const tag = html.match(re)?.[0];
      if (tag) {
        // tırnak tipine duyarlı — content="it's fine" apostrofta kesilmesin
        const m = tag.match(/content="([^"]*)"|content='([^']*)'/i);
        const c = m?.[1] ?? m?.[2];
        if (c) return decodeHtmlEntities(c.trim());
      }
    }
    return '';
  };

  let title = pick(['og:title', 'twitter:title']);
  if (!title) {
    const t = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    if (t) title = decodeHtmlEntities(t);
  }
  let image = pick(['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
  if (image) { try { image = new URL(image, target).href; } catch { image = ''; } }
  const siteName = pick(['og:site_name']) || target.hostname;

  return {
    title: title ? title.replace(/\s+/g, ' ').slice(0, 300) : '',
    image,
    siteName,
  };
}

app.get('/api/link-meta', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url gerekli' });
  let target;
  try { target = new URL(url); } catch { return res.status(400).json({ error: 'geçersiz url' }); }
  if (!/^https?:$/.test(target.protocol)) return res.status(400).json({ error: 'yalnızca http(s)' });

  let meta = { title: '', image: '', siteName: target.hostname };
  for (const ua of LINK_META_UAS) {
    const html = await fetchHtmlHead(url, ua);
    if (!html) continue;
    const m = parseLinkMeta(html, target);
    if (m.title || m.image) { meta = m; break; }
    meta = m;
  }
  res.json(meta);
});

// ─── Live Session (works standalone — no VS Code required) ───────────────────

const CWD_KEY = process.cwd().replace(/\//g, '-') // e.g. -home-sedat-projects-...
const PROJECT_DIR = path.join(os.homedir(), '.claude', 'projects', CWD_KEY)

// Session ID pinned for this server process lifetime (set on first message if no prior session)
let pinnedSessionId = null

function getLiveSession() {
  // Strategy 1: pinned session from this server run
  if (pinnedSessionId) {
    const jsonlPath = path.join(PROJECT_DIR, `${pinnedSessionId}.jsonl`)
    if (fs.existsSync(jsonlPath)) return { sessionId: pinnedSessionId, jsonlPath }
  }

  // Strategy 2: active VS Code session (most recent subdir under /tmp/claude-1000)
  try {
    const tmpDir = path.join('/tmp/claude-1000', CWD_KEY)
    const entries = fs.readdirSync(tmpDir, { withFileTypes: true })
    const dirs = entries.filter(e => e.isDirectory()).map(e => ({
      name: e.name,
      mtime: fs.statSync(path.join(tmpDir, e.name)).mtimeMs,
    }))
    if (dirs.length) {
      dirs.sort((a, b) => b.mtime - a.mtime)
      const sessionId = dirs[0].name
      const jsonlPath = path.join(PROJECT_DIR, `${sessionId}.jsonl`)
      if (fs.existsSync(jsonlPath)) return { sessionId, jsonlPath }
    }
  } catch {}

  // Strategy 3: most recently modified JSONL in ~/.claude/projects/{CWD_KEY}/
  try {
    fs.mkdirSync(PROJECT_DIR, { recursive: true })
    const files = fs.readdirSync(PROJECT_DIR)
      .filter(f => f.endsWith('.jsonl'))
      .map(f => ({ sessionId: f.slice(0, -6), mtime: fs.statSync(path.join(PROJECT_DIR, f)).mtimeMs }))
    if (files.length) {
      files.sort((a, b) => b.mtime - a.mtime)
      const { sessionId } = files[0]
      return { sessionId, jsonlPath: path.join(PROJECT_DIR, `${sessionId}.jsonl`) }
    }
  } catch {}

  return null // no prior session — first message will create one
}

// media.content stores JSON: { sessionId?, model, effort }
// Backward compat: plain session ID string → treat as sessionId
function parseSessionContent(raw) {
  const defaults = { sessionId: null, model: DEFAULT_MODEL, effort: 'normal', permissionMode: 'bypassPermissions' }
  if (!raw) return defaults
  if (!raw.startsWith('{')) return { ...defaults, sessionId: raw }
  try {
    const o = { ...defaults, ...JSON.parse(raw) }
    return { ...o, effort: normalizeEffortSetting(o.effort) }
  } catch { return defaults }
}

// Aşama 10b: efor yalnız 5 seviyeden biri ya da 'normal' (oto) olarak saklanır.
function formatSessionContent(obj) {
  return JSON.stringify('effort' in (obj || {}) ? { ...obj, effort: normalizeEffortSetting(obj.effort) } : obj)
}

// İnteraktif soru/onay tool'ları — HER izin modunda (bypass dahil) köprüye düşmeli:
// AskUserQuestion (çoktan seçmeli seçenek soruları) ve ExitPlanMode (plan onayı).
// Bunlar headless stream-json modunda yerel olarak yanıtlanamaz; hook ile yakalayıp
// tarayıcıdan gelen yanıtı deny+reason olarak modele geri besleriz (spike ile doğrulandı).
const INTERACTIVE_TOOLS_MATCHER = 'AskUserQuestion|ExitPlanMode'

// İzin modunu CLI bayraklarına çevirir.
// - plan/acceptEdits: doğrudan CLI modu + interaktif-tool hook'u
// - ask: default mod + her tool için PreToolUse hook (Faz 2). Hook her tool öncesi izin
//   köprüsüne sorar; kullanıcı tarayıcıdan onaylar/redder. (bkz. permission-hook.js)
// - bypass (varsayılan): --dangerously-skip-permissions + interaktif-tool hook'u
// Not: ask dışı modlarda hook yalnız AskUserQuestion|ExitPlanMode'a takılır; normal
// tool'ların izin gevşekliği/performansı değişmez.
function permissionArgs(mode) {
  if (mode === 'plan')        return ['--permission-mode', 'plan',        '--settings', permSettingsJson(INTERACTIVE_TOOLS_MATCHER)]
  if (mode === 'acceptEdits') return ['--permission-mode', 'acceptEdits', '--settings', permSettingsJson(INTERACTIVE_TOOLS_MATCHER)]
  if (mode === 'ask')         return ['--permission-mode', 'default',     '--settings', permSettingsJson('*')]
  return ['--dangerously-skip-permissions', '--settings', permSettingsJson(INTERACTIVE_TOOLS_MATCHER)]
}

// CLI'a verilecek inline settings (PreToolUse hook'u verilen matcher ile kaydeder).
// Her modda ikinci bir PreToolUse girdisi: Bash koruma kilidi (bash-guard-hook.js).
// Ajanın pkill/killall vb. ile Focus Room backend'ini öldürmesini engeller
// (2026-11-28 olayı: `pkill -f "node server.js"` bench sunucusunu öldürdü).
// 'ask' modunda '*' matcher'ı da Bash'i kapsar; iki hook da çalışır, deny kazanır.
function permSettingsJson(matcher) {
  const hookPath = path.join(__dirname, 'permission-hook.js')
  const guardPath = path.join(__dirname, 'bash-guard-hook.js')
  return JSON.stringify({
    hooks: { PreToolUse: [
      { matcher, hooks: [{ type: 'command', command: `node "${hookPath}"` }] },
      { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${guardPath}"` }] },
    ] },
  })
}

// ── İnteraktif izin köprüsü (PreToolUse hook ↔ tarayıcı) ──────────────────────
// Hook (ayrı süreç) /api/permission/ask'a POST atıp bloklanır; biz isteği aktif
// SSE akışına "permission_request" olarak yazarız, kullanıcı kararı gelince hook'a
// yanıt döneriz. session_id ile doğru tile'a eşleriz.
const sessionStreams = new Map()      // session_id → aktif SSE res
const pendingPermissions = new Map()  // tool_use_id → { resolve }
const AUTO_ALLOW_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'TodoWrite'])
const PERM_TIMEOUT_MS = 5 * 60 * 1000

// onEvent sarmalayıcı: init'te SSE akışını session_id ile kaydeder, kapanışta siler
function withStreamRegistry(res, inner) {
  let sid = null
  res.on('close', () => { if (sid && sessionStreams.get(sid) === res) sessionStreams.delete(sid) })
  return (ev) => {
    if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id) {
      sid = ev.session_id
      sessionStreams.set(sid, res)
    }
    inner?.(ev)
  }
}

// Hook bunu çağırır ve kullanıcı karar verene (ya da zaman aşımına) kadar bloklanır
app.post('/api/permission/ask', (req, res) => {
  const { session_id, tool_name, tool_input, tool_use_id } = req.body || {}

  // İnteraktif sorular (her modda köprüye düşer) — allow/deny izin kartından farklı UI.
  const isQuestion = tool_name === 'AskUserQuestion'
  const isPlan     = tool_name === 'ExitPlanMode'

  // Salt-okunur araçları kullanıcıyı yormadan otomatik onayla ("ask for edits" mantığı).
  // İnteraktif sorular bu kısayolu atlar — her zaman kullanıcıya sorulur.
  if (!isQuestion && !isPlan && AUTO_ALLOW_TOOLS.has(tool_name)) {
    return res.json({ decision: 'allow', reason: 'salt-okunur araç otomatik onaylandı' })
  }
  if (!tool_use_id) return res.json({ decision: 'deny', reason: 'tool_use_id yok' })

  const stream = session_id && sessionStreams.get(session_id)
  if (!stream) {
    // Yanıtlayacak aktif arayüz yok: modeli takmadan güvenli varsayımla devam ettir.
    if (isQuestion) return res.json({ decision: 'deny', reason: 'Kullanıcı şu an yanıt veremiyor; en makul varsayımla devam et.' })
    if (isPlan)     return res.json({ decision: 'allow', reason: 'Aktif arayüz yok — plan otomatik onaylandı.' })
    return res.json({ decision: 'deny', reason: 'Onaylayacak aktif arayüz yok' })
  }

  // İsteği tarayıcıya tool tipine uygun olay olarak bas
  try {
    let payload
    if (isQuestion)  payload = { type: 'ask_question', toolUseId: tool_use_id, questions: tool_input?.questions || [] }
    else if (isPlan) payload = { type: 'plan_review',  toolUseId: tool_use_id, plan: tool_input?.plan || '' }
    else             payload = { type: 'permission_request', toolUseId: tool_use_id, toolName: tool_name, toolInput: tool_input }
    stream.write(`data: ${JSON.stringify(payload)}\n\n`)
  } catch {}

  // Faz E: oturum artık kullanıcıdan girdi bekliyor → tile rozeti 'girdi bekliyor'.
  const kind = isQuestion ? 'question' : isPlan ? 'plan' : 'permission'
  findSessionBySid(session_id)?._setStatus('input_needed', { kind, toolUseId: tool_use_id, toolName: tool_name })

  const timer = setTimeout(() => {
    if (pendingPermissions.delete(tool_use_id)) {
      res.json({ decision: 'deny', reason: 'Zaman aşımı' })
      // Faz E: deny ile tur devam ediyor → rozet running'e dönsün.
      const s = findSessionBySid(session_id)
      if (s?.status === 'input_needed') s._setStatus('running')
    }
  }, PERM_TIMEOUT_MS)

  pendingPermissions.set(tool_use_id, {
    sessionId: session_id,   // Faz E: karar gelince rozeti geri çevirmek için
    resolve: (decision, reason) => {
      clearTimeout(timer)
      res.json({ decision, reason: reason || '' })
    },
  })
})

// Faz E: session_id → canlı PersistentSession (havuz küçük, tarama ucuz).
// İzin köprüsü PersistentSession dışında aktığı için rozet geçişleri buradan bulunur.
function findSessionBySid(sid) {
  if (!sid) return null
  for (const s of sessionPool.map.values()) if (s.sessionId === sid) return s
  return null
}

// Tarayıcı kullanıcının kararını buraya yollar
app.post('/api/permission/decision', (req, res) => {
  const { toolUseId, decision, reason } = req.body || {}
  const pending = pendingPermissions.get(toolUseId)
  if (!pending) return res.status(404).json({ error: 'Bekleyen izin isteği yok' })
  pendingPermissions.delete(toolUseId)
  pending.resolve(decision === 'allow' ? 'allow' : 'deny', reason)
  // Faz E: karar verildi, tur devam ediyor → rozet running'e dönsün.
  const s = findSessionBySid(pending.sessionId)
  if (s?.status === 'input_needed') s._setStatus('running')
  res.json({ ok: true })
})

// cliModel(): server/sessions/spawnProfiles.js (Aşama 2).

function parseLiveMessages(content) {
  const messages = []
  for (const line of content.split('\n').filter(Boolean)) {
    try {
      const d = JSON.parse(line)
      if (d.isSidechain) continue
      const msg = d.message
      if (!msg) continue
      const blocks = Array.isArray(msg.content) ? msg.content : []

      if (msg.role === 'user') {
        // --print mode writes user content as a plain string, not blocks
        if (typeof msg.content === 'string' && msg.content.trim() && !msg.content.startsWith('<')) {
          messages.push({ role: 'user', text: msg.content, id: d.uuid })
        }
        for (const b of blocks) {
          if (b.type === 'text' && b.text?.trim()) {
            messages.push({ role: 'user', text: b.text, id: d.uuid })
          }
          if (b.type === 'tool_result') {
            const out = Array.isArray(b.content)
              ? b.content.filter(c => c.type === 'text').map(c => c.text).join('\n')
              : (typeof b.content === 'string' ? b.content : '')
            if (out.trim()) {
              messages.push({ role: 'tool_result', text: out, id: `tr-${b.tool_use_id}` })
            }
          }
        }
      }

      if (msg.role === 'assistant') {
        for (const b of blocks) {
          if (b.type === 'text' && b.text?.trim()) {
            messages.push({ role: 'assistant', text: b.text, id: `${d.uuid}-text` })
          }
          if (b.type === 'tool_use') {
            const cmd = b.input?.command || b.input?.description || b.name
            messages.push({ role: 'tool_call', text: cmd, toolName: b.name, id: `${d.uuid}-${b.id}` })
          }
        }
      }
    } catch {}
  }
  return messages
}

app.get('/api/session/live', (req, res) => {
  const info = getLiveSession()
  if (!info) {
    return res.status(404).json({ error: 'Aktif Claude Code session bulunamadı' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  // Send all existing messages as init
  let lineCount = 0
  try {
    const content = fs.existsSync(info.jsonlPath) ? fs.readFileSync(info.jsonlPath, 'utf8') : ''
    const messages = parseLiveMessages(content)
    res.write(`data: ${JSON.stringify({ type: 'init', messages })}\n\n`)
    lineCount = content.split('\n').filter(Boolean).length
  } catch { lineCount = 0 }

  // Watch for new lines
  let lastLineCount = lineCount
  let watcher = null
  try {
    watcher = fs.watch(info.jsonlPath, () => {
      try {
        const content = fs.readFileSync(info.jsonlPath, 'utf8')
        const lines = content.split('\n').filter(Boolean)
        if (lines.length > lastLineCount) {
          const newContent = lines.slice(lastLineCount).join('\n')
          lastLineCount = lines.length
          const newMessages = parseLiveMessages(newContent)
          for (const m of newMessages) {
            res.write(`data: ${JSON.stringify({ type: 'update', message: m })}\n\n`)
          }
        }
      } catch {}
    })
  } catch {}

  res.on('close', () => watcher?.close())
})

app.post('/api/session/live/message', (req, res) => {
  const { message } = req.body
  if (!message?.trim()) return res.status(400).json({ error: 'Mesaj gerekli' })

  const info = getLiveSession()
  if (!info) return res.status(404).json({ error: 'Aktif session yok' })

  const sp = Spawn.oneShot('live-session', { sessionId: info.sessionId, message: message.trim() }, SPAWN_CTX)
  streamClaudeToSSE(res, sp.args, { usageType: sp.usageType, envOverrides: sp.env })
})

// ─── Ortak yardımcılar (hem tek-atış streamClaudeToSSE hem kalıcı oturum yolu) ──
// CLI stream-json çıktısında tarayıcıya ilettiğimiz event türleri.
const FORWARD_TYPES = new Set(['assistant', 'tool', 'result', 'system'])

// Faz D: token-token akış. PARTIAL_STREAM_TILES (spawnProfiles.js) tile'larının
// spawn'ına --include-partial-messages eklenir; CLI'dan gelen stream_event/text_delta
// parçaları SSE'ye kompakt {type:'delta', id, text} olarak iner (ham stream_event
// iletilmez — hacim küçük kalır, SSE sözleşmesi geriye uyumlu ek alır).
// Spawn edilen claude'a sızdırmamamız gereken oynak env değişkenleri.
const CLAUDE_VOLATILE_ENV = ['CLAUDECODE','CLAUDE_CODE_CHILD_SESSION','CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_ENTRYPOINT','AI_AGENT','CLAUDE_AGENT_SDK_VERSION']

function sseLine(ev) { return `data: ${JSON.stringify(ev)}\n\n` }

function setSSEHeaders(res) {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()
}

function buildSpawnEnv(envOverrides) {
  const env = { ...process.env, ...(envOverrides || {}), FOCUS_ROOM_PORT: String(port), FOCUS_ROOM_PID: String(process.pid) }
  for (const v of CLAUDE_VOLATILE_ENV) delete env[v]
  return env
}

// ─── Günlük token sayacı (tile tipi bazında görünürlük) ──────────────────────
// Her `result` olayının usage'ı gün → tileType kırılımıyla data/usage-daily.json'a
// işlenir. Amaç: hangi tile tipinin ne yaktığını görmek — gelecek optimizasyonlar
// (ve içerik-diyeti kararı) bu veriye dayansın. Yazım debounce'lu + atomic.
// İzole ölçüm için env ile override edilebilir: bench sunucusu ayrı dosyaya yazar,
// böylece dev sunucusuyla aynı usage-daily.json'u paylaşıp delta'yı kirletmez (faz1).
const USAGE_FILE = process.env.USAGE_FILE
  ? path.resolve(process.env.USAGE_FILE)
  : path.join(__dirname, 'data', 'usage-daily.json')
let _usageDaily = null
let _usageFlushTimer = null

function _loadUsageDaily() {
  if (_usageDaily) return _usageDaily
  try { _usageDaily = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) }
  catch { _usageDaily = {} }
  return _usageDaily
}

function _flushUsageDaily() {
  _usageFlushTimer = null
  try {
    fs.mkdirSync(path.dirname(USAGE_FILE), { recursive: true })
    const tmp = `${USAGE_FILE}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(_usageDaily, null, 2))
    fs.renameSync(tmp, USAGE_FILE)
  } catch (e) { console.error('[usage-daily] yazım hatası:', e.message) }
}

// Aşama 1: kota ağırlıkları. data/quota-weights.json varsa varsayılanların üstüne
// yazar (kendi sayaç okumalarımızla kalibrasyon için); yoksa server/quotaLedger.js
// içindeki üçüncü taraf tahmin kullanılır.
const QUOTA_WEIGHTS = Quota.loadWeights(() =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'quota-weights.json'), 'utf8')))

// result olayından tur kaydı (kota puanı, soğuk tur, model kırılımı) üret.
// prevModelUsage: kalıcı süreçte önceki result'ın modelUsage'ı (birikimli alan).
// firstUsage: turun ilk ana-konuşma assistant olayının usage'ı (soğuk tur tespiti;
// result.usage.iterations SON isteği taşır, ilkini değil).
function quotaRecord(ev, fallbackModel, prevModelUsage = null, firstUsage = null, toolResultChars = 0) {
  return Quota.turnRecord(ev, { fallbackModel, prevModelUsage, firstUsage, toolResultChars, weights: QUOTA_WEIGHTS })
}

// Ana konuşmaya dönen araç sonuçlarının karakter toplamı (subagent hariç). Aşama 4
// (çıktı sıkıştırma) kararı için gerçek kullanım verisi toplar.
function toolResultCharsOf(ev) {
  if (ev?.type !== 'user' || ev.parent_tool_use_id || ev.isSidechain) return 0
  const c = ev.message?.content
  if (!Array.isArray(c)) return 0
  let n = 0
  for (const b of c) {
    if (b?.type !== 'tool_result') continue
    n += typeof b.content === 'string' ? b.content.length : JSON.stringify(b.content ?? '').length
  }
  return n
}

// Bir olay turun ilk ana-konuşma API isteğinin usage'ını taşıyor mu? (subagent hariç)
function mainAssistantUsage(ev) {
  if (ev?.type !== 'assistant' || ev.parent_tool_use_id || ev.isSidechain) return null
  return ev.message?.usage || null
}

// Bağlam barı: result.usage turdaki TÜM API isteklerinin TOPLAMIDIR (14 araç çağrılı
// bir turda ~697K "girdi", gerçek bağlam ~66K). Bağlam doluluğu = turun SON ana-konuşma
// isteğinin girdisi (fresh + cache okuma + cache yazma). Yoksa usage.iterations[0]
// (turun son isteği, bkz. quotaLedger.js), o da yoksa toplam (tek istekli turda aynı).
function contextUsageOf(lastUsage, resultUsage) {
  const u = lastUsage || resultUsage?.iterations?.[0] || resultUsage
  if (!u) return null
  const fresh = u.input_tokens || 0
  const cached = u.cache_read_input_tokens || 0
  const created = u.cache_creation_input_tokens || 0
  return { used: fresh + cached + created, fresh, cached, created, source: lastUsage ? 'last' : (resultUsage?.iterations?.[0] ? 'iterations' : 'sum') }
}

// rec: quotaRecord() çıktısı (tur kaydı). Eski çağrı biçimi (ham usage) kabul edilmez —
// tüm çağıranlar Aşama 1'de tur kaydına geçti.
function recordGlobalUsage(tileType, rec) {
  if (!rec || !tileType) return
  const store = _loadUsageDaily()
  const day = new Date().toISOString().slice(0, 10)
  const byType = store[day] || (store[day] = {})
  const t = byType[tileType] || (byType[tileType] = { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, processedTotal: 0 })
  // processedTotal korunur (eski bench'lerle kıyas için); asıl metrik artık
  // quotaPoints — abonelik sayacının token türlerine verdiği ağırlıkla.
  Quota.accumulate(t, rec)
  if (!_usageFlushTimer) {
    _usageFlushTimer = setTimeout(_flushUsageDaily, 5000)
    if (_usageFlushTimer.unref) _usageFlushTimer.unref()
  }
}

// Tur-başı yapılandırılmış usage logu (faz1 İş 1.1): cacheRead'in tur tur nasıl
// biriktiği çıplak gözle okunsun — multiagent 2.46M cacheRead kök nedeni bu
// birikimdi. Tek satır, grep-dostu format. Aşama 1: q= kota puanı (haftalık %),
// cold= turun ilk isteği prefix'i yeniden yazdı mı, tools= araç-tur sayısı.
function logTurnUsage({ tile, key, turn, model, rec }) {
  if (!rec) return
  const u = rec.usage
  const total = u.input + u.cacheWrite + u.cacheRead + u.output
  console.error(`[turn-usage] tile=${tile || '?'} key=${key || '-'} turn=${turn || 1} in=${u.input} cw=${u.cacheWrite} cr=${u.cacheRead} out=${u.output} total=${total} q=${rec.points.toFixed(4)} cold=${rec.cold ? 1 : 0} tools=${rec.turns} toolchars=${rec.toolResultChars || 0} cw1h=${u.cw1h} cw5m=${u.cw5m} model=${model || rec.family || '-'}`)
}

// Spawn arg listesinden bir bayrağın değerini oku (turn-usage logunda model için).
function cliArgValue(args, flag) {
  const i = args.indexOf(flag)
  return i >= 0 && args[i + 1] ? args[i + 1] : null
}

app.get('/api/usage/daily', (req, res) => {
  const days = Math.max(1, Math.min(90, parseInt(req.query.days, 10) || 7))
  const store = _loadUsageDaily()
  const out = {}
  for (const day of Object.keys(store).sort().slice(-days)) {
    out[day] = {}
    for (const [tile, t] of Object.entries(store[day])) {
      // Aşama 1 öncesi kayıtlarda quotaPoints yok → token toplamından tahmin et ve
      // işaretle (model bilinmediği için varsayılan aile). Saklanan veri değişmez.
      out[day][tile] = t.quotaPoints == null
        ? { ...t, quotaPoints: Quota.estimateLegacyPoints(t, QUOTA_WEIGHTS), quotaEstimated: true }
        : t
    }
  }
  res.json(out)
})

// Kota ağırlıkları ve kaynakları (Kota Panosu tile'ı ve bench raporu için).
app.get('/api/usage/weights', (req, res) => {
  res.json(QUOTA_WEIGHTS)
})

// ─── Efor (Aşama 10b: VS Code ile aynı 5 seviye) ─────────────────────────────
// Arayüz "oto" seçiliyken fiilen uygulanacak seviyeyi gösterebilsin diye kullanıcının
// kayıtlı seviyeleri (~/.claude/settings.json → modelSettings[model].effortLevel,
// VS Code'un model seçicisinin yazdığı yer) ve üst düzey effortLevel okunur.
// Çözümleme kuralları src/utils/effort.js → resolveAutoEffort.
function readUserEffortSettings() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'))
    const userSaved = {}
    for (const [model, v] of Object.entries(j.modelSettings || {})) {
      if (isEffortLevel(v?.effortLevel)) userSaved[model] = v.effortLevel
    }
    return { userSaved, userTopLevel: isEffortLevel(j.effortLevel) ? j.effortLevel : null }
  } catch { return { userSaved: {}, userTopLevel: null } }
}
app.get('/api/effort/defaults', (req, res) => {
  res.json(readUserEffortSettings())
})

// Ayar güncellemesinde geçersiz efor/skill → 400 (sessizce 'oto'ya düşmesin; UI hatası görünür olsun).
app.patch(/^\/api\/(ai-session|roomchat|roomsession|bluprint)\/[^/]+\/settings$/, (req, res, next) => {
  const e = req.body?.effort
  if (e !== undefined && e !== 'normal' && !isEffortLevel(e)) {
    return res.status(400).json({ error: `Geçersiz efor: ${e} (low, medium, high, xhigh, max ya da normal)` })
  }
  // Skill anahtarı (ASAMA10): yalnız true/false.
  if (req.body?.skills !== undefined && typeof req.body.skills !== 'boolean') {
    return res.status(400).json({ error: 'skills true ya da false olmalı' })
  }
  next()
})

// Spawns the claude CLI and streams its stream-json output to an SSE response.
// Handles both normal stdout mode and "background task" mode (when the CLI
// detects it's running inside an active session it writes output to a task
// file instead of stdout — we detect the path and poll the file).
// opts.onEvent(ev) is called for every forwarded event.
// NOT: Tek-atış yol — VS Code köprüsü ve graf-build gibi gerçekten kısa ömürlü
// spawn'lar için. Çok turlu sohbet tile'ları kalıcı havuzu (SessionPool) kullanır.
function streamClaudeToSSE(res, args, opts = {}) {
  setSSEHeaders(res)

  const spawnEnv = { ...process.env, ...(opts.envOverrides || {}), FOCUS_ROOM_PORT: String(port), FOCUS_ROOM_PID: String(process.pid) }
  for (const v of CLAUDE_VOLATILE_ENV) {
    delete spawnEnv[v]
  }

  let finished = false
  let pollInterval = null
  let idleTimer = null
  let heartbeat = null
  let sawResult = false
  let firstUsage = null   // Aşama 1 düzeltmesi: turun ilk isteği (soğuk tur tespiti)
  let lastUsage = null    // bağlam barı: turun son ana-konuşma isteği
  let toolChars = 0       // turdaki araç sonucu karakteri

  function finish() {
    if (finished) return
    finished = true
    if (pollInterval) clearInterval(pollInterval)
    if (idleTimer) clearTimeout(idleTimer)
    if (heartbeat) clearInterval(heartbeat)
    res.write('data: {"type":"done"}\n\n')
    res.end()
  }

  function resetIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer)
    // Güvenlik ağı: 'result' olayı asıl bitiş sinyalidir (aşağıda forwardLine'da
    // yakalanır). Bu sayaç yalnızca result hiç gelmezse (çökme vb.) devreye girer;
    // bu yüzden uzun tool çağrılarını/düşünme duraklamalarını kesmeyecek kadar geniş.
    idleTimer = setTimeout(finish, 120000)
  }

  // SSE bağlantısını canlı tut: boşta kapanmayı ve ara katman buffer'lamasını önler.
  heartbeat = setInterval(() => {
    if (!finished) { try { res.write(': ping\n\n') } catch {} }
  }, 15000)

  function forwardLine(line) {
    if (!line.trim()) return false
    try {
      const ev = JSON.parse(line)
      const mainUsage = mainAssistantUsage(ev)
      if (!firstUsage) firstUsage = mainUsage
      if (mainUsage) lastUsage = mainUsage
      toolChars += toolResultCharsOf(ev)
      if (ev.type === 'result' && ev.usage) {
        ev.contextUsage = contextUsageOf(lastUsage, ev.usage)
        // Tek-atış süreç: modelUsage birikimli ama tek result olduğundan delta = tamamı.
        const model = cliArgValue(args, '--model')
        const rec = quotaRecord(ev, model, null, firstUsage, toolChars)
        recordGlobalUsage(opts.usageType, rec)
        logTurnUsage({ tile: opts.usageType, key: opts.usageKey || opts.usageType, turn: 1, model, rec })
        ev.quota = rec   // tarayıcı (Aşama 8 arayüzü) ve loop turn sink'i okur
      }
      opts.onEvent?.(ev)
      if (FORWARD_TYPES.has(ev.type)) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`)
        // 'result' bir turun kanonik bitişi — her iki modda da deterministik kapanış.
        if (ev.type === 'result') sawResult = true
        return true
      }
    } catch {}
    return false
  }

  const proc = spawn(CLAUDE_CLI, args, { cwd: opts.cwd || process.cwd(), env: spawnEnv })
  let stdoutBuf = ''
  let taskFilePath = null
  let taskOffset = 0
  let taskLineBuf = ''

  function pollTaskFile() {
    if (finished || !taskFilePath) return
    try {
      const content = fs.readFileSync(taskFilePath, 'utf8')
      if (content.length > taskOffset) {
        const newText = content.slice(taskOffset)
        taskOffset = content.length
        taskLineBuf += newText
        const lines = taskLineBuf.split('\n')
        taskLineBuf = lines.pop() ?? ''
        let gotContent = false
        for (const line of lines) {
          if (forwardLine(line)) gotContent = true
        }
        if (sawResult) return finish()
        if (gotContent) resetIdleTimer()
      }
    } catch {}
  }

  proc.stdout.on('data', chunk => {
    stdoutBuf += chunk.toString()
    // Detect background task file path (CLI is running inside an active session)
    const m = stdoutBuf.match(/Output is being written to: ([^\n]+?)\.?\n/)
    if (m && !taskFilePath) {
      taskFilePath = m[1].trim()
      taskOffset = 0
      taskLineBuf = ''
      resetIdleTimer()
      pollInterval = setInterval(pollTaskFile, 250)
      return
    }
    if (taskFilePath) return  // already in background-task mode
    const lines = stdoutBuf.split('\n')
    stdoutBuf = lines.pop() ?? ''
    for (const line of lines) forwardLine(line)
    if (sawResult) finish()
  })

  proc.stderr.on('data', chunk => {
    console.error('[claude-sse stderr]', chunk.toString().slice(0, 200))
  })

  proc.on('close', () => {
    if (!taskFilePath) {
      // Normal mode: process exited → stream is complete
      finish()
    } else {
      // Background task mode: process exited after submitting the task,
      // but the task file is still being written to. Use idle timer.
      resetIdleTimer()
    }
  })

  proc.on('error', err => {
    res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`)
    finish()
  })

  res.on('close', () => {
    finished = true
    if (pollInterval) clearInterval(pollInterval)
    if (idleTimer) clearTimeout(idleTimer)
    if (!proc.killed) proc.kill()
  })
}

// ─── Kalıcı sıcak oturum havuzu (Persistent warm session) ────────────────────
// Sorun: sohbet tile'ları her mesajda taze bir `claude --print --resume` process'i
// başlatıyordu → Anthropic prompt cache'i (5dk TTL) process'ler arası taşınmadığı
// ve odada gezerken turlar arası süre 5dk'yı aştığı için her tur SOĞUK (cache-miss)
// gidiyor, tüm geçmiş tam ücretle yeniden okunuyordu (VS Code'a göre 4-5x token).
//
// Çözüm: her tile için TEK, uzun-ömürlü process. CLI'ın `--input-format stream-json`
// modunda process açık kalır; her mesaj stdin'e bir NDJSON satırı olarak yazılır,
// her mesaj bir tur üretir ve `result` ile biter. Process açık kaldığı için cache
// turlar arası SICAK kalır (spike'ta doğrulandı: tur2 input 4130→395, cache_read↑).
// Idle 15 dk: prompt cache TTL'i ~5 dk; sonrasında süreci canlı tutmanın tek
// getirisi spawn gecikmesi (~1-2 sn). Boşta bekleyen ~300MB'lık claude süreci
// RAM'i boşuna tutuyor; --resume ile devam sorunsuz.
const PERSIST_IDLE_MS = 15 * 60 * 1000   // boşta 15 dk sonra process'i kapat (RAM)
// Faz 3 İş 3.1: idle-timeout'u cache TTL kararıyla hizala (Faz 2 İş 2.2).
// 1H cache'li interaktif tile'larda (roomchat/ai-session/bluprint) süreci daha uzun
// yaşat: kullanıcı 20-30 dk sonra dönerse hem süreç hem cache sıcak → respawn +
// cacheWrite yerine cache-hit. RAM güvenliği RSS bekçisi + hard cap'te zaten var;
// bellek baskısında idle kurban yine tahliye edilir. 5M'li loop tile'ları 15 dk kalır.
const PERSIST_IDLE_LONG_MS = 30 * 60 * 1000
// Faz 3 İş 3.4: respawn sonrası ilk turun input+cacheWrite'ı bu eşiği aşarsa uyar
// (JSONL geçmişi şişmiş demektir — içerik-diyeti kararının veri tetikleyicisi).
const RESUME_COST_WARN_TOKENS = 100_000
const PERSIST_MAX = 4                      // eşzamanlı kalıcı process tavanı (LRU tahliye)
const PERSIST_HARD_MAX = 6                 // hepsi busy iken bile aşılamaz tavan → 429
const MEM_SOFT_MB = 1200                   // havuz RSS toplamı bunu aşarsa idle kurban evict
const MEM_FREE_MIN_MB = 400                // sistem boş RAM bunun altına inerse acil fren

// /proc/<pid>/status'tan VmRSS (MB). MCP çocuklarını saymaz — kaba görünürlük.
function pidRssMb(pid) {
  try {
    const m = fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/^VmRSS:\s+(\d+) kB/m)
    return m ? Math.round(m[1] / 1024) : 0
  } catch { return 0 }
}

// stream-json girdi zarfı (spike'ta doğrulanan şema)
function userLine(text) {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n'
}

class PersistentSession {
  constructor(key, { settings, cwd, sys, maxTurns, tools, maxBudgetUsd, ttl, mcpExtra }) {
    this.key = key
    this.mcpExtra = mcpExtra || null         // odanın MCP'lerine eklenecek sunucular ({ad: tanım}) — değerlendiricinin Playwright'ı
    this.ttl = ttl || null                   // oturuma özel cache TTL ('default'|'1h'|'5m'); yoksa tile varsayılanı
    this.settings = { ...settings }          // { sessionId, model, effort, permissionMode }
    this.cwd = cwd || process.cwd()
    this.sys = sys || null                   // sabit append-system-prompt (variant'lar için)
    this.maxTurns = Number(maxTurns) || null // tur başına araç-tur tavanı (azgın worker sigortası)
    this.tools = tools || null               // built-in tool kısıtı (ör. 'Read,Edit,Write,Bash,Glob,Grep')
    this.maxBudgetUsd = Number(maxBudgetUsd) || null // spawn başına sert $ tavanı (kaçak koşu sigortası)
    this.proc = null
    this.alive = false
    this.sessionId = settings.sessionId || null
    this.sink = null                         // o an bağlı SSE res (yoksa null)
    this.busy = false
    this.queue = []                          // bekleyen { res, message }
    this.stdoutBuf = ''
    this.idleTimer = null
    this.heartbeat = null
    this.lastUsed = Date.now()
    this.onSessionId = null                  // ilk sessionId yakalanınca (persist için)
    this.lastResult = ''                     // son tamamlanan turun result metni (recall özeti)
    this.turnCount = 0                       // bu oturum nesnesinin tamamlanan tur sayısı (turn-usage logu)
    this.respawns = 0                        // --resume ile yeniden doğuş sayısı (faz1 İş 1.4)
    this._prevModelUsage = null              // Aşama 1: süreç içi birikimli modelUsage snapshot'ı (delta için)
    this._turnFirstUsage = null              // Aşama 1 düzeltmesi: bu turun ilk assistant usage'ı
    this.pendingControls = new Map()         // Faz B: request_id → {resolve, reject, timeout} (control_response eşleştirme)
    this.status = 'idle'                     // Faz E: idle | running | input_needed | error (frontend rozeti)
    this.pendingAction = null                // Faz E: input_needed'da ne beklendiği { kind, toolUseId, toolName? }
    this._subagentTasks = new Map()           // Task toolUseId → subagent profili; yalnız güvenli lifecycle sinyali SSE'ye çıkar
    this._subagentTaskTitles = new Map()      // Task toolUseId → Kodcu'nun verdiği görevin kısa adı (rapor başlığı)
  }

  // Faz E: durum makinesi. Değişimde SSE'ye {type:'status'} yaz — frontend
  // tile rozetini günceller ("çalışıyor / girdi bekliyor / boşta / hata").
  // claude-client setStatus/status_change deseni; busy/alive iç bayrakları
  // aynen kalır, bu katman yalnız görünürlük ekler.
  _setStatus(status, pendingAction = null) {
    if (this.status === status && this.pendingAction === pendingAction) return
    this.status = status
    this.pendingAction = pendingAction
    if (this.sink) {
      try { this.sink.write(sseLine({ type: 'status', status, pendingAction })) } catch {}
    }
  }

  // Subagent görevi bitti (ön planda: tool_result; arka planda: task_notification).
  // Yalnız başarıyla bitenler sayılır ve raporlanır; SSE her durumda baloncuğu kapatır.
  _finishSubagent(toolUseId, completed, reportPromise) {
    const profile = this._subagentTasks.get(toolUseId)
    const task = this._subagentTaskTitles.get(toolUseId)
    this._subagentTasks.delete(toolUseId)
    this._subagentTaskTitles.delete(toolUseId)
    if (completed) {
      bumpAgentWork(this.key, profile)
      reportPromise.then(content => saveAgentReport(this.key, profile, task, content))
    }
    if (this.sink) {
      try { this.sink.write(sseLine({ type: 'subagent_done', toolUseId, profile, completed })) } catch {}
    }
  }

  _spawn() {
    const tile = this.key.split(':')[0]
    if (tile === 'roomsession' || tile === 'multiagent') killOrphanSessionsIn(this.cwd)
    // Aşama 2: argv + env (model, MCP profili, partial stream, sys, tool kısıtı,
    // bütçe, izin modu, --resume, efor, cache TTL) spawnProfiles.persistent'te.
    // MultiAgent varsa oda ortamı ayarlarıyla çalışır. RoomProject bu ortam olmadan da
    // başlar; roomEnv null olduğunda standart oturum profiline düşer.
    const roomEnv = (tile === 'roomsession' || tile === 'multiagent') ? roomEnvSpawn(roomIdForCwd(this.cwd), this.mcpExtra) : null
    const { args: a, env: envOverrides } = Spawn.persistent({
      tile, settings: this.settings, sys: this.sys, maxTurns: this.maxTurns,
      tools: this.tools, maxBudgetUsd: this.maxBudgetUsd, sessionId: this.sessionId,
      loopTtl: process.env.FOCUS_ROOM_LOOP_TTL || this.ttl,   // Aşama 3 TTL A/B deney anahtarı > oturum TTL'i > tile varsayılanı
      roomEnv,
    }, SPAWN_CTX)

    // detached: claude kendi süreç grubunun lideri olur → dispose'da grup kill
    // ile MCP çocukları (context7/exa vb.) da ölür, orphan birikmez.
    // Respawn sayacı (faz1 İş 1.4): sessionId varken spawn = --resume ile yeniden
    // doğuş (idle evict / çökme / ayar değişimi). Faz 3'ün etkisi bu sayıyla ölçülür.
    if (this.sessionId) this.respawns += 1
    this._prevModelUsage = null   // Aşama 1: modelUsage yeni süreçte sıfırdan birikir
    this._turnFirstUsage = null
    this.proc = spawn(CLAUDE_CLI, a, { cwd: this.cwd, env: buildSpawnEnv(envOverrides), detached: true })
    console.error(`[persist] SPAWN key=${this.key} pid=${this.proc.pid} resume=${this.sessionId || 'none'} respawns=${this.respawns}`)
    // Resume-şişkinlik göstergesi: respawn sonrası İLK turun input+cacheWrite'ı
    // loglanır ([resume-cost]) — içerik-diyeti (İş 1B) gerekli mi sorusunu bu cevaplar.
    this._logResumeCost = !!this.sessionId
    this.alive = true
    this.stdoutBuf = ''
    // Olaylar yalnız bu süreç hâlâ oturumun güncel süreciyse işlenir. dispose() eski
    // süreci SIGTERM'ler ama süreç (MCP çocuklarıyla) geç kapanır; bu arada ayar
    // değişimi sonrası yeni süreç doğup mesajı almış olabilir. Eski sürecin geç gelen
    // 'close'u yeni süreci ölü sayıyordu: mesaj "oturum süreci kapandı (kod 143)" ile
    // düşüyor, yeni süreç sahipsiz kalıyordu (efor/skill değişiminden sonraki ilk mesaj).
    const proc = this.proc
    const current = () => proc === this.proc
    proc.stdout.on('data', (c) => { if (current()) this._onStdout(c) })
    proc.stderr.on('data', (c) => console.error('[persist stderr]', c.toString().slice(0, 200)))
    proc.on('close', (code) => {
      if (!current()) { console.error(`[persist] eski süreç kapandı key=${this.key} pid=${proc.pid} code=${code} (yok sayıldı)`); return }
      this._onClose(code)
    })
    proc.on('error', (e) => { if (current()) this._emitError(e.message) })
  }

  _onStdout(chunk) {
    this.stdoutBuf += chunk.toString()
    const lines = this.stdoutBuf.split('\n')
    this.stdoutBuf = lines.pop() ?? ''
    for (const line of lines) this._onLine(line)
  }

  _onLine(line) {
    if (!line.trim()) return
    let ev
    try { ev = JSON.parse(line) } catch { return }
    // Faz B: control_response'u bekleyen _control() çağrısıyla eşleştir.
    // Zarf: { type:'control_response', response:{ subtype:'success'|'error', request_id, error? } }
    // FORWARD_TYPES'ta olmadığı için SSE'ye sızmaz; burada tüketilir.
    if (ev.type === 'control_response') {
      const rid = ev.response?.request_id
      const pending = rid && this.pendingControls.get(rid)
      if (pending) {
        clearTimeout(pending.timeout)
        this.pendingControls.delete(rid)
        if (ev.response.subtype === 'error') pending.reject(new Error(ev.response.error || 'control_request reddedildi'))
        else pending.resolve(ev.response)
      }
      return
    }
    // Faz D: stream_event'i ham iletme — yalnız text_delta'yı kompakt {type:'delta'}
    // olarak SSE'ye indir. id = o an akan assistant mesajının id'si (message_start'tan);
    // frontend finali aynı stream-<id> baloncuğuna yazdığı için tur sonunda delta
    // birikimi tam metinle kendiliğinden değiştirilir (çakışma/çift render yok).
    if (ev.type === 'stream_event') {
      const e = ev.event
      if (e?.type === 'message_start' && e.message?.id) this._partialMsgId = e.message.id
      else if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text && this.sink) {
        try { this.sink.write(sseLine({ type: 'delta', id: this._partialMsgId || null, text: e.delta.text })) } catch {}
      }
      return
    }
    // Her tur başında bir init gelir (aynı session_id) — idempotent ele al.
    if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id) {
      if (!this.sessionId) {
        this.sessionId = ev.session_id
        if (this.onSessionId) { try { this.onSessionId(ev.session_id) } catch {} }
      }
      if (this.sink) sessionStreams.set(this.sessionId, this.sink)  // izin köprüsü
    }
    if (ev.type === 'assistant' && !ev.parent_tool_use_id && !ev.isSidechain) {
      for (const block of ev.message?.content || []) {
        if (block?.type === 'tool_use' && ['Task', 'Agent'].includes(block.name) && typeof block.input?.subagent_type === 'string') {
          this._subagentTasks.set(block.id, block.input.subagent_type)
          this._subagentTaskTitles.set(block.id, block.input.description || String(block.input.prompt || '').slice(0, 120))
        }
      }
    }
    if (ev.type === 'user') {
      for (const block of ev.message?.content || []) {
        if (block?.type !== 'tool_result') continue
        const profile = this._subagentTasks.get(block.tool_use_id)
        if (!profile || isAsyncAgentLaunch(block.content)) continue
        this._finishSubagent(block.tool_use_id, !block.is_error, Promise.resolve(block.content))
      }
    }
    if (ev.type === 'system' && ev.subtype === 'task_notification' && this._subagentTasks.has(ev.tool_use_id)) {
      const completed = ev.status === 'completed'
      this._finishSubagent(ev.tool_use_id, completed, completed ? finalAgentText(ev.output_file).then(text => text || ev.summary) : null)
    }
    if (ev.type === 'assistant' && ev.parent_tool_use_id && this._subagentTasks.has(ev.parent_tool_use_id) && this.sink) {
      const tools = (ev.message?.content || []).filter(block => block?.type === 'tool_use')
      const tool = tools.at(-1)
      if (tool) {
        const label = ['Edit', 'Write', 'MultiEdit', 'Bash'].includes(tool.name) ? 'Kodluyor' : 'Düşünüyor'
        try { this.sink.write(sseLine({ type: 'subagent_activity', toolUseId: ev.parent_tool_use_id, profile: this._subagentTasks.get(ev.parent_tool_use_id), label })) } catch {}
      }
    }
    // Aşama 1: tur kaydını forward'dan ÖNCE üret — ev.quota tarayıcıya ve loop'un
    // turn sink'ine (makeTurnSink) aynı olayla gider. modelUsage süreç boyunca
    // birikimli: delta için bir önceki snapshot kullanılır (respawn'da sıfırlanır).
    let quotaRec = null
    const mainUsage = mainAssistantUsage(ev)
    if (!this._turnFirstUsage) this._turnFirstUsage = mainUsage
    if (mainUsage) this._turnLastUsage = mainUsage
    this._turnToolChars = (this._turnToolChars || 0) + toolResultCharsOf(ev)
    if (ev.type === 'result' && ev.usage) {
      quotaRec = quotaRecord(ev, cliModel(this.settings.model), this._prevModelUsage, this._turnFirstUsage, this._turnToolChars)
      ev.contextUsage = contextUsageOf(this._turnLastUsage, ev.usage)
      this._turnLastUsage = null
      this._turnFirstUsage = null   // sonraki tur kendi ilk isteğini yakalar
      this._turnToolChars = 0
      if (ev.modelUsage) this._prevModelUsage = ev.modelUsage
      ev.quota = quotaRec
    }
    if (this.sink && FORWARD_TYPES.has(ev.type)) {
      try { this.sink.write(sseLine(ev)) } catch {}
    }
    if (ev.type === 'result') {
      if (ev.subtype === 'success' && !ev.is_error) bumpAgentWork(this.key, '')
      if (ev.usage) {
        this.turnCount += 1
        recordGlobalUsage(this.key.split(':')[0], quotaRec)
        logTurnUsage({ tile: this.key.split(':')[0], key: this.key, turn: this.turnCount, model: cliModel(this.settings.model), rec: quotaRec })
        if (this._logResumeCost) {
          this._logResumeCost = false
          const input = ev.usage.input_tokens || 0
          const cacheWrite = ev.usage.cache_creation_input_tokens || 0
          console.error(`[resume-cost] key=${this.key} respawn#${this.respawns} firstTurn=${Math.round((input + cacheWrite) / 1000)}k (input=${input} cacheWrite=${cacheWrite})`)
          // Faz 3 İş 3.4: respawn sonrası ilk tur anormal pahalıysa uyar — bu eşiğin
          // sık aşılması, hedefli içerik-diyeti (geçmiş özetleme) kararının tetikleyicisi.
          if (input + cacheWrite > RESUME_COST_WARN_TOKENS) {
            console.error(`[resume-cost] UYARI: key=${this.key} ilk tur ${Math.round((input + cacheWrite) / 1000)}k > ${RESUME_COST_WARN_TOKENS / 1000}k eşiği — geçmiş şişkin, içerik-diyeti değerlendir`)
          }
        }
      }
      if (typeof ev.result === 'string') this.lastResult = ev.result   // recall özeti için son yanıt
      // Faz E: tur sınırı — interrupt'la kesilen tur is_error=true döner ama bu
      // kullanıcı isteğidir, 'hata' rozeti yanıltıcı olur → idle say.
      this._setStatus(ev.is_error && !this._interrupted ? 'error' : 'idle')
      this._interrupted = false
      this._finishTurn()   // tur sınırı
    }
  }

  // Bir mesaj kuyruğa al; sıra gelince stdin'e yaz.
  send(res, message, { onInit } = {}) {
    setSSEHeaders(res)
    if (onInit && !this.onSessionId) this.onSessionId = onInit
    this.queue.push({ res, message })
    this._next()
  }

  async _next() {
    if (this.busy) return
    const job = this.queue.shift()
    if (!job) return
    this.busy = true
    this.lastUsed = Date.now()
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null }
    if (!this.alive || !this.proc) {
      this._spawn()   // ilk tur ya da idle/çökme sonrası --resume ile yeniden doğ
    }

    this.sink = job.res
    if (this.sessionId) sessionStreams.set(this.sessionId, this.sink)
    // Kullanıcı sekmeyi kapatırsa turu bırak ama process'i yaşat.
    job.res.on('close', () => { if (this.sink === job.res) this._detachSink() })

    this.heartbeat = setInterval(() => {
      if (this.sink) { try { this.sink.write(': ping\n\n') } catch {} }
    }, 15000)

    this._setStatus('running')   // Faz E: tur başladı (sink bağlı → event frontend'e ulaşır)

    try {
      await this._write(userLine(job.message))
    } catch (e) {
      this._emitError(e.message)
      this.busy = false
      this._next()
    }
  }

  // Faz A: stdin backpressure. Uzun mesajlarda (büyük yapıştırma, blueprint spec)
  // kernel yazma buffer'ı dolarsa write() false döner; drain beklemeden yazmaya
  // devam etmek NDJSON çerçevesini bozabilir (kısmi satır → JSON.parse fail).
  // claude-client writeToStdin deseni: false → 'drain' beklenir. Süreç await
  // sırasında ölürse 'error'/'close' ile reddet, çağıran (_next) _emitError'a düşer.
  async _write(data) {
    const stdin = this.proc && this.proc.stdin
    if (!stdin || stdin.destroyed) throw new Error('stdin kapalı (süreç yok)')
    if (stdin.write(data)) return   // buffer'a sığdı, drain gereksiz
    // write() false → yüksek su seviyesi; drain'i bekle ama süreç ölürse çık.
    await new Promise((resolve, reject) => {
      const onDrain = () => { cleanup(); resolve() }
      const onErr = (e) => { cleanup(); reject(e instanceof Error ? e : new Error(String(e))) }
      const onClose = () => { cleanup(); reject(new Error('stdin drain beklerken süreç kapandı')) }
      const cleanup = () => {
        stdin.removeListener('drain', onDrain)
        stdin.removeListener('error', onErr)
        stdin.removeListener('close', onClose)
      }
      stdin.once('drain', onDrain)
      stdin.once('error', onErr)
      stdin.once('close', onClose)
    })
  }

  // Faz B: canlı sürece control_request yaz, control_response'u bekle.
  // claude-client sendControlRequest deseni (client.ts:1251). Bu katman sayesinde
  // ayar değişimi/interrupt süreç ÖLDÜRMEDEN yapılır → sıcak cache korunur,
  // respawn'ın [resume-cost] cacheWrite cezası ödenmez.
  async _control(request, timeoutMs = 5000) {
    if (!this.alive || !this.proc) throw new Error('control_request için canlı süreç yok')
    const requestId = randomUUID()
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingControls.delete(requestId)
        reject(new Error(`control_response zaman aşımı (${request.subtype}, ${timeoutMs}ms)`))
      }, timeoutMs)
      this.pendingControls.set(requestId, { resolve, reject, timeout })
    })
    try {
      await this._write(JSON.stringify({ type: 'control_request', request_id: requestId, request }) + '\n')
    } catch (e) {
      // Yazım başarısızsa bekleyen kaydı temizle — aksi halde timeout'ta
      // dinleyicisiz reject → unhandled rejection olur.
      const pending = this.pendingControls.get(requestId)
      if (pending) { clearTimeout(pending.timeout); this.pendingControls.delete(requestId) }
      throw e
    }
    return promise
  }

  // Faz C: çalışan turu süreci ÖLDÜRMEDEN kes. CLI turu iptal eder ve result
  // eventini normal akışla gönderir → _finishTurn tur sınırını her zamanki gibi
  // kapatır (SSE done, kuyruk devam). Süreç canlı, pid aynı, cache sıcak —
  // dispose+respawn'ın [resume-cost] cacheWrite cezası ödenmez.
  async interrupt() {
    if (!this.alive || !this.proc) throw new Error('canlı süreç yok')
    if (!this.busy) throw new Error('çalışan tur yok')
    this._interrupted = true   // Faz E: gelecek is_error result'ı 'hata' değil 'idle' sayılsın
    // Ağır tool koşusu ortasında control_response gecikebilir → 10sn tolerans.
    await this._control({ subtype: 'interrupt' }, 10000)
  }

  _finishTurn() {
    if (this.sink) { try { this.sink.write('data: {"type":"done"}\n\n'); this.sink.end() } catch {} }
    this._detachSink()
    this.busy = false
    this._writeStandaloneRecall()   // standalone ai-session için "kaldığın yer" checkpoint'i
    this._armIdle()
    this._next()   // kuyrukta bekleyen varsa işle
  }

  // Yalnızca standalone ai-session tile'ları için hafif recall checkpoint'i yaz.
  // roomsession/loop hariç — onların kendi (.recall room-projects altı) mekanizması var.
  _writeStandaloneRecall() {
    if (!this.key.startsWith('ai-session:')) return
    const mediaId = this.key.split(':')[1]
    if (!mediaId || !this.sessionId) return
    try {
      // Kümülatif tur sayısı: diskteki önceki checkpoint üzerine ekle. Örnek (instance)
      // sayacı evict/respawn'da sıfırlanırdı; disk evict'te kalıp clear/delete'te silindiği
      // için sayım konuşma boyu doğru, temizlikte 1'e döner.
      const prev = readSessionRecall(mediaId)
      writeSessionRecall(mediaId, {
        mediaId,
        sessionId: this.sessionId,
        model: this.settings.model,
        effort: this.settings.effort,
        turnCount: (prev?.turnCount || 0) + 1,
        lastSummary: (this.lastResult || '').slice(0, 280),
        lastTurnAt: new Date().toISOString(),
      })
    } catch (e) {
      console.error('[session-recall] hata:', e.message)
    }
  }

  _detachSink() {
    if (this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = null }
    if (this.sessionId && sessionStreams.get(this.sessionId) === this.sink) sessionStreams.delete(this.sessionId)
    this.sink = null
  }

  _armIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    // 5M TTL'li hot-loop tile'ları kısa, 1H TTL'li interaktif tile'lar uzun idle (İş 3.1).
    const tile = this.key.split(':')[0]
    const idleMs = (tile === 'roomsession' || tile === 'multiagent') ? PERSIST_IDLE_MS : PERSIST_IDLE_LONG_MS
    this.idleTimer = setTimeout(() => sessionPool.evict(this.key), idleMs)
  }

  _emitError(msg) {
    this._setStatus('error')   // Faz E (sink kapanmadan önce yaz ki event ulaşsın)
    if (this.sink) { try { this.sink.write(sseLine({ type: 'error', message: msg })); this.sink.end() } catch {} }
  }

  _onClose(code) {
    console.error(`[persist] CLOSE key=${this.key} code=${code} busy=${this.busy}`)
    this.alive = false
    this.proc = null
    // Faz B: bekleyen control_request'ler yanıtsız kaldı — timeout'u beklemeden
    // hemen reddet (çağıran _applySettingsViaControl fallback'ine düşer).
    for (const [, p] of this.pendingControls) { clearTimeout(p.timeout); p.reject(new Error(`süreç kapandı (kod ${code})`)) }
    this.pendingControls.clear()
    if (this.busy && this.sink) this._emitError(`oturum süreci kapandı (kod ${code})`)
    this._detachSink()
    this.busy = false
    if (this.queue.length) this._next()   // beklenen kapanış değilse --resume ile yeniden doğ
  }

  // Ayar güncellemesi. Faz 3 İş 3.2: her PATCH'te körlemesine respawn ETME —
  // UI çoğu zaman ayar nesnesini olduğu gibi yeniden gönderir; değer değişmediyse
  // süreci öldürmek cache prefix'ini boşuna yeniden yazdırır.
  // Faz B: değişiklik varsa önce control_request ile RESPAWN'SIZ uygulamayı dene
  // (süreç canlı kalır → sıcak cache korunur, [resume-cost] cezası yok):
  //   - model        → set_model (cliModel normalize edilmiş adla)
  //   - permissionMode → set_permission_mode; AMA yalnız plan↔acceptEdits arası.
  //     Gerekçe: permissionArgs() moda göre spawn-time konfig de değiştiriyor —
  //     'ask' farklı PreToolUse hook matcher'ı ('*'), 'off' --dangerously-skip-
  //     permissions bayrağı taşır. Bunlar control ile değişmez → respawn şart.
  //   - effort       → --effort bayrağı (Aşama 3), spawn'da sabit → control'le değişmez, respawn şart.
  //   - skills       → --disable-slash-commands (Aşama 3), spawn'da sabit → respawn şart.
  // Control yolu başarısızsa (timeout/error) eski davranışa (dispose→resume) düşülür.
  applySettings(patch) {
    const SPAWN_FIELDS = ['model', 'effort', 'permissionMode', 'skills']   // hepsi spawnProfiles.persistent argv'sine girer
    const changedFields = SPAWN_FIELDS.filter(
      (k) => k in patch && String(patch[k] ?? '') !== String(this.settings[k] ?? '')
    )
    const prevPerm = this.settings.permissionMode
    this.settings = { ...this.settings, ...patch }
    if (!changedFields.length) {
      console.error(`[persist] applySettings: değişiklik yok, respawn atlandı key=${this.key}`)
      return
    }
    // Süreç zaten ölü → dispose/control gereksiz; sonraki spawn yeni ayarları kullanır.
    if (!this.alive || !this.proc) {
      console.error(`[persist] applySettings: süreç ölü, ayarlar sonraki spawn'a bırakıldı key=${this.key} (${changedFields.join(',')})`)
      return
    }
    // effort/skills spawn bayrağı → respawn kaçınılmaz.
    if (changedFields.includes('effort') || changedFields.includes('skills')) { this.dispose(); return }
    // permissionMode değişimi control ile yalnız hook-konfigürasyonu aynı kalan
    // plan↔acceptEdits geçişinde güvenli; ask/off içeren geçişler respawn ister.
    const CONTROL_SAFE_PERM = new Set(['plan', 'acceptEdits'])
    if (changedFields.includes('permissionMode') &&
        !(CONTROL_SAFE_PERM.has(prevPerm) && CONTROL_SAFE_PERM.has(this.settings.permissionMode))) {
      this.dispose(); return
    }
    // Fire-and-forget: route handler'lar applySettings'i beklemiyor; hata
    // fallback'i (dispose) içeride ele alınır, unhandled rejection çıkmaz.
    this._applySettingsViaControl(changedFields)
  }

  async _applySettingsViaControl(changedFields) {
    try {
      if (changedFields.includes('permissionMode')) {
        await this._control({ subtype: 'set_permission_mode', mode: this.settings.permissionMode })
      }
      if (changedFields.includes('model')) {
        await this._control({ subtype: 'set_model', model: cliModel(this.settings.model) })
      }
      console.error(`[persist] applySettings: control_request ile respawn'sız uygulandı key=${this.key} (${changedFields.join(',')}) pid=${this.proc?.pid}`)
    } catch (e) {
      // Graceful fallback: eski davranış — dispose; sonraki mesaj --resume ile doğar.
      console.error(`[persist] applySettings: control yolu başarısız (${e.message}) → dispose fallback key=${this.key}`)
      this.dispose()
    }
  }

  dispose() {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null }
    this._detachSink()
    if (this.proc) {
      try { this.proc.stdin.end() } catch {}
      // Süreç GRUBUNU öldür (negatif pid) → MCP çocukları da temizlenir.
      // Grup kill başarısız olursa tekil kill'e düş.
      try { process.kill(-this.proc.pid, 'SIGTERM') }
      catch { try { this.proc.kill() } catch {} }
    }
    this.proc = null
    this.alive = false
    this.busy = false
  }
}

class SessionPool {
  constructor() {
    this.map = new Map()
    // Bellek bekçisi: 60 sn'de bir havuz RSS'i + sistem boş RAM'i kontrol et.
    this.watchdog = setInterval(() => this._memWatch(), 60000)
    if (this.watchdog.unref) this.watchdog.unref()
  }

  ensure(key, opts) {
    let s = this.map.get(key)
    if (!s) {
      this._evictIfFull()
      // Busy-starvation koruması: kurban bulunamadıysa havuz PERSIST_MAX'ı
      // aşabilir; hard cap'te yeni oturum açmayı reddet (çağıran 429 döndürür).
      if (this.map.size >= PERSIST_HARD_MAX) {
        const err = new Error('Tüm oturumlar meşgul, lütfen biraz sonra tekrar dene')
        err.code = 'POOL_BUSY'
        throw err
      }
      s = new PersistentSession(key, opts)
      this.map.set(key, s)
    }
    return s
  }

  get(key) { return this.map.get(key) }

  evict(key) {
    const s = this.map.get(key)
    if (s) { s.dispose(); this.map.delete(key) }
  }

  // Verilen önekle başlayan TÜM oturumları tahliye et. multiagent tile'ın rol bazlı
  // çok parçalı anahtar ailesi (multiagent:<mediaId>:<rol>) için gerekir — sabit
  // "prefix:mediaId" tam-anahtar tahliyesi bunları yakalayamaz.
  evictPrefix(prefix) {
    for (const key of [...this.map.keys()]) {
      if (key.startsWith(prefix)) this.evict(key)
    }
  }

  // Tavan dolduysa, meşgul olmayan en eski oturumu tahliye et.
  _evictIfFull() {
    if (this.map.size < PERSIST_MAX) return
    const victim = this._idleVictim()
    if (victim) this.evict(victim.key)
  }

  // Meşgul olmayan en eski (LRU) oturum; yoksa null.
  _idleVictim() {
    let victim = null
    for (const s of this.map.values()) {
      if (s.busy) continue
      if (!victim || s.lastUsed < victim.lastUsed) victim = s
    }
    return victim
  }

  // Bellek bekçisi: havuz RSS toplamını ve sistem boş RAM'i ölç, eşik aşımında
  // idle oturumları tahliye et. Busy süreç asla öldürülmez (turu bozar).
  _memWatch() {
    if (this.map.size === 0) return
    let poolRss = 0
    const parts = []
    for (const s of this.map.values()) {
      const mb = s.proc ? pidRssMb(s.proc.pid) : 0
      poolRss += mb
      parts.push(`${s.key}=${mb}MB${s.busy ? '(busy)' : ''}`)
    }
    const freeMb = Math.round(os.freemem() / (1024 * 1024))
    console.error(`[pool-mem] toplam=${poolRss}MB boşRAM=${freeMb}MB oturum=${this.map.size} [${parts.join(', ')}]`)

    if (freeMb < MEM_FREE_MIN_MB) {
      // Acil fren: busy olmayan TÜM oturumları bırak.
      const idle = [...this.map.values()].filter((s) => !s.busy)
      if (!idle.length) { console.error('[pool-mem] UYARI: boş RAM kritik ama tüm oturumlar meşgul — evict yok'); return }
      console.error(`[pool-mem] ACİL: boş RAM ${freeMb}MB < ${MEM_FREE_MIN_MB}MB → ${idle.length} idle oturum evict`)
      for (const s of idle) this.evict(s.key)
      return
    }
    if (poolRss > MEM_SOFT_MB) {
      const victim = this._idleVictim()
      if (!victim) { console.error(`[pool-mem] UYARI: havuz RSS ${poolRss}MB > ${MEM_SOFT_MB}MB ama tüm oturumlar meşgul — evict yok`); return }
      console.error(`[pool-mem] havuz RSS ${poolRss}MB > ${MEM_SOFT_MB}MB → evict ${victim.key}`)
      this.evict(victim.key)
    }
  }
}

const sessionPool = new SessionPool()

// HTTP uçları için ensure sarmalayıcı: hard cap (POOL_BUSY) 429 olarak döner.
// SSE header'ları henüz yazılmadığı için düz JSON yanıt güvenli.
function ensureSessionOr429(res, key, opts) {
  try { return sessionPool.ensure(key, opts) }
  catch (e) {
    if (e.code === 'POOL_BUSY') { res.status(429).json({ error: e.message }); return null }
    throw e
  }
}

// ─── Sohbeti temizle: canlı oturumu kapat + sessionId'yi sıfırla ─────────────
// Geçmiş .jsonl dosyasına dokunmaz; sessionId null'lanınca history boş döner ve
// sonraki mesaj --resume'suz taze bir oturum açar. (Export'lar zaten raw/'da kalır.)
function makeClearHandler(typeName, poolPrefix, notFoundMsg) {
  return async (req, res) => {
    try {
      const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
      if (!media || media.type !== typeName) return res.status(404).json({ error: notFoundMsg })
      sessionPool.evict(`${poolPrefix}:${req.params.mediaId}`)   // canlı process'i kapat
      if (poolPrefix === 'ai-session') removeSessionRecall(req.params.mediaId)   // "kaldığın yer" checkpoint'i de sıfırla
      const current = parseSessionContent(media.content)
      await prisma.media.update({
        where: { id: BigInt(req.params.mediaId) },
        data: { content: formatSessionContent({ ...current, sessionId: null }) },
      })
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  }
}

app.post('/api/ai-session/:mediaId/clear',  makeClearHandler('session',     'ai-session',  'Session bulunamadı'))
app.post('/api/roomchat/:mediaId/clear',    makeClearHandler('roomchat',    'roomchat',    'Oda sohbeti bulunamadı'))
app.post('/api/roomsession/:mediaId/clear', makeClearHandler('roomsession', 'roomsession', 'Oda projesi bulunamadı'))
app.post('/api/bluprint/:mediaId/clear',    makeClearHandler('bluprint',    'bluprint',    'Blueprint bulunamadı'))

// ─── Faz C: çalışan turu respawn'sız kes (interrupt control_request) ─────────
// clear'dan farkı: süreç ÖLDÜRÜLMEZ — CLI turu iptal eder, result normal gelir,
// pid ve sıcak cache korunur; sonraki mesaj respawn cezası ödemeden devam eder.
function makeInterruptHandler(poolPrefix) {
  return async (req, res) => {
    const s = sessionPool.get(`${poolPrefix}:${req.params.mediaId}`)
    if (!s) return res.status(404).json({ error: 'aktif oturum yok' })
    try {
      const pid = s.proc?.pid
      await s.interrupt()
      res.json({ ok: true, pid, alive: s.alive })
    } catch (e) {
      // canlı süreç/tur yoksa ya da control_response zaman aşımı → 409; istemci
      // gerekirse clear'a (süreç öldürme) düşebilir.
      res.status(409).json({ error: e.message })
    }
  }
}
app.post('/api/ai-session/:mediaId/interrupt',  makeInterruptHandler('ai-session'))
app.post('/api/roomchat/:mediaId/interrupt',    makeInterruptHandler('roomchat'))
app.post('/api/roomsession/:mediaId/interrupt', makeInterruptHandler('roomsession'))
app.post('/api/bluprint/:mediaId/interrupt',    makeInterruptHandler('bluprint'))

// NOT: Eski trimSessionJsonl kaldırıldı — geçmiş diyeti CLI'ın kendi
// microcompact/auto-compact'ine bırakıldı (idle>60dk sonrası resume'da eski
// tool_result içerikleri CLI tarafından zaten temizlenerek gönderilir).

// ─── Room Session (her oda için izole proje klasörü) ─────────────────────────
// roomsession tile, session tile'a benzer ama Claude CLI odaya özel bir proje
// klasöründe (cwd) çalışır: room-projects/<roomId>/. Böylece her oda kendi web
// projesini bu izole klasörde geliştirir. Session geçmişi (JSONL), CLI'ın
// çalıştığı cwd'ye göre ~/.claude/projects/<cwd-key>/ altına yazılır.

const ROOM_PROJECTS_ROOT = path.join(__dirname, 'room-projects')
function roomProjectDir(roomId) {
  return path.join(ROOM_PROJECTS_ROOT, String(roomId))
}

const roomTerminals = new Map()
function terminalMapFor(mediaId) {
  const key = String(mediaId)
  let terminals = roomTerminals.get(key)
  if (!terminals) roomTerminals.set(key, terminals = new Map())
  return terminals
}
const terminalStorageDir = (roomId) => path.join(roomProjectDir(roomId), '.focus-room', 'terminals')
const terminalSocketPath = (id) => path.join(os.tmpdir(), `focus-room-pty-${id}.sock`)
const terminalMetadataPath = (roomId, id) => path.join(terminalStorageDir(roomId), `${id}.json`)
function writeTerminalMetadata(terminal) {
  const filepath = terminalMetadataPath(terminal.roomId, terminal.id)
  fs.mkdirSync(path.dirname(filepath), { recursive: true })
  const temporary = `${filepath}.tmp-${process.pid}`
  fs.writeFileSync(temporary, JSON.stringify({
    id: terminal.id, mediaId: String(terminal.mediaId), roomId: terminal.roomId,
    name: terminal.name, cwd: terminal.cwd, createdAt: terminal.createdAt,
    history: terminal.history, brokerPid: terminal.brokerPid || null,
  }))
  fs.renameSync(temporary, filepath)
}
function appendTerminalOutput(terminal, text) {
  terminal.output = (terminal.output + text).slice(-250_000)
  for (const client of terminal.clients) client.write(`data: ${JSON.stringify({ type: 'output', text })}\n\n`)
}
function connectTerminalBroker(terminal, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(terminalSocketPath(terminal.id))
    socket.setEncoding('utf8')
    let buffer = ''
    let receivedState = false
    let settled = false
    const timer = setTimeout(() => socket.destroy(new Error('Terminal broker yanıt vermedi')), timeoutMs)
    const fail = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    }
    socket.on('connect', () => { terminal.broker = socket })
    socket.on('data', chunk => {
      buffer += chunk
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        let frame
        try { frame = JSON.parse(line) } catch { continue }
        if (frame.type === 'state') {
          receivedState = true
          terminal.running = !!frame.running
          terminal.exitCode = frame.exitCode ?? null
          terminal.output = String(frame.output || '').slice(-250_000)
          if (!settled) { settled = true; clearTimeout(timer); resolve(terminal) }
        } else if (frame.type === 'output') {
          appendTerminalOutput(terminal, String(frame.text || ''))
        } else if (frame.type === 'exit') {
          terminal.running = false
          terminal.exitCode = frame.code ?? null
          for (const client of terminal.clients) client.write(`data: ${JSON.stringify({ type: 'exit', code: terminal.exitCode })}\n\n`)
        } else if (frame.type === 'error') {
          appendTerminalOutput(terminal, `\r\n${String(frame.message || 'Terminal broker hatası')}\r\n`)
        }
      }
    })
    socket.on('error', error => {
      if (!receivedState) fail(error)
      if (terminal.broker === socket) terminal.broker = null
    })
    socket.on('close', () => {
      if (!receivedState) fail(new Error('Terminal broker bağlantısı kapandı'))
      if (terminal.broker === socket) terminal.broker = null
      if (!terminal.closing && terminal.running) {
        terminal.running = false
        for (const client of terminal.clients) client.write(`data: ${JSON.stringify({ type: 'exit', code: null })}\n\n`)
      }
    })
  })
}
async function restoreTerminalMap(mediaId, roomId) {
  const terminals = terminalMapFor(mediaId)
  const dir = terminalStorageDir(roomId)
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile() && /^[0-9a-f-]{36}\.json$/i.test(entry.name)) } catch {}
  const reconnect = []
  for (const entry of entries) {
    const id = entry.name.slice(0, -5)
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(dir, entry.name), 'utf8'))
      if (String(saved.mediaId) !== String(mediaId) || saved.id !== id) continue
      let terminal = terminals.get(id)
      if (!terminal) {
        terminal = {
          id, mediaId: String(mediaId), roomId, name: String(saved.name || 'Terminal'), cwd: String(saved.cwd || roomProjectDir(roomId)),
          createdAt: String(saved.createdAt || new Date().toISOString()), history: Array.isArray(saved.history) ? saved.history.slice(-10) : [],
          brokerPid: Number.isInteger(saved.brokerPid) ? saved.brokerPid : null,
          running: false, exitCode: null, output: '', clients: new Set(), broker: null, closing: false,
        }
        terminals.set(id, terminal)
      }
      if (!terminal.broker && !terminal.connecting && fs.existsSync(terminalSocketPath(id))) {
        terminal.connecting = connectTerminalBroker(terminal)
          .catch(() => { terminal.running = false })
          .finally(() => { terminal.connecting = null })
        reconnect.push(terminal.connecting)
      }
    } catch {}
  }
  await Promise.all(reconnect)
  return terminals
}
function serializeTerminal(terminal) {
  return { id: terminal.id, name: terminal.name, running: terminal.running, cwd: terminal.cwd, createdAt: terminal.createdAt, history: terminal.history }
}
async function stopTerminalProcess(terminal) {
  if (!terminal) return
  terminal.closing = true
  let socket = terminal.broker
  if (!socket || socket.destroyed) {
    try { await connectTerminalBroker(terminal, 1000); socket = terminal.broker } catch {}
  }
  if (socket?.writable) {
    let disconnected = false
    const closed = new Promise(resolve => {
      const timer = setTimeout(resolve, 1500)
      socket.once('close', () => { disconnected = true; clearTimeout(timer); resolve() })
    })
    socket.write(`${JSON.stringify({ type: 'close' })}\n`)
    socket.end()
    await closed
    if (!disconnected && terminal.brokerPid) {
      try { process.kill(-terminal.brokerPid, 'SIGTERM') } catch {}
    }
  }
  try { fs.rmSync(terminalMetadataPath(terminal.roomId, terminal.id), { force: true }) } catch {}
  try { fs.rmSync(terminalSocketPath(terminal.id), { force: true }) } catch {}
}
async function stopTerminalsForMedia(mediaId, roomId) {
  const terminals = await restoreTerminalMap(mediaId, roomId)
  for (const terminal of terminals.values()) {
    await stopTerminalProcess(terminal)
    for (const client of terminal.clients) client.end()
    terminal.clients.clear()
  }
  roomTerminals.delete(String(mediaId))
}

// ─── Oda proje ortamı (server/roomEnv.js) ─────────────────────────────────────
// Her oda kendi proje klasörünü taşır. Agent Setups tile'ı bu klasördeki package.json
// bağımlılıklarını gösterir; RoomProject bu tile'dan bağımsız çalışabilir.
const USER_SKILLS_ROOT = path.join(os.homedir(), '.claude', 'skills')
const PLUGINS_FILE = path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json')
function readGlobalClaudeCfg() {
  try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')) } catch { return {} }
}
// Focus Room'un kendi skill'leri (ör. gorsel-inceleme: gerçek Chrome'da ekran görüntüsü paftası).
const BUILTIN_SKILLS_ROOT = path.join(__dirname, 'server', 'builtin-skills')
const roomSkillCatalog = () => RoomEnv.listSkills({ userSkillsRoot: USER_SKILLS_ROOT, pluginsFile: PLUGINS_FILE, builtinRoot: BUILTIN_SKILLS_ROOT })
const roomMcpCatalog = () => RoomEnv.listMcpServers(readGlobalClaudeCfg())

// cwd → oda kimliği: room-projects/<oda>/… ya da görev worktree'si
// room-projects/.worktrees/<oda>/<görev>/… (bkz. maWorktreeRoot). Oda dışı → null.
const roomIdForCwd = (cwd) => RoomEnv.roomIdForCwd(ROOM_PROJECTS_ROOT, cwd)

// Spawn için oda ortamı: { mcpArgs, skills, mcp } ya da null (oda yok / ortam hazır değil).
// MCP anahtarları ~/.claude.json'dan geçici dosyaya (0600) yazılır; odaya asla.
function roomEnvSpawn(roomId, extra = null) {
  if (!roomId) return null
  const info = RoomEnv.spawnInfo(roomProjectDir(roomId))
  if (!info) return null
  const built = RoomEnv.buildMcpConfig(info.mcp, readGlobalClaudeCfg())
  const mcpServers = { ...built.mcpServers, ...(extra || {}) }
  const count = Object.keys(mcpServers).length
  const mcpArgs = ['--strict-mcp-config']
  if (count) {
    const p = path.join(os.tmpdir(), `focus-room-roomenv-${String(roomId).replace(/[^\w-]/g, '_')}${extra ? '-' + Object.keys(extra).join('-') : ''}-mcp.json`)
    fs.writeFileSync(p, JSON.stringify({ mcpServers }), { mode: 0o600 })
    mcpArgs.push('--mcp-config', p)
  }
  return { mcpArgs, skills: info.skills, mcp: Object.keys(mcpServers) }
}

// Legacy Agent Setups / MultiAgent endpoints için ortam kapısı.
function requireRoomEnv(res, roomId) {
  const st = RoomEnv.envStatus(roomProjectDir(roomId))
  if (st.ready) return true
  res.status(409).json({
    code: 'ENV_REQUIRED', missing: st.missing,
    error: `Bu odanın proje ortamı kurulmadı: ${st.missing.join('; ')}. R → 🧰 Agent Setups tile'ını ekleyip "Kaydet ve onayla" de.`,
  })
  return false
}

// Ortam değişince odanın boştaki oturumlarını kapat: sonraki mesaj --resume ile yeni
// ayarlarla doğar. Meşgul oturuma dokunulmaz (turu bitince eski ayarla sürer; bir
// sonraki idle evict'te yenilenir) — dönen sayı arayüzde bildirilir.
function evictRoomSessions(roomId) {
  let evicted = 0, busy = 0
  for (const [key, s] of [...sessionPool.map]) {
    const tile = key.split(':')[0]
    if ((tile !== 'roomsession' && tile !== 'multiagent') || roomIdForCwd(s.cwd) !== String(roomId)) continue
    if (s.busy) { busy++; continue }
    sessionPool.evict(key); evicted++
  }
  return { evicted, busy }
}

// roomsession geçmişinin (JSONL) bulunduğu ~/.claude/projects/<cwd-key>/ dizini.
// cwd-key, proje klasörünün mutlak yolunun '/' → '-' ile kodlanmış hâlidir
// (bkz. CWD_KEY türetimi).
function roomProjectJsonlDir(roomId) {
  const key = roomProjectDir(roomId).replace(/\//g, '-')
  return path.join(os.homedir(), '.claude', 'projects', key)
}

// ─── ProjectView: oda projesinin canlı dev server'ı ───────────────────────────
// Oda BAŞINA TEK dev server (roomId anahtarlı). room-projects/<roomId>/ klasöründeki
// projeyi algılar (deterministik + Haiku fallback), gerekiyorsa npm install eder,
// boş bir portta başlatır ve iframe'de canlı gösterilecek http://localhost:PORT
// url'ini üretir. Aynı projeye eklenen tüm ProjectView tile'ları bu tek url'i paylaşır.
// Backend restart'ında process'ler ölür → status 'stopped', kullanıcı restart eder.
const roomDevServers = new Map()   // roomId -> { status, port, url, kind, proc, httpServer, log:[], error }

// OS'tan boş bir TCP portu iste (listen(0) → atanan portu oku → kapat).
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}

// Port dinleniyor mu? — dev server hazır-olma yoklaması.
function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host })
    sock.setTimeout(1000)
    sock.once('connect', () => { sock.destroy(); resolve(true) })
    sock.once('error',   () => { sock.destroy(); resolve(false) })
    sock.once('timeout', () => { sock.destroy(); resolve(false) })
  })
}

// Proje türünden başlatma reçetesi. '{PORT}' spawn anında gerçek portla değiştirilir.
function runSpecForKind(kind) {
  switch (kind) {
    case 'next':   return { kind, run: ['npm', ['run', 'dev', '--', '-p', '{PORT}']] }
    case 'vite':   return { kind, run: ['npm', ['run', 'dev', '--', '--port', '{PORT}', '--strictPort']] }
    case 'cra':    return { kind, run: ['npm', ['start'], { PORT: '{PORT}' }] }
    case 'static': return { kind, static: true }
    default:       return null
  }
}

// Belirsiz projelerde Haiku'ya klasörü inceletip tür etiketini al (verifyGoal deseni).
async function detectKindWithHaiku(dir) {
  const prompt = `Bir web projesi klasörünü inceleyip türünü belirle. package.json, config dosyaları ve index.html gibi dosyaları oku. node_modules'a BAKMA.\n\nSADECE tek satır JSON döndür, başka hiçbir şey yazma:\n{"kind":"next|vite|cra|static|unknown"}\n- next: Next.js  - vite: Vite  - cra: create-react-app (react-scripts)\n- static: derleme gerektirmeyen düz index.html sitesi  - unknown: emin değilsen`
  const sp = Spawn.oneShot('projectview-detect', { prompt }, SPAWN_CTX)
  const { text, failed } = await runClaudeCapture(sp.args, { cwd: dir, usageType: sp.usageType, envOverrides: sp.env })
  if (failed || !text) return 'unknown'
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return 'unknown'
  try {
    const k = String(JSON.parse(m[0]).kind || '').trim()
    return ['next', 'vite', 'cra', 'static'].includes(k) ? k : 'unknown'
  } catch { return 'unknown' }
}

// Deterministik ilk geçiş → belirsizse Haiku. Reçete (run/static) döndürür, yoksa null.
async function detectProject(dir) {
  const pkgPath = path.join(dir, 'package.json')
  if (fs.existsSync(pkgPath)) {
    let pkg = {}
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) } catch {}
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
    if (deps.next) return runSpecForKind('next')
    if (deps.vite) return runSpecForKind('vite')
    if (deps['react-scripts']) return runSpecForKind('cra')
    // Tanınmayan framework → Haiku, olmadı ham dev/start script'i (PORT env ile).
    const spec = runSpecForKind(await detectKindWithHaiku(dir))
    if (spec) return spec
    const scripts = pkg.scripts || {}
    if (scripts.dev)   return { kind: 'unknown', run: ['npm', ['run', 'dev'],  { PORT: '{PORT}' }] }
    if (scripts.start) return { kind: 'unknown', run: ['npm', ['start'],       { PORT: '{PORT}' }] }
    return null
  }
  if (fs.existsSync(path.join(dir, 'index.html'))) return runSpecForKind('static')
  return runSpecForKind(await detectKindWithHaiku(dir))
}

// Oda için dev server'ı ayağa kaldır. İdempotent: zaten çalışıyor/başlıyorsa mevcut
// kaydı döner. Asıl iş (install → algıla → spawn → hazır-yoklaması) arka planda döner;
// çağıran await etmez, frontend status endpoint'ini poll eder.
async function startRoomServer(roomId) {
  const cur = roomDevServers.get(roomId)
  if (cur && ['installing', 'starting', 'running'].includes(cur.status)) return cur

  const dir = roomProjectDir(roomId)
  const rec = { status: 'starting', port: null, url: null, kind: null, proc: null, httpServer: null, log: [], error: null }
  roomDevServers.set(roomId, rec)
  const pushLog = (s) => { for (const ln of String(s).split('\n')) if (ln.trim()) rec.log.push(ln.trim()); if (rec.log.length > 200) rec.log.splice(0, rec.log.length - 200) }

  if (!fs.existsSync(dir)) {
    rec.status = 'error'; rec.error = 'Proje klasörü yok — önce RoomProject ile bir proje oluştur.'
    return rec
  }

  ;(async () => {
    try {
      // 1) Bağımlılık kurulumu (node_modules yoksa)
      if (fs.existsSync(path.join(dir, 'package.json')) && !fs.existsSync(path.join(dir, 'node_modules'))) {
        rec.status = 'installing'; pushLog('[install] npm install başlıyor…')
        await new Promise((resolve, reject) => {
          const ip = spawn('npm', ['install'], { cwd: dir, env: process.env })
          ip.stdout.on('data', (c) => pushLog(c))
          ip.stderr.on('data', (c) => pushLog(c))
          ip.on('close', (code) => code === 0 ? resolve() : reject(new Error(`npm install başarısız (kod ${code})`)))
          ip.on('error', reject)
        })
      }

      // 2) Tür algıla
      rec.status = 'starting'
      const spec = await detectProject(dir)
      if (!spec) throw new Error('Proje türü algılanamadı (vite/next/react/statik bulunamadı).')
      rec.kind = spec.kind

      // 3) Boş port
      const p = await findFreePort()
      rec.port = p
      const url = `http://localhost:${p}`

      // 4) Başlat
      if (spec.static) {
        const app2 = express()
        app2.use(express.static(dir))
        rec.httpServer = app2.listen(p, () => pushLog(`[static] http://localhost:${p}`))
        rec.httpServer.on('error', (e) => { rec.status = 'error'; rec.error = e.message })
      } else {
        const [cmd, baseArgs, extraEnv] = spec.run
        const args = baseArgs.map((a) => a.replace('{PORT}', String(p)))
        const env = { ...process.env, BROWSER: 'none' }
        if (extraEnv) for (const [k, v] of Object.entries(extraEnv)) env[k] = String(v).replace('{PORT}', String(p))
        const proc = spawn(cmd, args, { cwd: dir, env, detached: true })
        rec.proc = proc
        proc.stdout.on('data', (c) => pushLog(c))
        proc.stderr.on('data', (c) => pushLog(c))
        proc.on('close', (code) => {
          if (rec.status === 'running' || rec.status === 'starting') {
            rec.status = 'error'; rec.error = rec.error || `Dev server durdu (kod ${code})`
          }
        })
        proc.on('error', (e) => { rec.status = 'error'; rec.error = e.message })
      }

      // 5) Hazır-olma yoklaması (~45sn)
      const deadline = Date.now() + 45000
      while (Date.now() < deadline) {
        if (rec.status === 'error') return
        if (await isPortOpen(p)) { rec.status = 'running'; rec.url = url; pushLog(`[ready] ${url}`); return }
        await new Promise((r) => setTimeout(r, 800))
      }
      if (rec.status !== 'running') { rec.status = 'error'; rec.error = rec.error || 'Dev server 45sn içinde açılmadı.' }
    } catch (e) {
      rec.status = 'error'; rec.error = e.message; pushLog(`[error] ${e.message}`)
    }
  })()

  return rec
}

// Oda dev server'ını durdur: child process ağacını (detached → negatif pid) veya
// statik http.Server'ı kapat. keep:true → kullanıcının bilinçli "durdur"u; kayıt
// 'stopped' olarak KALIR ki status poll'ünün otomatik ayağa kaldırması devreye girmesin.
// keep'siz (temizlik yolları: tile/oda silme, restart, shutdown) kayıt tamamen silinir.
function stopRoomServer(roomId, { keep = false } = {}) {
  const rec = roomDevServers.get(roomId)
  if (!rec) return
  if (rec.proc && rec.proc.pid) {
    try { process.kill(-rec.proc.pid, 'SIGTERM') } catch { try { rec.proc.kill('SIGTERM') } catch {} }
  }
  if (rec.httpServer) { try { rec.httpServer.close() } catch {} }
  if (keep) {
    roomDevServers.set(roomId, { status: 'stopped', port: null, url: null, kind: null, proc: null, httpServer: null, log: rec.log || [], error: null })
  } else {
    roomDevServers.delete(roomId)
  }
}

// ─── AI Session ──────────────────────────────────────────────────────────────

app.post('/api/session', async (req, res) => {
  const { tileId, width, height, position, rotation, model, effort, permissionMode } = req.body;
  const id = BigInt(Date.now());
  try {
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'session',
        width: parseFloat(width) || 6,
        height: parseFloat(height) || 4,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: formatSessionContent({ model: model || DEFAULT_MODEL, effort: effort || 'normal', permissionMode: permissionMode || 'bypassPermissions' }),
      },
    });
    res.json(serializeMedia(media));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Returns session history + current settings for this tile
app.get('/api/ai-session/:mediaId/history', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'session') {
      return res.status(404).json({ error: 'Session bulunamadı' })
    }
    const parsed = parseSessionContent(media.content)
    const { sessionId, model, effort, permissionMode } = parsed
    const skills = Spawn.skillsEnabled('ai-session', parsed)
    if (!sessionId) return res.json({ sessionId: null, messages: [], model, effort, permissionMode, skills })

    const jsonlPath = path.join(PROJECT_DIR, `${sessionId}.jsonl`)
    if (!fs.existsSync(jsonlPath)) return res.json({ sessionId, messages: [], model, effort, permissionMode, skills })

    const content = fs.readFileSync(jsonlPath, 'utf8')
    res.json({ sessionId, messages: parseLiveMessages(content), model, effort, permissionMode, skills })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Standalone session "kaldığın yer" recall checkpoint'i (varsa) döndürür.
app.get('/api/ai-session/:mediaId/recall', async (req, res) => {
  try {
    res.json({ recall: readSessionRecall(req.params.mediaId) || null })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Update model/effort settings without touching the session
app.patch('/api/ai-session/:mediaId/settings', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'session') return res.status(404).json({ error: 'Session bulunamadı' })
    const current = parseSessionContent(media.content)
    const updated = { ...current, ...req.body }
    await prisma.media.update({
      where: { id: BigInt(req.params.mediaId) },
      data: { content: formatSessionContent(updated) },
    })
    // Canlı kalıcı oturum varsa: yeni ayarlarla yeniden başlat (geçmiş --resume ile korunur).
    sessionPool.get(`ai-session:${req.params.mediaId}`)?.applySettings(req.body)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/ai-session/message', async (req, res) => {
  const { mediaId, message } = req.body;
  if (!message?.trim()) return res.status(400).json({ error: 'Mesaj gerekli' });

  let settings = { sessionId: null, model: DEFAULT_MODEL, effort: 'normal', permissionMode: 'bypassPermissions' }
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } })
    if (media) settings = parseSessionContent(media.content)
  } catch {}

  // Kalıcı sıcak oturum: ilk mesajda process doğar, sonraki mesajlar aynı sıcak
  // process'e stdin'den akar → prompt cache turlar arası korunur (token tasarrufu).
  // İlk init'te yakalanan sessionId media.content'e bir kez kaydedilir (eviction/
  // çökme sonrası --resume ile geçmiş korunsun diye).
  const sess = ensureSessionOr429(res, `ai-session:${mediaId}`, { settings, cwd: process.cwd() })
  if (!sess) return
  sess.send(res, message.trim(), {
    onInit: (sessionId) => {
      prisma.media.update({
        where: { id: BigInt(mediaId) },
        data: { content: formatSessionContent({ ...settings, sessionId }) },
      }).catch(err => console.error('[ai-session] kayıt hatası:', err.message))
    },
  })
});

// ─── Room Chat (her oda için ayrı graphify grafı) ────────────────────────────
// roomchat tile, session tile'a benzer ama sohbet o odanın metin/canvas
// içeriğinden graphify ile üretilen ayrı bir bilgi grafıyla beslenir.
// Her odanın grafı izole bir klasörde tutulur: room-graphs/<roomId>/

function roomGraphDir(roomId) {
  return path.join(__dirname, 'room-graphs', String(roomId))
}

// Bir odadaki metin/canvas/başlık medyalarından düz metin çıkarır
async function extractRoomTexts(roomId) {
  const media = await prisma.media.findMany({ where: { roomId: String(roomId) } })
  const docs = []
  for (const m of media) {
    if (m.type === 'markdown' && m.content?.trim()) {
      docs.push({ id: String(m.id), tileId: m.tileId, kind: 'metin', text: m.content.trim() })
    } else if (m.type === 'header' && m.content) {
      try {
        const h = JSON.parse(m.content)
        if (h.text?.trim()) docs.push({ id: String(m.id), tileId: m.tileId, kind: 'baslik', text: h.text.trim() })
      } catch {}
    } else if (m.type === 'sticky' && m.content) {
      try {
        const n = JSON.parse(m.content)
        if (typeof n.text === 'string' && n.text.trim()) docs.push({ id: String(m.id), tileId: m.tileId, kind: 'not', text: n.text.trim() })
      } catch {}
    } else if (m.type === 'canvas' && m.content) {
      try {
        const c = JSON.parse(m.content)
        const texts = (c.items || []).flatMap(it =>
          it.type === 'text' && it.content?.trim() ? [it.content.trim()]
          : it.type === 'note' ? [noteToText(it)].filter(Boolean)
          : [])
        if (texts.length) docs.push({ id: String(m.id), tileId: m.tileId, kind: 'canvas', text: texts.join('\n\n') })
      } catch {}
    }
  }
  return docs
}

// Çıkarılan metinleri room-graphs/<roomId>/raw/ altına .md dosyaları olarak yazar.
// chat-*.md export dosyaları korunur (sohbet mesajları da grafa beslensin); yalnızca
// tile kaynaklı dosyalar tazelenir — silinen tile'ların düğümleri böylece grafdan düşer.
function writeRoomRaw(roomId, docs) {
  const rawDir = path.join(roomGraphDir(roomId), 'raw')
  fs.mkdirSync(rawDir, { recursive: true })
  for (const f of fs.readdirSync(rawDir)) {
    // chat-* (roomchat export) ve defter-* (defter export) dosyaları korunur; yalnızca
    // tile kaynaklı dosyalar tazelenir.
    if (!f.startsWith('chat-') && !f.startsWith('defter-')) fs.rmSync(path.join(rawDir, f), { force: true })
  }
  for (const d of docs) {
    fs.writeFileSync(path.join(rawDir, `${d.kind}-${d.id}.md`), d.text + '\n')
  }
  return rawDir
}

// Defter blok metninden dosya adı slug'ı üretir — \w unicode'suz olduğu için
// Türkçe karakterler düşer; dosya adı güvenli kalır.
function defterSlug(text) {
  return (text || '').slice(0, 30).toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 25) || 'not'
}

// Defter tile'larının kaydedilmiş (saved=true) bloklarını raw/ ile bildirimsel eşitler.
// Tek doğruluk kaynağı tile içeriğidir: önce odadaki TÜM defter-*.md silinir (eski
// isimlendirme şemaları dahil), sonra her defter media'nın saved blokları yeniden
// yazılır. Böylece tile'da silinen/değiştirilen bir not, bir sonraki Güncelle'de
// grafdan da düşer; düzenlenip yeniden kaydedilen not çift düğüm bırakmaz.
async function syncRoomDefterRaw(roomId) {
  const rawDir = path.join(roomGraphDir(roomId), 'raw')
  fs.mkdirSync(rawDir, { recursive: true })
  for (const f of fs.readdirSync(rawDir)) {
    if (f.startsWith('defter-')) fs.rmSync(path.join(rawDir, f), { force: true })
  }
  const defters = await prisma.media.findMany({ where: { roomId: String(roomId), type: 'defter' } })
  for (const m of defters) {
    let data
    try { data = JSON.parse(m.content || '') } catch { continue }
    const pages = Array.isArray(data?.pages) ? data.pages : []
    pages.forEach((p, pi) => {
      const blocks = Array.isArray(p?.blocks) ? p.blocks : []
      const saved = Array.isArray(p?.saved) ? p.saved : []
      blocks.forEach((b, bi) => {
        if (saved[bi] !== true || typeof b !== 'string' || !b.trim()) return
        const filename = `defter-${m.id}-${pi}-${bi}_${defterSlug(b)}.md`
        fs.writeFileSync(path.join(rawDir, filename), b, 'utf8')
      })
    })
  }
}

// Sohbet için odadaki ham metinleri (bütçeli) tek bir bağlam metnine birleştirir
function roomCorpusText(docs, budgetChars = 24000) {
  let out = ''
  for (const d of docs) {
    const block = `\n\n## ${d.kind} (tile ${d.tileId})\n${d.text}`
    if (out.length + block.length > budgetChars) { out += '\n\n…(kısaltıldı)'; break }
    out += block
  }
  return out.trim()
}

// Odanın grafının disk durumunu okur
function roomGraphStatus(roomId, builtAt = null) {
  const graphPath = path.join(roomGraphDir(roomId), 'graphify-out', 'graph.json')
  const status = { exists: false, nodeCount: 0, builtAt }
  if (fs.existsSync(graphPath)) {
    try {
      const g = JSON.parse(fs.readFileSync(graphPath, 'utf8'))
      status.exists = true
      status.nodeCount = (g.nodes || []).length
    } catch {}
  }
  return status
}

// roomchat tile oluştur (session tile ile aynı şema, type='roomchat')
app.post('/api/roomchat', async (req, res) => {
  const { tileId, width, height, position, rotation, model, effort, permissionMode } = req.body
  const id = BigInt(Date.now())
  try {
    const pos = JSON.parse(position)
    const rot = JSON.parse(rotation)
    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'roomchat',
        width: parseFloat(width) || 6,
        height: parseFloat(height) || 4,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: formatSessionContent({ model: model || DEFAULT_MODEL, effort: effort || 'normal', permissionMode: permissionMode || 'bypassPermissions' }),
      },
    })
    res.json(serializeMedia(media))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// roomchat geçmişi + ayarları + graf durumu
app.get('/api/roomchat/:mediaId/history', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'roomchat') {
      return res.status(404).json({ error: 'Oda sohbeti bulunamadı' })
    }
    const settings = parseSessionContent(media.content)
    const { sessionId, model, effort, permissionMode } = settings
    const graph = roomGraphStatus(media.roomId, settings.graphBuiltAt || null)

    let messages = []
    if (sessionId) {
      const jsonlPath = path.join(PROJECT_DIR, `${sessionId}.jsonl`)
      if (fs.existsSync(jsonlPath)) {
        messages = parseLiveMessages(fs.readFileSync(jsonlPath, 'utf8'))
      }
    }
    res.json({ sessionId, messages, model, effort, permissionMode, graph })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// model/effort ayarlarını güncelle (sohbeti bozmadan)
app.patch('/api/roomchat/:mediaId/settings', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'roomchat') return res.status(404).json({ error: 'Oda sohbeti bulunamadı' })
    const current = parseSessionContent(media.content)
    const updated = { ...current, ...req.body }
    await prisma.media.update({
      where: { id: BigInt(req.params.mediaId) },
      data: { content: formatSessionContent(updated) },
    })
    sessionPool.get(`roomchat:${req.params.mediaId}`)?.applySettings(req.body)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// "Güncelle" butonu — odanın metinlerini topla, raw/'a yaz, graphify ile graf kur
app.post('/api/roomchat/:mediaId/rebuild', async (req, res) => {
  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } }) } catch {}
  if (!media || media.type !== 'roomchat') return res.status(404).json({ error: 'Oda sohbeti bulunamadı' })

  const roomId = media.roomId
  const docs = await extractRoomTexts(roomId)

  const dir = roomGraphDir(roomId)
  fs.mkdirSync(dir, { recursive: true })
  // Tile metinlerini yaz (chat-*/defter-* korunur), ardından defter raw'ını saved
  // bloklardan bildirimsel olarak tazele (silinen/değişen notlar grafdan düşsün).
  writeRoomRaw(roomId, docs)
  await syncRoomDefterRaw(roomId)

  // Graflanacak içerik kararını tazelenmiş raw klasörünün gerçek hali verir: tile
  // metinleri + chat export + güncel defter export. Hepsi boşsa graphify'ı koşturma.
  const rawDir = path.join(dir, 'raw')
  let rawCount = 0
  try { rawCount = fs.readdirSync(rawDir).filter(f => f.endsWith('.md')).length } catch {}

  if (!rawCount) {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders()
    res.write(`data: ${JSON.stringify({ type: 'error', message: 'Bu odada graflanacak içerik yok. Önce metin/canvas ekleyin veya bir defter bloğunu kaydedin.' })}\n\n`)
    res.write('data: {"type":"done"}\n\n')
    return res.end()
  }

  // Graf zaten varsa artımlı (--update) modda çalış: yalnızca yeni/değişen
  // metinleri yeniden işle, silinenleri grafdan çıkar. İlk kurulumda full build.
  const hasGraph = fs.existsSync(path.join(dir, 'graphify-out', 'graph.json'))
  const { model } = parseSessionContent(media.content)
  const prompt = hasGraph
    ? `graphify skill'ini (Skill tool, skill adı "graphify") --update (artımlı) modunda geçerli çalışma dizinindeki ./raw klasörü üzerinde çalıştır. Yalnızca yeni eklenen veya içeriği değişen dosyaları yeniden işle, silinen dosyaların düğümlerini mevcut grafdan çıkar ve sonucu mevcut graphify-out/graph.json ile birleştir; ardından clustering ve GRAPH_REPORT.md'yi tazele. Bana hiçbir şey sorma, onay bekleme — doğrudan yap. Bittiğinde tek satırla kaç node ve kaç community olduğunu söyle.`
    : `graphify skill'ini (Skill tool, skill adı "graphify") geçerli çalışma dizinindeki ./raw klasörü üzerinde çalıştır ve bilgi grafını kur. Tam pipeline'ı uygula: detect → extract → cluster → report → graph.json + GRAPH_REPORT.md üret. Çıktılar graphify-out/ altına yazılmalı. Bana hiçbir şey sorma, onay bekleme — doğrudan kur. Bittiğinde tek satırla kaç node ve kaç community oluştuğunu söyle.`

  const sp = Spawn.oneShot('roomchat-graph', { model, prompt }, SPAWN_CTX)
  streamClaudeToSSE(res, sp.args, {
    cwd: dir,
    usageType: sp.usageType,
    envOverrides: sp.env,
    onEvent: (ev) => {
      if (ev.type === 'result') {
        const cur = parseSessionContent(media.content)
        const status = roomGraphStatus(roomId)
        prisma.media.update({
          where: { id: media.id },
          data: { content: formatSessionContent({ ...cur, graphBuiltAt: new Date().toISOString(), nodeCount: status.nodeCount }) },
        }).catch(err => console.error('[roomchat] graf kaydı hatası:', err.message))
        // Graf tazelendi → kalıcı oturumu düşür ki sonraki mesaj yeni sys'i kursun.
        sessionPool.evict(`roomchat:${media.id}`)
      }
    },
  })
})

// roomchat mesajı — odanın grafı + ham metni system prompt'a enjekte edilir
app.post('/api/roomchat/message', async (req, res) => {
  const { mediaId, message } = req.body
  if (!message?.trim()) return res.status(400).json({ error: 'Mesaj gerekli' })

  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } }) } catch {}
  if (!media || media.type !== 'roomchat') return res.status(404).json({ error: 'Oda sohbeti bulunamadı' })

  const settings = parseSessionContent(media.content)
  const roomId = media.roomId
  const key = `roomchat:${mediaId}`

  // Dinamik sys (oda grafı + korpus) yalnızca havuzda canlı oturum yokken kurulur;
  // spawn anında sabitlenir. Oda içeriği değişince rebuild endpoint'i evict eder →
  // sonraki mesaj sys'i tazeler. Sıcak oturumda gereksiz DB/dosya okuması yapılmaz.
  let sys
  if (!sessionPool.get(key)) {
    const dir = roomGraphDir(roomId)
    sys = `Sen bu sanal odanın asistanısın. Yalnızca bu odadaki metin ve canvas yazılarından oluşturulan bilgiyle konuş. Genel bilgini yalnızca odanın içeriğinde cevap yoksa kullan ve bunu açıkça belirt. Cevaplarını Türkçe ver, kısa ve net ol.`
    const reportPath = path.join(dir, 'graphify-out', 'GRAPH_REPORT.md')
    if (fs.existsSync(reportPath)) {
      try {
        let report = fs.readFileSync(reportPath, 'utf8')
        // Sistem prompt'u token tasarrufu için ilk 1K char'la sınırla (oda grafı)
        if (report.length > 1000) report = report.slice(0, 1000) + '\n…'
        sys += `\n\n# Oda Grafı\n${report}`
      } catch {}
    }
    const docs = await extractRoomTexts(roomId)
    // Oda içeriğini 8K char'la sınırla (cache warm için)
    if (docs.length) sys += `\n\n# Oda İçeriği\n${roomCorpusText(docs, 8000)}`
    const graphJson = path.join(dir, 'graphify-out', 'graph.json')
    if (fs.existsSync(graphJson)) {
      sys += `\n\nDaha derin ilişkiler için odanın grafı: ${graphJson} — gerekirse \`graphify query "<soru>"\` çalıştırabilirsin.`
    }
  }

  // Token estimate: sistem prompt uzunluğu (rough: 1 token ≈ 4 char)
  const sysTokenEstimate = Math.ceil((sys?.length || 0) / 4)
  console.log(`[roomchat] spawn: sys≈${sysTokenEstimate}tok`)

  // Faz 2 İş 2.4: roomchat kod yazmaz — oda içeriği üzerine sohbet + graphify query
  // (Bash). Yazma tool'larının tanım yükü her cacheWrite'ta ödeniyordu; kes.
  const sess = ensureSessionOr429(res, key, { settings, cwd: process.cwd(), sys, tools: 'Read,Glob,Grep,Bash' })
  if (!sess) return
  sess.send(res, message.trim(), {
    onInit: (sessionId) => {
      prisma.media.update({
        where: { id: BigInt(mediaId) },
        data: { content: formatSessionContent({ ...settings, sessionId }) },
      }).catch(err => console.error('[roomchat] kayıt hatası:', err.message))
    },
  })
})

// roomchat mesajını raw/ klasöre kaydet
app.post('/api/roomchat/export', async (req, res) => {
  const { mediaId, content, slug, role } = req.body
  if (!content?.trim()) return res.status(400).json({ error: 'İçerik gerekli' })

  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } }) } catch {}
  if (!media || media.type !== 'roomchat') return res.status(404).json({ error: 'Oda sohbeti bulunamadı' })

  try {
    const roomId = media.roomId
    const dir = roomGraphDir(roomId)
    // graphify ./raw üzerinde çalışır; export'lar da grafa dahil olsun diye buraya
    // yazılır. chat- prefix'i writeRoomRaw'ın tile tazelemesinde bu dosyaları korur.
    const rawDir = path.join(dir, 'raw')
    fs.mkdirSync(rawDir, { recursive: true })

    const now = new Date()
    const timestamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').slice(2, 8) + '_' + String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0')
    const filename = `chat-${slug}_${timestamp}.md`
    const filepath = path.join(rawDir, filename)

    const header = `# ${role} — ${slug}\n\n`
    const fullContent = header + content
    fs.writeFileSync(filepath, fullContent, 'utf8')

    res.json({ success: true, filename })
  } catch (err) {
    console.error('[roomchat export] hatası:', err.message)
    res.status(500).json({ error: 'Kayıt hatası' })
  }
})

// Not: Eski /api/defter/export (timestamp'li tek dosya yazan) kaldırıldı. Defter
// bloklarının raw/ izdüşümü artık tamamen bildirimseldir: bir blok "Kaydet"lenince
// istemci saved=true'yu PUT /api/media/:id ile içeriğe yazar, server de içerikteki
// saved bloklardan raw/'u deterministik olarak yeniden izdüşürür (syncRoomDefterRaw).
// Böylece tek yazım yolu vardır → duplicate ve saved-kaybı yarışları ortadan kalkar.

// ─── Room Session endpoints (izole proje klasöründe çalışan AI session) ──────

// Zemine konan ajanlar: Kodcu (roomsession) ve Room Memory (roomchat) konumu aynı tabloda.
const FLOOR_AGENT_TYPES = new Set(['roomsession', 'roomchat'])

app.get('/api/roomsession/:mediaId/agent-position', async (req, res) => {
  try {
    const mediaId = BigInt(req.params.mediaId)
    const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { type: true } })
    if (!media || !FLOOR_AGENT_TYPES.has(media.type)) return res.status(404).json({ error: 'Ajan bulunamadı' })
    const position = await prisma.agentPosition.findUnique({ where: { mediaId } })
    res.json({ position: position ? [position.x, position.y, position.z] : null })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.put('/api/roomsession/:mediaId/agent-position', async (req, res) => {
  try {
    const mediaId = BigInt(req.params.mediaId)
    const position = req.body?.position
    if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) {
      return res.status(400).json({ error: 'Geçersiz konum' })
    }
    const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { type: true } })
    if (!media || !FLOOR_AGENT_TYPES.has(media.type)) return res.status(404).json({ error: 'Ajan bulunamadı' })
    await prisma.agentPosition.upsert({
      where: { mediaId },
      create: { mediaId, x: position[0], y: position[1], z: position[2] },
      update: { x: position[0], y: position[1], z: position[2] },
    })
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/roomsession/:mediaId/work-counts', async (req, res) => {
  try {
    if (!/^\d+$/.test(req.params.mediaId)) return res.status(400).json({ error: 'Geçersiz ajan' })
    const mediaId = BigInt(req.params.mediaId)
    const rows = await prisma.$queryRaw`SELECT "agent", "count" FROM "AgentWorkCount" WHERE "mediaId" = ${mediaId}`
    const unread = await prisma.$queryRaw`SELECT "agent", COUNT(*) AS "n" FROM "AgentReport" WHERE "mediaId" = ${mediaId} AND "readAt" IS NULL GROUP BY "agent"`
    res.json({
      counts: Object.fromEntries(rows.map(row => [row.agent, Number(row.count)])),
      unread: Object.fromEntries(unread.map(row => [row.agent, Number(row.n)])),
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/roomsession/:mediaId/reports', async (req, res) => {
  try {
    const agent = req.query.agent
    if (!/^\d+$/.test(req.params.mediaId) || typeof agent !== 'string' || !agent) return res.status(400).json({ error: 'Geçersiz ajan' })
    const rows = await prisma.$queryRaw`SELECT "id", "task", "content", "createdAt", "readAt" FROM "AgentReport"
      WHERE "mediaId" = ${BigInt(req.params.mediaId)} AND "agent" = ${agent} ORDER BY "id" DESC`
    res.json({ reports: rows.map(row => ({ id: Number(row.id), task: row.task, content: row.content, createdAt: row.createdAt, read: row.readAt != null })) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/roomsession/:mediaId/reports/read', async (req, res) => {
  try {
    const agent = req.body?.agent
    if (!/^\d+$/.test(req.params.mediaId) || typeof agent !== 'string' || !agent) return res.status(400).json({ error: 'Geçersiz ajan' })
    await prisma.$executeRaw`UPDATE "AgentReport" SET "readAt" = CURRENT_TIMESTAMP WHERE "mediaId" = ${BigInt(req.params.mediaId)} AND "agent" = ${agent} AND "readAt" IS NULL`
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

async function getRoomSessionMedia(mediaId) {
  const media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } })
  return media?.type === 'roomsession' ? media : null
}

app.get('/api/roomsession/:mediaId/terminals', async (req, res) => {
  try {
    const media = await getRoomSessionMedia(req.params.mediaId)
    if (!media) return res.status(404).json({ error: 'Kodcu bulunamadı' })
    const terminals = await restoreTerminalMap(req.params.mediaId, media.roomId)
    res.json({ terminals: [...terminals.values()].map(serializeTerminal) })
  } catch (err) { res.status(400).json({ error: err.message }) }
})

app.post('/api/roomsession/:mediaId/terminals', async (req, res) => {
  try {
    const media = await getRoomSessionMedia(req.params.mediaId)
    if (!media) return res.status(404).json({ error: 'Kodcu bulunamadı' })
    const terminals = await restoreTerminalMap(req.params.mediaId, media.roomId)
    if (terminals.size >= 8) return res.status(409).json({ error: 'Bu Kodcu için en fazla 8 terminal açılabilir' })
    const cwd = roomProjectDir(media.roomId)
    fs.mkdirSync(cwd, { recursive: true })
    const terminalEnv = buildSpawnEnv({ LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', LC_CTYPE: 'C.UTF-8', FORCE_COLOR: '0', TERM: 'xterm-256color', PS1: '\\u@kodcu:\\w\\$ ' })
    // Parent process'ten miras kalan NO_COLOR ile FORCE_COLOR çakışmasın.
    delete terminalEnv.NO_COLOR
    const terminal = {
      id: randomUUID(), mediaId: String(req.params.mediaId), roomId: media.roomId,
      name: `Terminal ${terminals.size + 1}`, cwd, createdAt: new Date().toISOString(),
      running: true, exitCode: null, output: '', clients: new Set(), history: [],
      broker: null, brokerPid: null, closing: false,
    }
    writeTerminalMetadata(terminal)
    terminals.set(terminal.id, terminal)
    let brokerProcess = null
    try {
      brokerProcess = spawn('python3', ['-u', path.join(__dirname, 'server', 'terminalPty.py'), terminalSocketPath(terminal.id)], {
        cwd, env: terminalEnv, stdio: 'ignore', detached: true,
      })
      brokerProcess.unref()
      terminal.brokerPid = brokerProcess.pid
      writeTerminalMetadata(terminal)
      let spawnError = null
      brokerProcess.on('error', error => { spawnError = error })
      let connected = false
      for (let attempt = 0; attempt < 40 && !connected; attempt++) {
        if (spawnError) throw spawnError
        try {
          terminal.connecting = connectTerminalBroker(terminal)
          await terminal.connecting
          connected = true
        } catch { await new Promise(resolve => setTimeout(resolve, 100)) }
        finally { terminal.connecting = null }
      }
      if (!connected) throw new Error('Terminal süreci başlatılamadı')
    } catch (error) {
      terminals.delete(terminal.id)
      try { fs.rmSync(terminalMetadataPath(media.roomId, terminal.id), { force: true }) } catch {}
      if (brokerProcess?.pid) {
        try { process.kill(-brokerProcess.pid, 'SIGTERM') } catch {}
      }
      throw error
    }
    res.status(201).json(serializeTerminal(terminal))
  } catch (err) { res.status(400).json({ error: err.message }) }
})

app.get('/api/roomsession/:mediaId/terminals/:terminalId/output', async (req, res) => {
  try {
    const media = await getRoomSessionMedia(req.params.mediaId)
    if (!media) return res.status(404).end()
    const terminal = (await restoreTerminalMap(req.params.mediaId, media.roomId)).get(req.params.terminalId)
    if (!terminal) return res.status(404).end()
    setSSEHeaders(res)
    if (terminal.output) res.write(`data: ${JSON.stringify({ type: 'snapshot', text: terminal.output })}\n\n`)
    if (!terminal.running) {
      res.write(`data: ${JSON.stringify({ type: 'exit', code: terminal.exitCode })}\n\n`)
      return res.end()
    }
    terminal.clients.add(res)
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 20_000)
    res.on('close', () => { clearInterval(keepAlive); terminal.clients.delete(res) })
  } catch { res.status(500).end() }
})

app.post('/api/roomsession/:mediaId/terminals/:terminalId/input', async (req, res) => {
  try {
    const media = await getRoomSessionMedia(req.params.mediaId)
    if (!media) return res.status(404).json({ error: 'Kodcu bulunamadı' })
    const terminal = (await restoreTerminalMap(req.params.mediaId, media.roomId)).get(req.params.terminalId)
    if (!terminal?.running) return res.status(404).json({ error: 'Terminal çalışmıyor' })
    if (!terminal.broker?.writable) return res.status(503).json({ error: 'Terminal bağlantısı kurulamadı' })
    if (typeof req.body?.input !== 'string' || req.body.input.length > 20_000) return res.status(400).json({ error: 'Geçersiz komut' })
    const input = req.body.input
    for (const line of input.replace(/\x03/g, '').split('\n')) {
      const command = line.replace(/\r$/, '').trim()
      if (command && terminal.history.at(-1) !== command) terminal.history.push(command)
    }
    terminal.history = terminal.history.slice(-10)
    writeTerminalMetadata(terminal)
    terminal.broker.write(`${JSON.stringify({ type: 'input', input })}\n`)
    res.json({ ok: true })
  } catch (err) { res.status(400).json({ error: err.message }) }
})

app.delete('/api/roomsession/:mediaId/terminals/:terminalId', async (req, res) => {
  try {
    const media = await getRoomSessionMedia(req.params.mediaId)
    if (!media) return res.status(404).json({ error: 'Kodcu bulunamadı' })
    const terminals = await restoreTerminalMap(req.params.mediaId, media.roomId)
    const terminal = terminals.get(req.params.terminalId)
    if (!terminal) return res.status(404).json({ error: 'Terminal bulunamadı' })
    await stopTerminalProcess(terminal)
    for (const client of terminal.clients) client.end()
    terminal.clients.clear()
    terminals.delete(terminal.id)
    res.json({ ok: true })
  } catch (err) { res.status(400).json({ error: err.message }) }
})

app.post('/api/roomsession', async (req, res) => {
  const { tileId, width, height, position, rotation, model, effort, permissionMode, loop } = req.body;
  const id = BigInt(Date.now());
  try {
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'roomsession',
        width: parseFloat(width) || 6,
        height: parseFloat(height) || 4,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: formatSessionContent({ model: model || DEFAULT_MODEL, effort: effort || 'normal', permissionMode: permissionMode || 'bypassPermissions', ...(loop && loop.goal ? { loop } : {}) }),
      },
    });
    // Odanın izole proje klasörünü oluştur
    try { fs.mkdirSync(roomProjectDir(activeRoomId), { recursive: true }) } catch {}
    res.json(serializeMedia(media));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── ProjectView tile endpoint'leri ───────────────────────────────────────────
// Site tile (embed) + RoomProject harmanı: tile duvara eklenince odanın proje
// klasörünün dev server'ı arka planda ayağa kalkar; frontend status'u poll eder.
app.post('/api/projectview', async (req, res) => {
  const { tileId, width, height, position, rotation } = req.body;
  const id = BigInt(Date.now());
  try {
    const pos = JSON.parse(position);
    const rot = JSON.parse(rotation);
    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'projectview',
        width: parseFloat(width) || 3,
        height: parseFloat(height) || 1,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: null,
      },
    });
    // Dev server'ı arka planda başlat (await ETME) — idempotent, oda başına tek.
    startRoomServer(activeRoomId);
    res.json(serializeMedia(media));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// mediaId → o tile'ın odası (yalnız projectview tile'ları için).
async function projectViewRoomId(mediaId) {
  let id;
  try { id = BigInt(mediaId) } catch { return null }
  const media = await prisma.media.findUnique({ where: { id } });
  return (media && media.type === 'projectview') ? media.roomId : null;
}

app.get('/api/projectview/:mediaId/status', async (req, res) => {
  try {
    const roomId = await projectViewRoomId(req.params.mediaId);
    if (!roomId) return res.status(404).json({ error: 'ProjectView tile bulunamadı' });
    let rec = roomDevServers.get(roomId);
    // Kayıt hiç yoksa (backend restart'ı haritayı sıfırladı) otomatik ayağa kaldır —
    // tile duvarda olduğu sürece server kendiliğinden geri gelir. Kullanıcının bilinçli
    // "durdur"u ise status:'stopped' kaydı olarak durur ve otomatik başlatmayı bloklar.
    if (!rec) rec = await startRoomServer(roomId);
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { name: true } });
    res.json({ status: rec.status, url: rec.url, kind: rec.kind, error: rec.error, roomName: room?.name || '', log: (rec.log || []).slice(-40) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projectview/:mediaId/restart', async (req, res) => {
  try {
    const roomId = await projectViewRoomId(req.params.mediaId);
    if (!roomId) return res.status(404).json({ error: 'ProjectView tile bulunamadı' });
    stopRoomServer(roomId);
    const rec = await startRoomServer(roomId);
    res.json({ status: rec.status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projectview/:mediaId/stop', async (req, res) => {
  try {
    const roomId = await projectViewRoomId(req.params.mediaId);
    if (!roomId) return res.status(404).json({ error: 'ProjectView tile bulunamadı' });
    stopRoomServer(roomId, { keep: true });   // bilinçli durdurma — status poll otomatik başlatmasın
    res.json({ status: 'stopped' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// roomsession geçmişi + ayarları (JSONL proje klasörünün cwd-key'i altından okunur)
app.get('/api/roomsession/:mediaId/history', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'roomsession') {
      return res.status(404).json({ error: 'Oda projesi bulunamadı' })
    }
    const parsed = parseSessionContent(media.content)
    const { sessionId, model, effort, permissionMode, loop } = parsed
    const skills = Spawn.skillsEnabled('roomsession', parsed)
    if (!sessionId) return res.json({ sessionId: null, messages: [], model, effort, permissionMode, loop: loop || null, skills })

    const jsonlPath = path.join(roomProjectJsonlDir(media.roomId), `${sessionId}.jsonl`)
    if (!fs.existsSync(jsonlPath)) return res.json({ sessionId, messages: [], model, effort, permissionMode, loop: loop || null, skills })

    const content = fs.readFileSync(jsonlPath, 'utf8')
    res.json({ sessionId, messages: parseLiveMessages(content), model, effort, permissionMode, loop: loop || null, skills })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/roomsession/:mediaId/folders', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'roomsession') return res.status(404).json({ error: 'Kodcu bulunamadı' })
    const root = roomProjectDir(media.roomId)
    fs.mkdirSync(root, { recursive: true })
    const hidden = new Set(['.git', '.worktrees', 'node_modules', 'dist', 'build', '.next', 'coverage'])
    const folders = []
    const walk = (folder, relative = '') => {
      let entries
      try { entries = fs.readdirSync(folder, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || hidden.has(entry.name)) continue
        const rel = relative ? `${relative}/${entry.name}` : entry.name
        folders.push(rel)
        if (folders.length >= 1000) return
        walk(path.join(folder, entry.name), rel)
        if (folders.length >= 1000) return
      }
    }
    walk(root)
    res.json({ folders })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// model/effort/izin ayarlarını güncelle (sohbeti bozmadan)
app.patch('/api/roomsession/:mediaId/settings', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'roomsession') return res.status(404).json({ error: 'Oda projesi bulunamadı' })
    const current = parseSessionContent(media.content)
    const updated = { ...current, ...req.body }
    await prisma.media.update({
      where: { id: BigInt(req.params.mediaId) },
      data: { content: formatSessionContent(updated) },
    })
    sessionPool.get(`roomsession:${req.params.mediaId}`)?.applySettings(req.body)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/roomsession/message', async (req, res) => {
  const { mediaId, message } = req.body;
  if (!message?.trim()) return res.status(400).json({ error: 'Mesaj gerekli' });

  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } }) } catch {}
  if (!media || media.type !== 'roomsession') return res.status(404).json({ error: 'Oda projesi bulunamadı' })
  const settings = parseSessionContent(media.content)
  const dir = roomProjectDir(media.roomId)
  try { fs.mkdirSync(dir, { recursive: true }) } catch {}
  const key = `roomsession:${mediaId}`

  // sys statik (yalnızca çalışma klasörü yönergesi) — ilk spawn'da sabitlenir.
  let sys
  if (!sessionPool.get(key)) {
    sys = `Sen bu sanal odanın proje geliştiricisisin. Çalışma alanın geçerli klasör (${dir}). Tüm dosyaları bu klasör içinde oluştur ve düzenle; bu klasörün dışına çıkma. Web projeleri (ör. Next.js) burada kurulabilir ve geliştirilebilir.`
  }

  const sess = ensureSessionOr429(res, key, { settings, cwd: dir, sys })
  if (!sess) return
  sess.send(res, message.trim(), {
    onInit: (sessionId) => {
      prisma.media.update({
        where: { id: BigInt(mediaId) },
        data: { content: formatSessionContent({ ...settings, sessionId }) },
      }).catch(err => console.error('[roomsession] kayıt hatası:', err.message))
    },
  })
});

// Odanın proje klasörüne dosya/klasör yükle. Dosyalar 'files' alanında gelir;
// 'paths' alanı (JSON dizisi) her dosyanın göreli yolunu taşır (klasör yüklemede
// webkitRelativePath korunur). 'subdir' opsiyonel hedef alt klasördür.
app.post('/api/roomsession/:mediaId/upload', roomFileUpload.array('files'), async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'roomsession') return res.status(404).json({ error: 'Oda projesi bulunamadı' })

    const files = req.files || []
    if (!files.length) return res.status(400).json({ error: 'Dosya seçilmedi' })

    let relPaths = []
    try { relPaths = JSON.parse(req.body.paths || '[]') } catch {}

    const baseDir = roomProjectDir(media.roomId)
    try { fs.mkdirSync(baseDir, { recursive: true }) } catch {}
    const baseResolved = path.resolve(baseDir)

    // Hedef alt klasör (path traversal'a karşı temizle)
    const cleanSeg = (s) => String(s || '').replace(/\\/g, '/').split('/')
      .filter(seg => seg && seg !== '..' && seg !== '.').join('/')
    const subdir = cleanSeg(req.body.subdir)

    const written = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      const rel = cleanSeg(relPaths[i] || f.originalname)
      if (!rel) continue
      const dest = path.resolve(baseResolved, subdir, rel)
      // baseDir dışına yazmayı engelle
      if (dest !== baseResolved && !dest.startsWith(baseResolved + path.sep)) continue
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, f.buffer)
      written.push(path.relative(baseResolved, dest))
    }

    res.json({ ok: true, count: written.length, files: written })
  } catch (err) {
    console.error('[roomsession/upload] error:', err.message)
    res.status(500).json({ error: err.message })
  }
});

// ─── LoopFlow + Recall (roomsession tile için otonom loop motoru) ────────────
// LoopFlow: bir görevi Trigger + Verifiable Goal + Subagent ile çerçeveler ve
// hedef doğrulanana (veya max iterasyona) kadar Claude'u otonom çağırır.
// Recall: her iterasyondan sonra ilerlemeyi diske checkpoint'ler; loop kesilse
// (internet/Claude/tarayıcı kapansa) yeni başlatmada kaldığı yerden devam eder.
// Hem yapısal checkpoint dosyası (.recall/) hem mevcut --resume konuşma geçmişi.

function recallDir(roomId) { return path.join(roomProjectDir(roomId), '.recall') }
function recallPath(roomId, mediaId) { return path.join(recallDir(roomId), `${mediaId}.json`) }

function readRecall(roomId, mediaId) {
  try { return JSON.parse(fs.readFileSync(recallPath(roomId, mediaId), 'utf8')) } catch { return null }
}

// Atomik yaz (temp + rename) → loop çökse bile yarım/bozuk checkpoint kalmaz.
function writeRecall(roomId, mediaId, data) {
  try { fs.mkdirSync(recallDir(roomId), { recursive: true }) } catch {}
  const p = recallPath(roomId, mediaId)
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2))
  fs.renameSync(tmp, p)
}

// ─── Standalone ai-session recall (hafif "kaldığın yer" checkpoint'i) ─────────
// Loop'tan bağımsız, normal session tile'ları için. roomsession'ın room-projects
// altındaki recall'ından ayrı: cwd'nin .recall klasörüne mediaId bazlı yazılır.
function sessionRecallDir() { return path.join(PROJECT_DIR, '.recall') }
function sessionRecallPath(mediaId) { return path.join(sessionRecallDir(), `${mediaId}.json`) }

function readSessionRecall(mediaId) {
  try { return JSON.parse(fs.readFileSync(sessionRecallPath(mediaId), 'utf8')) } catch { return null }
}

function writeSessionRecall(mediaId, data) {
  try { fs.mkdirSync(sessionRecallDir(), { recursive: true }) } catch {}
  const p = sessionRecallPath(mediaId)
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2))
  fs.renameSync(tmp, p)
}

// Standalone recall checkpoint'ini sil (sohbet temizlenince / tile silinince).
function removeSessionRecall(mediaId) {
  try { fs.unlinkSync(sessionRecallPath(mediaId)) } catch {}
}

// Tek-atış Claude çağrısı; SSE'ye yazmaz, sonucu Promise ile döndürür:
// { text, failed, usage }. `failed` = API-düzeyi hata mesajı (limit/auth/çökme).
// '<synthetic>' modelli assistant, CLI'ın API hatasını metin olarak basmasıdır
// (ör. "You've hit your session limit") — gerçek model yanıtı DEĞİLDİR; bunu
// normal çıktı sanmak loop'un hata üstüne iterasyon yakmasına yol açar.
function runClaudeCapture(args, { cwd, usageType, envOverrides } = {}) {
  return new Promise((resolve) => {
    let buf = '', text = '', failed = null, usage = null, quota = null, firstUsage = null, toolChars = 0
    let proc
    try { proc = spawn(CLAUDE_CLI, args, { cwd: cwd || process.cwd(), env: buildSpawnEnv(envOverrides || {}) }) }
    catch (e) { return resolve({ text: '', failed: e.message, usage: null, quota: null }) }
    proc.stdout.on('data', (c) => {
      buf += c.toString()
      const lines = buf.split('\n'); buf = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        let ev
        try { ev = JSON.parse(line) } catch { continue }
        if (!firstUsage) firstUsage = mainAssistantUsage(ev)
        toolChars += toolResultCharsOf(ev)
        if (ev.type === 'assistant' && ev.message?.model === '<synthetic>') {
          const t = (ev.message.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(' ')
          failed = t || 'API hatası (synthetic yanıt)'
        }
        if (ev.type === 'result') {
          if (typeof ev.result === 'string') text = ev.result
          if (ev.usage) {
            usage = ev.usage
            quota = quotaRecord(ev, cliArgValue(args, '--model'), null, firstUsage, toolChars)   // tek-atış: delta = tamamı
          }
          if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) {
            failed = failed || (text ? text.slice(0, 200) : `sonuç hatası (${ev.subtype || 'bilinmiyor'})`)
          }
        }
      }
    })
    proc.stderr.on('data', (c) => console.error('[loop-verify stderr]', c.toString().slice(0, 200)))
    proc.on('close', () => {
      recordGlobalUsage(usageType, quota)
      logTurnUsage({ tile: usageType, key: usageType, turn: 1, model: cliArgValue(args, '--model'), rec: quota })
      resolve({ text, failed, usage, quota })
    })
    proc.on('error', (e) => resolve({ text: '', failed: e.message, usage: null, quota: null }))
  })
}

// Kümülatif token muhasebesi: her turun/spawn'ın tur kaydını recall'a işler.
// Amaç görünürlük (UI'da tüketim) + bütçe freni (MultiAgentRunner).
// q: quotaRecord() çıktısı. Aşama 1: quotaPoints/coldTurns/turns da birikir;
// processedTotal aynen korunur (bütçe freni hâlâ ona bakıyor — davranış değişmedi).
function addUsage(rec, q) {
  if (!q) return
  const t = rec.usage || (rec.usage = { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, processedTotal: 0 })
  Quota.accumulate(t, q)
}

// Verifier çıktısını güvenli parse et: JSON bulunamazsa met:false (güvenli taraf).
function parseVerdict(text) {
  const m = (text || '').match(/\{[\s\S]*\}/)
  if (m) {
    try {
      const j = JSON.parse(m[0])
      return { met: !!j.met, reason: String(j.reason || ''), remaining: Array.isArray(j.remaining) ? j.remaining.map(String) : [] }
    } catch {}
  }
  return { met: false, reason: (text || '').slice(0, 300) || 'doğrulama çıktısı boş', remaining: [] }
}

// Doğrulanabilir hedefi kontrol eden ayrı (ucuz) Claude ajanı.
// --max-turns tavanı: dosya okuma sarmalını sınırlar (token freni).
// Doğrulama "dosyalara bak, tek satır JSON döndür" işi — pahalı tile modeliyle
// koşturmak israf; her yerde haiku'ya sabit (VERIFY_MODEL: spawnProfiles.js).
async function verifyGoal({ goal, dir, model }) {
  const prompt = `Sen bir doğrulama ajanısın. Aşağıdaki hedefin ŞU AN karşılanıp karşılanmadığını değerlendir.\n\n## Hedef\n${goal}\n\n## Proje klasörü\n${dir}\nKlasördeki dosyaları oku/incele. node_modules, dist, .git gibi bağımlılık/üretim klasörlerini İNCELEME. Sadece gerçekten doğrulayabildiğini "met:true" say.\nKomutla doğrulanabilen kriterleri KOMUTLA doğrula: package.json'da ilgili script varsa (build, test, smoke) zaman aşımıyla çalıştır (ör. \`timeout 180 npm run smoke\`) ve çıkış kodunu kanıt say. Tarayıcı açamazsın; çalışma-zamanı davranışını ancak projedeki böyle bir komut kanıtlayabilir. Paket kurma, dosya değiştirme.\n\nSADECE tek satır JSON döndür, başka hiçbir şey yazma:\n{"met": true|false, "reason": "kısa gerekçe", "remaining": ["kalan iş", ...]}`
  // Doğrulayıcı salt-okur (+ test koşturabilsin diye Bash); argv: spawnProfiles 'verify'.
  const sp = Spawn.oneShot('verify', { model, prompt }, SPAWN_CTX)
  const { text, failed, usage, quota } = await runClaudeCapture(sp.args, { cwd: dir, usageType: sp.usageType, envOverrides: sp.env })
  // API-düzeyi hata veya boş çıktı: "hedef karşılanmadı" DEĞİL, altyapı arızası.
  // error:true dönen verdict loop'u iterasyon yakmadan durdurur (matbaa vakası:
  // limit dolunca 8 iterasyon boşa dönmüştü).
  if (failed || !text.trim()) {
    return { met: false, reason: failed || 'doğrulayıcı boş yanıt verdi', remaining: [], error: true, usage, quota }
  }
  return { ...parseVerdict(text), usage, quota }
}

// İş turunu mevcut roomsession PersistentSession'ı üzerinden sürmek için proxy sink.
// PersistentSession'ın `res` arayüzünü taklit eder ama end()'te bağlantıyı KAPATMAZ;
// tur olaylarını loop'un canlı client sink'ine forward eder, turun bitişini Promise ile bildirir.
// tag: paralel worker'larda olaylara { maRole } eklenir — UI aynı anda akan iki
// worker'ın olaylarını doğru masaya/role bağlasın (tag yoksa chunk aynen geçer).
function makeTurnSink(getClientSink, tag = null) {
  let resolveDone
  const done = new Promise((r) => { resolveDone = r })
  let summary = ''
  let failure = null   // API-düzeyi hata (limit vb.) — tur "başarılı" sayılmamalı
  let usage = null     // turun result olayındaki token kullanımı (muhasebe için)
  let quota = null     // Aşama 1: PersistentSession'ın result'a iliştirdiği tur kaydı (ev.quota)
  let gotResult = false // CLI 'result' olayı geldi mi — gelmediyse tur yarıda kalmıştır
  const tools = { skills: new Set(), mcp: new Set() }   // turda çağrılan skill'ler ve MCP sunucuları
  const sink = {
    setHeader() {}, flushHeaders() {},
    write(chunk) {
      const s = String(chunk)
      if (s.includes('"type":"done"')) return true   // tur bitiş işareti — client'a iletme
      let parsed = null
      try {
        if (s.startsWith('data: ')) {
          const ev = JSON.parse(s.slice(6))
          parsed = ev
          if (ev.type === 'assistant') {
            const t = (ev.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(' ')
            if (ev.message?.model === '<synthetic>') failure = t || 'API hatası (synthetic yanıt)'
            else if (t) summary = t
            for (const b of ev.message?.content || []) {
              if (b?.type !== 'tool_use') continue
              if (b.name === 'Skill' && (b.input?.skill || b.input?.name)) tools.skills.add(String(b.input.skill || b.input.name))
              else if (String(b.name).startsWith('mcp__')) tools.mcp.add(String(b.name).split('__')[1])
            }
          }
          // Süreç tur ortasında kapandı (_onClose → _emitError): tur başarısızdır. Önceden bu
          // olay yok sayılıyordu → görev boş çıktıyla "done" oluyordu (çiçek koşusu 2, VARLIK-02).
          if (ev.type === 'error') failure = failure || String(ev.message || 'oturum hatası').slice(0, 200)
          if (ev.type === 'result') {
            gotResult = true
            if (ev.usage) usage = ev.usage
            if (ev.quota) quota = ev.quota
            if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) {
              failure = failure || String(ev.result || ev.subtype || 'bilinmeyen tur hatası').slice(0, 200)
            }
          }
        }
      } catch {}
      const cs = getClientSink()
      if (cs) { try { cs.write(tag && parsed ? sseLine({ ...parsed, ...tag }) : chunk) } catch {} }
      return true
    },
    end() { resolveDone() },
    on() {},
  }
  return { sink, done: done.then(() => ({
    summary, usage, quota, tools: { skills: [...tools.skills], mcp: [...tools.mcp] },
    failure: failure || (gotResult ? null : 'tur sonuç olayı gelmeden bitti (süreç kapandı ya da kesildi)'),
  })) }
}

// Tek mediaId için tekil otonom loop sürücüsü (PersistentSession desenine analog).
class LoopRunner {
  constructor({ mediaId, roomId, dir, spec, settings }) {
    this.mediaId = String(mediaId)
    this.roomId = roomId
    this.dir = dir
    this.spec = spec
    this.settings = settings
    this.clientSink = null
    this.running = false
    this.aborted = false
  }

  attach(res) {
    setSSEHeaders(res)
    this.clientSink = res
    res.on('close', () => { if (this.clientSink === res) this.clientSink = null })
    const rec = readRecall(this.roomId, this.mediaId)
    this._emit({ type: 'loop_state', recall: rec || null, running: this.running })
  }

  _emit(obj) { if (this.clientSink) { try { this.clientSink.write(sseLine(obj)) } catch {} } }
  _sessionId() { return sessionPool.get(`roomsession:${this.mediaId}`)?.sessionId || null }
  abort() { this.aborted = true }

  async start() {
    if (this.running) { this._emit({ type: 'loop_state', recall: readRecall(this.roomId, this.mediaId), running: true }); return }
    this.running = true
    this.aborted = false

    // Recall: varsa kaldığı yerden devam, yoksa sıfırdan.
    let rec = readRecall(this.roomId, this.mediaId) || {
      mediaId: this.mediaId, goal: this.spec.goal, maxIterations: this.spec.maxIterations || 8,
      iteration: 0, status: 'running', sessionId: this.settings.sessionId || null,
      done: [], remaining: [], currentStep: '', lastCheck: null, history: [],
      startedAt: new Date().toISOString(),
    }
    // Hedef değiştiyse checkpoint'i sıfırla (yeni görev → sıfırdan).
    if (rec.goal !== this.spec.goal) {
      rec = { ...rec, goal: this.spec.goal, iteration: 0, status: 'running', done: [], remaining: [], currentStep: '', lastCheck: null, history: [], startedAt: new Date().toISOString() }
    }
    // Zaten karşılanmışsa ve hedef aynıysa boş yere iterasyon harcama — sadece durumu bildir.
    const finishEarly = () => {
      this.running = false
      this._emit({ type: 'loop_done', recall: rec })
      if (this.clientSink) { try { this.clientSink.write('data: {"type":"done"}\n\n'); this.clientSink.end() } catch {} }
      this.clientSink = null
    }
    if (rec.status === 'met' && rec.iteration > 0) return finishEarly()
    rec.maxIterations = this.spec.maxIterations || 8
    // İterasyon tavanı dolmuşsa döngü hiç dönmez: status'ü 'running'e çekip öyle bırakma
    // (2026-11-29 yakan top koşusu: 11/11 'maxed' koşuya Başlat → kayıt kalıcı 'running').
    // Takılı kalmış eski kayıtları da 'maxed'e onarır.
    if (rec.iteration >= rec.maxIterations) {
      rec.status = 'maxed'
      writeRecall(this.roomId, this.mediaId, rec)
      this._emit({ type: 'error', message: `İterasyon tavanı dolu (${rec.iteration}/${rec.maxIterations}) — hedef karşılanmadı. Devam için mimarla yeniden planla.` })
      return finishEarly()
    }
    rec.status = 'running'
    writeRecall(this.roomId, this.mediaId, rec)
    this._emit({ type: 'loop_started', recall: rec })

    try {
      while (rec.iteration < rec.maxIterations && !this.aborted) {
        this._emit({ type: 'loop_working', iteration: rec.iteration + 1, maxIterations: rec.maxIterations })
        const turnText = await this._workTurn(rec)
        if (this.aborted) break

        this._emit({ type: 'loop_verifying', iteration: rec.iteration + 1 })
        const verdict = await this._verifyTurn(rec)
        // Altyapı arızası (limit/çökme): iterasyon yakmadan dur — recall korunur,
        // limit yenilenince aynı yerden devam edilir.
        if (verdict.error) throw new Error(`Doğrulayıcı çalıştırılamadı: ${verdict.reason}`)

        rec.iteration += 1
        rec.currentStep = (turnText || '').slice(0, 200)
        rec.lastCheck = verdict
        rec.remaining = verdict.remaining || []
        rec.history.push({ iter: rec.iteration, summary: (turnText || '').slice(0, 300), check: verdict })
        rec.sessionId = this._sessionId() || rec.sessionId
        if (verdict.met) rec.status = 'met'
        else if (rec.iteration >= rec.maxIterations) rec.status = 'maxed'
        writeRecall(this.roomId, this.mediaId, rec)   // her iterasyondan SONRA → çökme-dayanıklı
        this._emit({ type: 'loop_iteration', recall: rec })
        if (verdict.met) break
      }
      if (this.aborted && rec.status === 'running') { rec.status = 'stopped'; writeRecall(this.roomId, this.mediaId, rec) }
    } catch (e) {
      rec.status = 'error'; rec.lastError = e.message
      writeRecall(this.roomId, this.mediaId, rec)
      this._emit({ type: 'error', message: e.message })
    } finally {
      this.running = false
      this._emit({ type: 'loop_done', recall: rec })
      if (this.clientSink) { try { this.clientSink.write('data: {"type":"done"}\n\n'); this.clientSink.end() } catch {} }
      this.clientSink = null
    }
  }

  // Doğrulama turu — subclass, gereksiz spawn'ı atlamak için override edebilir.
  async _verifyTurn(rec) {
    const verdict = await verifyGoal({ goal: this.spec.goal, dir: this.dir, model: VERIFY_MODEL })
    addUsage(rec, verdict.quota)
    return verdict
  }

  async _workTurn(rec) {
    const key = `roomsession:${this.mediaId}`
    // Aşama 5 ölçümü (deney anahtarı FOCUS_ROOM_LOOP_EPOCH): 'fresh' → her iterasyon
    // taze oturum (önceki sürecin bağlamı kapatılır, --resume yok; durum dosyalarda +
    // _workPrompt'taki iterasyon özetlerinde). Varsayılan 'accumulate' = eski davranış.
    rec.epochMode = LOOP_EPOCH_MODE
    if (LOOP_EPOCH_MODE === 'fresh' && rec.iteration > 0) {
      sessionPool.evict(key)
      this.settings = { ...this.settings, sessionId: null }
    }
    let sys
    if (!sessionPool.get(key)) {
      sys = `Sen bu sanal odanın proje geliştiricisisin. Çalışma alanın geçerli klasör (${this.dir}). Tüm dosyaları bu klasör içinde oluştur ve düzenle; bu klasörün dışına çıkma. Web projeleri burada kurulabilir ve geliştirilebilir.`
    }
    const sess = sessionPool.ensure(key, { settings: this.settings, cwd: this.dir, sys })
    const respawns0 = sess.respawns   // koşu-başı respawn muhasebesi (faz1 İş 1.4)
    const { sink, done } = makeTurnSink(() => this.clientSink)
    sess.send(sink, this._workPrompt(rec), {
      onInit: (sessionId) => {
        prisma.media.update({
          where: { id: BigInt(this.mediaId) },
          data: { content: formatSessionContent({ ...this.settings, sessionId, loop: this.spec }) },
        }).catch((err) => console.error('[loop] sessionId kayıt hatası:', err.message))
      },
    })
    const turn = await done
    addUsage(rec, turn.quota)
    rec.respawns = (rec.respawns || 0) + Math.max(0, sess.respawns - respawns0)
    if (turn.failure) throw new Error(`İş turu başarısız: ${turn.failure}`)
    return turn.summary
  }

  _workPrompt(rec) {
    const n = rec.iteration + 1
    let p = `# LoopFlow — otonom görev (iterasyon ${n}/${rec.maxIterations})\n\n## Doğrulanabilir hedef\n${this.spec.goal}\n`
    if (this.spec.subagents && this.spec.subagents.trim()) p += `\n## Çalışma yönergesi / alt-roller\n${this.spec.subagents}\n`
    if (rec.lastCheck) {
      p += `\n## Önceki doğrulama (iterasyon ${rec.iteration})\nKarşılandı: ${rec.lastCheck.met ? 'evet' : 'HAYIR'}\nGerekçe: ${rec.lastCheck.reason}\n`
      if (rec.lastCheck.remaining && rec.lastCheck.remaining.length) {
        p += `Kalan işler:\n${rec.lastCheck.remaining.map((r) => `- ${r}`).join('\n')}\n`
      }
    }
    if (LOOP_EPOCH_MODE === 'fresh' && rec.history && rec.history.length) {
      p += `\n## Önceki iterasyonlar (bu oturum TAZE: önceki sohbet yok, dosya sistemi esas)\n`
      p += rec.history.map((h) => `- iterasyon ${h.iter}: ${String(h.summary || '').replace(/\s+/g, ' ').trim()}`).join('\n') + '\n'
      p += `Önce mevcut dosyaları incele, sonra kaldığın yerden devam et.\n`
    }
    p += `\nBu iterasyonda hedefe yaklaşmak için somut ve eksiksiz çalışma yap; dosyaları doğrudan oluştur/düzenle. Açıklama değil çalışan sonuç üret. Bittiğinde kısaca ne yaptığını özetle.`
    return p
  }
}

// Aşama 5 ölçümü: döngü iterasyonları birikimli tek oturumda mı ('accumulate', varsayılan)
// yoksa her iterasyonda taze oturumla mı ('fresh') ilerlesin. Karar bench/ASAMA5.md ölçümüyle.
const LOOP_EPOCH_MODE = process.env.FOCUS_ROOM_LOOP_EPOCH === 'fresh' ? 'fresh' : 'accumulate'

const loopPool = new Map()
const MAX_ACTIVE_LOOPS = 2   // eşzamanlı otonom loop tavanı (SessionPool çekişmesi + maliyet koruması)

function activeLoopCount() {
  let n = 0
  for (const r of loopPool.values()) if (r.running) n++
  return n
}

// Loop başlat (SSE) — Recall varsa kaldığı yerden devam eder.
app.post('/api/roomsession/:mediaId/loop/start', async (req, res) => {
  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } }) } catch {}
  if (!media || media.type !== 'roomsession') return res.status(404).json({ error: 'Oda projesi bulunamadı' })
  const settings = parseSessionContent(media.content)
  const spec = settings.loop
  if (!spec || !spec.goal || !spec.goal.trim()) {
    return res.status(400).json({ error: 'Bu tile için LoopFlow hedefi tanımlı değil.' })
  }

  // Eşzamanlı-loop koruması: kendi runner'ı zaten çalışmıyorsa ve tavan doluysa reddet
  // (Claude spawn edilmeden, SSE'den önce — frontend bunu temiz hata olarak gösterir).
  let runner = loopPool.get(String(req.params.mediaId))
  if ((!runner || !runner.running) && activeLoopCount() >= MAX_ACTIVE_LOOPS) {
    return res.status(429).json({ error: `Aynı anda en fazla ${MAX_ACTIVE_LOOPS} loop çalışabilir. Önce çalışan bir loop'u durdur.` })
  }

  const dir = roomProjectDir(media.roomId)
  try { fs.mkdirSync(dir, { recursive: true }) } catch {}

  if (!runner) {
    runner = new LoopRunner({ mediaId: req.params.mediaId, roomId: media.roomId, dir, spec, settings })
    loopPool.set(String(req.params.mediaId), runner)
  } else {
    runner.spec = spec; runner.settings = settings
  }
  runner.attach(res)
  if (!runner.running) runner.start()   // await edilmez — sink üzerinden akar
})

// Tüm odalardaki çalışan loop'lar — global gösterge bunu poller.
app.get('/api/loops/active', (req, res) => {
  const loops = []
  for (const r of loopPool.values()) {
    if (!r.running) continue
    const rec = readRecall(r.roomId, r.mediaId) || {}
    loops.push({
      mediaId: r.mediaId,
      roomId: r.roomId,
      goal: r.spec?.goal || rec.goal || '',
      iteration: rec.iteration || 0,
      maxIterations: rec.maxIterations || r.spec?.maxIterations || 0,
      status: rec.status || 'running',
    })
  }
  res.json({ count: loops.length, max: MAX_ACTIVE_LOOPS, loops })
})

// Loop durdur — mevcut tur kibarca biter, döngü kırılır.
app.post('/api/roomsession/:mediaId/loop/stop', async (req, res) => {
  const runner = loopPool.get(String(req.params.mediaId))
  if (runner) runner.abort()
  res.json({ ok: true })
})

// Loop durumu — reconnect'te UI'yı kurmak için Recall checkpoint + running.
app.get('/api/roomsession/:mediaId/loop/status', async (req, res) => {
  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } }) } catch {}
  if (!media || media.type !== 'roomsession') return res.status(404).json({ error: 'Oda projesi bulunamadı' })
  const recall = readRecall(media.roomId, req.params.mediaId)
  const runner = loopPool.get(String(req.params.mediaId))
  res.json({ recall: recall || null, running: !!(runner && runner.running) })
})

// ─── MultiAgent tile (fikir → mimar → orkestratör + worker ekibi → otonom proje) ──
// Kullanıcı bir proje fikri yazar; Architect (opus, tek sefer) stack + ekip + görev
// manifesti üretir. Loop başlayınca her iterasyonda tek-atış Orchestrator (sonnet,
// ucuz) sıradaki görevi ve rolü seçer; ilgili worker kendi izole PersistentSession'ında
// (multiagent:<mediaId>:<rol>) görevi yapar; bağımsız verifier (haiku) hedefi denetler.
// Mevcut LoopRunner motoru (recall + SSE + verify) subclass ile genişletilir.
// Agent profilleri repo içi .claude/agents/ altından okunur; runtime'da kurulum yok —
// eksik profil loop başlamadan hata döner (güvenlik + öngörülebilirlik).

const AGENTS_DIR = path.join(__dirname, '.claude', 'agents')

// Bütçe freni: bir multiagent projesinin toplam üretim (output) token tavanı.
// Output, hem API maliyetinde hem abonelik limitinde en ağır kalemdir; maxIterations
// bu tavanı aşan tek bir azgın worker'ı durduramaz — bu sabit ikinci sigortadır.
const MA_MAX_OUTPUT_TOKENS_BASE = 200_000
const MA_MAX_OUTPUT_TOKENS_HEAVY = 500_000
// İşlenen TOPLAM token tavanı (input+cacheWrite+cacheRead+output). Kullanıcının
// derdi dolar değil oturum penceresi: cacheRead de pencereyi tüketir (plan.md).
// Referans: düzeltme öncesi basit iş 2.73M yakmıştı; sağlıklı koşu 150-250K bandında.
const MA_MAX_TOTAL_TOKENS_BASE = 1_500_000
const MA_MAX_TOTAL_TOKENS_HEAVY = 10_000_000
// Worker'ların built-in tool seti: Task (alt-ajan çarpanı), WebSearch/WebFetch
// (bağlam şişirici) bilinçli olarak dışarıda (plan.md P2-B).
const MA_WORKER_TOOLS = 'Read,Edit,Write,Bash,Glob,Grep'
// Spawn başına sert $ tavanı — tek görev turu bunun çok altında kalır; aşan tur
// kaçaktır ve CLI tarafında kesilir (loop hatayı yakalar, recall korunur).
const MA_WORKER_BUDGET_USD = 1.5
// Opus/Fable worker: aynı görev ~3-5× pahalı + görsel inceleme görevi görüntü okur.
// (VS Code'daki tüm çiçek projesi API karşılığı ~$5.5 tuttu.) Kaçak koşu sigortası olarak kalır.
const MA_WORKER_BUDGET_USD_HEAVY = 10

// .claude/agents/<name>.md profilini oku: frontmatter'dan model, gövde system prompt.
// Ad, path traversal'a karşı [a-zA-Z0-9_-] ile sınırlanır.
// roomId verilirse ÖNCE odanın profili (room-projects/<oda>/.claude/agents/ — Proje Ortamı
// tile'ı yazar), yoksa uygulamanın global profili. Aynı ad = oda profili kazanır.
const roomAgentsDir = (roomId) => path.join(roomProjectDir(roomId), '.claude', 'agents')
function readAgentProfile(name, roomId = null) {
  const safe = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '')
  if (!safe) return null
  let raw, source = 'global'
  if (roomId) { try { raw = fs.readFileSync(path.join(roomAgentsDir(roomId), `${safe}.md`), 'utf8'); source = 'oda' } catch {} }
  if (raw == null) { try { raw = fs.readFileSync(path.join(AGENTS_DIR, `${safe}.md`), 'utf8') } catch { return null } }
  let body = raw, model = null, effort = null
  const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (fm) {
    body = raw.slice(fm[0].length)
    const mm = fm[1].match(/^model:\s*(\S+)/m)
    if (mm) model = mm[1].replace(/["']/g, '')
    const em = fm[1].match(/^effort:\s*(\S+)/m)
    if (em && isEffortLevel(em[1].replace(/["']/g, ''))) effort = em[1].replace(/["']/g, '')
  }
  body = body.trim()
  return body ? { name: safe, model, effort, body, source } : null
}

function listAgentProfiles(roomId = null) {
  const ls = (d) => { try { return fs.readdirSync(d).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)) } catch { return [] } }
  return [...new Set([...(roomId ? ls(roomAgentsDir(roomId)) : []), ...ls(AGENTS_DIR)])]
}

// Manifest'te referans verilen ama diskte (oda ya da global) olmayan profiller.
function missingAgentProfiles(manifest, roomId = null) {
  const names = [...new Set((manifest?.team || []).map(t => t.agentProfile))]
  return names.filter(p => !readAgentProfile(p, roomId))
}

// Paralellik (görev başına git worktree): aynı anda en fazla bu kadar worker.
// 2 loop × 2 worker + sohbet tile'ları PERSIST_HARD_MAX (6) altında kalır.
// FOCUS_ROOM_MA_PARALLEL: ölçüm anahtarı (1 = eski sıralı davranış; bench A/B için).
const MA_MAX_PARALLEL = Math.min(3, Math.max(1, parseInt(process.env.FOCUS_ROOM_MA_PARALLEL || '2', 10) || 2))
// Diff'li review: koşunun patch'i bu boyutu aşarsa reviewer'a yalnız stat verilir
// (~15K token); aşmazsa patch prompt'a girer, reviewer tüm projeyi okumaz.
const MA_REVIEW_PATCH_BYTES = 60_000
// Görev worktree'leri proje klasörünün DIŞINDA: doğrulayıcı ve aynı odadaki diğer
// tile'lar kopyaları görmez. room-projects/ zaten gitignore'da.
// Değişiklik turu varsayılanları (bench/ASAMA11.md §Aşama 4b, kullanıcı kararı 2026-11-30):
//   sıcak direct tur — worker turlar arasında sıcak kalır (ayrı anahtar, abonelik TTL'i =
//     1 saat), ROUND_WARM_MAX_TURNS turdan sonra tazelenir. seq3 −%15. Kapat: FOCUS_ROOM_ROUND_WARM=0
//   inceleme 'auto' — ekip turunda code-review yalnız büyük turda (≥3 görev ya da ≥3 rol);
//     2 görev/2 rol turda kaliteye katkısı ölçülmedi, maliyetin ~%27'si. Zorla: FOCUS_ROOM_ROUND_REVIEW=1|0
const ROUND_WARM = process.env.FOCUS_ROOM_ROUND_WARM !== '0'
const ROUND_WARM_MAX_TURNS = 4
const ROUND_REVIEW = process.env.FOCUS_ROOM_ROUND_REVIEW === '1' ? 'always' : process.env.FOCUS_ROOM_ROUND_REVIEW === '0' ? 'never' : 'auto'
function roundSkipsReview(manifest) {
  if (!manifest?.round || ROUND_REVIEW === 'always') return false
  if (ROUND_REVIEW === 'never') return true
  const busy = (manifest.team || []).filter(t => t.tasks?.length)
  return busy.reduce((n, t) => n + t.tasks.length, 0) < 3 && busy.length < 3
}

function maWorktreeRoot(roomId) { return path.join(__dirname, 'room-projects', '.worktrees', String(roomId)) }

// Görevlere kararlı, okunur ID ata (ör. BE-01) ve bağımlılık grafiğini kur: eşleştirme
// kırılgan metin yerine ID ile yapılır. dependsOn vermeyen (eski) manifest tam sıralı
// kalır — bkz. server/maGraph.js. Kayıtlı manifest'in çözülmüş deps'i korunur.
function assignTaskIds(team) {
  return normalizeTaskGraph(team).team
}

function workerModel(m) {
  const v = String(m || '').trim().replace(/["']/g, '').toLowerCase()
  return AGENT_MODELS.includes(v) || /^claude-[a-z0-9.-]+$/.test(v) ? v : DEFAULT_AGENT_MODEL
}
const isHeavyModel = (m) => /opus|fable/.test(String(m || ''))

// Architect çıktısından manifesti güvenli parse et; geçersiz/eksikse null (güvenli taraf).
function parseManifest(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/)
  if (!m) return null
  let j
  try { j = JSON.parse(m[0]) } catch { return null }
  if (!j || typeof j.goal !== 'string' || !j.goal.trim() || !Array.isArray(j.team)) return null
  const team = j.team.map(t => ({
    role: String(t?.role || '').trim(),
    agentProfile: String(t?.agentProfile || '').trim(),
    // Model: kullanıcı kararı (2026-11-30, VS Code karşılaştırması) — varsayılan Opus 5.5;
    // rol profilinde sonnet/haiku/fable ya da tam model kimliği seçilebilir. Eski kelepçe
    // (yalnız sonnet/haiku) maliyet içindi; kaliteyi düşürdüğü ölçüldü.
    model: workerModel(t?.model),
    // Görev: string (eski format) veya { id, text, dependsOn, owns } (paralel format).
    tasks: Array.isArray(t?.tasks)
      ? t.tasks.filter(x => (typeof x === 'string' ? x.trim() : x && typeof x === 'object' && String(x.text || '').trim()))
      : [],
  })).filter(t => t.role && t.agentProfile && t.tasks.length)
  if (!team.length) return null
  const { parallel } = normalizeTaskGraph(team)   // → {id, text, deps, owns}[] + döngü/geçersiz ID temizliği
  // Ölü koşu freni: her görev ~1 iterasyon + review + kurtarma payı. Mimarın verdiği
  // değer bundan küçükse koşu bitiremeden 'maxed' olur ve TÜM token boşa gider.
  // Varsayılan da minIter'dir (eski sabit 8 küçük manifestleri şişiriyordu — plan.md P0-B).
  const taskCount = team.reduce((n, t) => n + t.tasks.length, 0)
  const minIter = taskCount + 3
  return {
    stack: Array.isArray(j.stack) ? j.stack.map(String) : [],
    goal: j.goal.trim(),
    maxIterations: Math.max(minIter, Math.min(20, parseInt(j.maxIterations, 10) || minIter)),
    projectBrief: String(j.projectBrief || '').trim(),
    parallel,
    team,
  }
}

// ── P0-A (plan.md): mimardan ÖNCE deterministik iş-boyutu kapısı ─────────────
// Basit/tek-artifact fikirler multiagent'a hiç girmez: Opus mimar spawn'ı atlanır,
// tek rol + tek görevlik sentetik manifest kurulur → 1 iş turu + 1 Haiku verify.
// Ölçülen gerekçe: aynı tek-sayfa iş multiagent'ta 2.73M, tek turda ~30K token.
// Kalite sıfatları ("awwwards'a layık", "şık") karmaşıklık DEĞİLDİR — routing'i etkilemez.
const IDEA_COMPLEX_RE = /backend|api\b|veri\s*taban|database|sqlite|postgres|prisma|auth|login|üyelik|oturum\s*aç|ödeme|payment|e-?ticaret|e-?commerce|sepet|dashboard|panel|crud|websocket|gerçek\s*zaman|realtime|migration|docker|deploy|çok\s*sayfa|multi-?page|mobil\s*uygulama|react|next\.?js|vue|svelte|express|server|sunucu|oyun|game|3d|three\.?js|test\s*yaz|entegrasyon/i
const IDEA_SIMPLE_RE = /tek\s*(sayfa|dosya)|single\s*page|one-?page|landing|kartvizit|portfoly|portfolio|basit|statik|static|bileşen|component|html\s*site|index\.html/i

function classifyIdeaScale(idea) {
  const t = String(idea || '')
  if (IDEA_COMPLEX_RE.test(t)) return 'team'
  if (IDEA_SIMPLE_RE.test(t)) return 'direct'
  // Sinyalsiz kısa fikir ≈ küçük iş. Yanlış sınıflamada güvenlik ağı: verify
  // "eksik" derse mevcut kurtarma akışı aynı role ek görev atayarak yükseltir.
  return t.length <= 140 ? 'direct' : 'team'
}

// Tek rollük sentetik manifest — mimar (Opus) hiç çağrılmaz. Profil yoksa null
// döner ve akış normal mimar yoluna düşer.
function directManifest(idea) {
  const profileName = ['web-frontend-expert', 'generalist-developer'].find(n => readAgentProfile(n))
  if (!profileName) return null
  const team = [{
    role: 'gelistirici',
    agentProfile: profileName,
    model: DEFAULT_AGENT_MODEL,
    tasks: [`Fikri tek seferde, eksiksiz ve çalışır durumda inşa et: ${idea}`],
  }]
  assignTaskIds(team)
  return {
    stack: [],
    goal: `"${idea}" fikri proje klasöründe çalışır durumda: gerekli dosya(lar) mevcut, açıldığında/çalıştırıldığında hata yok ve fikirdeki temel işlevlerin hepsi yerinde.`,
    maxIterations: 4,   // 1 görev + kurtarma payı (review direct'te atlanır)
    projectBrief: String(idea || '').trim(),
    direct: true,
    team,
  }
}

// Manifest güdümlü çok-ajanlı loop: LoopRunner'ın iş turu "orkestratör seçer →
// worker yapar" olarak değişir; verify/recall/SSE mekanikleri aynen miras alınır.
// spec = { goal, maxIterations, manifest }
class MultiAgentRunner extends LoopRunner {
  // Ortak tek oturum yok; rol oturumları rec.agentSessions'ta tutulur.
  _sessionId() { return null }

  // Manifest görev listesini rec.tasks'a tohumla (ilk çalıştırma veya manifest değişimi).
  // Görev/hedef değişince review bayrağı da sıfırlanır; rol oturumları korunur.
  _seedTasks(rec) {
    const manifest = this.spec.manifest
    const mHash = JSON.stringify([manifest.goal, manifest.team.map(t => [t.role, t.tasks.map(x => [x.id, x.text])])])
    rec.agentSessions = rec.agentSessions || {}
    if (rec.manifestHash === mHash && Array.isArray(rec.tasks)) return
    rec.manifestHash = mHash
    rec.tasks = []
    for (const m of manifest.team) for (const t of m.tasks) {
      rec.tasks.push({ id: t.id, role: m.role, task: t.text, status: 'pending', deps: t.deps, owns: t.owns || [],
        ...(t.skills?.length ? { skills: t.skills } : {}), ...(t.mcp?.length ? { mcp: t.mcp } : {}),
        ...(t.model ? { model: t.model } : {}) })
    }
    rec.reviewDone = false
    rec.review = null
    rec.activeRole = null
    rec.activeRoles = []
    rec.maxParallel = this.git?.managed ? MA_MAX_PARALLEL : 1   // ölçüm/rapor için
    // Diff'li review'un tabanı: koşu başındaki proje durumu (yalnız yönetilen depoda).
    rec.baseCommit = this.git?.managed ? maGit.snapshot(this.dir, 'focus-room: multiagent koşu başlangıcı') : null
  }

  // Merge kilidi: aynı anda tek merge (trunk'ın çalışma ağacı tek; paralel merge onu bozar).
  _mergeLocked(fn) {
    const p = (this._mergeChain || Promise.resolve()).then(fn)
    this._mergeChain = p.catch(() => {})
    return p
  }

  // Sıradaki görevi seç. TOKEN FRENİ: manifest, mimar tarafından bağımlılık
  // sırasıyla üretilir — bekleyen görev varken LLM'e sormak gereksizdir; ilk
  // bekleyeni doğrudan al (iterasyon başına bir sonnet spawn'ı ≈ 15-25k token
  // tasarrufu; Claude Code system prompt'u her spawn'da yeniden ödenir).
  // LLM orkestratör yalnız kurtarma durumunda çalışır: tüm görevler bitti ama
  // hedef karşılanmadı → verdict'teki kalan işlerden birini uygun role atar.
  async _orchestrate(rec) {
    const manifest = this.spec.manifest
    const pending = rec.tasks.filter(t => t.status === 'pending')
    if (pending.length) {
      // Bağımlılık sırasına uyan ilk hazır görev (dependsOn'suz manifest'te = ilk bekleyen).
      const t = pickWave(rec.tasks)[0] || pending[0]
      return { nextRole: t.role, task: t.task, taskId: t.id }
    }
    const remaining = rec.lastCheck && !rec.lastCheck.met ? (rec.lastCheck.remaining || []) : []
    if (!remaining.length) return null

    const doneList = rec.tasks.filter(t => t.status === 'done').map(t => `- [${t.role}] ${t.task}`).join('\n') || '- (yok)'
    const p = `Sen çok-ajanlı bir yazılım projesinin orkestratörüsün. Tüm planlı görevler bitti ama hedef doğrulanamadı; kalan işlerden TEK birini en uygun role somut görev olarak ata.\n\n## Proje\n${manifest.projectBrief || manifest.goal}\n\n## Ekip rolleri\n${manifest.team.map(m => `- ${m.role}`).join('\n')}\n\n## Tamamlanan görevler\n${doneList}\n\n## Doğrulamada kalan işler\nGerekçe: ${rec.lastCheck.reason}\n${remaining.map(r => `- ${r}`).join('\n')}\n\nSADECE tek satır JSON döndür, başka hiçbir şey yazma:\n{"nextRole": "<rol>", "task": "<somut görev>"}`
    const sp = Spawn.oneShot('orchestrate', { prompt: p }, SPAWN_CTX)
    const { text, failed, quota } = await runClaudeCapture(sp.args, { cwd: this.dir, usageType: sp.usageType, envOverrides: sp.env })
    addUsage(rec, quota)
    if (failed) throw new Error(`Orkestratör çalıştırılamadı: ${failed}`)
    const m = (text || '').match(/\{[\s\S]*\}/)
    if (m) {
      try {
        const j = JSON.parse(m[0])
        const role = String(j.nextRole || '').trim(), task = String(j.task || '').trim()
        if (task && manifest.team.some(x => x.role === role)) return { nextRole: role, task }
      } catch {}
    }
    // Bozuk yanıt: ilk kalan işi ilk role ata — loop takılmasın.
    return { nextRole: manifest.team[0].role, task: String(remaining[0]) }
  }

  // Worker turu — STATELESS EPOCH (plan.md P1-B): her GÖREV taze bağlamla başlar.
  // Rol geçmişini görevden göreve --resume etmek cacheRead'i kadratik büyütür
  // (ölçüm: aynı tek-sayfa iş için 2.46M cacheRead). Dosya sistemi zaten doğruluk
  // kaynağı; rolün önceki işleri kısa roleState özeti olarak prompt'a girer.
  // Tek istisna: AYNI görev yarıda kaldıysa (çökme/limit) o görevin oturumuna
  // --resume edilir — çökme dayanıklılığı korunur.
  // opts (worktree koşusu): { cwd, owns, inWorktree, tag, conflictFiles }
  async _workerTurn(rec, member, task, iterNo, taskId = null, opts = {}) {
    const manifest = this.spec.manifest
    const cwd = opts.cwd || this.dir
    const profile = readAgentProfile(member.agentProfile, this.roomId)
    if (!profile) throw new Error(`Agent profili eksik: ${member.agentProfile}`)
    // Değişiklik turu (direct) sıcak oturumu: resetMaRun/koşu sonu tahliyesine takılmayan
    // ayrı anahtar ailesi (multiagent:<id>~warm:<rol>), turdan tura devam eder.
    const warm = ROUND_WARM && !!manifest.direct && !!manifest.round && !opts.inWorktree
    const key = warm ? `multiagent:${this.mediaId}~warm:${member.role}` : `multiagent:${this.mediaId}:${member.role}`
    if (warm) {
      const w = sessionPool.get(key)
      if (w && !w.busy && w.turnCount >= ROUND_WARM_MAX_TURNS) sessionPool.evict(key)   // geçmiş şişmesin
    }

    rec.agentTaskInProgress = rec.agentTaskInProgress || {}
    const taskKey = taskId || String(task).slice(0, 80)   // kurtarma görevleri ID'siz olabilir
    const resumeSameTask = rec.agentTaskInProgress[member.role] === taskKey
    if (!resumeSameTask) {
      if (!warm) sessionPool.evict(key)         // sıcak süreç varsa geçmişiyle birlikte kapat
      rec.agentSessions[member.role] = null     // yeni epoch: --resume edilmesin
      rec.agentTaskInProgress[member.role] = taskKey
      writeRecall(this.roomId, this.mediaId, rec)
    }

    let sys
    if (!sessionPool.get(key)) {
      sys = `${profile.body}\n\nProje özeti: ${manifest.projectBrief || manifest.goal}\nÇalışma klasörün: ${cwd}. Tüm dosyaları bu klasörün içinde oluştur ve düzenle; dışına çıkma.`
    }
    // Görev kaydı (":merge" çakışma çözümü aynı görevin modelini kullanır).
    const tRec = taskId ? (rec.tasks || []).find(x => x.id === String(taskId).replace(/:merge$/, '')) : null
    // Model: görev (önerici karmaşıklığa göre atadıysa) > manifest (rol profilinden) > profil > Opus.
    // Efor: profil `effort:` > tile varsayılanı (high). Görev başına yeni oturum açıldığı için
    // görevden göreve model değişebilir (resumeSameTask değilse süreç zaten tahliye edildi).
    const model = workerModel(tRec?.model || member.model || profile.model || DEFAULT_AGENT_MODEL)
    const settings = {
      sessionId: rec.agentSessions[member.role] || null,
      model,
      effort: member.effort || profile.effort || 'normal', permissionMode: 'bypassPermissions',
    }
    // maxTurns: normal işi kesmeyecek kadar cömert, patolojik döngüyü (aynı dosyayı
    // defalarca baştan yazma) durduracak mekanik tavan — yalnız multiagent worker'da.
    // tools/maxBudgetUsd: plan.md P2 — tool tanım yükü ve kaçak koşu sigortası.
    const sess = await this._ensureSession(key, {
      settings, cwd, sys,
      maxTurns: manifest.direct ? 30 : 50,
      // Rol bazlı tool seti (Faz 2 İş 2.4): review gibi dar roller member.tools ile
      // daha da kısılır; varsayılan worker seti MA_WORKER_TOOLS.
      tools: member.tools || MA_WORKER_TOOLS,
      maxBudgetUsd: isHeavyModel(model) ? MA_WORKER_BUDGET_USD_HEAVY : MA_WORKER_BUDGET_USD,
      ...(warm ? { ttl: 'default' } : {}),
    })
    const respawns0 = sess.respawns   // koşu-başı respawn muhasebesi (faz1 İş 1.4)
    const { sink, done } = makeTurnSink(() => this.clientSink, opts.tag ? { maRole: member.role } : null)
    let p = `# Görev (iterasyon ${iterNo}/${rec.maxIterations})\nRolün: ${member.role}\nGörev: ${task}\n`
    if (opts.owns?.length) {
      p += `\nBu görevin dosyaları (sahibi sensin): ${opts.owns.join(', ')}. Başka dosyaya ancak zorunluysa küçük Edit'le dokun.\n`
    }
    // Görev bazlı skill/MCP ataması (önerici seçti): ad vererek çağırt — yalnız "kullanılabilir"
    // olmaları yetmiyordu (çiçek koşusu: frontend-design odadaydı, hiçbir worker çağırmadı).
    if (tRec?.skills?.length) {
      p += `\nBu görevin skill'leri: ${tRec.skills.map(x => `"${x}"`).join(', ')}. İşe başlamadan ÖNCE her birini Skill aracıyla çağır ve yönergelerini bu görevde uygula.\n`
    }
    if (tRec?.mcp?.length) {
      p += `\nBu görevde çağıracağın MCP sunucuları: ${tRec.mcp.map(x => RoomEnv.MCP_HINTS[x] ? `${x} (${RoomEnv.MCP_HINTS[x]})` : x).join(', ')}. Araç şemaları ertelenmiş olabilir: önce ToolSearch ile sunucu adını ara, sonra aracı çağır.\n`
    }
    if (manifest.roundContext) {
      p += `\nÖnceki değişiklik turları (proje bu isteklerle bugünkü hâline geldi):\n${manifest.roundContext}\n`
    }
    if (opts.inWorktree) {
      p += `\nİZOLE ÇALIŞMA: Bu görev kendine ait bir git worktree'sinde koşuyor (başka görevler aynı anda kendi kopyalarında çalışıyor olabilir); işin bitince sistem değişikliklerini ana projeye birleştirecek. Bu yüzden: npm/pnpm/yarn install ÇALIŞTIRMA ve git komutu (commit/merge/checkout/reset/stash) çalıştırma. package.json'u yalnız bu görevin dosyasıysa düzenle (bağımlılığı dependencies'e yaz) — kurulumu sistem birleştirmeden sonra ana projede yapar; bu yüzden yeni paketi bu turda çalıştırıp deneyemezsin, kodu yine de eksiksiz yaz.\n`
    }
    // roleState: taze bağlama rolün tamamlanan işlerinin kısa özeti (dosyalar diskte).
    const doneByRole = rec.tasks.filter(t => t.role === member.role && t.status === 'done')
    if (doneByRole.length) {
      p += `\nBu rolün önceki görevleri (TAMAMLANDI — çıktıları çalışma klasöründe):\n${doneByRole.map(t => `- ${t.task}`).join('\n')}\nİşin, diskteki bu mevcut durumun devamıdır; önce ilgili dosyalara bak.\n`
    }
    if (rec.lastCheck && !rec.lastCheck.met && rec.lastCheck.remaining?.length) {
      p += `\nSon doğrulamada eksik bulunanlar:\n${rec.lastCheck.remaining.map(r => `- ${r}`).join('\n')}\n`
    }
    p += `\nOtonom çalış: soru sorma, onay bekleme, AskUserQuestion/ExitPlanMode kullanma. Dosyaları doğrudan oluştur/düzenle; açıklama değil çalışan sonuç üret.`
    // Arka plan işi tur bitince öldürülür ve sleep engelli (çiçek koşusu 2: rembg arka planda
    // başlatıldı, beklenemedi, görev çıktısız bitti).
    p += `\nUzun komutlar (indirme, arka plan kırpma, model işleme, build): ÖN PLANDA çalıştır ve Bash timeout'unu gerektiği kadar yükselt (en fazla 600000 ms); iş çoksa parçalara böl. Komutu arka plana (run_in_background, &, nohup) ATMA — tur bitince arka plan işleri durdurulur ve çıktısı kaybolur. Görevin dosyaları diskte oluşmadan bitirme.`
    // Token disiplini: output token en pahalı kalem (matbaa vakası: tek worker 63k
    // output — style.css iki kez baştan yazılmıştı). Tek-sahip kuralı: plan.md P1-A.
    p += `\nMaliyet disiplini: SADECE bu görevin kapsamındaki dosyalara dokun. Bir dosyayı baştan yazmayı (full-file write) en fazla BİR kez yap: dosya zaten varsa asla yeniden yazma, Edit ile hedefli değişiklik yap. Başka rolün sahibi olduğu dosyayı yeniden yazma; gerekiyorsa küçük Edit'le düzelt. Dosya içeriğini yanıtında tekrarlama. Bittiğinde ne yaptığını en fazla 2-3 cümleyle özetle.`
    sess.send(sink, p, {
      onInit: (sessionId) => {
        rec.agentSessions[member.role] = sessionId
        writeRecall(this.roomId, this.mediaId, rec)   // aynı görev çökerse --resume edilebilsin
      },
    })
    const turn = await done
    addUsage(rec, turn.quota)
    rec.respawns = (rec.respawns || 0) + Math.max(0, sess.respawns - respawns0)
    // İsabet ölçümü: görevin gerçekten çağırdığı skill/MCP'ler (atananlarla karşılaştırılır).
    if (tRec && (turn.tools.skills.length || turn.tools.mcp.length)) {
      tRec.used = { skills: [...new Set([...(tRec.used?.skills || []), ...turn.tools.skills])], mcp: [...new Set([...(tRec.used?.mcp || []), ...turn.tools.mcp])] }
    }
    // Limit/API arızasında turu "başarılı" sayma: görev done işaretlenmez, loop
    // status=error ile durur, recall korunur → limit yenilenince devam edilir.
    if (turn.failure) throw new Error(`Worker turu başarısız (${member.role}): ${turn.failure}`)
    // Epoch kapanışı: görev bitti — süreç ve oturum geçmişi sonraki göreve taşınmaz.
    rec.agentTaskInProgress[member.role] = null
    rec.agentSessions[member.role] = null
    if (!warm) sessionPool.evict(key)
    return turn.summary
  }

  // Token freni: bekleyen görev veya yapılmamış review varken doğrulayıcı spawn etme —
  // bitmediğini zaten biliyoruz. Yalnız tüm işler + review bittikten sonra gerçek doğrula.
  async _verifyTurn(rec) {
    const pending = (rec.tasks || []).filter(t => t.status === 'pending')
    const reviewPending = !rec.reviewDone && !!readAgentProfile('code-reviewer', this.roomId)
    if (pending.length || reviewPending) {
      return { met: false, reason: pending.length ? `${pending.length} görev bekliyor` : 'inceleme bekleniyor', remaining: [], usage: null }
    }
    return super._verifyTurn(rec)
  }

  async _workTurn(rec) {
    const iterNo = rec.iteration + 1
    this._seedTasks(rec)

    // Bütçe frenleri (maxIterations'tan bağımsız sigortalar), BU BAŞLATMADAN beri:
    // 1) üretim (output) — en pahalı kalem;
    // 2) işlenen TOPLAM token — oturum penceresini tüketen asıl büyüklük (plan.md P2-A).
    const u = rec.usage || {}
    const processed = (u.input || 0) + (u.cacheWrite || 0) + (u.cacheRead || 0) + (u.output || 0)
    if (!this._budgetBase) this._budgetBase = { output: u.output || 0, processed }
    const outRun = (u.output || 0) - this._budgetBase.output
    const procRun = processed - this._budgetBase.processed
    // Opus/Fable ekip: tavanlar ölçeklenir (high efor + görsel inceleme döngüsü; VS Code'daki
    // tek Opus oturumu 106K çıktı / 9M işlenen tuttu). Kaçak koşu sigortası olarak kalırlar.
    const heavy = this.spec.manifest.team.some(m => isHeavyModel(m.model) || (m.tasks || []).some(t => isHeavyModel(t?.model)))
    const MA_MAX_OUTPUT_TOKENS = heavy ? MA_MAX_OUTPUT_TOKENS_HEAVY : MA_MAX_OUTPUT_TOKENS_BASE
    const MA_MAX_TOTAL_TOKENS = heavy ? MA_MAX_TOTAL_TOKENS_HEAVY : MA_MAX_TOTAL_TOKENS_BASE
    const again = 'Koşu durduruldu — recall korunuyor; Başlat yeni bir bütçe penceresiyle kaldığı yerden devam eder.'
    if (outRun >= MA_MAX_OUTPUT_TOKENS) {
      throw new Error(`Token bütçe freni: bu başlatmada üretim ${outRun.toLocaleString('tr')} token tavanı aştı (${MA_MAX_OUTPUT_TOKENS.toLocaleString('tr')}). ${again}`)
    }
    if (procRun >= MA_MAX_TOTAL_TOKENS) {
      throw new Error(`Token bütçe freni: bu başlatmada işlenen ${procRun.toLocaleString('tr')} token tavanı aştı (${MA_MAX_TOTAL_TOKENS.toLocaleString('tr')}; projenin toplamı ${processed.toLocaleString('tr')}). ${again}`)
    }

    // Tüm manifest görevleri bittiyse son adım: code-review turu (bir kez, hard-coded).
    // Direct fast-path'te review atlanır (plan.md P0-A: 1 iş turu + 1 verify yeter).
    const pending = rec.tasks.filter(t => t.status === 'pending')
    if (!pending.length && (this.spec.manifest.direct || roundSkipsReview(this.spec.manifest)) && !rec.reviewDone) rec.reviewDone = true
    if (!pending.length && !rec.reviewDone && readAgentProfile('code-reviewer', this.roomId)) {
      rec.reviewDone = true
      rec.activeRole = 'code-reviewer'
      writeRecall(this.roomId, this.mediaId, rec)
      this._emit({ type: 'ma_task', iteration: iterNo, role: 'code-reviewer', task: 'Projeyi hedefe göre gözden geçir, kritik hataları düzelt' })
      // Faz 2 İş 2.4: review rolü full-file Write alamaz — prompt zaten "Edit ile
      // hedefli düzelt" diyor; tool seviyesinde de kilitle (Write yok).
      // Bash (kullanıcı kararı 2026-11-29, yakan top koşusu): Bash'siz inceleyici build/test
      // çalıştıramıyor, düzeltmesini doğrulayamıyordu ("komut çalıştıramıyorum").
      const summary = await this._workerTurn(rec,
        { role: 'code-reviewer', agentProfile: 'code-reviewer', model: DEFAULT_AGENT_MODEL, tools: 'Read,Glob,Grep,Edit,Bash' },
        `Projeyi hedefe göre gözden geçir: "${this.spec.goal}". Bulduğun kritik hataları doğrudan ama Edit ile hedefli düzelt — dosyaları baştan yazma. Kritik olmayan iyileştirmeleri yalnız kısaca listele, uygulama.\nBash ile projenin kendi kontrol komutlarını çalıştırabilirsin (npm run build, npm test, varsa npm run smoke) — düzeltmeni bunlarla doğrula. Paket kurma (npm install) ve git komutu çalıştırma; sunucu başlattıysan PID ile kapat.${this._reviewDiff(rec)}`, iterNo, 'REVIEW')
      // İnceleyicinin düzeltmeleri trunk'ta commit'lensin (önceden commit'siz kalıyor,
      // orkestratör "git diff'i gözden geçir" diye ayrı bir kurtarma görevi açıyordu).
      if (this.git?.managed) { try { maGit.snapshot(this.dir, 'focus-room: inceleme düzeltmeleri') } catch {} }
      rec.review = (summary || '').slice(0, 1500)
      rec.activeRole = null
      this._emit({ type: 'ma_task_done', iteration: iterNo, role: 'code-reviewer', task: 'review', summary: (summary || '').slice(0, 300) })
      return `[code-reviewer] ${summary}`
    }

    // Paralel dalga: bağımlılıkları bitmiş, rolü ve dosyaları çakışmayan görevler
    // ayrı worktree'lerde aynı anda koşar. Tek görevlik dalga (veya yönetilen git
    // deposu yoksa) aşağıdaki eski sıralı yoldan, doğrudan proje klasöründe yürür.
    if (pending.length) {
      const wave = pickWave(rec.tasks, { maxParallel: MA_MAX_PARALLEL, parallelOk: !!this.git?.managed })
      if (this.git?.managed && (wave.length > 1 || wave[0]?.wt)) return this._runWave(rec, wave, iterNo)
    }

    // 1) Orkestratör sıradaki görevi seçer.
    this._emit({ type: 'ma_orchestrating', iteration: iterNo })
    const choice = await this._orchestrate(rec)
    if (!choice || this.aborted) return choice ? '' : 'Bekleyen görev kalmadı.'
    const member = this.spec.manifest.team.find(m => m.role === choice.nextRole)
    rec.activeRole = choice.nextRole
    rec.currentStep = `[${choice.nextRole}] ${choice.task}`.slice(0, 200)
    writeRecall(this.roomId, this.mediaId, rec)   // reconnect'te aktif rol görünsün
    this._emit({ type: 'ma_task', iteration: iterNo, role: choice.nextRole, task: choice.task, taskId: choice.taskId || null })

    // 2) Worker görevi yapar (taskId → stateless epoch'ta aynı-görev-resume anahtarı).
    const summary = await this._workerTurn(rec, member, choice.task, iterNo, choice.taskId || null)

    // 3) Görevi tamamlandı işaretle: önce kararlı ID, yoksa rolün ilk bekleyeni
    //    (kurtarma görevi ID'sizdir); hiçbiri yoksa ad-hoc kayıt (RC-<iter>).
    const hit = (choice.taskId ? rec.tasks.find(t => t.status === 'pending' && t.id === choice.taskId) : null)
      || rec.tasks.find(t => t.status === 'pending' && t.role === choice.nextRole)
    if (hit) { hit.status = 'done'; hit.iter = iterNo }
    else rec.tasks.push({ id: `RC-${iterNo}`, role: choice.nextRole, task: choice.task, status: 'done', iter: iterNo, adhoc: true })
    rec.activeRole = null
    this._emit({ type: 'ma_task_done', iteration: iterNo, role: choice.nextRole, task: choice.task, summary: (summary || '').slice(0, 300) })
    return `[${choice.nextRole}] ${choice.task} — ${summary}`
  }

  // Loop kalıcı bitince (met/maxed) rol oturumlarını kapat — havuzu meşgul etmesinler.
  // 'stopped'ta kapatılmaz: kullanıcı kısa sürede devam ettirebilir (idle timer zaten var).
  async start() {
    // Bütçe penceresi başlatma başına (kullanıcı kararı 2026-11-29): her Başlat yeni
    // pencere açar; recall'daki toplam kullanım raporda kalır. Önceden fren recall
    // TOPLAMINA bakıyordu → tavanı aşmış koşu yeniden başlatılınca anında aynı hatayla
    // duruyordu (çiçekçi koşusu: görev bitmiş, inceleme/doğrulama hiç yapılamıyordu).
    if (!this.running) this._budgetBase = null
    // Git izolasyonu: direct fast-path'te gerek yok (tek görev, review yok). Kurulamazsa
    // (git yok / kullanıcının kendi deposu) koşu eski sıralı davranışla sürer.
    // Değişiklik turu direct olsa da git'te izlenir (başlangıç/bitiş commit'i, review tabanı).
    if (!this.running && (!this.spec.manifest.direct || this.spec.manifest.round)) {
      this.git = maGit.ensureRepo(this.dir)
      if (!this.git.ok || !this.git.managed) {
        console.error(`[multiagent] git izolasyonu kapalı (${this.mediaId}): ${this.git.error || 'klasör kullanıcının git deposu'} — sıralı mod`)
      }
    }
    const wasRunning = this.running
    await super.start()
    const rec = readRecall(this.roomId, this.mediaId)
    if (rec && (rec.status === 'met' || rec.status === 'maxed')) {
      sessionPool.evictPrefix(`multiagent:${this.mediaId}:`)
    }
    if (!wasRunning && rec && this.onFinish) { try { this.onFinish(rec) } catch (e) { console.error('[multiagent] onFinish:', e.message) } }
  }

  // Havuz doluysa (POOL_BUSY) kısa aralıklarla bekle: paralel dalgada iki worker aynı
  // anda oturum açarken diğer tile'lar havuzu doldurmuş olabilir. ~5 dk sonra vazgeç.
  async _ensureSession(key, opts) {
    for (let i = 0; ; i++) {
      try { return sessionPool.ensure(key, opts) }
      catch (e) {
        if (e.code !== 'POOL_BUSY' || i >= 60 || this.aborted) throw e
        await new Promise(r => setTimeout(r, 5000))
      }
    }
  }

  // Review'a koşunun diff'i: reviewer tüm projeyi okumak yerine değişikliğe odaklanır.
  // Yönetilen depo yoksa veya taban kaydı yoksa (eski recall) boş — eski tam review.
  _reviewDiff(rec) {
    if (!this.git?.managed || !rec.baseCommit) return ''
    try {
      maGit.snapshot(this.dir, 'focus-room: review öncesi')
      const d = maGit.diffSince(this.dir, rec.baseCommit, MA_REVIEW_PATCH_BYTES)
      if (!d.stat) return ''
      let out = `\n\n## Bu koşuda değişenler (git diff ${rec.baseCommit.slice(0, 7)}..HEAD)\n${d.stat}\n`
      out += d.patch
        ? `\n\`\`\`diff\n${d.patch}\n\`\`\`\nİncelemeyi bu değişikliklere odakla; tüm projeyi baştan okuma — bir dosyayı yalnız diff yetmediğinde aç.`
        : `\nPatch büyük olduğu için verilmedi: yalnız yukarıdaki değişen dosyaları incele, tüm projeyi baştan okuma.`
      return out
    } catch (e) {
      console.error('[multiagent] review diff alınamadı:', e.message)
      return ''
    }
  }

  // Bir dalgayı koştur: her görev kendi worktree'sinde, merge'ler kilitle sırayla.
  // Bir görev hata verirse diğerlerinin bitmesi beklenir (yarım süreç bırakılmaz),
  // başarılılar birleştirilmiş olarak kalır, sonra hata fırlatılır (recall korunur).
  async _runWave(rec, wave, iterNo) {
    maGit.snapshot(this.dir, `focus-room: dalga ${iterNo} öncesi`)
    // package.json var ama kurulmamış (ör. sıralı bir tur yazıp kurmadı): worktree'ler
    // symlink'leyecek node_modules'ü önce trunk'ta kur.
    if (fs.existsSync(path.join(this.dir, 'package.json')) && !fs.existsSync(path.join(this.dir, 'node_modules'))) {
      await this._mergeLocked(() => this._installDeps(iterNo, 'dalga öncesi'))
    }
    rec.activeRoles = wave.map(t => t.role)
    rec.activeRole = wave[0].role
    rec.currentStep = wave.map(t => `[${t.role}] ${t.task}`).join(' ‖ ').slice(0, 200)
    writeRecall(this.roomId, this.mediaId, rec)
    const concurrent = wave.length > 1
    const results = await Promise.allSettled(wave.map(t => this._runTaskInWorktree(rec, t, iterNo, concurrent)))
    rec.activeRoles = []
    rec.activeRole = null
    writeRecall(this.roomId, this.mediaId, rec)
    const failed = results.find(r => r.status === 'rejected')
    if (failed) throw failed.reason
    return results.map(r => r.value).filter(Boolean).join('\n')
  }

  async _installDeps(iterNo, why) {
    this._emit({ type: 'ma_install', iteration: iterNo, reason: why })
    const r = await maGit.installDeps(this.dir)
    if (!r.ok) console.error(`[multiagent] npm install başarısız (${this.mediaId}, ${why}): ${r.error}`)
    else if (!r.skipped) maGit.snapshot(this.dir, `focus-room: bağımlılıklar kuruldu (${why})`)   // lockfile değiştiyse kayda geç
    this._emit({ type: 'ma_install_done', iteration: iterNo, ok: r.ok, error: r.ok ? null : r.error })
    return r
  }

  async _runTaskInWorktree(rec, t, iterNo, concurrent) {
    const member = this.spec.manifest.team.find(m => m.role === t.role)
    if (!member) throw new Error(`Manifest'te rol yok: ${t.role}`)
    const save = () => writeRecall(this.roomId, this.mediaId, rec)

    if (!t.wt || !fs.existsSync(t.wt.path)) {
      const w = maGit.addWorktree(this.dir, path.join(maWorktreeRoot(this.roomId), `${this.mediaId}-${t.id}`), `ma/${this.mediaId}/${t.id}`)
      t.wt = { ...(t.wt || {}), path: w.path, branch: w.branch, base: w.base }
      save()
    }

    // Önceki merge çakıştıysa: trunk'ı worktree'ye birleştir, çakışan dosyaları worker
    // çözsün (görevi baştan yapmaktan çok daha ucuz). Bu görev dalgada YALNIZ koşar.
    let conflictFiles = t.wt.resolving || []
    if (t.wt.conflict && !t.wt.resolving) {
      const m = maGit.mergeTrunkIntoWorktree(t.wt.path, this.git.trunk)
      conflictFiles = m.files
      if (!m.clean) { t.wt.resolving = m.files; save() }
    }

    this._emit({ type: 'ma_task', iteration: iterNo, role: t.role, task: t.task, taskId: t.id, parallel: concurrent, conflict: conflictFiles.length > 0 })
    let summary = ''
    if (!t.wt.conflict || conflictFiles.length) {
      const text = conflictFiles.length
        ? `Bu görevin (${t.id}: ${t.task}) değişiklikleri paralel çalışan başka bir görevin işiyle çakıştı. Şu dosyalarda git çakışma işaretleri (<<<<<<< ======= >>>>>>>) var: ${conflictFiles.join(', ')}. Her iki tarafın amacını koruyarak işaretleri çöz ve dosyaları çalışır bırak. Başka değişiklik yapma.`
        : t.task
      summary = await this._workerTurn(rec, member, text, iterNo, conflictFiles.length ? `${t.id}:merge` : t.id,
        { cwd: t.wt.path, owns: t.owns, inWorktree: true, tag: concurrent })
    }
    if (conflictFiles.length) {
      const left = maGit.leftoverMarkers(t.wt.path, conflictFiles)
      if (left.length) throw new Error(`Çakışma işaretleri çözülmedi (${t.id}): ${left.join(', ')} — worktree korunuyor: ${t.wt.path}`)
    }

    const r = await this._mergeLocked(async () => {
      maGit.commitAll(t.wt.path, `[${t.role}] ${t.id}: ${t.task}`.slice(0, 200))
      maGit.snapshot(this.dir, 'focus-room: dış değişiklikler (merge öncesi)')
      const m = maGit.mergeInto(this.dir, t.wt.branch, `focus-room: ${t.id} [${t.role}] birleştirildi`)
      // Bağımlılıkları worker değil sistem kurar (kilit içinde: sonraki worktree hazır node_modules görür).
      if (m.merged && maGit.needsInstall(m.changed)) await this._installDeps(iterNo, t.id)
      return m
    })

    // Dosya sahibi bir görev hiçbir değişiklik üretmediyse "done" sayma: bir kez daha dene,
    // ikinci kez de boşsa koşuyu durdur (recall korunur). Çiçek koşusu 2: VARLIK-02 boş bitti,
    // done işaretlendi, flowers.json hiç oluşmadı.
    if (r.merged && r.unchanged && !conflictFiles.length && (t.owns || []).length) {
      maGit.removeWorktree(this.dir, t.wt.path, t.wt.branch)
      delete t.wt
      t.emptyRuns = (t.emptyRuns || 0) + 1
      save()
      this._emit({ type: 'ma_task_empty', iteration: iterNo, role: t.role, taskId: t.id, attempt: t.emptyRuns })
      if (t.emptyRuns >= 2) throw new Error(`Görev iki kez değişiklik üretmeden bitti (${t.id}) — dosyaları: ${t.owns.join(', ')}. Görev metnini netleştirip yeniden başlat.`)
      return `[${t.role}] ${t.task} — değişiklik üretmeden bitti; görev bekleyene alındı, tekrar denenecek`
    }
    if (r.merged) {
      maGit.removeWorktree(this.dir, t.wt.path, t.wt.branch)
      delete t.wt
      t.status = 'done'
      t.iter = iterNo
      t.merge = r.unchanged ? 'unchanged' : 'merged'
      save()
      this._emit({ type: 'ma_task_done', iteration: iterNo, role: t.role, task: t.task, taskId: t.id, summary: (summary || '').slice(0, 300) })
      return `[${t.role}] ${t.task} — ${summary}`
    }
    if (r.conflict && !t.wt.conflict) {
      t.wt.conflict = true
      t.wt.conflictFiles = r.files
      t.conflicts = (t.conflicts || 0) + 1
      save()
      this._emit({ type: 'ma_task_conflict', iteration: iterNo, role: t.role, taskId: t.id, files: r.files })
      return `[${t.role}] ${t.task} — birleştirmede çakışma (${r.files.join(', ')}); sonraki turda çözülecek`
    }
    throw new Error(`Birleştirme başarısız (${t.id}): ${r.error || r.files.join(', ')} — worktree korunuyor: ${t.wt.path}`)
  }
}

// ── Planlayıcı → Üretici → Değerlendirici (kaynak notları: server/harness.js) ────────────────
// LoopRunner döngüsü aynen: iş turu = ÜRETİCİ (tek ajan, TEK SÜREKLİ oturum — turlar arasında
// kapatılmaz, geri bildirim aynı bağlama gelir), doğrulama turu = DEĞERLENDİRİCİ (her tur TEMİZ
// oturum; uygulamayı init.sh/statik sunucuyla açar, Playwright MCP ile kullanıcı gibi gezer,
// ölçütlere puan verir). Ölçütlerden biri eşik altındaysa tur başarısız → rapor üreticiye döner.
// Ekip planındaki görev/worktree/inceleme/token freni mekanizmaları burada YOK (kaynakta yok).
const HARNESS_GEN_BUDGET_USD = 60    // spawn başına kaçak koşu sigortası — bizim seçimimiz
const HARNESS_EVAL_BUDGET_USD = 15
class HarnessRunner extends LoopRunner {
  _sessionId() { return null }

  // Bitiş: tur kaydı (Agent Setups rounds.json → onFinish) ve oturumların kapatılması.
  async start() {
    const wasRunning = this.running
    await super.start()
    const rec = readRecall(this.roomId, this.mediaId)
    if (rec && (rec.status === 'met' || rec.status === 'maxed')) sessionPool.evictPrefix(`multiagent:${this.mediaId}:`)
    if (!wasRunning && rec && this.onFinish) { try { this.onFinish(rec) } catch (e) { console.error('[harness] onFinish:', e.message) } }
  }

  // Havuz doluysa (POOL_BUSY) bekle — MultiAgentRunner'daki ile aynı.
  async _ensureSession(key, opts) {
    for (let i = 0; ; i++) {
      try { return sessionPool.ensure(key, opts) }
      catch (e) {
        if (e.code !== 'POOL_BUSY' || i >= 60 || this.aborted) throw e
        await new Promise(r => setTimeout(r, 5000))
      }
    }
  }

  _writeSpecFiles() {
    const m = this.spec.manifest
    const w = (rel, text) => {
      const p = path.join(this.dir, rel)
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, text.endsWith('\n') ? text : `${text}\n`)
    }
    w(Harness.SPEC_FILE, `# Ürün tanımı\n\n${m.spec}`)
    w(Harness.CRITERIA_FILE, Harness.criteriaMarkdown(m.criteria))
  }

  _envTools() {
    const meta = RoomEnv.readMeta(this.dir) || {}
    return { skills: meta.skillDirs || [], mcp: meta.mcp || [], mcpHints: RoomEnv.MCP_HINTS }
  }

  async _runTurn(sess, prompt, onInit) {
    const { sink, done } = makeTurnSink(() => this.clientSink)
    sess.send(sink, prompt, onInit ? { onInit } : undefined)
    return done
  }

  async _workTurn(rec) {
    const m = this.spec.manifest
    const round = rec.iteration + 1
    rec.harness = rec.harness || { rounds: [] }
    rec.agentSessions = rec.agentSessions || {}
    // Bu turun üretimi bitti ama değerlendirme altyapı hatasıyla düştüyse (limit vb.) yeniden
    // başlatmada üretimi tekrarlama — doğrudan değerlendirmeye geç.
    const done = rec.harness.rounds[round - 1]
    if (done?.build && !done.eval) return `[${Harness.GENERATOR}] tur ${round}: ${done.build.summary}`
    if (round === 1) this._writeSpecFiles()
    if (!rec.baseCommit && maGit.ensureRepo(this.dir).managed) rec.baseCommit = maGit.snapshot(this.dir, 'focus-room: üretim başlangıcı')

    const G = Harness.GENERATOR
    const profile = readAgentProfile(G, this.roomId) || { body: Harness.GENERATOR_BODY, model: null, effort: null }
    const key = `multiagent:${this.mediaId}:${G}`
    const model = workerModel(profile.model || DEFAULT_AGENT_MODEL)
    const sys = sessionPool.get(key) ? undefined
      : `${profile.body}\n\nÇalışma klasörün: ${this.dir}. Tüm dosyaları bu klasörün içinde oluştur ve düzenle; dışına çıkma.`
    const sess = await this._ensureSession(key, {
      settings: { sessionId: rec.agentSessions[G] || null, model, effort: profile.effort || 'normal', permissionMode: 'bypassPermissions' },
      cwd: this.dir, sys, tools: MA_WORKER_TOOLS, maxBudgetUsd: HARNESS_GEN_BUDGET_USD,
      ttl: '1h',   // değerlendirme (~10 dk) sürerken önbellek düşmesin: sonraki tur aynı bağlamla sürer
    })
    const respawns0 = sess.respawns
    const prev = rec.harness.rounds[round - 2]?.eval || null
    const taskText = round === 1 ? 'Ürün tanımının tamamını uyguluyor' : `Tur ${round - 1} değerlendirmesindeki bulguları düzeltiyor`
    this._emit({ type: 'ma_task', iteration: round, role: G, task: taskText, taskId: `URETIM-${round}` })
    const turn = await this._runTurn(sess,
      Harness.generatorPrompt({ round, maxRounds: rec.maxIterations, idea: m.projectBrief || '', prevQa: prev, ...this._envTools(),
        machine: { ramGb: Math.round(os.totalmem() / 2 ** 30), cpus: os.cpus().length } }),
      (sid) => { rec.agentSessions[G] = sid; writeRecall(this.roomId, this.mediaId, rec) })
    addUsage(rec, turn.quota)
    rec.respawns = (rec.respawns || 0) + Math.max(0, sess.respawns - respawns0)
    if (turn.failure) throw new Error(`Üretici turu başarısız: ${turn.failure}`)
    if (maGit.ensureRepo(this.dir).managed) maGit.snapshot(this.dir, `focus-room: üretim turu ${round}`)
    rec.harness.rounds[round - 1] = { round, build: { summary: (turn.summary || '').slice(0, 800), at: new Date().toISOString() } }
    writeRecall(this.roomId, this.mediaId, rec)
    this._emit({ type: 'ma_task_done', iteration: round, role: G, task: taskText, taskId: `URETIM-${round}`, summary: (turn.summary || '').slice(0, 300) })
    return `[${G}] tur ${round}: ${turn.summary || ''}`
  }

  async _verifyTurn(rec) {
    const m = this.spec.manifest
    const round = rec.iteration + 1
    const E = Harness.EVALUATOR
    const qaRel = Harness.qaFile(round)
    const writeQa = (text) => {
      const p = path.join(this.dir, qaRel)
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, text)
    }
    const verdictOf = (ev) => ({
      met: ev.pass,
      reason: `Tur ${round}: ${ev.scoreLine}${ev.pass ? '' : ` — eşik altı: ${ev.failing.join(', ')}`}`,
      remaining: ev.findings.filter(f => f.severity !== 'kucuk').map(f => f.text).slice(0, 12),
      usage: null,
    })
    const record = (ev, extra = {}) => {
      rec.harness.rounds[round - 1] = { ...(rec.harness.rounds[round - 1] || { round }), eval: ev, qa: qaRel, ...extra }
      writeRecall(this.roomId, this.mediaId, rec)
    }

    this._emit({ type: 'ma_task', iteration: round, role: E, task: `Tur ${round}: uygulamayı açıyor`, taskId: `QA-${round}` })
    const app = await startApp(this.dir, { logFile: path.join(this.dir, '.focusroom', 'qa', `uygulama-tur-${round}.log`) })
    if (app.error) {
      // Uygulama açılmıyorsa tur başarısızdır — üretici bunu ilk iş olarak düzeltir.
      const ev = {
        scores: Object.fromEntries(m.criteria.map(c => [c.id, 1])), failing: m.criteria.map(c => c.id), pass: false,
        findings: [{ severity: 'kritik', criterion: '', text: `${app.error} Günlük: .focusroom/qa/uygulama-tur-${round}.log` }],
        summary: app.error, scoreLine: m.criteria.map(c => `${c.name} 1/${c.threshold}`).join(' · '),
      }
      writeQa(Harness.qaMarkdown({ round, ev, criteria: m.criteria, url: '-' }))
      record(ev, { app: 'yok' })
      this._emit({ type: 'ma_task_done', iteration: round, role: E, task: 'uygulama açılmadı', taskId: `QA-${round}` })
      return verdictOf(ev)
    }

    const key = `multiagent:${this.mediaId}:${E}`
    try {
      const profile = readAgentProfile(E, this.roomId) || { body: Harness.EVALUATOR_BODY, model: null, effort: null }
      sessionPool.evict(key)   // her tur temiz bağlam
      const outputDir = path.join(this.dir, '.focusroom', 'qa', `tur-${round}-ekran`)
      const sess = await this._ensureSession(key, {
        settings: { sessionId: null, model: workerModel(profile.model || DEFAULT_AGENT_MODEL), effort: profile.effort || 'normal', permissionMode: 'bypassPermissions' },
        cwd: this.dir,
        sys: `${profile.body}\n\nProje klasörü: ${this.dir}. Proje dosyalarını değiştirme.`,
        tools: 'Read,Glob,Grep,Bash', maxBudgetUsd: HARNESS_EVAL_BUDGET_USD,
        mcpExtra: { playwright: playwrightMcpServer({ pkg: Harness.PLAYWRIGHT_MCP, outputDir, key: `${this.mediaId}-${round}` }) },
      })
      this._emit({ type: 'ma_task', iteration: round, role: E, task: `Tur ${round}: çalışan uygulamayı tarayıcıda test ediyor (${app.how})`, taskId: `QA-${round}` })
      const prevQaPath = round > 1 ? Harness.qaFile(round - 1) : null
      let turn = await this._runTurn(sess, Harness.evaluatorPrompt({ round, maxRounds: rec.maxIterations, url: app.url, criteria: m.criteria, prevQaPath }))
      addUsage(rec, turn.quota)
      if (turn.failure) return { met: false, error: true, reason: `Değerlendirici turu başarısız: ${turn.failure}`, remaining: [] }
      const narrative = turn.summary || ''
      let ev = Harness.parseEvaluation(narrative, m.criteria)
      if (!ev) {
        // Biçim hatası: aynı bağlamda yalnız JSON'u yeniden iste (yeniden test ettirme).
        turn = await this._runTurn(sess, `Değerlendirmen istenen biçimde değil. Yeniden test etme; vardığın sonuçları yalnız şu biçimde tek bir JSON bloğu olarak yaz:\n\`\`\`json\n{"scores": {${m.criteria.map(c => `"${c.id}": <1-10>`).join(', ')}}, "findings": [{"severity": "kritik|onemli|kucuk", "criterion": "<ölçüt id>", "text": "..."}], "summary": "..."}\n\`\`\``)
        addUsage(rec, turn.quota)
        ev = turn.failure ? null : Harness.parseEvaluation(turn.summary, m.criteria)
      }
      if (!ev) return { met: false, error: true, reason: 'Değerlendirici geçerli puan üretmedi (ölçüt puanları eksik).', remaining: [] }
      writeQa(Harness.qaMarkdown({ round, ev, criteria: m.criteria, url: app.url, narrative: narrative.replace(/```(?:json)?[\s\S]*?```/g, '').trim() }))
      record(ev, { app: app.how })
      this._emit({ type: 'ma_task_done', iteration: round, role: E, task: ev.scoreLine, taskId: `QA-${round}` })
      return verdictOf(ev)
    } finally {
      sessionPool.evict(key)
      app.stop()
    }
  }
}

// MultiAgent tile oluştur — content: { model, effort, permissionMode, idea, status }
app.post('/api/multiagent', async (req, res) => {
  if (!requireRoomEnv(res, activeRoomId)) return   // proje ortamı kapısı (tam zorunlu)
  const { tileId, width, height, position, rotation, model, effort, permissionMode, idea } = req.body
  const id = BigInt(Date.now())
  try {
    const pos = JSON.parse(position)
    const rot = JSON.parse(rotation)
    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'multiagent',
        width: parseFloat(width) || 6,
        height: parseFloat(height) || 4,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: formatSessionContent({
          model: model || DEFAULT_MODEL, effort: effort || 'normal',
          permissionMode: permissionMode || 'bypassPermissions',
          idea: String(idea || ''), status: 'draft',
        }),
      },
    })
    try { fs.mkdirSync(roomProjectDir(activeRoomId), { recursive: true }) } catch {}
    res.json(serializeMedia(media))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── Proje Ortamı tile'ı (roomenv) ────────────────────────────────────────────
// Oda başına tek tile; ortamın kendisi diskte (room-projects/<oda>/, server/roomEnv.js).
// Tile silinse de ortam kalır — yeniden eklenen tile aynı ayarları gösterir.
const EDITOR_HIDDEN_DIRS = new Set(['.git', '.worktrees', 'node_modules', 'dist', 'build', '.next', 'coverage'])
const EDITOR_BINARY_EXTS = new Set(['.7z', '.avif', '.bmp', '.class', '.db', '.dll', '.dylib', '.exe', '.gif', '.gz', '.ico', '.jpeg', '.jpg', '.mp3', '.mp4', '.otf', '.pdf', '.png', '.sqlite', '.svgz', '.tar', '.ttf', '.wasm', '.webp', '.woff', '.woff2', '.zip'])
const EDITOR_MAX_FILE_BYTES = 2 * 1024 * 1024

async function findEditorMedia(mediaId) {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } })
    return media?.type === 'editor' ? media : null
  } catch { return null }
}

function editorRootFor(roomId) {
  const folder = roomProjectDir(roomId)
  fs.mkdirSync(folder, { recursive: true })
  return fs.realpathSync(folder)
}

function editorRelativePath(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) return null
  const slashPath = value.replace(/\\/g, '/')
  if (slashPath.startsWith('/') || /^[a-z]:\//i.test(slashPath)) return null
  const parts = slashPath.split('/').filter(Boolean)
  if (!parts.length || parts.some(part => part === '.' || part === '..')) return null
  return parts.join(path.sep)
}

function editorResolveFile(root, relative) {
  const safeRelative = editorRelativePath(relative)
  if (!safeRelative) return null
  const resolved = path.resolve(root, safeRelative)
  const rel = path.relative(root, resolved)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  try {
    const real = fs.realpathSync(resolved)
    if (real !== resolved || !real.startsWith(root + path.sep)) return null
    return real
  } catch { return null }
}

function editorFileEditable(filePath, size) {
  return size <= EDITOR_MAX_FILE_BYTES && !EDITOR_BINARY_EXTS.has(path.extname(filePath).toLowerCase())
}

app.get('/api/editor/:mediaId/files', async (req, res) => {
  const media = await findEditorMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: 'Editör tile bulunamadı' })
  try {
    const root = editorRootFor(media.roomId)
    const files = []
    const walk = (folder, relative = '') => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || (entry.isDirectory() && EDITOR_HIDDEN_DIRS.has(entry.name))) continue
        const fullPath = path.join(folder, entry.name)
        const relPath = relative ? `${relative}/${entry.name}` : entry.name
        const stat = fs.statSync(fullPath)
        if (stat.isDirectory()) {
          files.push({ path: relPath, name: entry.name, type: 'directory' })
          walk(fullPath, relPath)
        } else if (stat.isFile()) {
          files.push({ path: relPath, name: entry.name, type: 'file', size: stat.size, editable: editorFileEditable(entry.name, stat.size) })
        }
        if (files.length >= 4000) return
      }
    }
    walk(root)
    res.json({ roomId: String(media.roomId), root: `room-projects/${media.roomId}`, files })
  } catch (err) {
    res.status(500).json({ error: `Dosyalar okunamadı: ${err.message}` })
  }
})

app.get('/api/editor/:mediaId/file', async (req, res) => {
  const media = await findEditorMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: 'Editör tile bulunamadı' })
  try {
    const root = editorRootFor(media.roomId)
    const filePath = editorResolveFile(root, req.query.path)
    if (!filePath) return res.status(400).json({ error: 'Geçersiz dosya yolu' })
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return res.status(400).json({ error: 'Yalnızca dosyalar açılabilir' })
    if (!editorFileEditable(filePath, stat.size)) return res.status(415).json({ error: 'Dosya metin düzenleyicide açılmayacak kadar büyük veya ikili biçimde' })
    const buffer = fs.readFileSync(filePath)
    if (buffer.includes(0)) return res.status(415).json({ error: 'İkili dosyalar düzenlenemez' })
    res.json({ path: req.query.path, content: buffer.toString('utf8') })
  } catch (err) {
    res.status(500).json({ error: `Dosya açılamadı: ${err.message}` })
  }
})

app.put('/api/editor/:mediaId/file', express.text({ type: 'text/plain', limit: '2mb' }), async (req, res) => {
  const media = await findEditorMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: 'Editör tile bulunamadı' })
  if (typeof req.body !== 'string') return res.status(400).json({ error: 'Dosya içeriği metin olmalı' })
  if (Buffer.byteLength(req.body, 'utf8') > EDITOR_MAX_FILE_BYTES) return res.status(413).json({ error: 'Dosya 2 MB sınırını aşıyor' })
  try {
    const root = editorRootFor(media.roomId)
    const filePath = editorResolveFile(root, req.query.path)
    if (!filePath) return res.status(400).json({ error: 'Geçersiz dosya yolu' })
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return res.status(400).json({ error: 'Yalnızca dosyalar düzenlenebilir' })
    if (!editorFileEditable(filePath, stat.size)) return res.status(415).json({ error: 'Dosya düzenlenemiyor' })
    if (req.body.includes('\0')) return res.status(400).json({ error: 'İkili içerik kaydedilemez' })
    fs.writeFileSync(filePath, req.body, 'utf8')
    res.json({ saved: true, path: req.query.path, bytes: Buffer.byteLength(req.body, 'utf8') })
  } catch (err) {
    res.status(500).json({ error: `Dosya kaydedilemedi: ${err.message}` })
  }
})

app.post('/api/roomenv', async (req, res) => {
  const { tileId, width, height, position, rotation } = req.body
  try {
    const existing = await prisma.media.findFirst({ where: { roomId: activeRoomId, type: 'roomenv' } })
    if (existing) return res.status(409).json({ error: 'Bu odada zaten bir Agent Setups tile\'ı var — onu kullan.' })
    const pos = JSON.parse(position)
    const rot = JSON.parse(rotation)
    const media = await prisma.media.create({
      data: {
        id: BigInt(Date.now()),
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'roomenv',
        width: parseFloat(width) || 20,
        height: parseFloat(height) || 5,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: '{}',
      },
    })
    try { fs.mkdirSync(roomProjectDir(activeRoomId), { recursive: true }) } catch {}
    res.json(serializeMedia(media))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Aktif odanın (ya da ?roomId) ortam durumu — R modalı ve oda tile'ları için.
app.get('/api/roomenv-status', async (req, res) => {
  const roomId = String(req.query.roomId || activeRoomId)
  const st = RoomEnv.envStatus(roomProjectDir(roomId))
  let hasTile = false
  try { hasTile = !!(await prisma.media.findFirst({ where: { roomId, type: 'roomenv' } })) } catch {}
  res.json({ roomId, ...st, hasTile })
})

// Tile içeriği: { idea } taslağı (kaydedilen ortam diskte; bu yalnız yazılmakta olan fikir).
function roomEnvTileContent(media) {
  try { const o = JSON.parse(media.content || '{}'); return o && typeof o === 'object' ? o : {} } catch { return {} }
}

async function findRoomEnvMedia(mediaId) {
  try {
    const m = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } })
    return m && m.type === 'roomenv' ? m : null
  } catch { return null }
}

app.get('/api/roomenv/:mediaId', async (req, res) => {
  const media = await findRoomEnvMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: "Agent Setups tile'ı bulunamadı" })
  res.json(roomEnvProjectPayload(media.roomId))
})

app.get('/api/roomenv/:mediaId/companions', async (req, res) => {
  const media = await findRoomEnvMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: "Agent Setups tile'ı bulunamadı" })
  res.json({ companions: RoomEnv.readCompanions(roomProjectDir(media.roomId)) })
})

function roomEnvProjectPayload(roomId) {
  const dir = roomProjectDir(roomId)
  let packageJson = null, settings = {}
  try { packageJson = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch {}
  try { settings = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')) } catch {}
  const companions = RoomEnv.readCompanions(dir)
  const env = RoomEnv.readEnv(dir)
  return {
    roomId, hasPackageJson: !!packageJson,
    packageJson: packageJson ? {
      dependencies: packageJson.dependencies || {}, devDependencies: packageJson.devDependencies || {},
      optionalDependencies: packageJson.optionalDependencies || {}, peerDependencies: packageJson.peerDependencies || {},
    } : {},
    claudeMd: env.claudeMd, rules: env.rules, agents: env.agents, companions,
    hooksJson: JSON.stringify(settings?.hooks || {}, null, 2),
  }
}

app.put('/api/roomenv/:mediaId/companions', async (req, res) => {
  const media = await findRoomEnvMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: "Agent Setups tile'ı bulunamadı" })
  const companions = req.body?.companions
  if (!Array.isArray(companions) || companions.length > 40 || companions.some(agent => (
    !agent || typeof agent.profile !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(agent.profile)
      || !/^\d+$/.test(String(agent.roomEnvId)) || !/^\d+$/.test(String(agent.kodcuId))
      || (agent.side != null && (!Array.isArray(agent.side) || agent.side.length !== 2 || !agent.side.every(Number.isFinite)))
  ))) {
    return res.status(400).json({ error: 'Ajan listesi geçersiz' })
  }
  for (const roomEnvId of new Set(companions.map(agent => String(agent.roomEnvId)))) {
    const env = await prisma.media.findUnique({ where: { id: BigInt(roomEnvId) }, select: { type: true, roomId: true } })
    if (env?.type !== 'roomenv' || env.roomId !== media.roomId) {
      return res.status(400).json({ error: 'Agent Setups aynı odada bulunamadı' })
    }
  }
  for (const kodcuId of new Set(companions.map(agent => String(agent.kodcuId)))) {
    const kodcu = await prisma.media.findUnique({ where: { id: BigInt(kodcuId) }, select: { type: true, roomId: true } })
    if (kodcu?.type !== 'roomsession' || kodcu.roomId !== media.roomId) {
      return res.status(400).json({ error: 'Kodcu aynı odada bulunamadı' })
    }
  }
  const dir = roomProjectDir(media.roomId)
  try {
    const saved = [...new Map(companions.map(agent => [`${agent.roomEnvId}:${agent.profile}`, {
      profile: agent.profile, roomEnvId: String(agent.roomEnvId), kodcuId: String(agent.kodcuId),
      side: Array.isArray(agent.side) ? agent.side : null,
    }])).values()]
    res.json({ companions: RoomEnv.saveCompanions(dir, saved) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.put('/api/roomenv/:mediaId', async (req, res) => {
  const media = await findRoomEnvMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: "Agent Setups tile'ı bulunamadı" })
  const dir = roomProjectDir(media.roomId)
  const { section, value } = req.body || {}
  const groups = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
  const write = (filepath, content) => {
    fs.mkdirSync(path.dirname(filepath), { recursive: true })
    const temporary = `${filepath}.tmp-${process.pid}`
    fs.writeFileSync(temporary, content)
    fs.renameSync(temporary, filepath)
  }
  const syncMarkdown = (subdir, items, nameRe) => {
    if (!Array.isArray(items) || items.length > 40) throw new Error('Dosya listesi geçersiz')
    const names = new Set()
    for (const item of items) {
      if (!item || typeof item.name !== 'string' || !nameRe.test(item.name) || names.has(item.name)) throw new Error(`Geçersiz ya da yinelenen dosya adı: ${item?.name || ''}`)
      if (typeof item.content !== 'string' || Buffer.byteLength(item.content) > 200_000) throw new Error(`Dosya içeriği geçersiz: ${item.name}`)
      names.add(item.name)
    }
    const target = path.join(dir, '.claude', subdir)
    fs.mkdirSync(target, { recursive: true })
    for (const item of items) write(path.join(target, `${item.name}.md`), item.content.endsWith('\n') ? item.content : `${item.content}\n`)
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md') && !names.has(entry.name.slice(0, -3))) fs.rmSync(path.join(target, entry.name), { force: true })
    }
  }
  try {
    fs.mkdirSync(dir, { recursive: true })
    if (section === 'dependencies') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Bağımlılıklar geçersiz')
      for (const group of groups) {
        const items = value[group] ?? {}
        if (!items || typeof items !== 'object' || Array.isArray(items)) throw new Error(`${group} geçersiz`)
        for (const [name, version] of Object.entries(items)) {
          if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name) || typeof version !== 'string' || !version.trim() || version.length > 200 || /[\r\n\0]/.test(version)) throw new Error(`Geçersiz paket veya sürüm: ${name}`)
        }
      }
      const packagePath = path.join(dir, 'package.json')
      let packageJson = {}
      try {
        packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
        if (!packageJson || typeof packageJson !== 'object' || Array.isArray(packageJson)) throw new Error('package.json bir nesne olmalı')
      } catch (err) {
        if (fs.existsSync(packagePath)) throw new Error(`package.json okunamadı: ${err.message}`)
      }
      for (const group of groups) {
        if (Object.keys(value[group] || {}).length) packageJson[group] = value[group]
        else delete packageJson[group]
      }
      write(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`)
    } else if (section === 'claudeMd') {
      if (typeof value !== 'string' || Buffer.byteLength(value) > 200_000) throw new Error('CLAUDE.md içeriği geçersiz')
      write(path.join(dir, 'CLAUDE.md'), value.endsWith('\n') ? value : `${value}\n`)
    } else if (section === 'rules') syncMarkdown('rules', value, /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
    else if (section === 'agents') syncMarkdown('agents', value, /^[a-z0-9][a-z0-9_-]{0,47}$/)
    else if (section === 'hooks') {
      let hooks
      try { hooks = JSON.parse(value) } catch (err) { throw new Error(`Hooks JSON geçersiz: ${err.message}`) }
      if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) throw new Error('Hooks bir JSON nesnesi olmalı')
      const settingsPath = path.join(dir, '.claude', 'settings.json')
      let settings = {}
      try {
        settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('settings.json bir nesne olmalı')
      } catch (err) {
        if (fs.existsSync(settingsPath)) throw new Error(`settings.json okunamadı: ${err.message}`)
      }
      if (Object.keys(hooks).length) settings.hooks = hooks
      else delete settings.hooks
      write(settingsPath, `${JSON.stringify(settings, null, 2)}\n`)
    } else return res.status(400).json({ error: 'Bilinmeyen proje alanı' })

    const savedFile = section === 'dependencies' ? 'package.json' : section === 'claudeMd' ? 'CLAUDE.md' : section === 'rules' ? '.claude/rules/' : section === 'agents' ? '.claude/agents/' : '.claude/settings.json'
    res.json({ ...roomEnvProjectPayload(media.roomId), savedFile })
  } catch (err) {
    const badRequest = /geçersiz|yinelenen|okunamadı|nesne olmalı|dosya listesi/i.test(err.message)
    res.status(badRequest ? 400 : 500).json({ error: err.message })
  }
})

// MultiAgent durumu iki tile tipinde yaşar: eski bağımsız 'multiagent' tile'ı (içerik =
// ayarlar) ve Proje Ortamı tile'ının MultiAgent sütunu ('roomenv'; içerik { idea, ma } —
// idea ortam fikri taslağıdır, MultiAgent'ın kendi fikri/manifesti ma altında).
// Recall, loop havuzu ve worktree'ler zaten media id'sine bağlı; ikisi aynı yolu kullanır.
const MA_MEDIA_TYPES = new Set(['multiagent', 'roomenv'])
async function findMaMedia(mediaId) {
  try {
    const m = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } })
    return m && MA_MEDIA_TYPES.has(m.type) ? m : null
  } catch { return null }
}
function maSettings(media) {
  if (media.type !== 'roomenv') return parseSessionContent(media.content)
  const ma = roomEnvTileContent(media).ma
  return { ...parseSessionContent(''), ...(ma && typeof ma === 'object' ? ma : {}) }
}
// Yazmadan önce içeriği tazeden okur: roomenv'de fikir taslağı (propose) ile MultiAgent
// durumu aynı satırı paylaşır, eski okumanın üstüne yazmak diğerini silerdi.
async function saveMaSettings(mediaId, settings) {
  const id = BigInt(mediaId)
  const cur = await prisma.media.findUnique({ where: { id } })
  if (!cur) return
  const content = cur.type === 'roomenv'
    ? JSON.stringify({ ...roomEnvTileContent(cur), ma: JSON.parse(formatSessionContent(settings)) })
    : formatSessionContent(settings)
  await prisma.media.update({ where: { id }, data: { content } })
}
const MA_NOT_FOUND = { error: 'MultiAgent tile bulunamadı' }

// Agent Setups (roomenv) MultiAgent sütunu: manifest, kaydedilmiş ortam planından kurulur
// (Ajanlar sütunundaki roller + önericinin görevleri) — ayrı mimar çağrısı yok.
// key: plan değişince eski koşunun (recall/worktree) sıfırlanması için.
// Oda ajan dosyasının frontmatter modeli: agentModelOf (src/utils/roomEnv.js, yoksa opus).

function envManifest(roomId) {
  const env = RoomEnv.readEnv(roomProjectDir(roomId))
  const plan = env.plan
  if (Harness.isHarnessPlan(plan)) return harnessManifest(env)
  if (!plan?.tasks?.length || !plan.goal) return null
  // Görev skill'leri id olarak kayıtlı (builtin:…, plugin:…:…); worker Skill aracına odadaki
  // klasör adıyla (.claude/skills/<dir>) seslenir.
  const dirOf = new Map(roomSkillCatalog().map(s => [s.id, s.dir]))
  const team = env.agents
    .map(a => ({
      role: a.name, agentProfile: a.name, model: agentModelOf(a.content),
      tasks: plan.tasks.filter(t => t.agent === a.name).map(t => ({
        id: t.id, text: t.text, dependsOn: t.dependsOn, owns: t.owns,
        skills: (t.skills || []).map(x => dirOf.get(x)).filter(Boolean), mcp: t.mcp || [],
        ...(t.model && t.model !== agentModelOf(a.content) ? { model: t.model } : {}),   // önericinin görev bazlı modeli (rolden farklıysa)
      })),
    }))
    .filter(t => t.tasks.length)
  const manifest = parseManifest(JSON.stringify({ stack: plan.stack || [], goal: plan.goal, team, projectBrief: env.idea || '' }))
  if (!manifest) return null
  const key = createHash('sha1').update(JSON.stringify({ g: plan.goal, t: plan.tasks, a: team.map(t => [t.role, t.model, agentEffortOf(env.agents.find(a => a.name === t.role)?.content)]) })).digest('hex').slice(0, 16)
  return { manifest, key, idea: env.idea || '' }
}

// Planlayıcı-üretici-değerlendirici planı → manifest. team yalnız üreticiyi taşır (eksik profil
// kontrolü, değişiklik turları ve arayüz ekip biçimini bekler); değerlendirici ekip üyesi değildir.
function harnessManifest(env) {
  const plan = env.plan
  const prof = (n) => env.agents.find(a => a.name === n)?.content || ''
  const G = Harness.GENERATOR, E = Harness.EVALUATOR
  const criteria = Harness.normalizeCriteria(plan.criteria)
  const modelOf = (n) => prof(n) ? agentModelOf(prof(n)) : DEFAULT_AGENT_MODEL
  const manifest = {
    harness: true, goal: Harness.harnessGoal(criteria), stack: plan.stack || [], spec: plan.spec, criteria,
    projectBrief: env.idea || '', maxIterations: Harness.HARNESS_ROUNDS,
    team: [{ role: G, agentProfile: G, model: modelOf(G), tasks: [{ id: 'URETIM', text: 'Ürün tanımının tamamını uygula', owns: [] }] }],
    evaluator: { agentProfile: E, model: modelOf(E), effort: prof(E) ? agentEffortOf(prof(E)) : 'high' },
  }
  const key = createHash('sha1').update(JSON.stringify({ h: 1, s: plan.spec, c: criteria, g: [modelOf(G), agentEffortOf(prof(G))], e: manifest.evaluator })).digest('hex').slice(0, 16)
  return { manifest, key, idea: env.idea || '' }
}

// Plan değişti → önceki koşunun izleri (recall, worktree'ler, worker oturumları) silinir;
// yeni plan sıfırdan başlar.
function resetMaRun(media, { keepWarm = false } = {}) {
  const key = String(media.id)
  try { fs.rmSync(recallPath(media.roomId, key), { force: true }) } catch {}
  sessionPool.evictPrefix(`multiagent:${key}:`)
  if (!keepWarm) sessionPool.evictPrefix(`multiagent:${key}~warm:`)   // değişiklik turu sıcak oturumları (Başla'da korunur)
  try { maGit.dropMediaWorktrees(roomProjectDir(media.roomId), maWorktreeRoot(media.roomId), key) } catch {}
}

// ── Değişiklik turu (DEGISIKLIK-TURU-PLAN.md Aşama 1) ─────────────────────────
// Koşu bittikten sonra aynı ekibe "şunu değiştir" isteği. Tur planı tile'a
// (settings.round) yazılır; Başla (loop/start) onu çalıştırır. Önceki koşunun
// recall'u tur kaydına (rounds.json) özetlenip sıfırlanır — tarih kaybolmaz.
// Küçük istek direct (tek ajan, tek görev, planlayıcı yok); kapı "team" derse artımlı
// planlayıcı (Aşama 2) mevcut ekibe en fazla 4 görev dağıtır — tek görev çıkarsa yine direct.
const roundPlanning = new Set()   // tur planlayıcısı çalışan tile'lar (çift tık koruması)
app.post('/api/roomenv/:mediaId/change', async (req, res) => {
  const media = await findRoomEnvMedia(req.params.mediaId)
  if (!media) return res.status(404).json({ error: 'Agent Setups tile\'ı bulunamadı' })
  if (!requireRoomEnv(res, media.roomId)) return
  const key = String(media.id)
  if (loopPool.get(key)?.running) return res.status(409).json({ error: 'Ekip çalışıyor — bitmesini bekle ya da durdur.' })
  const v = Rounds.validateRequest(req.body?.request)
  if (!v.ok) return res.status(400).json({ error: v.error })
  const em = envManifest(media.roomId)
  if (!em) return res.status(400).json({ error: 'Kayıtlı plan yok — önce ortamı öner ve onayla.' })

  const dir = roomProjectDir(media.roomId)
  const settings = maSettings(media)
  const rec = readRecall(media.roomId, key)
  let { store } = Rounds.ensureBase(Rounds.readRounds(dir), em.key)
  const current = settings.planKey === em.key ? (settings.round?.n ?? 0) : null
  const curEntry = current != null ? store.rounds.find(r => r.n === current) : null
  if (curEntry?.status === 'planned') return res.status(400).json({ error: `Tur ${current} henüz koşmadı — Başla ile çalıştır ya da Vazgeç.` })
  const currentRan = current != null && (!!(curEntry?.status) || (rec && rec.iteration > 0))
  if (!currentRan) return res.status(400).json({ error: 'Önce mevcut planı Başla ile çalıştır; değişiklik koşu bittikten sonra istenir.' })

  const env = RoomEnv.readEnv(dir)
  const agents = env.agents.map(a => ({ name: a.name, model: agentModelOf(a.content) })).filter(a => readAgentProfile(a.name, media.roomId))
  if (!agents.length) return res.status(400).json({ error: 'Odada çalıştırılabilir ajan profili yok (Ajanlar sütunu).' })

  // Biten koşuyu tur kaydına geçir (bu özellikten önce koşmuş tur 0 dahil) — yalnız bellekte;
  // diske tur planı başarıyla kurulunca yazılır.
  if (rec && !store.rounds.some(r => r.n === current && r.finishedAt)) {
    store = Rounds.upsertRound(store, current, { ...(current === 0 ? { request: null, scale: 'plan' } : {}), ...Rounds.summarizeRecall(rec), finishedAt: rec.updatedAt || new Date().toISOString() })
  }
  const n = Rounds.nextRoundNo(store)
  const checks = Rounds.projectChecks(dir)
  const brief = env.idea || em.manifest.projectBrief
  const gate = Rounds.classifyChangeScale(v.request)
  let spec, scale = gate.scale, owner = null, planInfo = null
  if (gate.scale === 'direct') {
    owner = Rounds.pickOwner({ request: v.request, plan: env.plan, agents })
    spec = Rounds.directRoundSpec({ n, request: v.request, owner, checks, brief, stack: em.manifest.stack })
  } else {
    // Artımlı planlayıcı (Aşama 2): tek atış, araçsız; nötr cwd (oda CLAUDE.md'si prompt'ta).
    if (roundPlanning.has(key)) return res.status(409).json({ error: 'Tur planı zaten hazırlanıyor.' })
    roundPlanning.add(key)
    try {
      const last = Rounds.lastRound(store)
      let lastDiffStat = ''
      if (last?.startCommit) { try { lastDiffStat = maGit.diffSince(dir, last.startCommit, 1).stat } catch {} }
      const prompt = Rounds.buildChangePlanPrompt({
        n, request: v.request, plan: env.plan, agents: env.agents.filter(a => agents.some(x => x.name === a.name)),
        claudeMd: env.claudeMd, snapshot: RoomEnv.projectSnapshot(dir), lastDiffStat, history: Rounds.roundContext(store, 5), checks,
      })
      const sp = Spawn.oneShot('round-plan', { model: 'sonnet', systemPrompt: Rounds.CHANGE_PLAN_SYSTEM, prompt }, SPAWN_CTX)
      const { text, failed, quota } = await runClaudeCapture(sp.args, { cwd: os.tmpdir(), usageType: sp.usageType, envOverrides: sp.env })
      if (failed && !text) return res.status(502).json({ error: `Tur planı alınamadı: ${failed}` })
      const pr = Rounds.parseChangePlan(text, { n, agentNames: agents.map(a => a.name), normalizePlan: RoomEnv.normalizePlan })
      if (!pr) return res.status(502).json({ error: 'Planlayıcı geçerli bir plan üretemedi — isteği biraz netleştirip tekrar dene.' })
      if (pr.needsReassess) return res.status(422).json({ needsReassess: true, error: `Bu istek mevcut ekibin dışında: ${pr.reason} "Yeniden değerlendir" ile ekibi güncelle.` })
      if (!pr.plan) return res.status(502).json({ error: `Planlayıcının görevleri geçersizdi (${pr.dropped.join('; ') || 'görev yok'}).` })
      scale = pr.scale
      planInfo = { why: pr.why, dropped: pr.dropped, quotaPoints: quota?.points ?? null, gate: gate.reason, raw: String(text || '').slice(0, 6000) }
      spec = Rounds.teamRoundSpec({ n, plan: pr.plan, models: Object.fromEntries(agents.map(a => [a.name, a.model])), brief, stack: em.manifest.stack })
      if (scale === 'direct') owner = agents.find(a => a.name === pr.plan.tasks[0].agent)
    } finally {
      roundPlanning.delete(key)
    }
    if (loopPool.get(key)?.running) return res.status(409).json({ error: 'Planlama sürerken ekip başlatıldı — tur kaydedilmedi.' })
  }
  const manifest = parseManifest(JSON.stringify(spec))
  if (!manifest) return res.status(500).json({ error: 'Tur planı kurulamadı.' })
  manifest.round = n
  manifest.roundContext = Rounds.roundContext(store)
  // parseManifest görevsiz üyeleri atar; kurtarma için oda ajanlarını sonradan ekle.
  manifest.team = Rounds.withIdleMembers(manifest.team, agents)
  if (scale === 'direct') {
    manifest.direct = true      // inceleme yok, tek görev
    manifest.maxIterations = 3  // 1 görev + kurtarma payı
  }
  const ownerName = owner?.name || null

  store = Rounds.upsertRound(store, n, {
    request: v.request, scale, owner: ownerName, status: 'planned', createdAt: new Date().toISOString(),
    ...(planInfo ? { plan: { why: planInfo.why, dropped: planInfo.dropped, quotaPoints: planInfo.quotaPoints, raw: planInfo.raw } } : {}),
  })
  try {
    Rounds.writeRounds(dir, store)
    // Önceki koşunun recall'u Başla'ya kadar korunur (Vazgeç onu geri getirir); sıfırlama
    // turun ilk loop/start'ında. prevRound: Vazgeç'te dönülecek tur.
    await saveMaSettings(key, { ...settings, round: { n, request: v.request, scale, manifest }, prevRound: settings.round || null, status: 'planned' })
  } catch (err) {
    console.error('[rounds] tur kaydedilemedi:', err)
    return res.status(500).json({ error: err.message })
  }
  console.error(`[rounds] oda=${media.roomId} tur=${n} kapı=${gate.scale} scale=${scale} görev=${manifest.team.reduce((k, t) => k + t.tasks.length, 0)} roller=[${manifest.team.filter(t => t.tasks.length).map(t => `${t.role}/${t.model}`)}]${planInfo ? ` plan-q=${planInfo.quotaPoints} düşen=${planInfo.dropped.length}` : ''}`)
  res.json({ round: { n, request: v.request, scale, owner: ownerName, manifest, plan: planInfo && { ...planInfo, raw: undefined } }, rounds: store.rounds })
})

// Tur uçları için ortak ön kontrol: tile + ortam planı + tur kaydı + çalışmıyor.
async function roundTarget(req, res) {
  const media = await findRoomEnvMedia(req.params.mediaId)
  if (!media) { res.status(404).json({ error: 'Agent Setups tile\'ı bulunamadı' }); return null }
  const key = String(media.id)
  if (loopPool.get(key)?.running) { res.status(409).json({ error: 'Ekip çalışıyor — bitmesini bekle ya da durdur.' }); return null }
  const em = envManifest(media.roomId)
  const dir = roomProjectDir(media.roomId)
  const store = Rounds.readRounds(dir)
  if (!em || store.baseKey !== em.key) { res.status(400).json({ error: 'Bu plan için tur kaydı yok.' }); return null }
  const n = parseInt(req.params.n, 10)
  const last = Rounds.lastRound(store)
  if (!last || last.n !== n || n < 1) { res.status(400).json({ error: 'Yalnız son değişiklik turu için yapılabilir.' }); return null }
  return { media, key, dir, store, entry: last, n, settings: maSettings(media) }
}

// Vazgeç: henüz koşmamış (planned) son turu sil, önceki tura dön. Recall'a dokunulmaz
// (tur açılırken sıfırlanmadı) → arayüz önceki koşunun sonucuna döner.
app.post('/api/roomenv/:mediaId/rounds/:n/cancel', async (req, res) => {
  const t = await roundTarget(req, res)
  if (!t) return
  if (t.entry.status !== 'planned') return res.status(400).json({ error: `Tur ${t.n} başladı — vazgeçilemez (Geri al'ı kullan).` })
  try {
    Rounds.writeRounds(t.dir, { ...t.store, rounds: t.store.rounds.filter(r => r.n !== t.n) })
    const { prevRound = null, ...rest } = t.settings
    await saveMaSettings(t.key, { ...rest, round: prevRound })
  } catch (err) { return res.status(500).json({ error: err.message }) }
  console.error(`[rounds] oda=${t.media.roomId} tur=${t.n} vazgeçildi`)
  res.json({ ok: true })
})

// Geri al: biten son turun dosya değişikliklerini geri getir (yeni commit; geçmiş kalır).
// Önkoşul: çalışma ağacı temiz ve HEAD turun bitiş commit'i — arada elle ya da başka
// tile'la yapılmış değişiklik varsa ezilmesin diye reddedilir.
app.post('/api/roomenv/:mediaId/rounds/:n/undo', async (req, res) => {
  const t = await roundTarget(req, res)
  if (!t) return
  const e = t.entry
  if (!['met', 'maxed', 'stopped', 'error'].includes(e.status)) return res.status(400).json({ error: e.status === 'undone' ? `Tur ${t.n} zaten geri alındı.` : `Tur ${t.n} bitmedi.` })
  if (!e.startCommit || !e.endCommit) return res.status(400).json({ error: 'Turun commit kaydı yok (git izlenmiyor) — geri alınamaz.' })
  if (!maGit.ensureRepo(t.dir).managed) return res.status(400).json({ error: 'Proje klasörü Focus Room\'un yönettiği bir git deposu değil.' })
  if (!maGit.isClean(t.dir)) return res.status(409).json({ error: 'Turdan sonra kaydedilmemiş değişiklik var — geri alma onları ezerdi.' })
  if (maGit.head(t.dir) !== e.endCommit) return res.status(409).json({ error: 'Turdan sonra yeni commit var (elle ya da başka bir işle) — geri alma onları ezerdi.' })
  const r = maGit.restoreTree(t.dir, e.startCommit, `focus-room: tur ${t.n} geri alındı`)
  if (!r.ok) return res.status(500).json({ error: `Geri alınamadı: ${r.error}` })
  try {
    Rounds.writeRounds(t.dir, Rounds.upsertRound(t.store, t.n, { status: 'undone', undoneFrom: e.status, undoneAt: new Date().toISOString(), undoCommit: r.commit }))
  } catch (err) { return res.status(500).json({ error: err.message }) }
  evictRoomSessions(t.media.roomId)   // dosyalar değişti: boştaki oda oturumları eski hâli hatırlamasın
  console.error(`[rounds] oda=${t.media.roomId} tur=${t.n} geri alındı → ${r.commit?.slice(0, 8)}`)
  res.json({ ok: true, commit: r.commit })
})

// Architect fazı (SSE, tek atış): fikri analiz eder, manifest üretir, tile'a kaydeder.
// Akışta assistant olayları (mimarın düşünüşü) + sonda architect_done { manifest }.
app.post('/api/multiagent/:mediaId/architect', async (req, res) => {
  const media = await findMaMedia(req.params.mediaId)
  if (!media) return res.status(404).json(MA_NOT_FOUND)
  if (media.type === 'roomenv') return res.status(400).json({ error: 'Agent Setups\'ta plan önericiden gelir: Fikir sütununda "Ortamı öner", sonra "Kaydet ve onayla".' })
  if (!requireRoomEnv(res, media.roomId)) return   // proje ortamı kapısı

  const settings = maSettings(media)
  const idea = String(req.body?.idea || settings.idea || '').trim()
  if (!idea) return res.status(400).json({ error: 'Proje fikri gerekli' })

  // P0-A: basit iş kapısı — Opus mimar spawn'ı ve çok-rol manifesti atlanır.
  if (classifyIdeaScale(idea) === 'direct') {
    const manifest = directManifest(idea)
    if (manifest) {
      try {
        await saveMaSettings(req.params.mediaId, { ...settings, idea, status: 'planned', manifest })
      } catch (err) { return res.status(500).json({ error: err.message }) }
      setSSEHeaders(res)
      res.write(sseLine({ type: 'assistant', message: { content: [{ type: 'text', text: 'Basit iş tespit edildi — mimar atlandı: tek rol, tek görevlik hızlı plan kuruldu (token tasarrufu).' }] } }))
      res.write(sseLine({ type: 'architect_done', manifest, missingProfiles: missingAgentProfiles(manifest, media.roomId), direct: true }))
      res.write('data: {"type":"done"}\n\n')
      return res.end()
    }
  }

  const profile = readAgentProfile('project-architect')
  if (!profile) return res.status(400).json({ error: 'project-architect profili eksik (.claude/agents/project-architect.md)' })

  const dir = roomProjectDir(media.roomId)
  try { fs.mkdirSync(dir, { recursive: true }) } catch {}

  // Fikri hemen kalıcılaştır — SSE kopsa da draft korunur.
  try { await saveMaSettings(req.params.mediaId, { ...settings, idea, status: 'draft' }) } catch {}

  const workers = listAgentProfiles(media.roomId).filter(n => n !== 'project-architect')
  // Paralel format eki (profil dosyası .claude/ altında gitignore'da — format sözleşmesi
  // burada, kodla birlikte versiyonlanır). Eski string görev formatı da kabul edilir.
  const parallelSpec = `PARALEL FORMAT EKİ — "tasks" elemanlarını string yerine nesne olarak yaz:\n{"id": "FE-01", "text": "somut görev", "dependsOn": ["BE-01"], "owns": ["public/index.html"]}\n- id: kısa, benzersiz kod (ROL-NN).\n- dependsOn: bu görev başlamadan BİTMİŞ olması gereken görev id'leri. Gerçek bağımlılık yoksa [] yaz — bağımsız görevler ayrı git worktree'lerinde AYNI ANDA koşar.\n- owns: görevin oluşturacağı/değiştireceği dosyalar. Aynı anda koşabilecek iki görev ortak dosya paylaşmasın.\n- Proje iskeleti, package.json, paket kurulumu ve ortak yapılandırma TEK bir ilk görevde olsun; onlara ihtiyaç duyan her görev bu göreve dependsOn versin (paralel görevler paket kuramaz).`
  // Doğrulanabilir hedef (2026-11-29, yakan top koşusu): mimar "sayfada oyuncu zıplıyor"
  // gibi tarayıcı gerektiren kriter yazınca doğrulayıcı (dosya + kısa Bash, tarayıcısız)
  // hiç "met" diyemiyor, döngü kurtarma görevleriyle maxIterations'a kadar dönüyordu.
  const verifySpec = `DOĞRULANABİLİR HEDEF KURALI — "goal"u bağımsız bir doğrulayıcı denetler: dosyaları okuyabilir ve kısa kabuk komutları çalıştırabilir (npm run build, npm test, npm run smoke…), ama tarayıcı AÇAMAZ, ekran göremez, oyun oynayamaz.\n- Her kriter bir dosyanın varlığı/içeriği ya da bir komutun çıkış koduyla kanıtlanabilsin.\n- Çalışma-zamanı davranışı (sayfa açılıyor, oyuncu zıplıyor, kazandın ekranı çıkıyor) önemliyse: bunu otomatik sınayan bir komutu projeye ekleyen görev yaz (ör. package.json'da "smoke" script'i — sunucuyu başlatır, headless tarayıcı ya da node ile davranışı kontrol eder, başarıda 0, hatada sıfırdan farklı kodla çıkar, kendi başlattığı süreçleri kapatır) ve kriteri "npm run smoke 0 ile çıkıyor" biçiminde yaz.\n- "Görünüyor", "akıcı", "güzel" gibi göz isteyen ifadeleri kriter yapma.`
  const prompt = `Proje fikri:\n${idea}\n\nKurulu agent profilleri (agentProfile alanında SADECE bunları kullan):\n${workers.map(w => `- ${w}`).join('\n')}\n\n${parallelSpec}\n\n${verifySpec}\n\nSistem yönergendeki formatta (yukarıdaki görev nesnesi ekiyle) SADECE JSON manifest üret. Bana soru sorma, onay bekleme.`

  // Mimar yalnız okur + JSON üretir; argv: spawnProfiles 'architect'.
  const sp = Spawn.oneShot('architect', { model: profile.model, systemPrompt: profile.body, prompt }, SPAWN_CTX)
  streamClaudeToSSE(res, sp.args, {
    cwd: dir,
    usageType: sp.usageType,
    envOverrides: sp.env,
    onEvent: (ev) => {
      if (ev.type !== 'result' || typeof ev.result !== 'string') return
      const manifest = parseManifest(ev.result)
      if (!manifest) {
        try { res.write(sseLine({ type: 'architect_error', message: 'Mimar geçerli bir manifest üretemedi. Fikri netleştirip tekrar dene.' })) } catch {}
        return
      }
      // onEvent, forward+kapanıştan ÖNCE çağrılır → architect_done "done" sentinel'inden önce yazılır.
      try { res.write(sseLine({ type: 'architect_done', manifest, missingProfiles: missingAgentProfiles(manifest, media.roomId) })) } catch {}
      saveMaSettings(req.params.mediaId, { ...settings, idea, status: 'planned', manifest })
        .catch(err => console.error('[multiagent] manifest kayıt hatası:', err.message))
    },
  })
})

// MultiAgent loop başlat (SSE) — Recall varsa kaldığı yerden devam eder.
app.post('/api/multiagent/:mediaId/loop/start', async (req, res) => {
  const media = await findMaMedia(req.params.mediaId)
  if (!media) return res.status(404).json(MA_NOT_FOUND)
  // Proje ortamı kapısı (çalışan döngüye yeniden bağlanma serbest).
  if (!loopPool.get(String(req.params.mediaId))?.running && !requireRoomEnv(res, media.roomId)) return

  let settings = maSettings(media)
  if (media.type === 'roomenv' && !loopPool.get(String(req.params.mediaId))?.running) {
    const em = envManifest(media.roomId)
    if (!em) return res.status(400).json({ error: 'Kayıtlı plan yok — Fikir sütununda "Ortamı öner" de, ajanları ve planı inceleyip "Kaydet ve onayla".' })
    if (settings.planKey !== em.key) {
      resetMaRun(media)
      loopPool.delete(String(req.params.mediaId))
      settings = { ...settings, idea: em.idea, status: 'planned', manifest: em.manifest, planKey: em.key, round: null }
      await saveMaSettings(req.params.mediaId, settings)
    }
  }
  // Değişiklik turu varsa onun planı koşar (temel plan settings.manifest'te kalır).
  const roundNo = media.type === 'roomenv' ? (settings.round?.n ?? 0) : null
  const manifest = settings.round?.manifest || settings.manifest
  if (!manifest || !manifest.goal || !Array.isArray(manifest.team) || !manifest.team.length) {
    return res.status(400).json({ error: 'Önce mimar ile ekip kur (manifest yok).' })
  }
  // Runtime'da profil kurulumu YOK — eksikse temiz hata (Claude spawn edilmeden).
  const missing = missingAgentProfiles(manifest, media.roomId)
  if (missing.length) {
    return res.status(400).json({ error: `Eksik agent profilleri: ${missing.join(', ')} — .claude/agents/ altına ekle.` })
  }
  assignTaskIds(manifest.team)   // eski tile'larda kayıtlı string[] görevleri {id, text}'e normalize et

  let runner = loopPool.get(String(req.params.mediaId))
  if ((!runner || !runner.running) && activeLoopCount() >= MAX_ACTIVE_LOOPS) {
    return res.status(429).json({ error: `Aynı anda en fazla ${MAX_ACTIVE_LOOPS} loop çalışabilir. Önce çalışan bir loop'u durdur.` })
  }

  const dir = roomProjectDir(media.roomId)
  try { fs.mkdirSync(dir, { recursive: true }) } catch {}
  // Değişiklik turunun İLK başlatılışı: önceki koşunun recall/oturum/worktree'leri temizlenir
  // (özeti tur kaydında). Durdurulup devam ettirilen turda (status ≠ planned) dokunulmaz.
  if (roundNo > 0 && !runner?.running && Rounds.readRounds(dir).rounds.find(r => r.n === roundNo)?.status === 'planned') {
    resetMaRun(media, { keepWarm: true })
    if (runner) runner.onFinish = null
  }

  // İş 2 tabanı kayıtlı eski manifest'lere de uygulansın: görev + review + kurtarma payı
  // yoksa koşu bitiremeden 'maxed' olur (parseManifest yalnız yeni manifest'leri düzeltir).
  // Varsayılan sabit 8 değil taskCount+3 — küçük manifestin tavanını şişirme (plan.md P0-B).
  const taskCount = manifest.team.reduce((n, t) => n + t.tasks.length, 0)
  const spec = manifest.harness
    ? { goal: manifest.goal, maxIterations: manifest.maxIterations || Harness.HARNESS_ROUNDS, manifest }
    : { goal: manifest.goal, maxIterations: Math.max(taskCount + 3, manifest.maxIterations || (taskCount + 3)), manifest }
  const RunnerClass = manifest.harness ? HarnessRunner : MultiAgentRunner
  // settings.model verifier'a gider (LoopRunner.start) — plan gereği ucuz/bağımsız: haiku.
  // Worker modelleri manifest'ten, architect modeli profilden gelir; tile ayarı kullanılmaz.
  const runSettings = { ...settings, model: 'claude-haiku-4-5-20251001' }

  if (runner && !runner.running && !(runner instanceof RunnerClass && runner.constructor === RunnerClass)) runner = null   // plan türü değişti
  if (!runner) {
    runner = new RunnerClass({ mediaId: req.params.mediaId, roomId: media.roomId, dir, spec, settings: runSettings })
    loopPool.set(String(req.params.mediaId), runner)
  } else if (!runner.running) {
    runner.spec = spec; runner.settings = runSettings
  }
  // Agent Setups: turun başlangıç/bitiş commit'i ve sonucu rounds.json'a.
  if (roundNo != null && !runner.running) {
    const em = envManifest(media.roomId)
    const roundsKey = em?.key
    const startCommit = maGit.ensureRepo(dir).managed ? maGit.snapshot(dir, `focus-room: tur ${roundNo} başlangıcı`) : null
    const save = (fields) => {
      try {
        const { store } = Rounds.ensureBase(Rounds.readRounds(dir), roundsKey)
        const cur = store.rounds.find(r => r.n === roundNo)
        Rounds.writeRounds(dir, Rounds.upsertRound(store, roundNo, { ...(roundNo === 0 && !cur ? { request: null, scale: 'plan' } : {}), ...fields(cur) }))
      } catch (e) { console.error('[rounds] kayıt hatası:', e.message) }
    }
    save((cur) => ({ status: 'running', startedAt: cur?.startedAt || new Date().toISOString(), startCommit: cur?.startCommit || startCommit }))
    runner.onFinish = (rec) => save(() => ({
      ...Rounds.summarizeRecall(rec), finishedAt: new Date().toISOString(),
      endCommit: maGit.ensureRepo(dir).managed ? maGit.snapshot(dir, `focus-room: tur ${roundNo} sonu`) : null,
    }))
  }
  runner.attach(res)
  if (!runner.running) runner.start()   // await edilmez — sink üzerinden akar
})

// MultiAgent loop durdur — mevcut tur kibarca biter, döngü kırılır.
app.post('/api/multiagent/:mediaId/loop/stop', (req, res) => {
  const runner = loopPool.get(String(req.params.mediaId))
  if (runner) runner.abort()
  res.json({ ok: true })
})

// Tile durumu — mount/reconnect tek çağrıda kurulsun: content (idea/manifest) + recall + running.
app.get('/api/multiagent/:mediaId/loop/status', async (req, res) => {
  const media = await findMaMedia(req.params.mediaId)
  if (!media) return res.status(404).json(MA_NOT_FOUND)
  const settings = maSettings(media)
  let recall = readRecall(media.roomId, req.params.mediaId)
  const runner = loopPool.get(String(req.params.mediaId))
  let manifest = settings.manifest || null
  // Agent Setups: gösterilen plan kayıtlı ortamınki; plan değiştiyse eski koşu geçersiz
  // (Başla onu sıfırlar) — çalışan döngü varken onunkini göster.
  let rounds = null, round = null
  if (media.type === 'roomenv') {
    const em = envManifest(media.roomId)
    const fresh = em && settings.planKey === em.key
    if (!(runner && runner.running)) {
      manifest = (fresh && settings.round?.manifest) || em?.manifest || null
      if (!fresh) recall = null
    }
    const store = Rounds.readRounds(roomProjectDir(media.roomId))
    rounds = em && store.baseKey === em.key ? store.rounds : []
    const entry = fresh && settings.round ? rounds.find(r => r.n === settings.round.n) : null
    round = fresh && settings.round ? { n: settings.round.n, request: settings.round.request, scale: settings.round.scale, status: entry?.status || null, why: entry?.plan?.why || null, owner: entry?.owner || null } : null
    // Planlanmış ama başlamamış turda recall önceki koşunundur — gösterilmez (Vazgeç onu geri getirir).
    if (round?.status === 'planned' && !(runner && runner.running)) recall = null
  }
  res.json({
    rounds,
    round,
    idea: settings.idea || '',
    status: settings.status || 'draft',
    manifest,
    missingProfiles: manifest ? missingAgentProfiles(manifest, media.roomId) : [],
    recall: recall || null,
    running: !!(runner && runner.running),
  })
})

// ─── Bluprint (oda projesini reconstruct PRD'sine çeviren tile) ──────────────
// bluprint tile, roomchat ile aynı kalıp ama besleyen skill graphify değil
// reconstruct: odanın roomsession proje klasörünü (room-projects/<roomId>/)
// analiz edip sıfırdan yeniden inşa edilebilir PRD takımı + tek dosyalık SPECS.md
// üretir. Çıktılar izole bir klasörde tutulur: room-blueprints/<roomId>/
// Reconstruct skill'i bu klasörde (cwd) çalıştığından session geçmişi (JSONL)
// bu klasörün cwd-key'i altına yazılır.

function roomBlueprintDir(roomId) {
  return path.join(__dirname, 'room-blueprints', String(roomId))
}

function roomBlueprintJsonlDir(roomId) {
  const key = roomBlueprintDir(roomId).replace(/\//g, '-')
  return path.join(os.homedir(), '.claude', 'projects', key)
}

// Blueprint çıktısının disk durumunu okur (SPECS.md / RECONSTRUCTION.md var mı)
// ── Blueprint skill kayıt defteri ─────────────────────────────────────────────
// Her giriş bir analiz skill'ini soyutlar. `dir` kuruluysa seçilebilir; `outputs`
// sohbet enjeksiyonu + durum tespiti için (sıralı: ilk var olan birincil çıktı);
// `prompt(repo, out, scope)` skill'i çalıştıran Türkçe yönergeyi üretir.
const SKILLS_DIR = path.join(os.homedir(), '.claude', 'skills')
const BLUEPRINT_SKILLS = {
  reconstruct: {
    label: 'reconstruct — kurulabilir PRD/kit',
    dir: path.join(SKILLS_DIR, 'reconstruct'),
    install: 'maxgfr/reconstruct',
    outputs: ['SPECS.md', 'RECONSTRUCTION.md', 'FEATURES.md', 'SUMMARY.md'],
    prompt: (repo, out, scope) => scope
      ? `reconstruct skill'ini (Skill tool, skill adı "reconstruct") şu repo üzerinde çalıştır: ${repo}. Çıktıyı bu klasöre yaz: ${out}. SADECE şu özelliğe/akışa odaklan: "${scope}". İlgili dosyaları kendin bul. Komut: \`node scripts/analyze.mjs --repo ${repo} --out ${out} --mode preserve --level light --features --specs\`. Sonra YALNIZCA "${scope}" ile ilgili feature PRD'lerini tam doldur, ilgisiz feature'ları atla/sil. Amaç: bu özelliği başka bir projede sıfırdan kurmaya yetecek tek-dosya kurulum kiti (FEATURES.md/SPECS.md). Yakınsama döngüsünü (--check / --review) yalnızca bu özellik için buildable olana kadar koş. Bana hiçbir şey sorma, onay bekleme. Bittiğinde tek satırla özet ver.`
      : `reconstruct skill'ini (Skill tool, skill adı "reconstruct") şu repo üzerinde çalıştır: ${repo}. Çıktıyı bu klasöre yaz: ${out}. mode=preserve, level=light. Tam prosedürü uygula: önce \`node scripts/analyze.mjs --repo ${repo} --out ${out} --mode preserve --level light --specs --summary\`, ardından PRD'leri zenginleştir ve yakınsama döngüsünü (--check / --review) buildable olana kadar otomatik koş. Bana hiçbir şey sorma, onay bekleme — doğrudan kur. Bittiğinde tek satırla kaç feature PRD ve kaç interface üretildiğini söyle.`,
  },
  'codebase-analysis': {
    label: 'codebase-analysis — doğrulanmış teknik doküman',
    dir: path.join(SKILLS_DIR, 'codebase-analysis'),
    install: 'Ycsyyds/codebase-analysis-skill',
    outputs: ['ANALYSIS_00-SystemOverview.md', 'ANALYSIS_01-DataStructures.md'],
    prompt: (repo, out, scope) => `codebase-analysis skill'ini (Skill tool, skill adı "codebase-analysis") çalıştır. Analiz edilecek yol: ${repo}${scope ? ` — ANCAK yalnızca "${scope}" ile ilgili kısmı analiz et.` : '.'} ÖNEMLİ: ürettiğin TÜM analiz dokümanlarını (ANALYSIS_*, ALGORITHM_*, KEY_QUESTIONS_* vb.) kaynak proje klasörüne DEĞİL, şu çıktı klasörüne yaz: ${out}. Otonom çalış, bana hiçbir şey sorma, onay bekleme. Bittiğinde tek satırla kaç doküman ürettiğini söyle.`,
  },
  'repo-insight': {
    label: 'repo-insight — neden böyle tasarlanmış (best-effort)',
    dir: path.join(SKILLS_DIR, 'repo-insight'),
    install: 'AliceLJY/repo-insight',
    outputs: ['ANALYSIS_REPORT.md'],
    bestEffort: true,
    prompt: (repo, out, scope) => `repo-insight skill'ini (Skill tool, skill adı "repo-insight") çalıştır. Hedef: ${repo}${scope ? ` — yalnızca "${scope}" ile ilgili kısma/akışa odaklan.` : '.'} INTERAKTİF OLMA: bana derinlik veya başka bir şey SORMA, "Standard" derinlikle doğrudan ilerle. Raporu (ANALYSIS_REPORT.md) şu klasöre yaz: ${out}. Bittiğinde tek satırla özet ver.`,
  },
}

function blueprintSkill(id) {
  return BLUEPRINT_SKILLS[id] || BLUEPRINT_SKILLS.reconstruct
}

function isSkillInstalled(entry) {
  try { return fs.existsSync(entry.dir) } catch { return false }
}

// UI dropdown'u için skill meta listesi (kurulu mu bilgisiyle)
function blueprintSkillsMeta() {
  return Object.entries(BLUEPRINT_SKILLS).map(([id, e]) => ({
    id, label: e.label, installed: isSkillInstalled(e), install: e.install, bestEffort: !!e.bestEffort,
  }))
}

// repo-insight gibi çıktıyı ~/repo-analyses'e yazan skiller için fallback:
// en yeni analiz klasörünün .md dosyalarını out'a kopyala
function importBestEffortOutputs(out) {
  try {
    const base = path.join(os.homedir(), 'repo-analyses')
    if (!fs.existsSync(base)) return
    const dirs = fs.readdirSync(base, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => ({ name: d.name, t: fs.statSync(path.join(base, d.name)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    if (!dirs.length) return
    const newest = path.join(base, dirs[0].name)
    for (const f of fs.readdirSync(newest)) {
      if (f.endsWith('.md')) {
        try { fs.copyFileSync(path.join(newest, f), path.join(out, f)) } catch {}
      }
    }
  } catch {}
}

// Seçili skill'in çıktısına göre blueprint durumu
function roomBlueprintStatus(roomId, skillId = 'reconstruct', builtAt = null) {
  const dir = roomBlueprintDir(roomId)
  const entry = blueprintSkill(skillId)
  const status = { exists: false, builtAt, featureCount: 0 }
  status.exists = entry.outputs.some(name => fs.existsSync(path.join(dir, name)))
  if (status.exists && skillId === 'reconstruct') {
    try {
      const featuresDir = path.join(dir, 'features')
      if (fs.existsSync(featuresDir)) {
        status.featureCount = fs.readdirSync(featuresDir, { withFileTypes: true })
          .filter(d => d.isDirectory()).length
      }
    } catch {}
  }
  return status
}

// Seçili skill'in birincil çıktısını sohbete enjekte etmek için okur (bütçeli)
function readBlueprintSpec(roomId, skillId = 'reconstruct', budgetChars = 8000) {
  const dir = roomBlueprintDir(roomId)
  const entry = blueprintSkill(skillId)
  for (const name of entry.outputs) {
    const p = path.join(dir, name)
    if (fs.existsSync(p)) {
      try {
        let txt = fs.readFileSync(p, 'utf8')
        if (txt.length > budgetChars) txt = txt.slice(0, budgetChars) + '\n\n…(kısaltıldı)'
        return { name, text: txt }
      } catch {}
    }
  }
  return null
}

// bluprint tile oluştur (roomsession ile aynı şema, type='bluprint')
app.post('/api/bluprint', async (req, res) => {
  const { tileId, width, height, position, rotation, model, effort, permissionMode, skill, scope } = req.body
  const id = BigInt(Date.now())
  try {
    const pos = JSON.parse(position)
    const rot = JSON.parse(rotation)
    const media = await prisma.media.create({
      data: {
        id,
        roomId: activeRoomId,
        tileId: String(tileId),
        type: 'bluprint',
        width: parseFloat(width) || 6,
        height: parseFloat(height) || 4,
        posX: parseFloat(pos[0]) || 0,
        posY: parseFloat(pos[1]) || 0,
        posZ: parseFloat(pos[2]) || 0,
        rotX: parseFloat(rot[0]) || 0,
        rotY: parseFloat(rot[1]) || 0,
        rotZ: parseFloat(rot[2]) || 0,
        rotOrder: String(rot[3] || 'XYZ'),
        content: formatSessionContent({ model: model || DEFAULT_MODEL, effort: effort || 'normal', permissionMode: permissionMode || 'bypassPermissions', skill: BLUEPRINT_SKILLS[skill] ? skill : 'reconstruct', scope: (scope || '').trim() }),
      },
    })
    // Odanın izole proje klasörünü garanti et (reconstruct'ın kaynağı)
    try { fs.mkdirSync(roomProjectDir(activeRoomId), { recursive: true }) } catch {}
    res.json(serializeMedia(media))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Kullanılabilir blueprint skill'leri (kurulu mu bilgisiyle) — UI dropdown'u için
app.get('/api/bluprint/skills', (req, res) => {
  res.json({ skills: blueprintSkillsMeta() })
})

// bluprint geçmişi + ayarları + blueprint durumu
app.get('/api/bluprint/:mediaId/history', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'bluprint') {
      return res.status(404).json({ error: 'Blueprint bulunamadı' })
    }
    const settings = parseSessionContent(media.content)
    const { sessionId, model, effort, permissionMode } = settings
    const skill = BLUEPRINT_SKILLS[settings.skill] ? settings.skill : 'reconstruct'
    const scope = settings.scope || ''
    const blueprint = roomBlueprintStatus(media.roomId, skill, settings.blueprintBuiltAt || null)

    let messages = []
    if (sessionId) {
      const jsonlPath = path.join(roomBlueprintJsonlDir(media.roomId), `${sessionId}.jsonl`)
      if (fs.existsSync(jsonlPath)) {
        messages = parseLiveMessages(fs.readFileSync(jsonlPath, 'utf8'))
      }
    }
    res.json({ sessionId, messages, model, effort, permissionMode, skill, scope, blueprint, skills: blueprintSkillsMeta() })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// model/effort/izin ayarlarını güncelle (sohbeti bozmadan)
app.patch('/api/bluprint/:mediaId/settings', async (req, res) => {
  try {
    const media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } })
    if (!media || media.type !== 'bluprint') return res.status(404).json({ error: 'Blueprint bulunamadı' })
    const current = parseSessionContent(media.content)
    const updated = { ...current, ...req.body }
    await prisma.media.update({
      where: { id: BigInt(req.params.mediaId) },
      data: { content: formatSessionContent(updated) },
    })
    sessionPool.get(`bluprint:${req.params.mediaId}`)?.applySettings(req.body)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// "Blueprint üret" butonu — oda proje klasörünü reconstruct ile PRD takımına çevir
app.post('/api/bluprint/:mediaId/rebuild', async (req, res) => {
  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(req.params.mediaId) } }) } catch {}
  if (!media || media.type !== 'bluprint') return res.status(404).json({ error: 'Blueprint bulunamadı' })

  const roomId = media.roomId
  const repo = roomProjectDir(roomId)
  const out = roomBlueprintDir(roomId)
  const settings = parseSessionContent(media.content)
  const skillId = BLUEPRINT_SKILLS[settings.skill] ? settings.skill : 'reconstruct'
  const entry = blueprintSkill(skillId)
  const scope = (settings.scope || '').trim()

  // SSE üzerinden tek seferlik hata döndür
  const sseError = (message) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders()
    res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`)
    res.write('data: {"type":"done"}\n\n')
    res.end()
  }

  // Seçili skill kurulu değilse
  if (!isSkillInstalled(entry)) {
    return sseError(`Seçili skill kurulu değil: ${skillId}. Kurmak için: npx skills add ${entry.install}`)
  }

  // Kaynak proje klasörü boş/yoksa
  const repoEmpty = !fs.existsSync(repo) || fs.readdirSync(repo).length === 0
  if (repoEmpty) {
    return sseError('Bu odanın proje klasörü boş. Önce roomSession (Oda Projesi) tile ile bir proje geliştirin.')
  }

  fs.mkdirSync(out, { recursive: true })
  const { model } = settings
  const prompt = entry.prompt(repo, out, scope)

  const sp = Spawn.oneShot('bluprint-build', { model, prompt }, SPAWN_CTX)
  streamClaudeToSSE(res, sp.args, {
    cwd: out,
    usageType: sp.usageType,
    envOverrides: sp.env,
    onEvent: (ev) => {
      if (ev.type === 'result') {
        if (entry.bestEffort) importBestEffortOutputs(out)
        const cur = parseSessionContent(media.content)
        const status = roomBlueprintStatus(roomId, skillId)
        prisma.media.update({
          where: { id: media.id },
          data: { content: formatSessionContent({ ...cur, blueprintBuiltAt: new Date().toISOString(), featureCount: status.featureCount }) },
        }).catch(err => console.error('[bluprint] blueprint kaydı hatası:', err.message))
        // Spec tazelendi → kalıcı oturumu düşür ki sonraki mesaj yeni sys'i kursun.
        sessionPool.evict(`bluprint:${media.id}`)
      }
    },
  })
})

// bluprint mesajı — üretilen reconstruction spec'i system prompt'a enjekte edilir
app.post('/api/bluprint/message', async (req, res) => {
  const { mediaId, message } = req.body
  if (!message?.trim()) return res.status(400).json({ error: 'Mesaj gerekli' })

  let media
  try { media = await prisma.media.findUnique({ where: { id: BigInt(mediaId) } }) } catch {}
  if (!media || media.type !== 'bluprint') return res.status(404).json({ error: 'Blueprint bulunamadı' })

  const settings = parseSessionContent(media.content)
  const roomId = media.roomId
  const dir = roomBlueprintDir(roomId)
  try { fs.mkdirSync(dir, { recursive: true }) } catch {}
  const key = `bluprint:${mediaId}`

  // Dinamik sys (üretilen spec çıktısı) yalnızca canlı oturum yokken kurulur;
  // blueprint yeniden üretilince rebuild endpoint'i evict eder → sys tazelenir.
  let sys
  if (!sessionPool.get(key)) {
    const skillId = BLUEPRINT_SKILLS[settings.skill] ? settings.skill : 'reconstruct'
    const scope = (settings.scope || '').trim()
    sys = `Sen bu odanın projesinin reconstruction asistanısın. Kullanıcı bu projeyi başka bir Claude projesinde sıfırdan kurmak istiyor.${scope ? ` Özellikle "${scope}" özelliği/akışı üzerine odaklan.` : ''} Üretilen analiz/spec çıktısı hakkındaki soruları yanıtla, eksikleri tamamla, istenirse başka bir ajana verilebilecek tek-dosya kur-prompt'u üret. Cevaplarını Türkçe ver, kısa ve net ol.`
    const spec = readBlueprintSpec(roomId, skillId)
    if (spec) sys += `\n\n# Proje Analiz/Spec Çıktısı (${spec.name})\n${spec.text}`
  }

  const sess = ensureSessionOr429(res, key, { settings, cwd: dir, sys })
  if (!sess) return
  sess.send(res, message.trim(), {
    onInit: (sessionId) => {
      prisma.media.update({
        where: { id: BigInt(mediaId) },
        data: { content: formatSessionContent({ ...settings, sessionId }) },
      }).catch(err => console.error('[bluprint] kayıt hatası:', err.message))
    },
  })
})

// Backend kapanırken ProjectView dev server'larını kapat. Terminal PTY broker'ları
// bilerek yaşamaya devam eder: yeni backend metadata'dan onları yeniden bağlar.
function shutdownBackendResources() {
  for (const roomId of [...roomDevServers.keys()]) stopRoomServer(roomId);
}
process.on('SIGINT',  () => { shutdownBackendResources(); process.exit(0); });
process.on('SIGTERM', () => { shutdownBackendResources(); process.exit(0); });
process.on('exit', shutdownBackendResources);

// Odaya özgü defterler (server/library.js): referansı kalmayan silinir. Tile / oda silinince
// hemen (releaseRoomBooks); ayrıca açılışta ve 10 dakikada bir süpürme — sunucu kapalıyken ya da
// başka yoldan (canvas kartı, timeline) kopan referansları yakalar. Süpürme son 10 dakikada
// oluşturulan defterlere dokunmaz: defter oluşturulup tile'ı henüz eklenmemiş olabilir.
async function releaseRoomBooks(ids) {
  try { return await sweepRoomBooks(prisma, { ids }); }
  catch (err) { console.error('[library] odaya özgü defter temizliği:', err.message); return []; }
}
const ROOM_BOOK_GRACE_MS = 10 * 60_000;
function sweepOrphanRoomBooks() {
  sweepRoomBooks(prisma, { minAgeMs: ROOM_BOOK_GRACE_MS })
    .then(ids => { if (ids.length) console.log(`[library] sahipsiz ${ids.length} oda defteri silindi:`, ids.join(', ')); })
    .catch(err => { if (!/no such (table|column)/i.test(String(err?.message))) console.error('[library] oda defteri süpürme:', err.message); });
}

// ─── Start ────────────────────────────────────────────────────────────────────
await ensureAgentPositionTable();
await bootMigrate();
await restoreCityRoomDiagrams(prisma, VISIBLE_ROOMS);
sweepOrphanRoomBooks();
setInterval(sweepOrphanRoomBooks, ROOM_BOOK_GRACE_MS).unref();
app.listen(port, () => {
  console.log(`Backend server running at http://localhost:${port}`);
});

