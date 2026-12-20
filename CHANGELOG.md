# Changelog

All notable changes to this addon are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Pure valuation rules in `src/lib/fipe/rules.ts`: FIPE month labels and references, strict BRL amounts, FIPE codes, model year options, price response validation, quote dates, provenance notes and quote classification.
- Sync decisions in `src/lib/sync/plan.ts`: the moving 24 hour guard, the per-vehicle plan before and after reading the quote history, and the state reduction of a run.
- The FipeAPI adapter in `src/lib/fipe/api.ts` over an injected transport, and the host port in `src/lib/wf/port.ts` over `ctx.api`, both failing with typed errors.
- The sync runner in `src/lib/sync/runner.ts`: the single executor that joins concurrent triggers, applies the guard, follows the plan per vehicle, honors the abort signal before every effect and saves the reduced state; `associate` records a vehicle and syncs it alone.
- `FakeRequest` and `FakeHostApi` in `src/lib/testing/`, the scripted stand-ins the adapter and runner tests go through.
- `bun test` as the test runner, with 112 tests over the captured FipeAPI samples.

## [0.1.2]

### Changed

- Proof of concept pending task waits 20 seconds, leaving time to disable the addon from the same browser tab before the write.

## [0.1.1]

### Changed

- Proof of concept page counts startup writes and pending-task writes separately, so disabling the addon can be tested against the pending counter alone, and shows storage read errors instead of staying blank.

## [0.1.0]

### Added

- Proof of concept of the addon lifecycle: pinned activation without `contributes`, route and sidebar entry registered at run time, and a background task that runs after `enable()` resolves and stops writing once the addon is disabled.
