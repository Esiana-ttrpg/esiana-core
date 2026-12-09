# Changelog

## Unreleased

### Changed

- Updated the Node 26 toolchain to pnpm 12.27.0, including Docker and contributor setup.

### Added

- Incremental campaign backups with content fingerprints, optional archive sharding, and restore from a full backup plus its delta chain. Full ZIP exports remain the default and stay compatible with `esiana-campaign-backup-v2`.
- Extreme Archive synthetic run (10,000 wiki pages): full archive 2.91 MiB in 5.9 s, incremental archive 0.80 MiB in 6.0 s after a one-page edit, peak RSS 175 MiB. Keep the prior full backup; incremental archives are not restorable alone.
- OPDS 2.0 campaign reading with default-off public and personal catalogs, recruitment listings, and shared page descriptions and lore through HTML and Readium Web Publication manifests.
- Isolated reader credentials in Developer Keys, administrator route controls, individual and bulk revocation, and audited instance-wide revocation. Account deletion invalidates reader credentials immediately.
- Reader connection and manual Thorium acceptance instructions in the documentation repository. First-hand reader acceptance remains a release check.

## [1.10.0] - Unreleased

### Added

- **Yearly Wrapped** ? Explore a personalized annual retrospective of your creative activity, with story slides, a year archive, and an optional seasonal invitation. Coverage is identified when historical data is incomplete; writing coverage for 2026 begins in November.
- **Wrapped Sharing** ? Download a share card as a PNG or share it on supported devices. Publishing a Wrapped edition to your public profile is optional and can be reversed; published editions remain frozen until republished.
- **Personal Statistics** ? Explore writing, worldbuilding, maps, chronology, sessions, and participation across accessible campaigns, with activity visualizations and a personal statistics export.
- **Wiki Editor** ? Added task lists and collapsible details to the rich-text editor.

### Improved

- **Wiki Editor** ? Updated Tiptap packages and refined toolbar layout, mobile responsiveness, accessibility, and link editing.
- **Campaign Visibility** ? Expanded audience controls and previews for campaign content, including Adventures and Characters, with more consistent visibility across wiki and graph views.
- **Workspaces** ? Refined headers, navigation, filtering, loading and error states across maps, chronology, wiki, downtime, progression, and other campaign hubs.
- **Campaign Creation** ? Improved mobile and desktop layouts and date and time inputs in the campaign wizard.
- **Downtime** ? Expanded resource management and refined project permissions.

### Fixed

- Improved Party audience handling in adventure previews, references, session rosters, and related campaign views.
- Added build dependencies for the production SQLite driver when a prebuilt binary is unavailable in the Docker build.

### Database

- Eight migrations add writing contributions and sessions, map and chronology authorship, Wrapped snapshots and publication settings, and OPDS controls and revocation auditing. Schema migrations run at startup; maintainers should review them and verify upgrades on both supported database providers before tagging.

## [1.9.0] - 2026-11-01

### Added

- **Session Recordings** — Attach resumable multi-file audio to Session Notes, play it as one timeline, add chapters from the current position, and edit or import transcripts (text, SRT, WebVTT, or native JSON) with revision history. New recordings require an explicit privacy acknowledgement. Uploads are enabled by default; automated transcription stays off until a provider is configured and granted.
- **Processing Providers** — Administrators can connect Whisper-compatible or OpenAI-compatible transcription endpoints, grant selected campaigns and models, and review content-neutral usage. No models, GPUs, or worker services are bundled. Campaign managers see permitted providers without receiving credentials or endpoints.
- **Safety & Privacy** — Campaign members can open a private request conversation from User Settings or Campaign Settings. Requests never rewrite wiki, recordings, or transcripts; they stay out of search, feeds, exports, and plugin projections.
- **Chronology Workspace** — Calendar, Timeline, Eras, and Campaign Feed now share one historical workspace, with linked inspection, exact occurrence URLs, and consistent unavailable-state handling across views.
- **Visual Timeline** — Browse history on clock tracks with era regions, duration bars, pan and zoom, dense-event clusters, and optional comparison of aligned calendars against a reference clock.
- **Historical Eras** — Open a period's wiki overview, sampled defining events, and native date bounds, then jump into Timeline in native or comparison mode.
- **Campaign Feed** — Read the campaign's recorded story from sessions, chronology, downtime, faction history, and applied world-development, grouped by in-world date. The feed projects existing records; it does not invent new ones.
- **Event Importance & Categories** — Mark events Notice, Minor, or Major, set campaign defaults for manual, downtime, and progression events, and manage category icons, order, and defaults.
- **Event and Era Pages** — Chronology records can link optional wiki pages. Events and eras have their own directories, stable slugs, and authored-page workspaces without creating a second document system.
- **Campaign Home** — Role-based starting layouts plus session follow-up, announcements, Needs Your Attention, map and page spotlights, Quick Links (including external resources), and an optional statistics widget. Saved layouts keep their existing choices.
- **Campaign Statistics** — A dedicated view of authorized record counts (completed sessions, page activity, chronology totals, and current-state wiki metrics) rather than estimated play time.
- **Public Access** — Instance-level sign-in and registration controls, optional footer links for signed-out visitors, public campaign previews, and campaign discoverability (private or public).
- **Campaign Permissions** — A role-based capability matrix now covers collaboration, audio upload, chapters, transcripts, and related campaign access. Previous contributor / chapter / transcript AND-gates migrate into role grants without expanding access.
- **Map Editor Tools** — Selection overlay and additional editing interactions for map canvases, with more reliable fullscreen viewing.

### Improved

- **Campaign Settings** — Rebuilt settings navigation, including a clearer Access section and a compact mobile tab dropdown.
- **Characters** — The hub is labeled Characters rather than Campaign Cast. Toolbars, page management, portfolio actions, and mobile section selection are simpler and more consistent.
- **Calendar** — Resized and redesigned the chronology calendar so month, day agenda, and dialogs fit the shared workspace.
- **Maps** — Fullscreen map viewing no longer exits when other dialogs open, and drawing/selection tools keep keyboard focus.
- **API Tokens** — Existing read/write scopes now authenticate Character Portfolio, Character Profile/media, My Sessions, and recording-upload clients. Account security routes remain session-only.
- **Admin Sidebar** — Discord and Reddit community links, with documentation URLs pointed at the current docs site.
- **Documentation** — Self-hosting, chronology, session-audio, safety, and dashboard docs updated for this release.

### Changed

- Recording uploads default to enabled globally and per campaign; explicit disabled settings are still respected. Transcription remains opt-in.
- **Require sign-in** defaults to on for the instance. Operators who want anonymous browsing of public campaigns must turn this off in Administration and set those campaigns to Public.
- TipTap packages upgraded to **3.32.0**.
- Prisma ORM upgraded to **7.10.1** (`prisma` + `@prisma/client`; `@prisma/adapter-better-sqlite3` 7.10.1).
- Frontend toolchain: **Vite 8.3.5**, Vitest 5.0.5, TypeScript **7.0.2**.
- Other notable upgrades: Express 5.3, dotenv 18, undici 8, lucide-react 1.62, react-grid-layout 2.x, i18next 26.5, `@xyflow/react` 12.12, nginx `>=1.30.6` in the Docker image.
- OpenAPI specification synchronized with recordings, providers, safety/privacy, chronology documents, public access, and dashboard routes.

### Fixed

- SQLite migration deploy uses disposable normalized copies so a failed cleanup no longer rewrites repository schema files; portfolio import recovery is portable across database providers.
- Backup restore stages ZIP extraction on the uploads volume, consumes restore upload IDs once, removes partial exports on failure, and keeps retry keys on plain HTTP. Recording clones preflight source media and clean up incomplete destinations.
- Upload path validation rejects unsafe expressions. Chunk and cancellation routes inherit mutation rate limits without double-charging the expensive-operation budget.
- Processing providers reject mapped IPv4 and literal IPv6 link-local destinations. Transcript bodies are authorized and size-limited before parsing; segment ends are clamped to measured file duration.
- Wiki personal pins no longer refetch in a way that dropped loading state or allowed duplicate toggles.
- Profile text, recruitment copy, and social links are sanitized more strictly (including unsafe URL schemes).
- Event page routing, chronology deep links, and truncated era coverage notices no longer strand the workspace on a missing or filtered occurrence.

### Security

- Hardened upload path handling, HTML/snippet sanitization, and user-display escaping.
- Docker nginx floor raised to 1.30.6; grouped dependency security updates including `undici` 8.

### Database

Schema migrations apply automatically before the API starts: PostgreSQL via `prisma migrate deploy`, SQLite via the existing normalized deploy script **without resetting the database**. The process does not start against an outdated schema.

Event and Era wiki ownership is backfilled once at startup (`Campaign.chronologyWorkspacesInitialized`). Existing document IDs, content, permissions, citations, and associations are preserved. Restart retries any incomplete campaign; later startups skip campaigns that already completed. Wiki and search paths keep a defensive repair only while a campaign is still unclaimed.

- `20261009120000_event_importance_and_chronology_settings` — event importance plus `ChronologySettings`.
- `20261026120000_session_audio_processing` — recordings, processing connections, grants, jobs, and storage metadata.
- `20261027120000_asset_upload_idempotency` — persistent upload retry keys.
- `20261027130000_recording_file_asset_no_action` — recording-file assets no longer cascade-delete on campaign cleanup of referenced media.
- `20261028120000_recording_consent` — recording privacy acknowledgement timestamp.
- `20261028120000_safety_privacy` — Safety & Privacy eligibility, requests, and messages.
- `20261030120000_chronology_documents` — optional event/era wiki links and `ChronologyRoute` slugs.
- `20261031120000_default_event_categories` — category icons, sort order, and initialization flag.
- `20261101010000_instance_require_login` — `SystemSetting.requireLogin`.
- `20261101020000_footer_show_to_unauthorized` — optional signed-out footer.
- `20261101030000_audio_contributor_role_grants` — folds prior audio contributor gates into role grants.
- `20261101140000_chronology_workspaces_initialized` — one-time chronology wiki-workspace backfill flag.

Existing event wiki pages named `event-<id>` are linked in place. The optional `pnpm --dir backend db:migrate:chronology-workspaces` command remains a retry hatch; it is not required for upgrade.

## [1.8.0] - 2026-10-06

### Added

- **Hirelings** — Characters can now hire and manage NPCs through Downtime, including assignments, compensation, relationship status, and quick access to their character pages.
- **Character Portfolio** — Keep characters on your user profile outside of an individual campaign and track the campaigns they belong to.
- **Session Calendar** — View upcoming sessions in a dedicated calendar, manage campaign schedules, skip sessions when needed, and subscribe to your session calendar from external calendar apps.
- **Timeline Eras** — Organize campaign timelines into named, reorderable eras with their own date ranges.
- **Character and Location Trajectories** — Track how characters and locations are expected to develop over time alongside existing world-development tools.
- **Haven Spaces** — Havens now correctly support spaces for organizing and describing the different areas within a party's home or base.
- **Dashboard Widgets** — Added Description, Text, and Haven/Downtime widgets for more customizable campaign dashboards.
- **Keyboard Shortcuts** — Optional campaign navigation shortcuts can now be enabled from user settings.

### Improved

- **Global Home** — Fixed layout, sizing, and presentation issues across the redesigned Campaign Home, including artwork previews and campaign content cards.
- **Session RSVP** — Improved RSVP visibility and behavior so upcoming-session attendance is easier to see and manage.
- **Session Notes** — Improved session-note presentation, added all-session note aggregation, clearer error handling, and note word counts in the sidebar.
- **Maps** — Improved timeline date selection, added fullscreen viewing, and refined keyboard behavior while drawing on maps.
- **World Development** — Expanded trajectories and development tools for characters, locations, and factions, with clearer context and ordering.
- **Adventure & GM Workspaces** — Refined navigation and organization across Adventure, Progression, and related GM tools.
- **Command Palette** — Expanded navigation and Workshop integration and improved its behavior alongside keyboard shortcuts.
- **Session Scheduling** — Improved schedule management, session status displays, game-system and membership context, and handling for skipped sessions.
- **Plugin Management** — Improved runtime compatibility checks and handling of plugin downloads and redirects.

### Fixed

- Fixed Global Home layout and artwork-preview issues.
- Fixed map title capitalization and timeline-related map behavior.
- Fixed several session-note presentation and error-handling issues.
- Fixed assorted navigation, sizing, and interface regressions.

## [1.7.0] - 2026-10-01

### Added

- **Search ranking and grouping (Pass 6)** — within-tier ranking signals (title specificity, type prior on non-exact name tiers, recency, occurrence density), portable fuzzy name matching (OSA edit distance over `titleNorm`/`aliasText`), entity dedupe, and server-shaped result sections (best match, collapsed mentions, capped type groups). Optional `explain=1` diagnostics. Ranking regressions are covered by golden scenarios separate from Pass 5 retrieval.
- **Indexed Global Search (Pass 5)** — derived `SearchIndexDocument` projection with PostgreSQL `tsvector`/GIN candidate retrieval (portable multi-token LIKE over the same table on SQLite). Replaces the single-token `LIMIT 200` base-table LIKE prefilter. Write-path upserts, campaign rebuild on import/clone/restore, `pnpm bench:search`, and `backend/scripts/backfillSearchIndex.ts`. Authorization, ranking, and response shape are unchanged.
- **Command palette** — type `>` in campaign search (or Ctrl/Cmd+Shift+P) to run permission-aware Core commands: create all CreatePageModal codex types (characters, bestiary, ancestries, organizations, locations, objects, families, rules/resources) derived from workspace route `createVia`, plus session notes; jump to Sessions, Timeline, Developments, and Settings; advance campaign time; and edit or copy a link to the current page.
- **Scoped API tokens** — Developer API keys can be created with full account access (legacy empty scopes) or selected permissions for campaigns and plugins; active keys show their scope set in Settings.
- **Plugin content sync** — Plugins can browse and synchronize supported campaign collections (wiki pages and related kinds): list/get/create/update with pagination, modification-time filters, and revision conflict checks. Deletes are not supported.
- **Plugin navigation surfaces** — Plugins can register App Home cards, header (Puzzle) pages, and campaign sidebar items against a single `registerPage` destination in global or campaign context; uninstall removes related sidebar entries.
- **HTTP Basic plugin connections** — Connection providers may use username/password Basic auth; credentials are encrypted at rest and never exposed to plugins. Admin UI shows separate username and password fields.

### Changed

- TipTap packages upgraded to **3.31.4** (aligned direct deps; transitive `@tiptap/core` included).
- Prisma ORM upgraded to **7.10.0** (`prisma` + `@prisma/client` locked together). Driver adapters (`@prisma/adapter-pg` / `@prisma/adapter-better-sqlite3`), `prisma.config.ts`, and `createPrismaClient()` are required; Dependabot ignores major bumps for both Prisma packages. Docker images retain `prisma.config.ts` and verify the generated client via `createPrismaClient`.
- OpenAPI specification synchronized with search index, plugin content sync, Basic connections, and related routes.
- Dependency updates including security-group bumps (`dompurify`, `openid-client`, `jszip`, and others).

### Fixed

- Plugin install from GitHub Raw manifests accepts `text/plain` only from `raw.githubusercontent.com` (other hosts still require JSON MIME types).
- Nightly workflow no longer treats missing or unresolved version tags as valid when deciding whether to build or advance the moving `nightly` tag.

### Database

- Migration `20260930140000_search_index_document` — adds `SearchIndexDocument` (tiered searchable text + optional PostgreSQL `tsvector` columns with GIN indexes).

Apply migrations (and optionally run `backend/scripts/backfillSearchIndex.ts` for existing campaigns) before relying on indexed search.

## [1.6.0] - 2026-09-30

### Added

- **Campaign search** — Search wiki content by title, aliases, metadata, custom fields, and body text with ranked, highlighted results; open with the search button or Ctrl/Cmd+K, keyboard navigation, and recent searches. Query syntax supports quoted phrases, `-excluded` terms, and `type:`, `in:`, `from:`, `after:`, `before:` filters with value suggestions and removable filter chips. Results respect wiki visibility and may include eligible plugin content.
- **Outgoing webhooks** — Campaign-scoped webhook endpoints under Campaign Settings → Integrations with a versioned public event catalog, per-endpoint subscriptions, encrypted signing secrets (one-time display, rotation), timestamped HMAC-SHA256 signatures, HTTPS-only SSRF-safe delivery, bounded restart-safe retries, automatic suspension after repeated failures, delivery history, test deliveries, and manual redelivery.
- **Discord integration** — First-party Discord destinations (multiple per campaign) with encrypted webhook URLs, an explicit Discord event catalog, typed embed formatting, Discord rate-limit handling, health state, delivery history, and test messages.
- **Campaign WebSockets** — `GET /api/campaigns/{campaignHandle}/ws` alongside the existing SSE stream, sharing authorization, visibility filtering, redaction, and membership-revocation handling. Separate realtime session protocol for presence, cursor, and typing messages that never enters external event subscriptions.
- **Session Notes attendance** — Notes / Attendance / Recaps tabs; Attendance shows which members have notes per session, respects session visibility, and marks the latest visible session as Current. Recaps is marked coming soon.
- **Entity pages and custom fields** — Page management (create, duplicate, reorder, rename, hide, remove tabs) extended from characters to locations, organizations, bestiary, ancestries, families, and quests via entity-neutral API routes. Custom fields can be created, renamed, reordered, moved between pages, and deleted, with persisted ordering and core/plugin/API/custom provenance protections.
- **Character masthead identity** — Restored editable identity and lineage details (ancestry, home, primary family, birth and death dates), affiliation and tags under World context, and temporal status in the character masthead.
- **Request rate limiting** — Named policies (`authenticated`, `mutation`, `expensive`, `public`, `admin`, `api-key`) applied across the API with `Retry-After` on limited responses. Configured via `RATE_LIMIT_*` environment variables (see `backend/.env.example`); only the in-memory store is supported. Limits do not change authentication or authorization.
- Scheduled nightly builds for `develop`: moving `nightly` Git tag, multi-arch images tagged `nightly` and `nightly-YYYYMMDD-<shortsha>` on GHCR and Docker Hub, skip when unchanged, and tag advance only after a successful publish.

### Changed

- Package `engines.node` is `>=26.0.0` (was `>=22.10.0`), matching the only tested runtime (CI `setup-node` and Docker `node:26-alpine`).
- OpenAPI specification synchronized with the new search, webhook, Discord, WebSocket, entity-page, and rate-limit routes.

### Fixed

- Search filters: author and date filters follow consistent matching rules; unresolved author names return no results; `type:` in the query takes precedence over the selected search tab.
- Search dialog focus trap.

### Database

- Migration `20260927120000_entity_field_order` — adds `CharacterField.displayOrder`.
- Migration `20260927180000_campaign_webhooks` — adds `WebhookEndpoint` and `WebhookDelivery`.
- Migration `20260927190000_campaign_discord` — adds `DiscordDestination` and `DiscordDelivery`.
- Migration `20260927200000_encrypt_webhook_urls` — renames `WebhookEndpoint.url` to `urlEnc`; application startup completes the data migration using the configured secret-box key.

Apply migrations before enabling webhook or Discord integrations.

## [1.5.0] - 2026-09-26

### Added

- **Campaign event stream (SSE)** — Authenticated, campaign-member-scoped `GET /api/campaigns/{campaignHandle}/events` with a canonical versioned event envelope for wiki pages, campaign time, timeline events, developments, and characters; the wiki tree refreshes live on changes and events are re-dispatched to browser consumers and plugins.
- **Character pages, fields, and appearance** — Core, custom, and plugin-provided character tabs (reorder, rename, hide, duplicate, manage); representation-independent `CharacterField` persistence and APIs with typed plugin field declarations; masthead with identity, appearance, title, and visibility; appearance selection in the URL, inheritance indicators, and revert controls. Pages, fields, and plugin page data are included in backup/export and restore.
- **API provenance** — `API` origin alongside `CORE`/`CUSTOM`/`PLUGIN` for pages and fields created through API tokens, with source identification and a warning when deleting API-created pages.
- **Source references and provider search** — Versioned `SourceReference` codec, source-provider registry with campaign authorization and permission gating, `/source` command and toolbar picker, citation rendering and popover, and plugin capability for searchable sources.
- **Plugin connections** — Campaign- and user-owned encrypted connection records; OAuth 2 authorization-code + PKCE, API-key, and static bearer connections; backend-only authenticated fetch restricted to declared origins with SSRF checks; admin OAuth client configuration.
- **Developments page** — Pending developments as primary focus, compact World Development status, Apply / Edit / Dismiss actions, direct Advance Time, and sparse-campaign guidance.

### Fixed

- SSE events are filtered per subscriber by wiki, chronology, and role visibility; streams close on membership or permission changes; heartbeats revalidate membership.
- `WikiPage.updatedAt` is no longer backdated by temporal-import metadata; alias changes touch the parent page.
- Plugin registry default resolves to `https://github.com/Esiana-ttrpg/community-plugins/registry.json`; branchless GitHub URLs follow the default branch.
- Campaign snapshot prompts to set current campaign time when the world date is unset.
- New and Duplicate Campaign wizards keep header, step navigation, and actions reachable on constrained-height viewports.

### Database

- Migration `20260924120000_plugin_connections` — adds `PluginOAuthClient`, `PluginConnection`, and `PluginConnectionAuthState`.
- Migration `20260925120000_character_page_tabs` — adds `CharacterPageTab` and `PluginCharacterPageState`.
- Migration `20260925160000_character_fields` — adds `CharacterField`.
- Migration `20260926120000_api_character_provenance` — adds `apiSourceId` / `apiSourceName` to `CharacterPageTab` and `CharacterField`.

## [1.4.3] - 2026-09-22

### Added

- Complete OpenAPI 3.1 contract coverage for the backend API, with route-inventory tooling and public YAML/JSON specifications under `/api/docs`.

### Fixed

- Campaign assets accept bearer authentication as well as session authentication.
- Campaign dashboard navigation no longer shows stale hero artwork from the previously viewed campaign.
- Campaign presentation tagline edits remain stable, and duplicate headline/tagline text is suppressed on campaign cards.
- Recruitment lobbies distinguish real-world party size from open recruiting seats and display the campaign host separately.
- Theme switching preserves the active theme profile and correctly reapplies its surface tokens.
- Wiki formatting toolbar actions preserve the editor selection so inline and block formatting applies to the intended text.
- OpenAPI documentation and raw specification routes resolve correctly in production builds.

### Removed

- Wiki page templates as a parallel structure system: unused `Template` table, create/layout no longer accept a client `templateType` to choose page structure, and user-facing template-type chips. Module create flows and generic Pages remain.

### Database

- Migration `20260814190000_drop_wiki_page_templates` — drops unused `Template` table.

## [1.4.2] - 2026-08-14

### Fixed

- Backend no longer loads jsdom/undici at startup; tag-icon SVG sanitization uses DOMPurify with Linkedom so Docker on Node 20 (v1.4.0) and Node 26 does not crash with `webidl.util.markAsUncloneable is not a function`.

### Changed

- Production dependencies: TipTap 3.30, React 19.2.8, nodemailer 9, dotenv 17, sharp 0.35, and related patches. Slack integration icon uses Font Awesome (`FaSlack`) because Simple Icons dropped `SiSlack` in react-icons 5.7. Skipped Prisma 7, lucide-react 1, react-grid-layout 2, and react-resizable 4.
- Docker build and runtime images use `node:26-alpine` (was `node:20-alpine`); the build stage installs `pnpm@9.15.9` via npm because Node 26 no longer bundles Corepack. Closes [#82](https://github.com/Esiana-ttrpg/esiana-core/issues/82).
- Package `engines.node` is `>=22.10.0`; CI `setup-node` uses 26 to match Docker.

## [1.4.0] - 2026-08-14

### Added

- **Journal — Library + Planner** — Narrative publishing surface: a **Library** archive of released publications and a capability-gated (`JOURNAL_PLANNER_ACCESS`) **Planner** for drafts, release conditions, and recurring series. Release rules are a nestable `ALL`/`ANY` DSL over chronology, narrative, discovery, downtime, and reputation; comparison operators and envelope support; lazy resolution on Journal load and time-advance (no scheduler).
- **Workshop writing workspace** — Dedicated writing workspace, expanded formalize targets, and lore/biography tab architecture for entity writing.
- **Wiki admonitions** — Semantic TipTap callouts with neutral styling.
- **Markdown / print / ASCII export** — Campaign lore export to Markdown, print, and ASCII.
- **Campaign wizard expansion** — Location and scheduling steps in New Campaign Wizard.
- **Unified Adventure board** — Adventure hub on `CategoryHubShell` with typed create flows.
- **Wiki editor shell** — Unified editor shell, page transform, and page settings (inspector removed).
- **In-app docs links** — Contextual “learn more” links on GM surfaces (plugins, maps, discovery, world advance, campaign wizard, admin) pointing at the public docs wiki.

### Changed

- **Character, location, and quest shells** — Writing-first character editing; location and quest hub shells aligned with category hubs.
- **Quest/arc visibility** — Lifecycle separated from wiki ACL.
- **Legacy `templateType`** — Removed leftover entity template-type usage.
- **Visual theme** — Theme and visual polish across campaign surfaces.
- **Dead-code cleanup** — Removed orphaned hub/dashboard stubs, unused aliases, and retired generator surfaces.
- **Agent context** — Reduced agent guidance to current-decision docs (`AGENTS.md` and companions).
- **OIDC sessions** — Session version and nonce on OIDC auth state; related rate limits.

### Fixed

- Campaign settings auth typing for `gameSystem` fields.
- Character overview requires non-null `campaignNow`.
- Workshop draft API rate limit and CI build errors.
- Wiki page transform `actorRole` typing.

### Database

- Migration `20260703120000_journal_publications` — adds `JournalPublication`, `JournalSeries`, and `JournalReleaseReceipt` (Prisma-portable, inline FKs for dual-engine).
- Migration `20260730120000_journal_publication_tags` — adds `JournalPublication.tags`.
- Migration `20260730130000_journal_summary_series_owner` — adds `JournalPublication.summary` and `JournalSeries.createdByUserId`.
- Migration `20260731180000_oidc_session_version_nonce` — adds `User.sessionVersion` and `OidcAuthState.nonce`.

## [1.3.0] - 2026-06-30

### Added

- **Campaign Home briefing widgets** — Narrative-first Campaign Home with world events, recent entities, faction conflict, and quick utility navigation; tighter layout and customizable widget grid.
- **Unified workspace toolbar** — Shared `WorkspaceActionBar` / `CategoryIndexToolbar` across category hubs (characters, organizations, bestiary, quests, maps, tags, and more) with consistent Refine · Sort · View · Create placement.
- **Writing stats (Phases 1–2)** — Creator attribution, profile activity feed, campaign world snapshot, contributor rollups, and period-accurate word deltas backed by daily writing rollups.
- **Campaign integrations** — Chat and tabletop integration links on campaigns and recruitment lobby; settings editor for external tool URLs.
- **Account navigation** — Campaign switcher moved into account dropdown; localized account nav strings.

### Changed

- **Workspace header vocabulary** — Unified hub count hints, breadcrumb policy, and display typography (`META_*` / `TYPE_DISPLAY` roles) across campaign surfaces.
- **Experience doctrine** — Audit artifacts, scorecard, and convergence backlog for ongoing UX alignment.

### Fixed

- **Campaign creation** — Return 400 when a campaign name cannot produce a handle; linear handle normalization to avoid ReDoS.
- **Campaign cover ingest** — Ingest cover image after the campaign creation transaction commits.
- Profile stats TypeScript and i18n key alignment; `displayName` fallback on creator stats overview.

### Database

- Migration `20260627120000_campaign_integrations` — adds `Campaign.campaignIntegrations` JSONB.
- Migration `20260629120000_user_writing_daily_rollup` — adds `UserWritingDailyRollup` and activity indexes for stats rollups.

## [1.2.0] - 2026-06-21

### Added

- **Kanka JSON import** — New Campaign Wizard path for Kanka exports: character field mapping, HTML-to-Markdown, mention resolution, maps, campaign banner, and idempotent re-import. Closes [#98](https://github.com/Esiana-ttrpg/esiana-core/issues/98).
- **Wiki markdown import** — Paste or upload Markdown when creating a wiki page from the create-page modal. Closes [#80](https://github.com/Esiana-ttrpg/esiana-core/issues/80).
- **UI locale foundation (i18n)** — Domain-first translation tree, `User.uiLocale` preference, and phased migration of shell, workspace chrome, notifications, and community locale infrastructure (Phases 1–4).
- **Plugin registry provenance** — Registry-backed catalog with provenance model; core no longer vendors community catalog packages. Admin plugin table + inspector, Plugin Sources drawer, and discovery catalog with hide-installed filter.
- **Content pack campaign cover** — Campaign cover image from content pack `campaign.json` (`coverImageAssetId`).
- **Admin update visibility** — Surface core update availability in System Config (from `main` delta).

### Changed

- **AGENTS.md** — Consolidated agent policy and GitHub ruleset references.
- Plugin engine mismatch surfaced in admin UI; enable returns 409 when `engines.esiana-core` does not match.
- SQLite local dev: Prisma deploy wiring and documented engine paths.

### Fixed

- **Obsidian importer** — Route imports into typed wiki hubs. Closes [#78](https://github.com/Esiana-ttrpg/esiana-core/issues/78).
- **Workshop navigation** — Unblock leaving the Workshop section. Closes [#79](https://github.com/Esiana-ttrpg/esiana-core/issues/79).
- **Campaign visibility** — Unified campaign actor construction and private page access.
- **Sidebar collapse** — Full-height edge rail; widen rail and fix first-click toggle.
- Vite API proxy defaults to backend port 3001 for local dev.
- `ESIANA_CORE_VERSION` optional override; `backend/.env` wins over stale shell env.

### Database

- Migration `20260618120000_user_ui_locale` — adds `User.uiLocale` for UI locale preference.

## [1.1.0] - 2026-06-17

### Breaking

- **S3 storage** — Removed `@esiana/storage-s3` from the core monorepo and Docker image. Install the **`remote-object-storage`** community plugin under `PLUGINS_DIR` and enable it in Admin when using `STORAGE_PROVIDER=s3-compatible`. Closes [#86](https://github.com/Esiana-ttrpg/esiana-core/issues/86).

### Added

- **Admin live task queue** — Split active, scheduled, failures, and paginated history views so cron runs stop flooding the live table and failures get a dedicated attention surface. Closes [#76](https://github.com/Esiana-ttrpg/esiana-core/issues/76).

### Changed

- Slimmer Docker runtime image via `pnpm deploy`
- Docker startup banner and runtime metadata in entrypoint

### Fixed

- SSRF `networkFetch` boundary and CodeQL guards for outbound fetch
- Campaign wizard uploads and PostgreSQL category index queries
- Admin Sample Data nav hidden when `ENABLE_SAMPLE_DATA` is off
- CI and Docker build hardening (pnpm lockfile guard, Prisma client in deploy bundle)

Release history is published on [GitHub Releases](https://github.com/Esiana-ttrpg/esiana-core/releases).

Archived changelog (through v1.0.1): [docs/archive/changelog-through-1.0.1.md](docs/archive/changelog-through-1.0.1.md)
