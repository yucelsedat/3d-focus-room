// Proje Ortamı — hazır CLAUDE.md şablonları.
// Hem tile'daki "şablon ekle" menüsü hem de önerici ajan (fikre göre birini seçip
// özelleştirir) bunları kullanır. Kısa tutuldu: CLAUDE.md her istekte bağlama girer.

export const ROOMENV_TEMPLATES = [
  {
    id: 'web-static',
    title: 'Statik web sitesi',
    summary: 'HTML/CSS/vanilla JS; derleme adımı yok, tarayıcıda doğrudan açılır.',
    content: `# Proje talimatları

## Amaç
<!-- Site ne anlatıyor, kim için? -->

## Teknoloji
- HTML + CSS + vanilla JS (çerçeve ve derleme adımı yok)
- Dosyalar: index.html, styles.css, app.js (gerekirse assets/)

## Çalıştırma
- \`npx serve .\` ya da index.html'i tarayıcıda aç

## Kurallar
- Erişilebilirlik: anlamlı HTML etiketleri, alt metinler, klavye ile gezinme.
- Dış kütüphane eklemeden önce gerekçesini yaz.
`,
  },
  {
    id: 'web-react',
    title: 'React + Vite uygulaması',
    summary: 'Tek sayfa React uygulaması; Vite ile geliştirme ve derleme.',
    content: `# Proje talimatları

## Amaç
<!-- Uygulama ne yapıyor, kim için? -->

## Teknoloji
- React + Vite, JavaScript (ESM)
- Durum: React state/context; global durum kütüphanesi gerekmedikçe ekleme

## Çalıştırma
- \`npm install\` · \`npm run dev\` (geliştirme) · \`npm run build\` (derleme)

## Kurallar
- Bileşenler src/components/, yardımcılar src/utils/.
- Değişiklikten sonra \`npm run build\` hatasız geçmeli.
`,
  },
  {
    id: 'node-api',
    title: 'Node.js REST API',
    summary: 'Express ile JSON API; dosya ya da SQLite kalıcılığı, node:test ile testler.',
    content: `# Proje talimatları

## Amaç
<!-- API hangi kaynakları yönetiyor? -->

## Teknoloji
- Node.js + Express, ESM
- Kalıcılık: <!-- JSON dosyası / SQLite (better-sqlite3) -->

## Çalıştırma
- \`npm install\` · \`npm start\` (PORT env, varsayılan 3000) · \`npm test\`

## Kurallar
- Her uç nokta doğrulama yapar; hatalar \`{ error }\` JSON'u ve doğru HTTP koduyla döner.
- Yeni uç nokta = yeni test (node:test + fetch).
- Sunucuyu kapatırken PID ile kapat; desenle (pkill) süreç öldürme.
`,
  },
  {
    id: 'fullstack',
    title: 'Full-stack web uygulaması',
    summary: 'Express API + public/ altında arayüz; tek süreçte servis edilir.',
    content: `# Proje talimatları

## Amaç
<!-- Uygulama ne yapıyor, kim için? -->

## Teknoloji
- Arka uç: Node.js + Express (ESM), JSON API /api/*
- Ön uç: public/ altında HTML/CSS/JS (Express static ile servis)
- Kalıcılık: <!-- JSON dosyası / SQLite -->

## Çalıştırma
- \`npm install\` · \`npm start\` · \`npm test\`

## Kurallar
- API sözleşmesi önce: arayüz yalnız belgelenmiş uç noktaları çağırır.
- API değişikliği = test güncellemesi.
`,
  },
  {
    id: 'game-3d',
    title: 'Tarayıcı oyunu / 3D sahne',
    summary: 'Three.js (ya da canvas) ile etkileşimli sahne; Vite ile.',
    content: `# Proje talimatları

## Amaç
<!-- Oyunun/sahnenin fikri, temel döngü -->

## Teknoloji
- Three.js + Vite (ya da saf canvas 2D)
- Oyun döngüsü requestAnimationFrame; zaman adımı delta ile

## Çalıştırma
- \`npm install\` · \`npm run dev\`

## Kurallar
- Performans: her karede nesne yaratma; geometri/materyali yeniden kullan.
- Kontroller ve oyun durumu ayrı modüllerde.
`,
  },
  {
    id: 'cli-script',
    title: 'Komut satırı aracı / betik',
    summary: 'Node.js ya da Python ile CLI; argümanlar, dosya işleme, testler.',
    content: `# Proje talimatları

## Amaç
<!-- Araç neyi otomatikleştiriyor? -->

## Teknoloji
- <!-- Node.js (ESM) ya da Python 3 -->
- Bağımlılık en az; standart kütüphane öncelikli

## Çalıştırma
- <!-- ör. node cli.js --help · python main.py --help -->
- Testler: <!-- node --test · pytest -->

## Kurallar
- Hatalı girdide anlaşılır mesaj ve sıfırdan farklı çıkış kodu.
- Dosya silen/üzerine yazan işlemler önce onay ya da --force ister.
`,
  },
]

export const templateById = (id) => ROOMENV_TEMPLATES.find(t => t.id === id) || null
