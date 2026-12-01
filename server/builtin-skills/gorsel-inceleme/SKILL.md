---
name: gorsel-inceleme
description: "Web sitesini, web oyununu ya da 3D/WebGL sahnesini gerçek Chrome'da (GPU açık) açıp masaüstü ve mobil ekran görüntüsü paftaları alır; görüntülere bakıp tasarım ve görsel hataları bulup düzeltme döngüsünü yönetir. Görsel arayüzü olan her projede, arayüz işi bittikten sonra ve 'güzel / ödül kalitesi / awwwards' gibi görsel kalite hedefi olan her işte kullan."
---

# Görsel inceleme — gör, düzelt, yeniden gör

Kod derleniyor diye site iyi görünmez. Bu skill'in amacı siteye **gerçekten bakmak**: ekran
görüntüsü al, gözle değerlendir, en önemli sorunları düzelt, tekrar çek.

## 1. Çek

Proje kökünden:

```bash
npm run build                                          # derleme adımı varsa
node .claude/skills/gorsel-inceleme/shot.mjs --mobile  # dist/ varsa onu, yoksa kökü sunar
```

- Araç kendi statik sunucusunu açar ve kapatır; ayrı sunucu başlatma.
- Yalnız dev sunucusuyla çalışan bir uygulamaysa sunucuyu arka planda başlat, PID'ini not et,
  `--url http://127.0.0.1:<port>/` ver, iş bitince **PID ile** kapat.
- Belirli bölümler için: `--sections ".hero,.gallery,footer"`. Uzun sayfada adım sayısı: `--steps 8`.
- 3D/ağır sahne geç yükleniyorsa: `--wait 9000`.

Çıktı `.focusroom/shots/<zaman>/` altına gider. Konsol hataları, 404'ler, kırık görseller,
yatay taşma, WebGL sürücüsü ve kare hızı terminale yazılır.

## 2. Bak

**Önce paftaları oku** (`sheet-desktop-*.jpg`, `sheet-mobile-*.jpg`; her biri 4 kare). Tek
kareleri yalnız bir ayrıntıyı yakından görmen gerekirse oku.

Her paftada şunları değerlendir:

1. **İlk izlenim:** hero'da ne görülüyor, odak noktası net mi? Boş, karanlık ya da sıkışık alan var mı?
2. **Tipografi:** başlık–gövde hiyerarşisi, satır uzunluğu, kesilen ya da üst üste binen metin.
3. **Düzen:** hizalama, boşluk ritmi, bölümler arası geçiş, ekrandan taşan öğe.
4. **Görseller:** kırpma kenarlarında hale ya da gri leke, bulanıklık, yanlış oran, kırık görsel.
5. **3D/WebGL:** sahne görünüyor mu, boş ya da siyah canvas var mı, model ölçeği ve ışığı doğru mu, kare hızı ≥ 30 mu?
6. **Hareket:** kaydırma ara karelerinde yarım kalmış, görünmez ya da üst üste binen öğe.
7. **Mobil:** yatay taşma, okunmayan küçük metin, dokunulamayacak kadar küçük hedef.
8. **Teknik:** konsol hatası ve 404 sıfır olmalı.

## 3. Düzelt ve tekrar çek

- Projenin hedefine (CLAUDE.md, görev metni) göre **en önemli 3–5 sorunu** seç ve Edit ile hedefli düzelt.
- Tekrar çek, önceki paftayla karşılaştır. Düzelme yoksa yaklaşımı değiştir.
- En fazla **3 tur**. Her turda yalnız paftaları oku (bağlam maliyeti).

## 4. Kaydet

`.focusroom/gorsel-inceleme.md` dosyasına her tur için şunu ekle:

```markdown
## Tur N — .focusroom/shots/<klasör>
- Görülen: …
- Düzeltilen: …
- Kalan: …
```
