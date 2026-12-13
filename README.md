# Crossroads Alpha Playtest

A browser-playable, client-side port of Crossroads for local hot-seat games and play against bots. Gameplay uses engine version `0.9.0` and experimental digital ruleset `0.9.0-experimental.1`; rules and balance may change.

## Play

The setup supports 2–6 seats, each independently assigned to a human or bot. This allows human hot-seat, bot-only, and mixed games. The available bot strategies are Hybrid, Point-focused, and Obstruction-focused. Choose the shared character pool and selection method, place characters and barriers, then play using engine-generated legal choices. Games use seeded randomness; physical d20 results can optionally be entered manually.

## Run locally

Requires Node.js 20 or newer with npm.

```sh
npm ci
npm run dev
```

Quality checks:

```sh
npm test
npm run typecheck
npm run build
```

## GitHub Pages

The Pages workflow runs on pushes to `main` and on manual dispatch. It builds with a Vite base path derived from the repository name and deploys only the production `dist/` output. The expected project-site URL is [https://spalted-root-studio.github.io/Crossroads-alpha-playtest/](https://spalted-root-studio.github.io/Crossroads-alpha-playtest/); it becomes available after a successful Actions deployment. If Pages has not been enabled for the repository, select **GitHub Actions** as its Pages source in repository settings.

## Client-side limits

All game, engine, and bot code is public and runs in the browser. A game exists only in the current tab and is lost when the page is refreshed or closed. There are no accounts, online multiplayer, backend, cloud saves, analytics, or telemetry.
