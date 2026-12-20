# Veículos FIPE (Wealthfolio addon)

Records the monthly FIPE table valuation of personal vehicles in the native Wealthfolio quote history. Each vehicle is an alternative asset of kind `vehicle` that the user creates in Wealthfolio and associates with a FIPE code and year in this addon. The addon writes one manual quote per FIPE reference month, never overwrites valuations entered by the user, and never dates a quote before the purchase date.

## Status

Phase 0 (the addon lifecycle proof of concept), phase 1 (the pure valuation rules), phase 2 (the FipeAPI adapter and the host port) and phase 3 (the sync runner) of the implementation plan (see `docs/fipe-implementation-plan.md`) are done, each with tests. The addon does not sync prices yet: its page only exercises the addon lifecycle, and nothing wires the runner to it.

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
