# Launchpad Survival 🪦

**How many Solana launchpad tokens are still alive 6 hours, 1 day, 3 days… 30 days after launch?**

Live site: **https://launchpad-survival-bay.vercel.app**

Built during the Long Tail hackathon (Coingecko × Superteam), Analytics, Data & Media track.

Demo video (2:08): **https://youtu.be/SNpdfcCgKck**

| Headline | Tracked cohort |
| --- | --- |
| ![Headline](docs/hero.jpg) | ![Tracked cohort](docs/tracked-cohort.jpg) |
| **Index amnesia** | **Check my bag** |
| ![Index amnesia](docs/index-amnesia.jpg) | ![Check my bag](docs/check-my-bag.jpg) |

## The problem

Every day, tens of thousands of tokens launch on Solana launchpads (pump.fun, LetsBonk, Bags, Meteora DBC, Raydium LaunchLab and more). Everyone "knows" most of them die, but nobody shows by how much, how fast, or on which launchpad. The usual dashboards also have a hidden flaw: dead launches quietly drop out of on-chain indexes, so any chart built from "what is listed today" makes old launches look healthier than they were.

## What it does

- **Headline number.** What share of launches are dead a day after launch, with the best and worst launchpad. One click shares it (with your thresholds in the link).
- **Tracked cohort (no survivorship bias).** Every hour a GitHub Action records a sample of brand-new launches from each launchpad and re-checks each token at 6h, 24h, 48h, 72h, 96h and 120h. A token that disappears is counted as dead. The log is public in the [`data` branch](https://github.com/Hanseunggi1971/launchpad-survival/commits/data).
- **Snapshot, 1 to 30 days back.** Up to 80 tokens per launchpad per cohort (1, 3, 7, 14, 30 days), sampled across the whole launch day, with today's liquidity, volume and whether the token graduated off its launchpad.
- **Index amnesia.** For each cohort, how many launch pools per hour are still listed compared with yesterday's. Example from the first run: pump.fun lists about 1,500 launch pools per hour for yesterday's launches, but under 1% of that rate for launches from 30 days ago.
- **You choose what "alive" means.** Minimum liquidity and 24h volume. Every number is recomputed in the browser.
- **Check my bag.** Connect Phantom (read-only) or paste any wallet. For each launchpad token held, it shows its launchpad, its age, how tokens like it have fared, and its on-chain mint and freeze authority.

## How Coingecko API is used

All calls go to the Coingecko on-chain (GeckoTerminal) API with a paid key that lives only in the server environment (`COINGECKO_API_KEY` on Vercel). The browser never sees it.

| Endpoint | Used for |
| --- | --- |
| `GET /onchain/pools/megafilter` (`networks=solana`, `dexes=<launchpad>`, `pool_created_hour_min/max`, `sort=pool_created_at_desc`) | Sampling launches by launchpad and age, measuring listing density (index amnesia), and finding the newest launches for the tracker |
| `GET /onchain/wallets/{address}/balances?networks=solana` | Fallback for wallet holdings in "Check my bag" |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Where each token stands today across all of its pools: total liquidity, 24h volume, FDV, and which DEXes it trades on (graduation) |

- `api/study.js` builds the snapshot. It makes about 220 calls, takes about 5 seconds, and is cached on Vercel's CDN for 3 hours, so every visitor shares one computation.
- `api/births.js` returns the newest launches for the tracker. It is cached for 15 minutes.
- `api/cg.js` is a read-only proxy allowing only the token and wallet-balance lookups the page needs.

## How Solana is used

- The data itself is Solana on-chain data: launch pools on eight Solana launchpads, their liquidity, trades and graduation to other Solana DEXes.
- **Wallet.** "Check my bag" connects to Phantom (read-only, nothing is signed) or takes any address. On mobile without Phantom it opens the page inside Phantom's browser.
- **Solana RPC.** `getTokenAccountsByOwner` (SPL Token and Token-2022) reads holdings, and `getMultipleAccounts` reads each mint's mint authority and freeze authority directly from chain. Public RPCs refuse these calls from browsers, so `api/rpc.js` relays just those two read methods. If RPC is unavailable, holdings fall back to Coingecko's on-chain wallet balances endpoint.

## Run it yourself

You need Node 20+ and a Coingecko API key with on-chain megafilter access (Analyst plan or higher).

```bash
git clone https://github.com/Hanseunggi1971/launchpad-survival
cd launchpad-survival
cp .env.example .env          # put your key in COINGECKO_API_KEY
npm i -g vercel
vercel dev                     # http://localhost:3000
```

Deploy: import the repo on Vercel (framework preset "Other"), add `COINGECKO_API_KEY` as an environment variable, deploy. To run your own tracker, point `SITE` in `.github/workflows/cohort.yml` at your deployment and create an empty `data` branch containing `cohort.json` = `{"tokens":{}}`.

Project layout:

```
public/            static site (index.html, app.js, style.css), Chart.js from jsDelivr
api/study.js       snapshot study (server, cached)
api/births.js      newest launches for the tracker
api/cg.js          read-only Coingecko proxy for the wallet check
api/rpc.js         read-only Solana RPC relay (two methods)
lib/               Coingecko client and study logic
scripts/cohort.mjs hourly tracker, run by .github/workflows/cohort.yml
```

## Method and caveats

- The snapshot samples each launch day in four 6-hour slices (the newest 20 launch pools in each), so the sample covers the whole day. Each cell shows its `n`.
- Different snapshot cohorts are different tokens. The tracked cohort is the one that follows the same tokens over time.
- Older snapshot cohorts only contain tokens the index still lists, so they overstate survival. That is why the headline uses day 1 (or the tracked cohort once it is large enough), and why index amnesia is shown next to it.
- "Graduated" means the token now trades in a pool on a DEX other than the launchpad it was born on.
- This is a sample, not a census. Nothing here is financial advice.

## Built during the hackathon

Everything in this repository was written during the Long Tail hackathon (December 2026).

---

Powered by Coingecko API — https://www.coingecko.com/en/api/
