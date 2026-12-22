# TournamentHQ Appearance proposal

This is an isolated design increment. Classic remains the initial appearance for existing users. The mode selector is a new Appearance item in the signed-in user profile menu, with immediate preview and explicit mode labels. Appearance belongs to the user. It does not change a club's saved colours, crests or public site.

## Audit

- `src/styles.css` uses Tailwind's CSS-first `@theme` aliases backed by the `--thq-*` palette. The same file contains older public and admin CSS with literal colours. A global dark-mode class alone will leave mixed themes.
- `src/styles/adminTournamentHQTheme.css` uses `#admin`-scoped utility overrides and `!important` on legacy lime fills. This is the cause of the Guardian Save button override. Introduce semantic actions and migrate affected controls before removing these overrides.
- `src/theme/OrganisationThemeProvider.tsx` and `src/context/OrganisationThemeProvider.tsx` are separate organisation colour entry points. Keep their output as branding input. Neither should own the signed-in user's appearance.
- `src/components/admin/AdminHeader.tsx` is the shared user-facing entry point. Migrate shared `StatusBadge`, `ThemedSelect`, dialogs and buttons before module-specific palettes. Several modules supply their own status colours and inline Tailwind surfaces, so test them as part of the rollout.

## Token model

Scope appearance on the admin root and explicitly mirror it to any portal root outside that element. Keep `--thq-brand-*` separate from `--thq-ui-*`. Use role tokens for page, panel, raised surface, text, muted text, input, border, overlay, selected item, focus, action and action states. Use paired text/background/border values for each semantic status. Branding can be an approved accent input where contrast passes. Focus, error, disabled and high-contrast colours use the selected UI palette. Do not derive readable text colours from arbitrary club branding without checking the computed pair.

| Mode | Proposed behaviour |
| --- | --- |
| TournamentHQ Classic | Existing dark green and lime visual identity. |
| Dark mode | Neutral charcoal surfaces, limited accent, dark native controls. |
| Light mode | Light surfaces and conventional dark-green actions with high-contrast text. |
| High contrast | Black/white surfaces, explicit outlines and independently selected accent. Respect forced-colours settings with system colour roles. |
| System default | Follow current OS colour scheme and listen for changes. System preference remains saved as System, even when the resolved palette changes. |

Persist one allowlisted value per authenticated user with self-only read/write policy. Cache only that preference locally under a user-specific key for first paint, reconcile with the profile, and clear or switch the cache at account changes. Storage errors fall back to Classic. For anonymous registration, use the accessible public token layer with device defaults, no authentication requirement for rendering the palette, and separate club brand accents.

## Phased migration and verification

1. Approve the swatches and profile interaction, introduce tokens and preference storage, and test first paint, sign-out, switching users, device mode changes and force-colours.
2. Tokenise nav, forms, buttons, focus rings, dropdowns, dialogs, tables and status badges. Migrate the registration components on these primitives and leave feature permissions and business values untouched.
3. Migrate module surfaces in small releases. Replace raw-colour utilities and scoped theme overrides only after the dependent module has a tested token equivalent. Exercise admin Club, Tournament and Platform workspaces and contrast with customer branding.
4. Validate the release matrix using keyboard, screen reader, 200% zoom and narrow screen reflow. Check normal text at 4.5:1, large text and meaningful non-text controls at 3:1, state conveyed with labels/icons, visible unobscured focus and applicable 24 CSS pixel target sizing. Keep readable disabled states as an additional product requirement. Published screenshots and automated contrast checks are evidence, not a claim of WCAG conformance. [WCAG 2.2](https://www.w3.org/TR/WCAG22/) · [Understanding contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum)
