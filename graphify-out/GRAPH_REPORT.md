# Graph Report - focus-room-main  (2026-11-28)

## Corpus Check
- 182 files · ~250,586 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1466 nodes · 2529 edges · 43 communities detected
- Extraction: 78% EXTRACTED · 22% INFERRED · 0% AMBIGUOUS · INFERRED: 548 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Sunucu Çekirdeği ve Kota Defteri|Sunucu Çekirdeği ve Kota Defteri]]
- [[_COMMUNITY_Session Maliyet Raporları (Aşama 1-10)|Session Maliyet Raporları (Aşama 1-10)]]
- [[_COMMUNITY_Zengin Metin → Markdown Dönüşümü|Zengin Metin → Markdown Dönüşümü]]
- [[_COMMUNITY_Zaman Çizelgesi ve Takvim Modeli|Zaman Çizelgesi ve Takvim Modeli]]
- [[_COMMUNITY_Defter Blokları, İşaretler, Pano|Defter Blokları, İşaretler, Pano]]
- [[_COMMUNITY_Medya Tile'ları ve Kütüphane Formu|Medya Tile'ları ve Kütüphane Formu]]
- [[_COMMUNITY_Canvas Kartları ve Markdown Çizimi|Canvas Kartları ve Markdown Çizimi]]
- [[_COMMUNITY_Kota Ölçümü Bulguları (Aşama 1)|Kota Ölçümü Bulguları (Aşama 1)]]
- [[_COMMUNITY_Kütüphane İstemci API'si|Kütüphane İstemci API'si]]
- [[_COMMUNITY_Defter Düzeni ve ISO Haftalar|Defter Düzeni ve ISO Haftalar]]
- [[_COMMUNITY_KütüphaneDefter Planları|Kütüphane/Defter Planları]]
- [[_COMMUNITY_Markdown Görünümü ve Kopyalama|Markdown Görünümü ve Kopyalama]]
- [[_COMMUNITY_Defter Ekranı ve GIF Kareleri|Defter Ekranı ve GIF Kareleri]]
- [[_COMMUNITY_Ekler ve Pano Yapıştırma|Ekler ve Pano Yapıştırma]]
- [[_COMMUNITY_Tile Mesh Bileşenleri|Tile Mesh Bileşenleri]]
- [[_COMMUNITY_Tema ve El Yazısı Arayüzü|Tema ve El Yazısı Arayüzü]]
- [[_COMMUNITY_Bench ve VS Code Parite Betikleri|Bench ve VS Code Parite Betikleri]]
- [[_COMMUNITY_El Yazısı Metin ve Kenar Notları|El Yazısı Metin ve Kenar Notları]]
- [[_COMMUNITY_Oyuncu Hareketi ve Kapılar|Oyuncu Hareketi ve Kapılar]]
- [[_COMMUNITY_Kenar Durumları ve Güvenlik Kararları|Kenar Durumları ve Güvenlik Kararları]]
- [[_COMMUNITY_Tile Oluşturma Modalı ve Yapışkan Not|Tile Oluşturma Modalı ve Yapışkan Not]]
- [[_COMMUNITY_Markdown Düzenleme Kısayolları|Markdown Düzenleme Kısayolları]]
- [[_COMMUNITY_Dünya Seçimi Ekranı|Dünya Seçimi Ekranı]]
- [[_COMMUNITY_Oda Dokusu Çıkarma|Oda Dokusu Çıkarma]]
- [[_COMMUNITY_Google Hesabı Bağlantısı|Google Hesabı Bağlantısı]]
- [[_COMMUNITY_Uygulama Kökü|Uygulama Kökü]]
- [[_COMMUNITY_Oda Gezinme HUD'u|Oda Gezinme HUD'u]]
- [[_COMMUNITY_Pano Izgarası|Pano Izgarası]]
- [[_COMMUNITY_Vurgu Kalemi Katmanı|Vurgu Kalemi Katmanı]]
- [[_COMMUNITY_Kota Satırı Arayüzü|Kota Satırı Arayüzü]]
- [[_COMMUNITY_Blok Seçimi Çubuğu|Blok Seçimi Çubuğu]]
- [[_COMMUNITY_Proje Görselleri|Proje Görselleri]]
- [[_COMMUNITY_GIF Kare İşçisi|GIF Kare İşçisi]]
- [[_COMMUNITY_Oda Oluşturma Modalı|Oda Oluşturma Modalı]]
- [[_COMMUNITY_Vurgu Yolları|Vurgu Yolları]]
- [[_COMMUNITY_Blok Geometrisi|Blok Geometrisi]]
- [[_COMMUNITY_Plan Notu|Plan Notu]]
- [[_COMMUNITY_Kütüphane Kararı A|Kütüphane Kararı A]]
- [[_COMMUNITY_Kütüphane Kararı B|Kütüphane Kararı B]]
- [[_COMMUNITY_Kütüphane Kararı C|Kütüphane Kararı C]]
- [[_COMMUNITY_Defter Kararı A|Defter Kararı A]]
- [[_COMMUNITY_Defter Kararı B|Defter Kararı B]]
- [[_COMMUNITY_Defter Kararı C|Defter Kararı C]]

## God Nodes (most connected - your core abstractions)
1. `join()` - 66 edges
2. `test()` - 56 edges
3. `replace()` - 51 edges
4. `call()` - 47 edges
5. `PersistentSession` - 24 edges
6. `clipboardToMarkdown()` - 18 edges
7. `Session Tiles Roadmap (Asama 1-9)` - 15 edges
8. `ASAMA 3 Report: Spawn diet` - 15 edges
9. `persistent()` - 14 edges
10. `formatRange()` - 14 edges

## Surprising Connections (you probably didn't know these)
- `checkTodoApiPlus()` --semantically_similar_to--> `Deterministic oracle (oracle.js / oracle.json)`  [INFERRED] [semantically similar]
  scripts/bench.mjs → SESSION-YOL-HARITASI.md
- `LoopRunner` --references--> `FOCUS_ROOM_LOOP_EPOCH switch`  [INFERRED]
  server.js → bench/ASAMA5.md
- `registerLibraryRoutes()` --shares_data_with--> `ShelfHabit`  [INFERRED]
  /home/sedat/projects/games/focus-room-main/server/library.js → ALL-BOOKS-PLAN.md
- `PersistentSession` --references--> `Kill → Resume Canlı Testi (PAPATYA-42, ilk-tur cacheWrite 554)`  [INFERRED]
  server.js → bench/FAZ3.md
- `T arm: tile chat (no loop)` --references--> `PersistentSession`  [INFERRED]
  bench/ASAMA10.md → server.js

## Hyperedges (group relationships)
- **Genel-Fix Güvenlik Bulguları (server.js girdi doğrulama açıkları)** — plan_slide_from_path_vuln, plan_fetch_url_ssrf, plan_multer_sanitization, plan_genel_fix_plani [EXTRACTED 1.00]
- **Token/Parite Faz Pipeline (baseline → faz2 → faz3 → parite kapanışı)** — baseline_faz1_baseline, faz2_cache_prefix_sabitleme, faz3_transport_hijyeni, parite_yetenek_tablosu, method_kanitla_ilerleme [EXTRACTED 1.00]
- **Quota measurement pipeline (turn record -> ledger -> API -> tile)** — quotaledger_turnrecord, quotaledger_accumulate, quotaledger_quotapoints, server_api_usage_daily, session_yol_haritasi_asama8 [INFERRED 0.80]
- **Library notebook opened in-game via single gate** — keyhandler_openheldnotebook, new_defter_plan_notebookopen_gate, notebookhost_notebookhost, librarynotebookoverlay_librarynotebookoverlay, notebookscreen_notebookview [EXTRACTED 0.90]
- **Roadmap items refuted by measurement** — asama3_json_schema_rejected, asama5_fresh_rejected, asama5_oracle_not_shipped, asama3_short_reply_deferred, session_yol_haritasi_status_table [EXTRACTED 0.85]
- **Three-arm VS Code parity benchmark** — asama10_vscode_arm, asama10_tile_chat_arm, asama10_tile_loop_arm, scripts_parity_vscode_mjs, scripts_bench_scenarios_mjs, asama10_deterministic_quality_check [EXTRACTED 0.90]
- **Per-request fixed load in user environment** — asama10_fixed_load, asama10_skill_listing, asama10_plugin_mcp_instructions, asama10_global_claude_md, asama10_dynamic_prompt_sections [EXTRACTED 0.95]

## Communities

### Community 0 - "Sunucu Çekirdeği ve Kota Defteri"
Cohesion: 0.03
Nodes (81): frameDelayMs(), getGifFrames(), planGif(), pump(), status(), LibraryPage(), migrate(), readJson() (+73 more)

### Community 1 - "Session Maliyet Raporları (Aşama 1-10)"
Cohesion: 0.02
Nodes (124): Alternating runs (V, T, L, V, T, ...), Clean env (leaked CLAUDE* vars removed), Long sessions cost via context growth (~366K avg), Copying VS Code would make the tile pricier, VS Code efficiency is not token price (same CLI, price, 1h cache), Cost breakdown V - T = 0.0091 (cache write 53%, output 35%, cache read 11%), Deterministic quality check (bench.mjs --check-only), Dynamic system prompt sections (+116 more)

### Community 2 - "Zengin Metin → Markdown Dönüşümü"
Cohesion: 0.04
Nodes (102): clipboardHasImage(), blockRanges(), blocksFromMarkdown(), counted(), finish(), isHeadingBlock(), isSeparator(), joinBlocks() (+94 more)

### Community 3 - "Zaman Çizelgesi ve Takvim Modeli"
Cohesion: 0.05
Nodes (71): cardShell(), NoteCard(), NoteCardNarrow(), MonthGrid(), NoteChip(), chipBtn(), NoteEditor(), axisTicks() (+63 more)

### Community 4 - "Defter Blokları, İşaretler, Pano"
Cohesion: 0.03
Nodes (57): /api/library/attachments, attachmentUrl(), chooseFile(), cropAttachmentImage(), deleteAttachmentFile(), duplicateAttachmentFile(), fileAttachment(), imageAttachment() (+49 more)

### Community 5 - "Medya Tile'ları ve Kütüphane Formu"
Cohesion: 0.04
Nodes (45): bayLeft(), Bookshelf(), contentHeight(), measure(), previewSlot(), rowTop(), ShelfBook(), slotLeft() (+37 more)

### Community 6 - "Canvas Kartları ve Markdown Çizimi"
Cohesion: 0.04
Nodes (39): ArrowLayer(), CanvasMesh(), a4MaxH(), buildInstaItem(), buildPasteItems(), copyImageToClipboard(), disposePoolAudio(), fetchImageBlob() (+31 more)

### Community 7 - "Kota Ölçümü Bulguları (Aşama 1)"
Cohesion: 0.05
Nodes (62): Agent pkill killed bench backend, Asama 1 baseline (3 scenarios), CLI contract: usage per turn, modelUsage cumulative, ASAMA 1 Report: Quota measurement, Limits: third-party weights, Haiku unmeasured, Cold-turn detector fix (iterations = last request), Quota weights: haiku vs haiku5 split, multiagent TTL deferred (+54 more)

### Community 8 - "Kütüphane İstemci API'si"
Cohesion: 0.07
Nodes (56): call(), clearHabits(), createBoardNote(), createCategory(), createHabit(), createNote(), createNotebook(), deleteBoardNote() (+48 more)

### Community 9 - "Defter Düzeni ve ISO Haftalar"
Cohesion: 0.08
Nodes (41): CalendarPage(), CalendarScreen(), FavoriteCard(), headingOf(), pageKeyOf(), previewOf(), DayCell(), HabitPage() (+33 more)

### Community 10 - "Kütüphane/Defter Planları"
Cohesion: 0.05
Nodes (36): Date-based ref (YYYYMMDD) for agenda, all-books: Home = Seyir Defteri Library, Drawing Mode (pen/eraser/select), Pano corkboard tab (/pano), Responsive shelf bays (2D grid), RN to Web Component Mapping, Routes: / library, /worlds, /notebook?id=, Rationale: Shelf* table prefix avoids collision with Category/Notebook (+28 more)

### Community 11 - "Markdown Görünümü ve Kopyalama"
Cohesion: 0.06
Nodes (31): LiveDocText(), pointAt(), RawDocText(), signature(), UnitInput(), wrapperStyle(), writeSelection(), childLists() (+23 more)

### Community 12 - "Defter Ekranı ve GIF Kareleri"
Cohesion: 0.06
Nodes (31): CategoryManager(), setRawMarkdown(), cleanCategoryName(), dateRef(), hasNumberedPages(), isDocumentPaper(), refDate(), monthRef() (+23 more)

### Community 13 - "Ekler ve Pano Yapıştırma"
Cohesion: 0.05
Nodes (19): useClipboardBlocks(), DocText(), useRawMarkdown(), drawColorOf(), drawWidthOf(), segmentDistance2(), strokeHit(), strokesBottom() (+11 more)

### Community 14 - "Tile Mesh Bileşenleri"
Cohesion: 0.06
Nodes (6): parseDefterTile(), DefterTileMesh(), relTime(), SessionMesh(), TextureErrorBoundary, YoutubeMesh()

### Community 15 - "Tema ve El Yazısı Arayüzü"
Cohesion: 0.1
Nodes (20): Seyir Defteri mobile app (Expo/RN source), BottomBar(), Column(), initialValue(), pad(), TimeMenu(), DocumentBar(), htmlToMarkdown (+12 more)

### Community 16 - "Bench ve VS Code Parite Betikleri"
Cohesion: 0.21
Nodes (22): chat3 task (3 short chat turns), api(), checkChat3(), checkTodoApi(), checkTodoApiPlus(), cleanBenchProjectDir(), driveSSE(), ensureBenchRoom() (+14 more)

### Community 17 - "El Yazısı Metin ve Kenar Notları"
Cohesion: 0.13
Nodes (17): boxTilt(), HandText(), pieces(), marks (highlighter/pen colors), boxOffsets(), continueList(), enterAction(), insertedNewline() (+9 more)

### Community 18 - "Oyuncu Hareketi ve Kapılar"
Cohesion: 0.13
Nodes (12): DoorPlane(), doorWorldPos(), applyRingCollision(), canPassThrough(), canPassThroughRing(), decodeWallId(), encodeWallId(), getDoorInstanceIds() (+4 more)

### Community 19 - "Kenar Durumları ve Güvenlik Kararları"
Cohesion: 0.11
Nodes (20): Edge cases K1-K19, K1: drei PointerLockControls locks on every document click, K5: Esc closes innermost layer first, Bilinçli Erteleme Gerekçesi: keyfi dosya/URL okuma yerel uygulamanın amaçlanan özelliği, /api/fetch-url SSRF Açığı, /api/slide-from-path Keyfi Dosya Okuma Açığı, 3D Interactive Media Gallery (Focus Room), Aspect Ratio Locking (+12 more)

### Community 20 - "Tile Oluşturma Modalı ve Yapışkan Not"
Cohesion: 0.17
Nodes (11): EditModal(), fitStickyText(), getMeasurer(), largestFit(), measurable(), normalizeStickyColor(), normalizeStickyText(), parseStickyContent() (+3 more)

### Community 21 - "Markdown Düzenleme Kısayolları"
Cohesion: 0.29
Nodes (7): insideFence(), lineEnd(), linePrefixFor(), lineStart(), markdownEnter(), toggleLines(), toggleTask()

### Community 22 - "Dünya Seçimi Ekranı"
Cohesion: 0.22
Nodes (3): ContextCard(), hashIndex(), WorldSelect()

### Community 23 - "Oda Dokusu Çıkarma"
Cohesion: 0.22
Nodes (6): flatten(), normal_from(), Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s, Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur), Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı), tint_to()

### Community 24 - "Google Hesabı Bağlantısı"
Cohesion: 0.43
Nodes (7): askGoogleEmail(), ensureGoogleEmail(), getGoogleEmail(), isEmail(), isGoogleHost(), setGoogleEmail(), withAuthUser()

### Community 25 - "Uygulama Kökü"
Cohesion: 0.29
Nodes (1): SceneErrorBoundary

### Community 26 - "Oda Gezinme HUD'u"
Cohesion: 0.33
Nodes (3): RoomNavHUD(), getAncestors(), getRootRoom()

### Community 27 - "Pano Izgarası"
Cohesion: 0.4
Nodes (2): BoardGrid(), measure()

### Community 28 - "Vurgu Kalemi Katmanı"
Cohesion: 0.4
Nodes (2): rangeRects(), textPoint()

### Community 29 - "Kota Satırı Arayüzü"
Cohesion: 0.33
Nodes (2): fmtQuota(), QuotaLine()

### Community 31 - "Blok Seçimi Çubuğu"
Cohesion: 0.33
Nodes (2): blockClipboard, BlockSelection()

### Community 32 - "Proje Görselleri"
Cohesion: 0.53
Nodes (6): Focus Room Application, Hero Image - Isometric Room Layers, React JavaScript Library, React Logo SVG, Vite Logo SVG, Vite Build Tool

### Community 33 - "GIF Kare İşçisi"
Cohesion: 0.5
Nodes (2): decodeRole(), downscale()

### Community 42 - "Oda Oluşturma Modalı"
Cohesion: 0.67
Nodes (2): parseWallId(), RoomModal()

### Community 48 - "Vurgu Yolları"
Cohesion: 1.0
Nodes (2): seeded(), strokePaths()

### Community 52 - "Blok Geometrisi"
Cohesion: 1.0
Nodes (2): blockAtPoint(), rowRects()

### Community 74 - "Plan Notu"
Cohesion: 1.0
Nodes (1): Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)

### Community 75 - "Kütüphane Kararı A"
Cohesion: 1.0
Nodes (1): Rationale: library server code in module, not server.js monolith

### Community 76 - "Kütüphane Kararı B"
Cohesion: 1.0
Nodes (1): Raw Markdown Mode (documentSettings)

### Community 77 - "Kütüphane Kararı C"
Cohesion: 1.0
Nodes (1): markdownEdit (toggleInline/toggleLines)

### Community 78 - "Defter Kararı A"
Cohesion: 1.0
Nodes (1): Rationale: embed library screen, do not copy

### Community 79 - "Defter Kararı B"
Cohesion: 1.0
Nodes (1): heldNotebook state

### Community 80 - "Defter Kararı C"
Cohesion: 1.0
Nodes (1): Decision: B with no held notebook shows warning only

## Knowledge Gaps
- **73 isolated node(s):** `Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s`, `Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur)`, `Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı)`, `/api/slide-from-path Keyfi Dosya Okuma Açığı`, `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)` (+68 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Uygulama Kökü`** (7 nodes): `App()`, `SceneErrorBoundary`, `.componentDidCatch()`, `.constructor()`, `.getDerivedStateFromError()`, `.render()`, `App.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Pano Izgarası`** (6 nodes): `BoardGrid()`, `clamp()`, `measure()`, `slotLeft()`, `slotTop()`, `BoardGrid.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Vurgu Kalemi Katmanı`** (6 nodes): `byLine()`, `HighlightLayer()`, `HighlightStroke()`, `rangeRects()`, `textPoint()`, `HighlightStroke.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kota Satırı Arayüzü`** (6 nodes): `contextWindowOf()`, `fmtQuota()`, `fmtTokens()`, `QuotaLine()`, `QuotaLine.jsx`, `quotaFormat.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Blok Seçimi Çubuğu`** (6 nodes): `blockClipboard`, `BarRule()`, `BlockSelection()`, `PasteButton()`, `SelectionBar()`, `BlockSelection.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `GIF Kare İşçisi`** (5 nodes): `decodeRole()`, `downscale()`, `encodeRole()`, `frameName()`, `gifFramesWorker.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Oda Oluşturma Modalı`** (4 nodes): `configForLayer()`, `parseWallId()`, `RoomModal()`, `RoomModal.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Vurgu Yolları`** (3 nodes): `seeded()`, `strokePaths()`, `highlightPaths.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Blok Geometrisi`** (3 nodes): `blockAtPoint()`, `rowRects()`, `geometry.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Plan Notu`** (1 nodes): `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı A`** (1 nodes): `Rationale: library server code in module, not server.js monolith`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı B`** (1 nodes): `Raw Markdown Mode (documentSettings)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Kütüphane Kararı C`** (1 nodes): `markdownEdit (toggleInline/toggleLines)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı A`** (1 nodes): `Rationale: embed library screen, do not copy`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı B`** (1 nodes): `heldNotebook state`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Defter Kararı C`** (1 nodes): `Decision: B with no held notebook shows warning only`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `join()` connect `Sunucu Çekirdeği ve Kota Defteri` to `Session Maliyet Raporları (Aşama 1-10)`, `Zengin Metin → Markdown Dönüşümü`, `Zaman Çizelgesi ve Takvim Modeli`, `Defter Blokları, İşaretler, Pano`, `Medya Tile'ları ve Kütüphane Formu`, `Canvas Kartları ve Markdown Çizimi`, `Defter Düzeni ve ISO Haftalar`, `Kütüphane/Defter Planları`, `Markdown Görünümü ve Kopyalama`, `Ekler ve Pano Yapıştırma`, `Tema ve El Yazısı Arayüzü`, `Bench ve VS Code Parite Betikleri`, `El Yazısı Metin ve Kenar Notları`, `Markdown Düzenleme Kısayolları`?**
  _High betweenness centrality (0.213) - this node is a cross-community bridge._
- **Why does `test()` connect `Zengin Metin → Markdown Dönüşümü` to `Sunucu Çekirdeği ve Kota Defteri`, `Session Maliyet Raporları (Aşama 1-10)`, `Zaman Çizelgesi ve Takvim Modeli`, `Defter Blokları, İşaretler, Pano`, `Canvas Kartları ve Markdown Çizimi`, `Kota Ölçümü Bulguları (Aşama 1)`, `Defter Düzeni ve ISO Haftalar`, `Kütüphane/Defter Planları`, `Markdown Görünümü ve Kopyalama`, `Ekler ve Pano Yapıştırma`, `Bench ve VS Code Parite Betikleri`, `Tile Oluşturma Modalı ve Yapışkan Not`, `Markdown Düzenleme Kısayolları`, `Google Hesabı Bağlantısı`?**
  _High betweenness centrality (0.141) - this node is a cross-community bridge._
- **Why does `replace()` connect `Zengin Metin → Markdown Dönüşümü` to `Sunucu Çekirdeği ve Kota Defteri`, `Session Maliyet Raporları (Aşama 1-10)`, `Defter Blokları, İşaretler, Pano`, `Canvas Kartları ve Markdown Çizimi`, `Defter Düzeni ve ISO Haftalar`, `Kütüphane/Defter Planları`, `Markdown Görünümü ve Kopyalama`, `Defter Ekranı ve GIF Kareleri`, `Ekler ve Pano Yapıştırma`, `Tile Mesh Bileşenleri`, `Bench ve VS Code Parite Betikleri`, `Tile Oluşturma Modalı ve Yapışkan Not`, `Kota Satırı Arayüzü`?**
  _High betweenness centrality (0.136) - this node is a cross-community bridge._
- **Are the 65 inferred relationships involving `join()` (e.g. with `unlinkUploads()` and `copyUpload()`) actually correct?**
  _`join()` has 65 INFERRED edges - model-reasoned connections that need verification._
- **Are the 54 inferred relationships involving `test()` (e.g. with `checkBashCommand()` and `stickyContent()`) actually correct?**
  _`test()` has 54 INFERRED edges - model-reasoned connections that need verification._
- **Are the 47 inferred relationships involving `replace()` (e.g. with `diskName()` and `stickyContent()`) actually correct?**
  _`replace()` has 47 INFERRED edges - model-reasoned connections that need verification._
- **Are the 4 inferred relationships involving `PersistentSession` (e.g. with `Kill → Resume Canlı Testi (PAPATYA-42, ilk-tur cacheWrite 554)` and `turnRecord()`) actually correct?**
  _`PersistentSession` has 4 INFERRED edges - model-reasoned connections that need verification._