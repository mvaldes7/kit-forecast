# DESIGN.md — Kit Forecast

This document is the **target** visual design for Kit Forecast, a Vite, React, TypeScript, and plain CSS app. The stylesheet is `src/index.css`, loaded by `src/main.tsx`. Chart colors are in `src/ui/palette.ts`. The UI components are in `src/ui/` and `src/App.tsx`.

It replaces the earlier record of the current look. The current implementation is described only where it helps explain what changes. Values below are the target; where the code still uses older values, the follow-up list at the end says so.

## UI & accessibility house rules

- Load and apply `web-interface-guidelines` and `make-interfaces-feel-better` on every UI PR, and note both in the PR body.
- Light theme only, plain CSS, no paid fonts, no new motion libraries, no emojis in UI copy.
- Sentence case for headings, buttons, and labels.
- Mobile tap targets at least 44×44 px; form inputs at least 16 px font size; never disable browser zoom.
- Use `font-variant-numeric: tabular-nums` for numeric readouts, counts, percentages, and tables.
- Colorblind-safe chart palette with text/icon redundancy (never color-only status cues) and a table alternative for chart data.
- Honor `prefers-reduced-motion`.

## Direction

Kit Forecast should feel like a quiet, dense analytics dashboard: a near-white canvas, hairline borders instead of shadows, compact monochrome type, and one blue used only for links, focus, and highlights. Primary actions are near-black filled buttons. Charts stay calm, with one clear series emphasis and light grid lines.

- **Dub** (primary) sets the dashboard, table, and control style below the header: compact spacing, hairline `#e5e5e5` borders, pill-shaped buttons, 12px cards, pill tags, and medium-weight headings.
- **Graphy** (secondary) sets the chart style: a soft gray canvas behind white chart cards, hairline chart borders, light grid lines, and a single saturated blue for the emphasized series.

Both references are used as visual direction only. No proprietary assets, logos, illustrations, or fonts from either reference are copied. Satoshi (Dub) and Aeonik (Graphy) are not free, so the target uses Inter, which both references list as a fallback.

## Color tokens (target)

Light theme only. `html` keeps `color-scheme: light`.

| Role | Target value | Token | Notes |
|---|---|---|---|
| Page canvas | `#fafafa` | `--bg-page` | Near-white, replaces `#f5f7f8` |
| Card and control surface | `#ffffff` | `--bg-surface` | Unchanged |
| Subtle surface, hover, nested panels | `#f5f5f5` | `--bg-subtle` | Replaces `#f1f5f9` |
| Selected row or dropzone with a file | `#eff6ff` | `--bg-selected` | Selection is never shown by color alone |
| Primary text and headings | `#171717` | `--text-primary` | |
| High-emphasis text, primary button fill | `#0a0a0a` / `#171717` | `--action` (fill), hover `--action-hover` `#0a0a0a` | |
| Secondary text, labels, table headers | `#525252` | `--text-secondary` | |
| Muted text, hints, metadata, axis labels | `#666666` | `--text-muted` | Dub's `#737373` is only 4.35:1 on `#f5f5f5`, so the target darkens it |
| Hairline border (cards, tables, dividers) | `#e5e5e5` | `--border-subtle`; card edge via `--shadow-card: 0 0 0 1px #e5e5e5` | Replaces shadows as the main container edge |
| Control border (inputs, secondary buttons) | `#d4d4d4` | `--border-strong` | Decorative edge; inputs also keep their label |
| Accent (links, active states, highlights, sliders) | `#2563eb` | `--accent` | Never a large background fill |
| Focus ring, link text | `#1d4ed8` | `--focus-ring`; `--accent-hover` | 2px solid, 2px offset |
| Primary filled button | `#171717` fill, `#ffffff` text; hover `#0a0a0a` | `--action` | One per surface |
| Usable / success | `#0f766e` on `#ecfdf5` | `--usable` | Kept, with text labels |
| Warning / loss | `#c2410c` on `#fff7ed` | `--loss` | Kept, with text labels |

Status colors stay as they are because they already pass AA and carry written labels. The dark `#0f172a` header band from M7-9 stays on setup, review, and simulator, using the dedicated `--bg-header` token.

## Typography (target)

- **Family:** Inter for all UI text, with the current system stack as fallback. Inter is self-hosted through the `@fontsource-variable/inter` npm package (OFL-1.1 font files), imported once in `src/main.tsx`. The bundled font family is `"Inter Variable"`, which comes first in `--font-sans`, followed by `Inter` and the existing system stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`.
- **Monospace:** the current system monospace stack for identifiers, study codes, tube codes, and the JSON editor.
- **Weights:** 400 body, 500 emphasis, buttons, and headings, 600 only for small labels that need it. Headings drop from 700 to 500.
- **Scale:**

| Step | Size / line height | Use |
|---|---|---|
| Display | 30px / 1.2, weight 500, -0.02em | Entry screen title, if a follow-up adds one |
| Title | 1.375rem (22px), weight 700, -0.02em | App title in the dark header, as on main |
| Section | 16px / 1.4, weight 500 | Card titles |
| Body | 14px / 1.5, weight 400 | Dense dashboard text and tables |
| Reading | 16px / 1.5 | Long explanatory copy and all form inputs |
| Small | 13px / 1.4 | Hints, metadata |
| Micro | 12px / 1.3 | Badges, step pills, axis labels |

- Headings use `text-wrap: balance`; short supporting text uses `text-wrap: pretty`.
- Numeric values use tabular numbers.

## Spacing, radius, and elevation (target)

- **Base unit:** 4px. **Scale:** 4, 8, 12, 16, 20, 24, 32, 40px (the existing `--space-*` tokens).
- **Density:** compact. Element gap 8px, card padding 16px, gap between cards 12–16px, gap between page sections 24px on desktop and 16px on mobile.
- **Content width:** 1200px maximum for the dashboard column, down from 1440px, so tables and charts stay readable. Expanded time-lapse view stays full-bleed.
- **Radii:** inputs 6px, buttons pill-shaped (999px, `--radius-button`), cards 12px, large panels 16px, badges and pills 999px. Nested radii stay concentric (inner radius ≤ outer radius).
- **Elevation:** 1px `#e5e5e5` borders define cards, tables, and panels. Shadows are kept only for overlays such as the modal (`--shadow-modal`).

## Buttons and controls (target)

| Control | Target |
|---|---|
| Filled primary | `#171717` background, white text, pill shape (999px radius), at least 44px high, 0 14px padding, weight 500 |
| Secondary | White background, 1px `#d4d4d4` border, `#171717` text, pill shape (999px radius), at least 44px high |
| Ghost | Transparent, pill shape (999px radius), `#525252` text; hover `#f5f5f5` background and `#171717` text |
| Link button and links | `#1d4ed8` text, underlined |
| Inputs and selects | White background, 1px `#d4d4d4` border, 6px radius, 16px text, at least 44px high |
| Segmented controls | `#f5f5f5` track, active segment white with a hairline border |
| Badges and tags | Pill shape, `#f5f5f5` background, 1px `#e5e5e5` edge, `#525252` text, 12px |

All controls keep a visible `:focus-visible` ring, a hover state with equal or higher contrast, and at least 44×44px targets on touch.

## Header, hero, and layout (target)

- **Header:** every screen (setup, review, and simulator) keeps the original dark blue header band. Mike: "yeah let me see the full look.  Also I still want to keep that dark blue header if I can" (Jan 1, 2027). Everything below the header uses the Dub tokens.
  - Background `#0f172a` (`--bg-header`); `theme-color` is also `#0f172a`.
  - Padding: 20px top and 46px bottom on desktop; 16px top and 40px bottom at max-width 640px. Expanded time-lapse view keeps its 16px bottom padding.
  - A 40px flask mark on `#e6f2f8` with a `#0072b2` icon; white, 22px, weight-700 title; subtitle `#94a3b8`.
  - Badges and study pill: `#e2e8f0` on `#1e293b`. Edited badge: `#99f6e4` on translucent teal.
  - Secondary actions: white text with a translucent white border. Ghost actions: `#cbd5e1`, white on hover. The mobile Parameters button keeps the original blue `#0072b2`.
  - Focus rings inside the header are white.
  - The planning notice and step pills sit below the header and keep their Dub style.
- **Entry screen (setup):** the header above, then the planning notice as a small muted line (no floating card), then the compact step pills, then the two setup cards. The step pills are white with hairline borders; the current step is a near-black pill with white text.
- **Simulator:** KPI row as compact white cards with hairline borders, the playback bar and charts in white cards, and the controls column on the right. Tables use hairline row dividers, 13–14px text, and right-aligned tabular numbers.
- **Review:** same header and card treatment; flags keep their written status labels.

## Charts (target, from Graphy)

- Chart cards are white with a 1px `#e5e5e5` border on the near-white canvas.
- Grid lines `#e5e5e5`; axes and node borders `#d4d4d4`.
- The emphasized series uses `#2563eb`; other series use the palette below, with markers, labels, or line styles so series are not distinguished by color alone.
- Every chart keeps its table alternative.
- No gradients, 3D effects, or decorative chart illustrations.

### Chart palette and contrast

The series palette in `src/ui/palette.ts` was fixed in M7-15 (PR #37) and is the target palette. `#009E73` and `#D97706`, which failed 4.5:1 on white, were replaced by `#007A59` and `#9A5B04`.

| Series | Value | On `#ffffff` | On `#fafafa` | On `#f5f5f5` |
|---|---|---|---|---|
| 1 Deep blue | `#0072B2` | 5.19:1 | 5.00:1 | 4.76:1 |
| 2 Deep teal-green | `#007A59` | 5.35:1 | 5.15:1 | 4.90:1 |
| 3 Deep amber | `#9A5B04` | 5.42:1 | 5.22:1 | 4.97:1 |
| 4 Muted plum | `#8E5EA2` | 4.91:1 | 4.72:1 | 4.51:1 |
| 5 Slate cyan | `#2B7A78` | 5.05:1 | 4.86:1 | 4.63:1 |
| 6 Ochre | `#B45309` | 5.02:1 | 4.83:1 | 4.61:1 |
| Emphasis (accent) | `#2563eb` | 5.17:1 | 4.95:1 | 4.74:1 |
| Loss | `#C2410C` | 5.18:1 | — | — |
| Usable | `#0F766E` | 5.47:1 | — | — |

## Accessibility and contrast

Target text and control colors, WCAG 2 contrast:

| Foreground | Background | Ratio |
|---|---|---|
| `#171717` | `#ffffff` | 17.93:1 |
| `#0a0a0a` | `#ffffff` | 19.80:1 |
| `#525252` | `#ffffff` | 7.81:1 |
| `#525252` | `#f5f5f5` | 7.17:1 |
| `#666666` | `#ffffff` | 5.74:1 |
| `#666666` | `#fafafa` | 5.50:1 |
| `#666666` | `#f5f5f5` | 5.27:1 |
| `#666666` | `#f5f7f8` (current page background) | 5.34:1 |
| `#2563eb` | `#ffffff` | 5.17:1 |
| `#ffffff` | `#2563eb` | 5.17:1 |
| `#ffffff` | `#171717` | 17.93:1 |
| `#1d4ed8` focus ring | `#ffffff` | 6.70:1 |
| `#1e40af` | `#ffffff` | 8.72:1 |

### Dark header contrast

| Text or element | Foreground | Background | Background value | Ratio |
|---|---|---|---|---|
| Header title, secondary buttons, and focus rings | `#ffffff` | Header | `#0f172a` | 17.85:1 |
| Header subtitle | `#94a3b8` | Header | `#0f172a` | 6.96:1 |
| Header badges and study pill | `#e2e8f0` | Badge | `#1e293b` | 11.87:1 |
| Edited badge | `#99f6e4` | Edited badge (composite) | `#0f323d` | 10.79:1 |
| Ghost button | `#cbd5e1` | Header | `#0f172a` | 12.02:1 |
| Secondary button on hover | `#ffffff` | Hover (composite) | `#272e3f` | 13.56:1 |
| Ghost button on hover | `#ffffff` | Hover (composite) | `#272e3f` | 13.56:1 |
| Flask icon | `#0072b2` | Flask chip | `#e6f2f8` | 4.55:1 |
| Mobile Parameters button | `#ffffff` | Blue button | `#0072b2` | 5.19:1 |

Not for text: `#a3a3a3` (2.52:1 on white), `#d4d4d4`, and `#e5e5e5` are decorative or disabled-state colors only.

Other requirements:

- Visible, unobscured `:focus-visible` rings on every interactive element, including inside the header.
- Targets at least 44×44px on touch; inputs at least 16px text; zoom never disabled.
- Status never shown by color alone; charts have table alternatives.
- `prefers-reduced-motion: reduce` removes transitions and the pressed-button scale.
- Safe-area insets respected on the header and page columns.

## Scope

**Built in PR #38 (M7-21):**

- `DESIGN.md` rewritten as the Dub/Graphy target.
- First preview (head `78be262`): the entry screen header, planning notice, and step pills only. That was too subtle, because nothing below the header changed.
- Second pass: the target tokens are now the global values.
  - Palette: `--bg-page` `#fafafa`, `--bg-subtle` `#f5f5f5`, `--bg-selected` `#eff6ff`, text `#171717` / `#525252` / `#666666`, accent `#2563eb`, borders `#e5e5e5` / `#d4d4d4`.
  - Type: `--font-sans` starts with the bundled Inter, with the existing system stack as fallback. Inter is self-hosted through `@fontsource-variable/inter` as `"Inter Variable"`. Card titles, KPI values, and table headers use weight 500.
  - Radii: cards 12px (`--radius-outer`), 8px (`--radius-inner`), inputs 6px (`--radius-sm`).
  - Cards, KPI cards, and the playback bar use a 1px `#e5e5e5` edge instead of layered shadows.
  - Buttons are pill-shaped: near-black filled primary (`--action`), hairline secondary, ghost.
  - Focus rings use `#1d4ed8` (`--focus-ring`).
  - Chart borders and grid lines use `#d4d4d4` and `#e5e5e5`. The series palette is unchanged.
  - `theme-color` is `#0f172a`, matching the restored dark header.
- The setup screen is restyled: both setup cards, the dropzone (`#f5f5f5` with a dashed `#d4d4d4` border), the near-black pill submit button, pill demo and JSON buttons, inputs and sliders, and the privacy panel (white card with a hairline border).
- The review and simulator screens use the restored dark blue header, the muted planning-notice line, hairline step pills, and the new cards, buttons, and inputs.
- On mobile, each step arrow stays with the pill before it when the steps wrap.

- Inter is self-hosted through `@fontsource-variable/inter`.
- The original dark blue header is restored on every screen, per Mike's decision above.

**Follow-ups, after Mike reviews the preview:**

- Apply the 1200px content width and any denser table spacing from the Dub target.
- Restyle charts further toward the Graphy direction, if Mike wants it.
- The earlier `--hero-*` preview tokens remain declared but are no longer needed.

## What to avoid

- Adding a dark theme, CSS framework, paid fonts, new motion libraries, or emojis in UI copy.
- Title case for headings, buttons, and labels, except proper names and identifiers such as the product name.
- Heavy drop shadows on cards; use hairline borders.
- Using the blue accent for large background fills or decoration.
- Mobile controls smaller than 44×44px, form inputs with text smaller than 16px, and any restriction on browser zoom.
- Communicating status by color alone, or adding a chart without a table alternative.
- Ignoring reduced-motion preferences.

## Reference

[Refero Styles](https://styles.refero.design/) is the place to pick a visual reference.

Chosen reference — primary: [Dub](https://styles.refero.design/style/b0d80806-b724-4ed1-a1d1-074edd3c9bc9), for the compact, dense dashboard and table style; secondary — [Graphy](https://styles.refero.design/style/7f9eabb2-3f76-477d-849f-e868e698f421), for charts. Product Lead chose these after Mike left the choice to Product Lead.

Mike: "I actually like both for kit forecast.  I'll leave that one to you." (Dec 30, 2026, relayed by Product Lead).

On Jan 1, 2027, Mike asked to turn this into a target design and preview the entry screen hero, the same way as Bay Area ER Atlas: "have builder do the same for kit-forecast as well" (relayed by Product Lead). The earlier note to use the reference only as a visual guide and keep the existing tokens was removed so the target can be built.
