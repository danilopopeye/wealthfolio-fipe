# Changelog

All notable changes to this addon are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.2] - 2026-12-30

### Fixed

- The association form accepts `32000`, the zero km model year the help text and the READMEs tell the user to type; it rejected it as not a number.

## [0.3.1] - 2026-12-22

### Fixed

- The Portuguese texts send the user to Configurações → Extensões, the name the host gives that page.

## [0.3.0] - 2026-12-21

### Changed

- Quotes are recorded without a note, and a reference month counts as recorded whenever the asset already has a quote on that date: the addon writes over nothing it finds.
- Each check also fills the two months before the current one, as far back as the purchase date and under the same date rules. The filling is best effort: a refusal gives up on the rest without failing the vehicle.
- The sidebar entry shows a car icon.
- The message of a month left to the purchase valuation no longer calls the quote yours, since the addon cannot tell.

### Removed

- The `QUOTE_DATE_COLLISION` skipped reason, which could only be told apart through the note.

## [0.2.2] - 2026-12-20

### Changed

- Errors that the addon names itself (a missing purchase date, an asset that is no longer a vehicle in BRL) no longer repeat an English technical detail under the message.

## [0.2.1] - 2026-12-20

### Fixed

- The vehicle selector of the association form shows the vehicle name instead of the asset id once a vehicle is chosen.
- The warning about the FIPE host not being approved says it once.

## [0.2.0] - 2026-12-20

### Added

- The monthly sync itself: `enable()` registers the translations and the route, starts the startup check detached and aborts it when the addon is disabled.
- The vehicles page: the state of the check and of every associated vehicle in the addon's own words, the manual update, the warning and the shortcut to Settings → Addons when the FIPE host is not approved, and the association of a vehicle asset with its FIPE entry, asking for the fuel whenever the model year matches more than one FIPE year.
- Pure valuation rules in `src/lib/fipe/rules.ts`: FIPE month labels and references, strict BRL amounts, FIPE codes, model year options, price response validation, quote dates, provenance notes and quote classification.
- Sync decisions in `src/lib/sync/plan.ts`: the moving 24 hour guard, the per-vehicle plan before and after reading the quote history, and the state reduction of a run.
- The FipeAPI adapter in `src/lib/fipe/api.ts` over an injected transport, and the host port in `src/lib/wf/port.ts` over `ctx.api`, both failing with typed errors.
- The sync runner in `src/lib/sync/runner.ts`: the single executor that joins concurrent triggers, applies the guard, follows the plan per vehicle, honors the abort signal before every effect and saves the reduced state; `associate` records a vehicle and syncs it alone.
- `FakeRequest` and `FakeHostApi` in `src/lib/testing/`, the scripted stand-ins the adapter and runner tests go through.
- `bun test` as the test runner, with 128 tests over the captured FipeAPI samples.

### Removed

- The proof of concept page of phase 0 and its background task.

## [0.1.2]

### Changed

- Proof of concept pending task waits 20 seconds, leaving time to disable the addon from the same browser tab before the write.

## [0.1.1]

### Changed

- Proof of concept page counts startup writes and pending-task writes separately, so disabling the addon can be tested against the pending counter alone, and shows storage read errors instead of staying blank.

## [0.1.0]

### Added

- Proof of concept of the addon lifecycle: pinned activation without `contributes`, route and sidebar entry registered at run time, and a background task that runs after `enable()` resolves and stops writing once the addon is disabled.
