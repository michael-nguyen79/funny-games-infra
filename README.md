# Funny Games CI/CD

Shared release tooling for five independent game repositories. This repository contains CI/CD tooling only; it does not build, deploy or modify the game portal.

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

| Game             | Repository                            | Production branch |
| ---------------- | ------------------------------------- | ----------------- |
| 2048             | michael-nguyen79/2048                 | master            |
| 10block          | michael-nguyen79/10block              | main              |
| Ordinary Puzzles | michael-nguyen79/ordinary-puzzles-app | master            |
| Pocket Aces      | michael-nguyen79/pocket-aces          | main              |
| Rush             | michael-nguyen79/rush                 | master            |

## Local checks

```sh
npm ci --ignore-scripts
npm test
npm run format:check
```

The package command freezes an already checked game output. Set `GAME_RELEASE_ID` and `GAME_SOURCE_REVISION`, then run:

```sh
node tools/release.mjs package /absolute/game/.funnygames/game.json .release/bundle
node tools/smoke-build.mjs .release/bundle
```

Production uses the three separate jobs in `.github/workflows/publish-game.yml`. The upload and finalize jobs receive one-bucket S3 credentials through each game's `production` environment. The browser job receives no production credentials.

After publication, use the entrypoint and digest in the ready receipt with your existing portal. Upload does not automatically change the portal or its catalog. See [operations](docs/runbook.md) and [infrastructure inventory](infra/inventory.json).
