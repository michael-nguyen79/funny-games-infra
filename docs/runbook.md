# Game release operations

## Configuration

Each game declares `.funnygames/game.json` and builds with paired `GAME_RELEASE_ID` / `GAME_BASE_PATH`. `games/registry.json` is the trusted repository mapping. The allowed output is `dist/`, except Ordinary Puzzles uses `dist-web/`.

Production GitHub environment secrets:

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`

Repository variable: `CLOUDFLARE_ACCOUNT_ID`.

Each credential has Object Read & Write access to exactly one production R2 bucket. Production environments allow only the exact default branch, not arbitrary branches or tags. No provisioning token, Workers token, DNS permission or account admin key is needed by game CI.

The Linux runner is pinned to Ubuntu 24.04 to remain compatible with locked Playwright versions; it does not follow ubuntu-latest image rollovers.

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

## Infrastructure

Bucket names are `fg-game-{id}-prod`; custom domains are `{id}.funnygames.dpdns.org`, minimum TLS 1.2. Standard storage/default jurisdiction and automatic location are intentional. Managed `r2.dev` access is disabled. `infra/inventory.json` records the observed resource state.

The release Cache Rule respects object metadata and disables edge caching for 4xx/5xx. The game-header rule permits framing by `https://funnygames.dpdns.org`, sets nosniff and a strict referrer policy. CORS is not needed for iframe navigation and same-origin game assets. No COOP/COEP is enabled.

## Credential rotation

The per-bucket CI credentials created for this rollout expire **2027-03-01 00:00 UTC**. Before expiry, create replacement Account R2 Object Read & Write tokens scoped to the individual bucket, update its GitHub production secrets, verify a new release and revoke the old token. Never print keys or commit them. The provisioning connector remains separate from CI.

A negative S3 test verified that the 10block key can list its own bucket and receives HTTP 403 for the 2048 bucket. The five policies use separate exact bucket resources.
