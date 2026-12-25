# TournamentHQ engineering instructions

Follow the [multi-sport quality standard](docs/multi-sport-quality-standard.md) for every feature, defect fix and sport integration.

- Add or extend permanent automated coverage for changed business behaviour. Map each confirmed defect to a reproducing check wherever technically feasible and record any evidence gap.
- Reuse existing runners, fixtures and helpers. Keep shared tests sport-neutral and derive expected results from explicit competition rules fixtures.
- Validate relevant customer journeys, tenant isolation, and mobile and desktop behaviour. Use synthetic data and mocked providers. Record what actually executed and require explicit release approval.
- Keep registration and then Communications as the active delivery sequence. Basketball, nightly activation and Bexley onboarding remain subject to their existing approval gates.
