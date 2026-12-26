# TournamentHQ multi-sport assessment

**Approval checkpoint** · Source review of carlossik/bhmff-website at main `1a32e3f285e9793ff70dfa30544e63d9c386fc95`. Scope is tournament competitions. Club fixtures and their RSVP, results and payment flows remain independent.

**Recommendation** · Start with an opt-in basketball league. It exercises court allocation, multiple officials, period scoring and different standings while retaining the existing team schedule. Design for individual entries now so tennis and golf can use the same competition lifecycle.

[Interactive concept](multi-sport-preview.html) · [Desktop in Classic](multi-sport-desktop.png) · [Mobile in Light](multi-sport-mobile.png)

Open the HTML locally in this checkout. Switch between basketball and golf, select a tab and change appearance. The preview loads the existing logo, admin theme and appearance CSS. It uses fictional data and temporary selections. In the app, inherit AdminAppearance and the signed-in user's preference, including System and forced contrast. Retain organisation branding on public pages.

## What is reusable today

Source paths below are relative to `src` and admin component paths to `components/admin`.

| Area | Finding and implication |
| --- | --- |
| Configuration | Competitions/CompetitionForm and CompetitionManager require and save sport_id. services/sportsService.ts exposes slugs and ordered official roles. Use that identity. services/sportRulesResolutionEngine.ts detects football, basketball, rugby, cricket, volleyball and netball from text and recommends timing for league or knockout. Hockey, tennis and golf are absent there. Keep cricket data intact. Detection is only a suggestion. Confirm active catalogue and role records before rollout. |
| Competition engine | TournamentGenerator/competitionEngine.ts pairs IDs for single and double round robin, limited schedules and knockout first rounds. Reuse pairing and bye handling behind an entry mapping. Add explicit advancement from confirmed outcomes for later rounds. A golf field requires grouped starts. |
| Generator | tournamentGeneratorService reads groups, competition teams, memberships, venues and existing fixtures. TournamentGenerator.tsx previews and adjusts clashes, considers home venues and filters officials by sport, then selects referees and calls FootballRulesEngine.getProfileForFormat even for Director recommendations. Separate pairing, time allocation and role assignment. |
| AI Tournament Director | AITournamentDirector uses services/tournamentAnalysisService.ts for readiness, risks and navigation into generation. Its config sets seven days between rounds, a 90-minute minimum, adult-league and a conditional publishImmediately flag. Feed it the same approved rules and availability as the generator. Require explicit publication for new sports. |
| Fixtures and resources | Fixtures/fixtureTypes.ts has two competition-team IDs, kickoff, stage, group, venue and status. Formats are 5v5, 7v7, 9v9 and 11v11. Official selections assume referee, two assistants and fourth official. Venues/venueTypes.ts describes a site and home teams. A basketball 5v5 selection alone cannot express court inventory or crew requirements. |
| Results | Results/resultTypes.ts and resultService.ts store one score pair per result with report, player of match, publication and public-name controls. Preserve those permissions and the existing match access checks. Totals alone lose sets, overtime, shootouts and scorecards. Keep football goals and club results on their current paths. |
| Standings | components/public/PublicGroupStandings.tsx calls utils/calculateStandings.ts (3/1/0, goal difference, goals for, name). pages/public/PublicTablesPage.tsx has its own calculation and goal columns. Compare both outputs before any consolidation. New admin, group and public tables should consume one ranked projection with the correct visibility filter. |
| Eligibility | The 20261220005200 migration's check_competition_participant_eligibility requires club and competition authority and an entered team. It reads sex and birth-window criteria against existing records. Direct entrants need an agreed authorisation path before launch. Never create placeholder teams to pass the check. |

## Proposed shared contracts

1. **Resolve rules once.** Map sport_id to a stable slug and a versioned discipline profile. Apply approved age, jurisdiction, stage and organiser overrides in that order, validating supported combinations. Record the resolved version and decisions at schedule approval. Changes require a reviewed revision and impact preview. Keep CompetitionRules acceptance as the acknowledgement workflow. Existing football continues unchanged. Block unknown new configurations with an explanation.
2. **Enter competitors.** A competition entry references an existing team, one authorised person or a pair of people. Expand team rosters only where permitted. A stage defines format, seeding, progression and grouping. A contest has two opposing entries or a field with multiple starts. Distinguish competitive entries from scheduling groups. A golf group shares a tee time and each person retains an independent score.
3. **Plan and validate.** A profile supplies expected elapsed booking time, changeover, rest, overtime reserve, resource type and required role counts. Reuse venues as sites with bookable pitches, courts or tee slots. Check overlapping entries, shared players, facilities, qualified available officials and external bookings. For variable-length matches allow buffers and delay warnings. Director and manual generation must return the same blockers, explanations and alternatives. Preview, revalidate on save and publish explicitly with the existing audit trail.
4. **Record and rank.** Validate typed segments (period, set/game or hole) and outcomes (win, draw, forfeit, withdrawal, abandonment) against the frozen rules. Derive totals, deciders and winner separately. A draft cannot advance a bracket. On confirmation recompute affected standings and flag dependent fixtures for review if corrected. Public reads use published results only. Apply ordered tie-breaks, including tied subsets where required. Escalate unresolved advancement ties. Derive statistics from verified segments or optional attributed events, never infer player statistics from totals.
5. **Keep service ownership.** Reference registration and roster IDs. Request eligibility, safeguarding, guardian authority, consent and rules acceptance from existing owners at entry and before participation. Unresolved checks trigger restricted review. Expose only permitted status and display names. Keep sensitive evidence out of Director inputs, public statistics and messages. Finance owns charges, refunds and payment status. Hand approved fixture changes to existing communication services with a stable event ID and current recipient permissions. No new contact lists, payment flows or onboarding paths.

## Candidate profiles for organiser review

These are configurable competition examples. Confirm discipline and governing rules before enabling each profile.

| Sport | Entry, format and scoring | Ranking and statistics | Resources and roles |
| --- | --- | --- | --- |
| Football | Team, existing halves, goals, extra time and penalties | Preserve existing tables and scorers | Pitch, current referee crew |
| Basketball | Team, 5v5, four timed quarters, repeat overtime until decided | League points, differential, points for, quarter splits | Court, referees, scorer |
| Rugby | Team, select union or league, halves, weighted tries and kicks | Configurable bonus points, difference, tries | Pitch, referee and assistants |
| Hockey | Team, start with field hockey, quarters, goals and separate shootout | Match points, goal difference, goals | Turf, umpires and technical official |
| Netball | Team, quarters and optional extra time | Match points, goal ratio with explicit zero-denominator rule, goals | Court, umpires and timekeeper |
| Volleyball | Team, best of sets, target and winning margin per set | Match points, set and rally point ratios, set scores | Court, referees and scorer |
| Tennis | Singles or pair, games, sets and tie-breaks | Bracket winner or pool wins, set and game differences | Court, chair umpire or approved self-officiation |
| Golf | Individual, grouped tee times, hole strokes and penalties | Lowest gross strokes, to par, shared ranks or approved countback | Course, tee, starter and scorer |

## Delivery gates

| Phase | Scope and exit condition |
| --- | --- |
| 0 · Decision now | Approve the architecture and basketball pilot scope. Confirm whether the sample league awards 2 for a win and 1 for a played loss, breaks ties by differential then points for, and uses four 10-minute periods plus repeated 5-minute overtime. Agree separate forfeit and unresolved tie policies. |
| 1 · Compatibility | After approval, define profile and entry interfaces and capture representative football schedules, results and both table outputs. Coordinate persistence with schema owners before any shared change. Keep new profiles disabled by default. |
| 2 · Basketball | Pilot a four-team round robin on two courts. Demonstrate six unique fixtures, no resource clashes, a missing official blocking publication, a tied fourth quarter requiring overtime, and matching published tables after a correction. Confirm football parity. Disable the pilot flag to return to existing operation while retaining records. |
| 3 · Other team sports | Introduce netball, field hockey and rugby with approved role and ranking policies. Add volleyball to validate set scoring. Review one representative schedule and decisive tie per profile. |
| 4 · Individuals | After eligibility approval, use tennis singles and doubles to verify person-level conflicts and pair access. Then prove golf grouped starts, incomplete cards and ascending leaderboard ties. |

**Shared schema coordination required** before implementing rule snapshots, non-team entry references and permissions, contest slots, venue resources, role assignments or segmented results. First map existing storage and read policies with competition, registration and safeguarding owners. Agree tenant boundaries, stable identifiers, existing football read compatibility, correction history and rollback. No proposed database change is authorised by this assessment.

**Verification scope** · Static source audit and local preview checks only. No live catalogue, deployment status, database contents or production behaviour were verified.
