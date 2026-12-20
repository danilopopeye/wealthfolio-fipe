# Veículos FIPE (Wealthfolio addon)

Records the monthly FIPE table valuation of personal vehicles in the native Wealthfolio quote history. Each vehicle is an alternative asset of kind `vehicle` that the user creates in Wealthfolio and associates with a FIPE code and year in this addon. The addon writes one manual quote per FIPE reference month, never overwrites valuations entered by the user, and never dates a quote before the purchase date.

## Status

Working version (phases 0 to 6 of the implementation plan, see `docs/fipe-implementation-plan.md`): the addon syncs the monthly FIPE valuation of each associated vehicle into the asset's quote history. It has 128 tests over the captured FipeAPI samples and was validated end to end on 2026-12-20 against a disposable Wealthfolio 3.14.0 (web host, Chrome): quote upsert, net worth recalculation, host approval and the addon lifecycle all behaved as planned. The desktop app, other browsers and several open tabs were not exercised.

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
