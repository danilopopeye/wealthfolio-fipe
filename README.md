# Veículos FIPE (Wealthfolio addon)

Records the monthly FIPE table valuation of personal vehicles in the native Wealthfolio quote history. Each vehicle is an alternative asset of kind `vehicle` that the user creates in Wealthfolio and associates with a FIPE code and year in this addon. The addon writes one manual quote per FIPE reference month, never overwrites a valuation that is already there, and never dates a quote before the purchase date. Each check also fills the two months before the current one, which is as far back as the free FipeAPI goes.

## How it works

- Quotes are plain manual valuations of the asset, without a note, dated on the first day of the reference month or on the purchase date when it is later.
- Whatever already sits on that date stays, and the month counts as recorded: the addon cannot tell its own quotes from the ones you type, so it writes over nothing.
- The month of a purchase made after the first day keeps the purchase valuation and gets no FIPE quote; the page says so.
- Months missed while the app stayed closed are filled on the next check, up to two months back and never before the purchase.

## Status

Working version (phases 0 to 6 of the implementation plan, see `docs/fipe-implementation-plan.md`): the addon syncs the monthly FIPE valuation of each associated vehicle into the asset's quote history. Version 0.2.2 has 128 tests over the captured FipeAPI samples and was validated end to end on 2026-12-20 against a disposable Wealthfolio 3.14.0 (web host, Chrome): quote upsert, net worth recalculation, host approval and the addon lifecycle all behaved as planned; it was then installed on a personal instance, where the first check updated the vehicle's value. Version 0.3.0 (quotes without a note, a month counted as recorded by the quote on its date, the two-month window, the car icon) has 143 tests and type checks only. The desktop app, other browsers and several open tabs were not exercised.

## Requirements

- Wealthfolio 3.14.0 or newer.

## Development

```bash
bun install
bun test
bun run type-check
bun run bundle   # clean, build and write dist/wealthfolio-fipe-vehicles-addon-<version>.zip
```

Install the zip from Wealthfolio: Settings → Addons → Install addon.

## Documentation

- `docs/fipe-investigation.md`: technical evidence behind the design.
- `docs/fipe-implementation-plan.md`: scope, architecture, flows, tests and decisions.
- `docs/samples/`: real FipeAPI payloads used as test fixtures.
