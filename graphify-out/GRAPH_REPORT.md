# Graph Report - focus-room-main  (2026-12-06)

## Corpus Check
- 227 files · ~342,925 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1994 nodes · 3957 edges · 50 communities detected
- Extraction: 71% EXTRACTED · 29% INFERRED · 0% AMBIGUOUS · INFERRED: 1158 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 13|Community 13]]
- [[_COMMUNITY_Community 14|Community 14]]
- [[_COMMUNITY_Community 15|Community 15]]
- [[_COMMUNITY_Community 16|Community 16]]
- [[_COMMUNITY_Community 17|Community 17]]
- [[_COMMUNITY_Community 18|Community 18]]
- [[_COMMUNITY_Community 19|Community 19]]
- [[_COMMUNITY_Community 20|Community 20]]
- [[_COMMUNITY_Community 21|Community 21]]
- [[_COMMUNITY_Community 22|Community 22]]
- [[_COMMUNITY_Community 23|Community 23]]
- [[_COMMUNITY_Community 24|Community 24]]
- [[_COMMUNITY_Community 25|Community 25]]
- [[_COMMUNITY_Community 26|Community 26]]
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 29|Community 29]]
- [[_COMMUNITY_Community 30|Community 30]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 33|Community 33]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 36|Community 36]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 56|Community 56]]
- [[_COMMUNITY_Community 59|Community 59]]
- [[_COMMUNITY_Community 90|Community 90]]
- [[_COMMUNITY_Community 91|Community 91]]
- [[_COMMUNITY_Community 92|Community 92]]
- [[_COMMUNITY_Community 93|Community 93]]
- [[_COMMUNITY_Community 94|Community 94]]
- [[_COMMUNITY_Community 95|Community 95]]
- [[_COMMUNITY_Community 96|Community 96]]
- [[_COMMUNITY_Community 97|Community 97]]
- [[_COMMUNITY_Community 98|Community 98]]
- [[_COMMUNITY_Community 99|Community 99]]

## God Nodes (most connected - your core abstractions)
1. `join()` - 156 edges
2. `test()` - 78 edges
3. `replace()` - 72 edges
4. `test()` - 56 edges
5. `parse()` - 54 edges
6. `call()` - 49 edges
7. `PersistentSession` - 25 edges
8. `main()` - 19 edges
9. `clipboardToMarkdown()` - 19 edges
10. `roomProjectDir()` - 16 edges

## Surprising Connections (you probably didn't know these)
- `checkTodoApiPlus()` --semantically_similar_to--> `Deterministic oracle (oracle.js / oracle.json)`  [INFERRED] [semantically similar]
  scripts/bench.mjs → SESSION-YOL-HARITASI.md
- `checkBashCommand()` --references--> `Measured Status Table (2026-11-28)`  [INFERRED]
  bash-guard-hook.js → SESSION-YOL-HARITASI.md
- `PersistentSession` --references--> `Kill → Resume Canlı Testi (PAPATYA-42, ilk-tur cacheWrite 554)`  [INFERRED]
  server.js → bench/FAZ3.md
- `PersistentSession` --references--> `T arm: tile chat (no loop)`  [INFERRED]
  server.js → bench/ASAMA10.md
- `verifyGoal()` --references--> `verify false-positive finding retracted`  [INFERRED]
  server.js → bench/ASAMA5.md

## Hyperedges (group relationships)
- **Genel-Fix Güvenlik Bulguları (server.js girdi doğrulama açıkları)** — plan_slide_from_path_vuln, plan_fetch_url_ssrf, plan_multer_sanitization, plan_genel_fix_plani [EXTRACTED 1.00]
- **Token/Parite Faz Pipeline (baseline → faz2 → faz3 → parite kapanışı)** — baseline_faz1_baseline, faz2_cache_prefix_sabitleme, faz3_transport_hijyeni, parite_yetenek_tablosu, method_kanitla_ilerleme [EXTRACTED 1.00]
- **Quota measurement pipeline (turn record -> ledger -> API -> tile)** — quotaledger_turnrecord, quotaledger_accumulate, quotaledger_quotapoints, server_api_usage_daily, session_yol_haritasi_asama8 [INFERRED 0.80]
- **Library notebook opened in-game via single gate** — keyhandler_openheldnotebook, new_defter_plan_notebookopen_gate, notebookhost_notebookhost, librarynotebookoverlay_librarynotebookoverlay, notebookscreen_notebookview [EXTRACTED 0.90]
- **Roadmap items refuted by measurement** — asama3_json_schema_rejected, asama5_fresh_rejected, asama5_oracle_not_shipped, asama3_short_reply_deferred, session_yol_haritasi_status_table [EXTRACTED 0.85]
- **Three-arm VS Code parity benchmark** — asama10_vscode_arm, asama10_tile_chat_arm, asama10_tile_loop_arm, scripts_parity_vscode_mjs, scripts_bench_scenarios_mjs, asama10_deterministic_quality_check [EXTRACTED 0.90]
- **Per-request fixed load in user environment** — asama10_fixed_load, asama10_skill_listing, asama10_plugin_mcp_instructions, asama10_global_claude_md, asama10_dynamic_prompt_sections [EXTRACTED 0.95]

## Communities

### Community 0 - "Community 0"
Cohesion: 0.02
Nodes (191): emit(), allJs(), provisionBenchEnv(), frameDelayMs(), getGifFrames(), planGif(), pump(), status() (+183 more)

### Community 1 - "Community 1"
Cohesion: 0.02
Nodes (109): areaBetween(), badge(), buildLaptop(), Character, addParentRoad(), commitRoads(), distance(), isCoordinate() (+101 more)

### Community 2 - "Community 2"
Cohesion: 0.03
Nodes (123): Alternating runs (V, T, L, V, T, ...), Invalid round 3 (API error, rerun as r3b, marked invalid), checkBashCommand(), blockRanges(), blocksFromMarkdown(), counted(), finish(), isHeadingBlock() (+115 more)

### Community 3 - "Community 3"
Cohesion: 0.02
Nodes (128): Clean env (leaked CLAUDE* vars removed), Long sessions cost via context growth (~366K avg), Copying VS Code would make the tile pricier, VS Code efficiency is not token price (same CLI, price, 1h cache), Cost breakdown V - T = 0.0091 (cache write 53%, output 35%, cache read 11%), Deterministic quality check (bench.mjs --check-only), Dynamic system prompt sections, Effort high (VS Code) vs medium (tile): +25% output (+120 more)

### Community 4 - "Community 4"
Cohesion: 0.03
Nodes (79): render(), CalendarPage(), CalendarScreen(), CategoryManager(), FavoriteCard(), headingOf(), pageKeyOf(), previewOf() (+71 more)

### Community 5 - "Community 5"
Cohesion: 0.04
Nodes (78): measureTextItemH(), cardShell(), NoteCard(), NoteCardNarrow(), mdTileWidth(), measureMdCols(), parseMd(), MonthGrid() (+70 more)

### Community 6 - "Community 6"
Cohesion: 0.03
Nodes (52): BookCover(), bayLeft(), Bookshelf(), contentHeight(), measure(), previewSlot(), rowTop(), ShelfBook() (+44 more)

### Community 7 - "Community 7"
Cohesion: 0.04
Nodes (52): deleteAttachmentFile(), duplicateAttachmentFile(), attachmentNames(), blocksText(), clearClipboard(), deleteBlockFiles(), deleteContentFiles(), putOnClipboard() (+44 more)

### Community 8 - "Community 8"
Cohesion: 0.07
Nodes (58): call(), clearHabits(), createBoardNote(), createCategory(), createHabit(), createNote(), createNotebook(), deleteBoardNote() (+50 more)

### Community 9 - "Community 9"
Cohesion: 0.05
Nodes (32): ArrowLayer(), CanvasMesh(), a4MaxH(), buildInstaItem(), buildPasteItems(), copyImageToClipboard(), disposePoolAudio(), fetchImageBlob() (+24 more)

### Community 10 - "Community 10"
Cohesion: 0.09
Nodes (44): chat3 task (3 short chat turns), api(), checkChange(), checkChat3(), checkTeamTodo(), checkTodoApi(), checkTodoApiPlus(), cleanBenchProjectDir() (+36 more)

### Community 11 - "Community 11"
Cohesion: 0.06
Nodes (32): /api/library/attachments, attachmentUrl(), chooseFile(), clipboardHasImage(), cropAttachmentImage(), fileAttachment(), imageAttachment(), imageSize() (+24 more)

### Community 12 - "Community 12"
Cohesion: 0.07
Nodes (35): AgentCrew(), doorPoints(), DoorPlane(), doorWorldPos(), base(), clip(), crewReducer(), describeTool() (+27 more)

### Community 13 - "Community 13"
Cohesion: 0.05
Nodes (21): useClipboardBlocks(), DocText(), subscribe(), useRawMarkdown(), drawColorOf(), drawWidthOf(), parseStrokes(), segmentDistance2() (+13 more)

### Community 14 - "Community 14"
Cohesion: 0.08
Nodes (26): LiveDocText(), pointAt(), RawDocText(), signature(), UnitInput(), wrapperStyle(), writeSelection(), childLists() (+18 more)

### Community 15 - "Community 15"
Cohesion: 0.06
Nodes (37): all-books: Home = Seyir Defteri Library, Drawing Mode (pen/eraser/select), Pano corkboard tab (/pano), Responsive shelf bays (2D grid), RN to Web Component Mapping, Routes: / library, /worlds, /notebook?id=, Seyir Defteri mobile app (Expo/RN source), Per-phase verification: lint, build, isolated DB smoke (+29 more)

### Community 16 - "Community 16"
Cohesion: 0.1
Nodes (22): BottomBar(), Column(), initialValue(), pad(), TimeMenu(), DocumentBar(), Pushpin(), button() (+14 more)

### Community 17 - "Community 17"
Cohesion: 0.06
Nodes (9): parseDefterTile(), DefterTileMesh(), MediaOverlay(), parseDefter(), relTime(), SessionMesh(), SkillChatMesh(), TextureErrorBoundary (+1 more)

### Community 18 - "Community 18"
Cohesion: 0.15
Nodes (20): addWorktree(), commitAll(), diffSince(), dropMediaWorktrees(), ensureRepo(), git(), gitAvailable(), head() (+12 more)

### Community 19 - "Community 19"
Cohesion: 0.13
Nodes (18): activeIntervals(), collectVscode(), dur(), jsonlFiles(), k(), print(), readTranscript(), slug() (+10 more)

### Community 20 - "Community 20"
Cohesion: 0.16
Nodes (16): Courier, seeded(), strokePaths(), connect(), evaluate(), findChrome(), flag(), launch() (+8 more)

### Community 21 - "Community 21"
Cohesion: 0.1
Nodes (8): fmtUsage(), HarnessPanel(), Btn(), btnStyle(), fmtUsage(), MultiAgentBody(), MultiAgentControls(), ToolTags()

### Community 22 - "Community 22"
Cohesion: 0.11
Nodes (23): BASELINE — Faz 1 Ground Truth (optimizasyon öncesi), processedTotal Metriği (input+cacheWrite+cacheRead+output), --bare Erteleme Gerekçesi: OAuth kurulumu keychain okuyamaz, FAZ 2 — Cache-Prefix Sabitleme, Cache TTL Env (FORCE_PROMPT_CACHING_5M / ENABLE_PROMPT_CACHING_1H), --exclude-dynamic-system-prompt-sections (6 spawn noktası), Rol Bazlı Tool Kısma (roomchat/review tool setleri), Idle ↔ TTL Hizalama (1H → 30 dk idle, 5M → 15 dk) (+15 more)

### Community 23 - "Community 23"
Cohesion: 0.14
Nodes (18): askCount(), buildChangePlanPrompt(), classifyChangeScale(), directRoundSpec(), empty(), ensureBase(), fmDescription(), lastRound() (+10 more)

### Community 24 - "Community 24"
Cohesion: 0.16
Nodes (11): EditModal(), shade(), fitStickyText(), getMeasurer(), largestFit(), measurable(), normalizeStickyText(), parseStickyContent() (+3 more)

### Community 25 - "Community 25"
Cohesion: 0.22
Nodes (3): ContextCard(), hashIndex(), WorldSelect()

### Community 26 - "Community 26"
Cohesion: 0.33
Nodes (6): insideFence(), lineEnd(), lineStart(), markdownEnter(), toggleLines(), toggleTask()

### Community 27 - "Community 27"
Cohesion: 0.22
Nodes (6): flatten(), normal_from(), Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s, Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur), Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı), tint_to()

### Community 28 - "Community 28"
Cohesion: 0.43
Nodes (7): askGoogleEmail(), ensureGoogleEmail(), getGoogleEmail(), isEmail(), isGoogleHost(), setGoogleEmail(), withAuthUser()

### Community 29 - "Community 29"
Cohesion: 0.48
Nodes (6): findChrome(), freePort(), playwrightMcpServer(), serveStatic(), startApp(), waitHttp()

### Community 30 - "Community 30"
Cohesion: 0.29
Nodes (1): SceneErrorBoundary

### Community 31 - "Community 31"
Cohesion: 0.29
Nodes (2): fmtQuota(), QuotaLine()

### Community 32 - "Community 32"
Cohesion: 0.33
Nodes (3): RoomNavHUD(), getAncestors(), getRootRoom()

### Community 33 - "Community 33"
Cohesion: 0.33
Nodes (3): BuildingDialog(), RoomPlacementDialog(), useCityRooms()

### Community 34 - "Community 34"
Cohesion: 0.4
Nodes (2): BoardGrid(), measure()

### Community 36 - "Community 36"
Cohesion: 0.53
Nodes (6): Focus Room Application, Hero Image - Isometric Room Layers, React JavaScript Library, React Logo SVG, Vite Logo SVG, Vite Build Tool

### Community 37 - "Community 37"
Cohesion: 0.5
Nodes (2): close_client(), send_frame()

### Community 38 - "Community 38"
Cohesion: 0.5
Nodes (2): decodeRole(), downscale()

### Community 56 - "Community 56"
Cohesion: 1.0
Nodes (2): modelLabel(), normalizeModel()

### Community 59 - "Community 59"
Cohesion: 1.0
Nodes (2): blockAtPoint(), rowRects()

### Community 90 - "Community 90"
Cohesion: 1.0
Nodes (1): Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)

### Community 91 - "Community 91"
Cohesion: 1.0
Nodes (1): Eşikli Regresyon-Guard Önerisi (bench --assert)

### Community 92 - "Community 92"
Cohesion: 1.0
Nodes (1): Rationale: Shelf* table prefix avoids collision with Category/Notebook

### Community 93 - "Community 93"
Cohesion: 1.0
Nodes (1): Rationale: snake_case API fields mirror mobile types

### Community 94 - "Community 94"
Cohesion: 1.0
Nodes (1): Rationale: library server code in module, not server.js monolith

### Community 95 - "Community 95"
Cohesion: 1.0
Nodes (1): Date-based ref (YYYYMMDD) for agenda

### Community 96 - "Community 96"
Cohesion: 1.0
Nodes (1): Rationale: embed library screen, do not copy

### Community 97 - "Community 97"
Cohesion: 1.0
Nodes (1): Rationale: canvas item is reference only; server unchanged

### Community 98 - "Community 98"
Cohesion: 1.0
Nodes (1): heldNotebook state

### Community 99 - "Community 99"
Cohesion: 1.0
Nodes (1): Decision: B with no held notebook shows warning only

## Knowledge Gaps
- **73 isolated node(s):** `Aydınlatmayı böl, tonu koru; ortalama parlaklık = target. Işık, görüntü cells=(s`, `Doygunluğu azalt, ortalama rengi hedefe taşı (dokudaki değişim korunur)`, `Parlaklığı yükseklik sayıp Sobel ile OpenGL normal haritası (y yukarı)`, `/api/slide-from-path Keyfi Dosya Okuma Açığı`, `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)` (+68 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Community 30`** (7 nodes): `App()`, `SceneErrorBoundary`, `.componentDidCatch()`, `.constructor()`, `.getDerivedStateFromError()`, `.render()`, `App.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 31`** (7 nodes): `contextUsageOf()`, `contextWindowOf()`, `fmtQuota()`, `fmtTokens()`, `QuotaLine()`, `QuotaLine.jsx`, `quotaFormat.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 34`** (6 nodes): `BoardGrid()`, `clamp()`, `measure()`, `slotLeft()`, `slotTop()`, `BoardGrid.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 37`** (5 nodes): `terminalPty.py`, `close_client()`, `request_shutdown()`, `send_frame()`, `stop_shell()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 38`** (5 nodes): `decodeRole()`, `downscale()`, `encodeRole()`, `frameName()`, `gifFramesWorker.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 56`** (3 nodes): `modelLabel()`, `normalizeModel()`, `models.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 59`** (3 nodes): `blockAtPoint()`, `rowRects()`, `geometry.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 90`** (1 nodes): `Multer Dosya Adı Sanitizasyonu (path traversal düzeltmesi)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 91`** (1 nodes): `Eşikli Regresyon-Guard Önerisi (bench --assert)`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 92`** (1 nodes): `Rationale: Shelf* table prefix avoids collision with Category/Notebook`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 93`** (1 nodes): `Rationale: snake_case API fields mirror mobile types`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 94`** (1 nodes): `Rationale: library server code in module, not server.js monolith`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 95`** (1 nodes): `Date-based ref (YYYYMMDD) for agenda`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 96`** (1 nodes): `Rationale: embed library screen, do not copy`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 97`** (1 nodes): `Rationale: canvas item is reference only; server unchanged`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 98`** (1 nodes): `heldNotebook state`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 99`** (1 nodes): `Decision: B with no held notebook shows warning only`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `join()` connect `Community 0` to `Community 1`, `Community 2`, `Community 3`, `Community 4`, `Community 5`, `Community 6`, `Community 7`, `Community 9`, `Community 10`, `Community 11`, `Community 12`, `Community 13`, `Community 14`, `Community 16`, `Community 18`, `Community 19`, `Community 20`, `Community 21`, `Community 23`, `Community 24`, `Community 26`, `Community 29`, `Community 33`?**
  _High betweenness centrality (0.238) - this node is a cross-community bridge._
- **Why does `test()` connect `Community 2` to `Community 0`, `Community 1`, `Community 3`, `Community 4`, `Community 5`, `Community 9`, `Community 10`, `Community 11`, `Community 14`, `Community 17`, `Community 18`, `Community 19`, `Community 23`, `Community 28`?**
  _High betweenness centrality (0.074) - this node is a cross-community bridge._
- **Why does `call()` connect `Community 8` to `Community 1`?**
  _High betweenness centrality (0.067) - this node is a cross-community bridge._
- **Are the 155 inferred relationships involving `join()` (e.g. with `unlinkUploads()` and `copyUpload()`) actually correct?**
  _`join()` has 155 INFERRED edges - model-reasoned connections that need verification._
- **Are the 77 inferred relationships involving `test()` (e.g. with `checkBashCommand()` and `bumpAgentWork()`) actually correct?**
  _`test()` has 77 INFERRED edges - model-reasoned connections that need verification._
- **Are the 68 inferred relationships involving `replace()` (e.g. with `diskName()` and `stickyContent()`) actually correct?**
  _`replace()` has 68 INFERRED edges - model-reasoned connections that need verification._
- **Are the 54 inferred relationships involving `test()` (e.g. with `checkBashCommand()` and `stickyContent()`) actually correct?**
  _`test()` has 54 INFERRED edges - model-reasoned connections that need verification._