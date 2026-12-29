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
- **Tracked cohort (no survivorship bias).** A GitHub Action records a sample of brand-new launches from each launchpad every hour and re-checks each token at 6h, on days 1 to 5, and on days 7, 14 and 30. A token that disappears is counted as dead. The log is public in the [`data` branch](https://github.com/Hanseunggi1971/launchpad-survival/commits/data).
- **Snapshot, 1 to 30 days after launch.** The most recent readings at each age, with liquidity, volume and whether the token graduated off its launchpad.
- **Index amnesia (closed, December 2026).** How many launch pools per hour CoinGecko's index still listed for each cohort. It needed a paid pool filter, so the page shows the last measurement (`public/amnesia.json`) with its date.
- **You choose what "alive" means.** Minimum liquidity and 24h volume. Every number is recomputed in the browser.
- **Check my bag.** Connect Phantom (read-only) or paste any wallet. For each launchpad token held, it shows its launchpad, its age, how tokens like it have fared, and its on-chain mint and freeze authority.

## Where the data comes from

[GeckoTerminal's public API](https://api.geckoterminal.com/docs), which needs no key. During the hackathon the site used CoinGecko's paid on-chain API; that key expired on December 31, 2026.

| Endpoint | Used for |
| --- | --- |
| `GET /networks/solana/new_pools` (pages 1-10) | Finding brand-new launches (tracker) |
| `GET /networks/solana/tokens/multi/{addresses}?include=top_pools` | Liquidity, 24h volume and graduation, 30 tokens per call (tracker, and "Check my bag" from the visitor's browser) |

The documented keyless limit is about 5 calls a minute per IP and varies with load, so the tracker spaces its calls 12.5 seconds apart, makes about 100 an hour at most, and backs off on HTTP 429. A failed call is retried at the next pass and never counted as a death. CoinGecko describes the keyless API as meant for prototypes and open-source use, not production, so it can be limited further without notice.

## How Solana is used

- The data itself is Solana on-chain data: launch pools on eight Solana launchpads, their liquidity, trades and graduation to other Solana DEXes.
- **Wallet.** "Check my bag" connects to Phantom (read-only, nothing is signed) or takes any address. On mobile without Phantom it opens the page inside Phantom's browser.
- **Solana RPC.** `getTokenAccountsByOwner` (SPL Token and Token-2022) reads holdings, and `getMultipleAccounts` reads each mint's mint authority and freeze authority directly from chain. Public RPCs refuse these calls from browsers, so `api/rpc.js` relays just those two read methods.

## Run it yourself

You need Node 20+. No API key is needed.

```bash
git clone https://github.com/Hanseunggi1971/launchpad-survival
cd launchpad-survival
npm i -g vercel
vercel dev                     # http://localhost:3000
```

Deploy: import the repo on Vercel (framework preset "Other") and deploy. To run your own tracker, point `COHORT_URL` in `public/app.js` at your repository and create a `data` branch containing `cohort.json` = `{"tokens":{}}`.

Project layout:

```
public/            static site (index.html, app.js, style.css), Chart.js from jsDelivr
api/rpc.js         read-only Solana RPC relay (two methods)
api/risk*.js       token risk check API
lib/               GeckoTerminal client and risk engine for that API
scripts/cohort.mjs hourly tracker, run by .github/workflows/cohort.yml
```

## Method and caveats

- The tracker sees only part of each hour (the newest pools at six moments), so small launchpads can have few tokens. Each cell shows its `n`.
- Until the end of December 2026 launches were picked 1-2 hours after birth with CoinGecko's paid pool filter. Since then they are picked within minutes of birth, so the two periods are not perfectly comparable.
- Graduation is recorded only for readings made after the switch.
- "Graduated" means the token now trades in a pool on a DEX other than the launchpad it was born on.
- This is a sample, not a census. Nothing here is financial advice.

## Built during the hackathon

Everything in this repository was written during the Long Tail hackathon (December 2026).

---

Powered by GeckoTerminal — https://www.geckoterminal.com/
