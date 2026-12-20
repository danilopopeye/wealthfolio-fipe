# Changelog

All notable changes to this addon are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Pure valuation rules in `src/lib/fipe/rules.ts`: FIPE month labels and references, strict BRL amounts, FIPE codes, model year options, price response validation, quote dates, provenance notes and quote classification.
- Sync decisions in `src/lib/sync/plan.ts`: the moving 24 hour guard, the per-vehicle plan before and after reading the quote history, and the state reduction of a run.
- `bun test` as the test runner, with 63 tests over the captured FipeAPI samples.

## [0.1.2]

### Changed

- Proof of concept pending task waits 20 seconds, leaving time to disable the addon from the same browser tab before the write.

## [0.1.1]

### Changed

- Proof of concept page counts startup writes and pending-task writes separately, so disabling the addon can be tested against the pending counter alone, and shows storage read errors instead of staying blank.

## [0.1.0]

### Added

- Proof of concept of the addon lifecycle: pinned activation without `contributes`, route and sidebar entry registered at run time, and a background task that runs after `enable()` resolves and stops writing once the addon is disabled.
