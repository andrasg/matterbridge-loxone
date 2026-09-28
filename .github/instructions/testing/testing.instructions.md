---
name: 'Testing Standards v.1.0.0'
description: 'Use when writing TypeScript unit tests, choosing test commands, or reporting validation gaps in the Loxone plugin.'
applyTo: '**/*.test.ts,**/*.spec.ts'
---

# Testing Standards

Adapted from the example plugin's testing standards v.1.0.5 for this repository.

## Available Infrastructure

- Vitest is configured through [vite.config.ts](../../../vite.config.ts) for TypeScript tests under `vitest/`.
- Run the suite with `npm test`, use `npm run test:watch` for watch mode, and `npm run test:coverage` for a coverage report.
- Coverage thresholds are intentionally not set while the suite is being established; prioritize meaningful behavior coverage over a percentage target.
- `matterbridge` is npm-linked in development. [vite.config.ts](../../../vite.config.ts) therefore sets `resolve.preserveSymlinks` and inlines the Matterbridge test-utils so they resolve this repository's `vitest`. Re-run `npm link matterbridge` after any `npm install`.

## Suite Layout

- [vitest/fixtures/loxone-samples.json](../../../vitest/fixtures/loxone-samples.json) holds anonymised structure sections and initial state values captured read-only from a real Miniserver after `enableUpdates()`, plus `liveEvents`: later state changes from any control of the same type, replayed with `replayLiveEvents`. Controls nobody operated during the capture have no live events. UUIDs, names and free text are replaced; never add real credentials, UUIDs or names. Some captured samples are narrower than the device needs (for example, the smoke alarm is water-only), so tests override `details` or `states` through `buildControl` options instead of editing the fixture.
- [vitest/helpers/loxoneFixtures.ts](../../../vitest/helpers/loxoneFixtures.ts) builds typed `Control`/`State` objects from those samples, the way `LoxoneClient.parseStructureFile()` does, and `sendLoxoneEvent` delivers an update the way the platform does.
- [vitest/helpers/deviceHarness.ts](../../../vitest/helpers/deviceHarness.ts) provides a fake `DeviceHost` that records sent Loxone commands, plus Matter test-environment setup. Every device test file uses its own Matter port and setup name, and calls `removeLoxoneDevices()` in `afterEach`, because endpoint ids come from the control UUID.
- Device tests check both directions: Loxone events → Matter attributes (with no command echoed back to Loxone) and Matter commands or attribute writes → Loxone command strings. Use `invokeBehaviorCommand`/`invokeSubscribeHandler` for controller-originated changes (fabric context), and `setAttribute` or Loxone events for local changes.
- `vitest/LoxonePlatform.test.ts` stubs the `LoxoneClient` network methods; tests must never connect to a Miniserver.
- A confirmed production bug that is out of scope for the current task may be recorded as `test.fails` with a `Known source bug:` comment, so the suite stays green and reports the fix when it lands.

## Test Design

- Use TypeScript and ESM. Place Vitest suites under `vitest/`, prefer `*.test.ts`, `describe` groups, and `test` cases.
- Use descriptive names such as `should [expected behavior] when [condition]`.
- Use small, deterministic data, straightforward setup, and assertions directly tied to the behavior. Cover happy paths and relevant edge cases; prioritize meaningful coverage over a percentage target.
- Keep each test unit isolated. State may persist between steps within an intentional multi-step flow, so execute that unit in full.
- If Jest is selected, use `jest.unstable_mockModule` for ESM dependency mocking rather than `jest.mock`.
- Avoid optimization or complex setups in tests unless the behavior requires them.

## Running Checks

- Follow the script-only validation rule in [AGENTS.md](../../../AGENTS.md). Never invoke test runners, `tsc`, `oxlint`, or `oxfmt` directly through `npx` or `node node_modules/...`.
- Run the relevant full test file or matching suite/task. Use an area-specific task when it supplies required grouping, coverage targets, or ignore patterns.
- `npm test -- vitest/<file>.test.ts` runs a single file; prefer a whole file over single-test filters.
- Avoid running unrelated tests. Report exactly which checks ran, their outcomes, and any unverified behavior.
