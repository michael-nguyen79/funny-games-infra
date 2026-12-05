# Game release operations

## Configuration

Each game declares `.funnygames/game.json` and builds with paired `GAME_RELEASE_ID` / `GAME_BASE_PATH`. `games/registry.json` is the trusted repository mapping. The allowed output is `dist/`, except Ordinary Puzzles uses `dist-web/`.

Production GitHub environment secrets:

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`

Repository variable: `CLOUDFLARE_ACCOUNT_ID`.

Each credential has Object Read & Write access to exactly one production R2 bucket. Production environments allow only the exact default branch, not arbitrary branches or tags. No provisioning token, Workers token, DNS permission or account admin key is needed by game CI.

The Linux runner is pinned to Ubuntu 24.04 to remain compatible with locked Playwright versions; it does not follow ubuntu-latest image rollovers. Mah builds on Node 26. Godot adapters use pinned official 3.6.2, 4.7 or 4.7.2 editors, single-threaded Web templates and their existing native project settings. `tools/install-godot.mjs VERSION DIRECTORY` writes the verified editor path to `GODOT_BIN` in the Actions environment.

Cache only the installed `godot`, `._sc_` and required `editor_data/templates/` or `editor_data/export_templates/` paths. The installer rejects corrupted, extra or symlinked cache entries; exclude editor settings, logs and other runtime-generated data. Official archive and extracted-file checksums are pinned in `tools/godot-releases.json`.

## Build and release

1. PR/push checks source using the existing package manager and lockfile.
2. Build once with `/releases/{sha40}-{run-id}-{attempt}/` as the public base.
3. Freeze a manifest with sorted paths, MIME, cache policy, size, SHA-256, repository and originating build identity. Test exact-object hosting without a directory index or SPA fallback.
4. Upload only on a trusted production-branch push. Refuse any occupied release prefix; conditionally create assets, then HTML. Verify all public bytes and headers.
5. Run Chromium against the actual CDN game in a canonical-origin test frame without production credentials. Assert startup/gameplay and reject missing assets or external runtime dependencies.
6. Finalize with a report bound to the exact game, release, source and artifact digest. Recheck public files and conditionally create `release.json` last.

The ready entrypoint and artifact digest are the handoff to your existing portal. No portal source or catalog is changed by this repository. Old releases remain available; rollback selects an older compatible ready receipt.

## Retry behavior

A failed upload may leave a partial immutable prefix. Rerun **all jobs** to build a fresh run-attempt ID; never overwrite or resume a partial upload. If upload completed and only verification/finalization failed, rerunning those failed jobs may use the original complete build artifact. The originating build attempt is retained and must belong to the same GitHub run. Artifacts are uniquely named by originating release; browser reports include the verification attempt in their artifact name.

Never run `sync --delete`, delete published releases by age, or reuse a release ID for changed bytes. A versioned PWA stays pinned to its installed URL. Code rollback does not roll back save data.

The newer game workflows retain their large checked build bundles for one day to limit GitHub artifact storage. Ready R2 releases remain available. If a build artifact has expired, rerun all jobs to create a fresh release identity instead of retrying publication without its checked artifact.

## Infrastructure

Bucket names are `fg-game-{id}-prod`; custom domains are `{id}.funnygames.dpdns.org`, minimum TLS 1.2. Standard storage/default jurisdiction and automatic location are intentional. Managed `r2.dev` access is disabled. `infra/inventory.json` records the observed resource state.

The release Cache Rule respects object metadata and disables edge caching for 4xx/5xx. The game-header rule permits framing by `https://funnygames.dpdns.org`, sets nosniff and a strict referrer policy. CORS is not needed for iframe navigation and same-origin game assets. No COOP/COEP is enabled.

Smart Tiered Cache is enabled for the zone through `cache/tiered_cache_smart_topology_enable`. It consolidates edge cache misses through an upper tier near R2. The observed configuration is recorded in `infra/inventory.json`.

The response-header rule `fg_game_error_no_store` sets `Cache-Control: no-store` for HTTP 400–599 responses on the twenty-one exact game hostnames. It applies to all paths on those hosts. The existing release Cache Rule separately prevents edge caching of errors under `/releases/`; response-header transforms control the headers sent to browsers after Cloudflare's cache decision. Successful immutable releases retain `public, max-age=31536000, immutable`; service workers retain `no-cache, max-age=0, must-revalidate`.

To verify these settings, read the Smart Tiered Cache setting and request an absent object twice under each release URL. Both responses should be HTTP 404 with `Cache-Control: no-store` and `CF-Cache-Status: BYPASS`. Check successful HTML and release receipts still carry their immutable policy, and check both service-worker scripts still require revalidation. The rule covers 5xx as well; verification does not deliberately generate production server errors.

To roll back this cache change, set Smart Tiered Cache back to `off` and delete only the `fg_game_error_no_store` response-header rule using its ID in the inventory. Preserve the existing immutable-release cache rule and game security headers.

## Credential rotation

The per-bucket CI credentials created for this rollout expire **2027-03-01 00:00 UTC**. Before expiry, create replacement Account R2 Object Read & Write tokens scoped to the individual bucket, update its GitHub production secrets, verify a new release and revoke the old token. Never print keys or commit them. The provisioning connector remains separate from CI.

A negative S3 test verified that the 10block key can list its own bucket and receives HTTP 403 for the 2048 bucket. Each of the six newer credentials also passed its own-bucket list test and received HTTP 403 for the 2048 bucket. All twenty-one policies use separate exact bucket resources.

## Additional browser games

Furnace Choir (`babylonjs-boomer-shooter`), Drive Mad, Junction, Rookie and SPPPD use the same immutable build/artifact/upload/public-gameplay/finalize workflow. Each has a separate production bucket and exact hostname. AmazingTrack2 is excluded from this rollout. Existing eleven game origins and save identities are retained.

Furnace Choir bundles Babylon GLSLang/TWGSL helpers so WebGPU initialization needs no external CDN; its iframe also needs `allow-pointer-lock`. Junction and Rookie use locked Vite builds. Drive Mad freezes the browser runtime referenced by its repository using SHA256 checks and publishes local WASM/data assets; it is not a native-source compilation. SPPPD builds its existing single-threaded love.js target for offline races, preserving the existing origin-wide settings/track store.

New credentials expire 2027-03-01 UTC, matching the existing rotation window. All five passed own-bucket listing and unrelated-bucket denial; production environments restrict deployment to their exact default branch. The task-owned encryption key used to transfer one-time credentials was removed after installing the GitHub secrets.

## Further browser games

Shifting Sands (`shifting-sands`), Vue Tetris (`vue-tetris`, English by default), Noob Parkour (`noob-parkour`), Terminal Tanks (`terminal-tanks`) and Dungeon Scoundrel (`dungeon-scoundrel`) each use a dedicated bucket and host. The source repository names and default branches are recorded exactly in the trusted registry.

The new game adapters bundle runtime resources and retain stable local save identities. Terminal Tanks vendors a checksummed upstream browser shell, Pyodide and the soundtrack, and serves Python source/runtime archives only under its own profile. Noob's standalone bridge never grants rewarded-ad or purchase success. Dungeon retains guest Classic/Adventure play while cloud-only actions remain unavailable; its root-scoped PWA is excluded from versioned releases. Vue Tetris retains explicit language query overrides and sets the fresh-visit default to English.

The public-verification job allows twenty minutes including browser/dependency installation, based on a previously observed setup timeout; gameplay checks still have their own bounded waits. Build artifacts remain limited to one-day retention. The five new scoped credentials expire 2027-03-01 UTC and passed own-bucket listing/unrelated-bucket denial. Temporary transfer keys and encrypted payloads were removed after secret installation.

## Verbatim release HTML

Cloudflare Email Address Obfuscation can rewrite HTML and insert a decoder script, changing the bytes even though the visible text looks the same. This caused a real public-integrity failure for Dungeon Scoundrel's privacy document. Keep the checksum verification strict.

The configuration rule `fg_release_verbatim_html` in the `http_config_settings` phase disables email obfuscation only for `/releases/` on the twenty-one exact game hosts. It reuses the release cache rule's host/path expression. The zone-wide email-obfuscation setting remains `on`, so the portal and unrelated paths retain their existing behavior. Rule/ruleset IDs and observed state are in the inventory.

Verify by comparing the public privacy document against the frozen artifact: its bytes and SHA256 must match, with no injected `/cdn-cgi/l/email-protection` or `email-decode.min.js`. Successful immutable headers and missing-object no-store behavior must remain unchanged. A partially uploaded failed release stays untouched; rerun all jobs to create a fresh originating build-attempt prefix.

References: [Email Address Obfuscation](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/) and [Configuration Rules API](https://developers.cloudflare.com/rules/configuration-rules/create-api/).

Rollback removes only the scoped configuration rule; it does not modify R2 objects or change the zone-wide setting. Email-bearing release pages may then fail integrity checks again.

### Shifting Sands media verification

Chromium may cancel a redundant Ogg byte range while reading tail metadata,
seeking or releasing an Audio source. The Sands-only observer accepts only
same-release music requests with `net::ERR_ABORTED`, successful HTTP evidence,
decoded playback of the same URL. Media event timing is diagnostic and does not determine asset validity. Each observed music
URL also receives a full HTTP 200 body/MIME/length check. Other network failures,
HTTP errors, media decoder errors and non-media cancellations remain fatal.
Streaming music uses this check instead of waiting for every media body to end;
all other assets retain the normal idle checks. Game audio and save data are
unchanged.

The local exact-object server supports HEAD and single byte-range GET responses
with Content-Length, Content-Range and Accept-Ranges. Unknown paths remain 404;
unsatisfiable ranges return 416. Malformed or unsupported range syntax is ignored
with a complete 200, as permitted by [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#name-range).
This models [Cloudflare media range delivery](https://developers.cloudflare.com/cache/reference/range-requests/)
more closely. Source CI runs a native Chromium metadata/seek and playlist replacement regression and
negative cases for inert playback, 404, broken transport, corrupt audio and
non-media cancellation. [HTML media loading](https://html.spec.whatwg.org/multipage/media.html#dom-media-load)
explains why a source reset can intentionally abort a fetch.
