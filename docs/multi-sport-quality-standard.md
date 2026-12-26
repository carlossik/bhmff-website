# Multi-sport quality standard

Reuse Node, Playwright, Deno and disposable Supabase checks. Use one scenario catalogue with stable IDs, scope, module, sport, requirements and defects. Reuse authentication, API clients, browser helpers, fixtures and data builders. Model participants as teams or individuals.

| Scope | Existing coverage and next gate |
| --- | --- |
| Shared | Node quality and safeguarding contracts, Playwright registration, Deno provider tests and database isolation checks. Verify full customer journeys and resulting records using synthetic data. |
| Football | Existing results, standings, knockout publication and public-browser checks. Trace coverage by competition format and retain football checks for every new sport. |
| Basketball | Held candidate has multi-sport Node, authorisation and local SQL checks. When authorised, cover setup, registration, fixtures, quarters, overtime, team and player statistics, officials, results and corrections, standings, progression, public publication, activation/deactivation, tenant isolation and football compatibility. |
| Rugby, hockey, golf and future sports | Catalogue each sport and its supported formats once scoped. Track unsupported functionality explicitly. Golf must support individual participant scenarios and ranking where applicable. |
| Cross-sport | Cover a multi-sport organisation and a separate tenant. Verify terminology, scoring, permissions, independent activation, associations and isolation. Exercise shared registration, finance and communications across sports. |

Use independently reviewed expected outcomes derived from versioned competition-rule fixtures. Cover applicable formats, eligibility, fixture and contest generation, scoring, periods and duration, overtime, ties, substitutions, officials, rankings, knockout progression, public presentation and audited corrections. Record why a rule is inapplicable.

## Definition of Done

Trace every feature, defect and sport to requirements and permanent tests. Reproduce confirmed defects before correction where feasible. Document manual evidence and remaining gaps where automation is impractical. Require complete applicable end-to-end journeys, shared and sport-specific automation, cross-sport checks, security and tenant isolation, desktop and mobile acceptance and explicit release approval for every new sport. Critical defects block release. Record physical-device acceptance separately from emulation.

## Execution and reporting

Use focused PR checks, relevant release-candidate journeys, comprehensive nightly checks in disposable CI, and read-only production smoke checks. Use deterministic synthetic fixtures and mocked providers. Exclude secrets and private data from evidence.

The consolidated report must identify the tested commit, environment, browser, duration, previous-run trends and sanitised evidence. Report shared, sport-specific and cross-sport outcomes by sport and module, including defect traceability. Preserve failed, skipped, blocked and unexecuted states. Report partial results after runner failures. The reporting adapter in tests/quality/multi-sport-report.mjs provides the grouping and readiness logic for the future nightly pipeline. Scheduling at midnight UK time, report delivery and history ingestion remain gated.
