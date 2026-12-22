# Veículos FIPE — the Wealthfolio FIPE addon

**Português do Brasil:** [README.pt-BR.md](README.pt-BR.md)

*Veículos FIPE* is a [Wealthfolio](https://github.com/wealthfolio/wealthfolio) addon that records the monthly [Tabela FIPE](https://veiculos.fipe.org.br) valuation of your vehicles in each vehicle's own quote history, so a car is priced like any other asset: one valuation per reference month, a current value that follows the table, and a net worth history that shows the depreciation step by step.

Wealthfolio remains the single source of truth: the addon only reads the vehicle assets and writes quotes through the host SDK. Prices come from the keyless public FipeAPI at `fipe.parallelum.com.br` (no account, no API key). The page follows the host language, English or Portuguese; the sidebar entry is always *Veículos FIPE*.

## What it does

- **One FIPE quote a month.** For each associated vehicle the addon records the FIPE average price of the current reference month as a manual valuation of the asset, dated on the first day of that month.
- **Writes over nothing.** Whatever already sits on that date stays, and the month counts as recorded. The quotes carry no note: they are plain valuations.
- **Respects the purchase.** No quote is dated before the purchase date, and a vehicle bought in the middle of a month keeps its purchase valuation for that month.
- **Catches up.** Each check also fills the two months before the current one, as far back as the purchase. The free FIPE API prices no further back.
- **Checks on its own.** When Wealthfolio opens, at most once every 24 hours, and whenever the page is opened. An *Update now* button forces a check.

## Requirements

- Wealthfolio **3.14.0 or newer**.
- Network access to `https://fipe.parallelum.com.br` (plain HTTPS, no key).
- Cars in BRL. Motorcycles and trucks are not supported yet.

## Install

1. Download the addon zip from the [releases page](https://github.com/danilopopeye/wealthfolio-fipe/releases), or build it with `pnpm bundle`.
2. In Wealthfolio, open **Settings → Addons → Install from file** and pick the zip.
3. The install dialog lists the network host: tick `fipe.parallelum.com.br`, or the addon cannot reach the FIPE API. Upgrades show the same dialog, so tick it again every time.

The sidebar gains *Veículos FIPE*.

## Adding a vehicle

1. Create the vehicle in Wealthfolio as an **alternative asset of kind Vehicle**, in BRL, with its current value, its purchase price and its **purchase date**. The purchase date is what keeps the history honest: without it the addon records nothing.
2. Open *Veículos FIPE*, pick the asset, type the **FIPE code** (find it at [veiculos.fipe.org.br](https://veiculos.fipe.org.br)) and the **model year** (`32000` for a zero km vehicle), then press **Find the year**. When more than one FIPE year matches, for instance the gasoline and the ethanol versions of the same model year, choose the fuel: the addon never guesses.
3. Press **Associate and sync**. The first check runs right away, and it also records the two previous months when the vehicle was already yours.

**Remove association** undoes the link. The quotes already recorded stay in the asset history.

## How valuation works

- Each quote is a manual valuation dated at noon UTC on the first day of the reference month, or on the purchase date when the purchase happened inside that month.
- The current value of the vehicle is its latest quote, so it follows the table month by month. A valuation of yours dated between two first days holds until the next FIPE quote.
- The net worth history counts the vehicle from its first quote on. The dashboard headline shows investments only: vehicles appear in the net worth, not in that headline.
- In the month of a purchase made with a price and a date, Wealthfolio itself records a purchase valuation on the purchase day. That valuation stays and the month gets no FIPE quote; the page says so.

## When it checks, and what it asks of the API

- Automatic checks run when Wealthfolio opens, at most once every 24 hours, and when the page is opened. There is no scheduling in the Wealthfolio addon SDK: a month is recorded the first time you open Wealthfolio after the FIPE table comes out.
- **Update now** forces a check. After a rate limit (HTTP 429) every trigger waits for the limit to end; after a network failure the next automatic attempt comes 30 minutes later.
- A check makes one request to the reference list, then at most one price request per vehicle per missing month: three on the first sync of a vehicle bought more than two months ago, about one a month afterwards. The free tier of the FipeAPI allows 500 uncached requests a day.

## Troubleshooting

**"The host fipe.parallelum.com.br is not approved yet"** — approve the host under Settings → Addons; the page has a shortcut. Nothing is asked of the API until then.

**"The asset has no purchase date"** — fill the purchase date in the asset details. Nothing is recorded without it, so the vehicle is never valued before it existed.

**"… gets no FIPE quote: the purchase valuation dated … stays"** — the vehicle was bought inside that month and the purchase valuation sits on that day. Expected: the first FIPE quote is the next month's.

**"FIPE code not found" or "No price for this code, year and fuel"** — check the code and the model year on veiculos.fipe.org.br. The table has years with gaps: a model can jump from 2009 straight to 2014.

**"More than one FIPE year matches"** — pick the fuel of your version.

**"The FIPE API answered about another vehicle"** — the response did not describe the associated code, year and fuel. Associate the vehicle again.

**"The price came for another month"** — a cache lag of the FIPE API around the month rollover. Retried automatically; nothing is recorded meanwhile.

**An old month is missing and does not come back** — the addon fills up to two months back. Anything older stays missing, because the free API does not price it.

**The FIPE price is not what you would sell the car for** — it is the table's average price for the model. To use a number of your own, add a valuation dated after the first day of the month: it holds until the next FIPE quote.

## Data source

Prices come from [FipeAPI](https://fipe.api.br) at `fipe.parallelum.com.br`, an unofficial service maintained by Parallelum since 2015. FIPE itself offers no API. Without a key the service answers from cache, prices the current reference month and the two before it, and allows 500 uncached requests a day. The addon sends only FIPE codes, model years and reference codes: nothing about you or your vehicles leaves Wealthfolio.

## Verifying the artifact

Release zips carry a signed [SLSA build provenance](https://slsa.dev) attestation generated by the release workflow. To verify that a downloaded zip was built by this repository's pipeline:

```bash
gh attestation verify wealthfolio-fipe-vehicles-addon-*.zip \
  --repo danilopopeye/wealthfolio-fipe
```

## Development

Addon development docs: <https://wealthfolio.app/docs/addons/getting-started/>

```bash
pnpm install
pnpm lint         # tsc --noEmit
pnpm test         # vitest, over the captured FipeAPI samples
pnpm build        # production build
pnpm bundle       # dist/wealthfolio-fipe-vehicles-addon-<version>.zip
```

`pnpm bundle` needs Python 3 for the packaging script. `pnpm dev:server` serves the addon to a development build of Wealthfolio; the published image only loads addons installed from a zip.

- `docs/fipe-investigation.md`: the evidence behind the design, each claim with its level of proof.
- `docs/fipe-implementation-plan.md`: scope, architecture, flows and decisions.
- `docs/samples/`: real FipeAPI payloads used as test fixtures.

## License

[MIT](LICENSE)
