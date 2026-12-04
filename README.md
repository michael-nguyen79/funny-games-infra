# Funny Games CI/CD

Shared release tooling for twenty-one independent game repositories. This repository contains CI/CD tooling only; it does not build, deploy or modify the game portal.

```text
checks → build once → package + nested browser smoke
                           ↓
                    upload immutable R2 files
                           ↓
                    public browser verification
                    (no production credentials)
                           ↓
                    ready release.json receipt
```

Every game uses `fg-game-{id}-prod`, with a complete build under `/releases/{sha40}-{run-id}-{build-attempt}/`. Entrypoints end in `index.html`. Only a trusted default-branch push can publish; PRs build and test without production credentials. Actions and the shared toolchain are pinned to full commit SHAs.

## Games

| Game              | Repository                                | Production branch |
| ----------------- | ----------------------------------------- | ----------------- |
| 2048              | michael-nguyen79/2048                     | master            |
| 10block           | michael-nguyen79/10block                  | main              |
| Ordinary Puzzles  | michael-nguyen79/ordinary-puzzles-app     | master            |
| Pocket Aces       | michael-nguyen79/pocket-aces              | main              |
| Rush              | michael-nguyen79/rush                     | master            |
| ROTA              | michael-nguyen79/ROTA                     | master4           |
| SuperTux Classic  | michael-nguyen79/SuperTux-Classic         | main              |
| Tiny Crate        | michael-nguyen79/tiny_crate               | master2           |
| OpenHole          | michael-nguyen79/openhole                 | main              |
| Stitchfall        | michael-nguyen79/stitchfall               | main              |
| Mah               | michael-nguyen79/mah                      | main              |
| Furnace Choir     | michael-nguyen79/babylonjs-boomer-shooter | main              |
| Drive Mad         | michael-nguyen79/drive-mad                | main              |
| Junction          | michael-nguyen79/junction                 | main              |
| Rookie            | michael-nguyen79/rookie                   | main              |
| SPPPD             | michael-nguyen79/spppd                    | master            |
| Shifting Sands    | michael-nguyen79/shifting-sands           | main              |
| Vue Tetris        | michael-nguyen79/vue-tetris               | master            |
| Noob Parkour      | michael-nguyen79/NoobParkour              | main              |
| Terminal Tanks    | michael-nguyen79/TerminalTanks            | main              |
| Dungeon Scoundrel | michael-nguyen79/DungeonScoundrel         | main              |

## Local checks

```sh
npm ci --ignore-scripts
npx playwright install --with-deps chromium
npm test
npm run format:check
```

The package command freezes an already checked game output. Set `GAME_RELEASE_ID` and `GAME_SOURCE_REVISION`, then run:

```sh
node tools/release.mjs package /absolute/game/.funnygames/game.json .release/bundle
node tools/smoke-build.mjs .release/bundle
```

Production uses the three separate jobs in `.github/workflows/publish-game.yml`. The upload and finalize jobs receive one-bucket S3 credentials through each game's `production` environment. The browser job receives no production credentials.

Godot 3.6.2, 4.7 and 4.7.2 builds use the official engines pinned in `tools/godot-releases.json`. The installer verifies both downloaded archives and extracted files, installs only the required Web templates, and validates restored caches. Game adapters export without threads or native extensions and retain their original desktop/mobile profiles. Stitchfall keeps its existing chunk loader; binary chunks are served as raw `application/octet-stream` without `Content-Encoding`.

After publication, use the entrypoint and digest in the ready receipt with your existing portal. Upload does not automatically change the portal or its catalog. See [operations](docs/runbook.md) and [infrastructure inventory](infra/inventory.json).
