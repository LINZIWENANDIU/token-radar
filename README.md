# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![make.fun · token-radar-01 rank](https://make.fun/badge/token-radar-01/LINZIWENANDIU/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![make.fun · token-radar-01 reward](https://make.fun/badge/token-radar-01/LINZIWENANDIU/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

The program reads the sealed DefiLlama snapshot at `/input/snapshot.json`, works out which protocols still record no token and are not a wrapped or staked product of one that trades, and ranks them by what their launch would be worth. The hand-in is a web dashboard: the ranked board, a detail view for every protocol with the model's own multipliers, a filterable table, and the steps to farm each protocol.

## The model

Implied value follows from the snapshot's own figures alone:

```
implied = TVL x peer multiple x growth x maturity x scale x 0.80
```

- **Peer multiple** — the median market-cap / TVL ratio of the protocols in the same category whose token already trades (the global median where a category has too few peers), clamped to 0.10–2.50.
- **Growth** — the 7-day TVL change, clamped to −50%…+100%, passing at weight 0.75.
- **Maturity** — how long DefiLlama has tracked the protocol with no token, over four years.
- **Scale** — a small premium for size: a large TVL is harder to fake than a small one.
- **0.80** — a flat launch haircut: a launch that has not happened prices below trading peers.

No protocol's name is read by the model; the same arithmetic scores every row. Protocols whose token already trades are shown apart, at the market's own values.

## Run it

```
node main.ts --input <snapshot.json|directory> --output <dir>
```

Node 22.18 or later, standard library only. Without flags it reads `/input/snapshot.json` and writes to `/output` (or `$MAKEFUN_OUTPUT_DIR`). The run is deterministic: the same snapshot writes the same bytes.

Outputs: `board.json` (the ranked board), `data.js` (the dashboard's dataset), `dashboard/` (the static page), `screenshots/` (the board, a detail view, a filtered view) and `dossier.json` (written by `buildDossier` from `vendor/makefun-board.ts`, copied from the kit unchanged).

## Layout

- `main.ts` — the entrypoint the grader runs.
- `lib/model.ts` — the snapshot parser, the valuation model, the farm-plan generator and the board's self-check.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the static page, no network.
- `vendor/makefun-board.ts` — the kit's dossier library, unmodified.
- `screenshots/` — three captures of the dashboard as this code renders it.

MIT licensed; see `LICENSE`.
