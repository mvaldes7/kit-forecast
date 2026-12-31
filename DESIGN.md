# DESIGN.md — Kit Forecast

This document describes the current visual system of Kit Forecast, built with Vite, React, TypeScript, and plain CSS. The stylesheet is `src/index.css`, loaded by `src/main.tsx`. Chart colors are in `src/ui/palette.ts`. The UI components are in `src/ui/` and `src/App.tsx`.

Where the current code is inconsistent, this document records the difference rather than defining a new standard.

## UI & accessibility house rules

- Load and apply `web-interface-guidelines` and `make-interfaces-feel-better` on every UI PR, and note both in the PR body.
- Light theme only, plain CSS, system fonts (no paid fonts), no new motion libraries, no emojis in UI copy.
- Sentence case for headings, buttons, and labels.
- Mobile tap targets at least 44×44 px; form inputs at least 16 px font size; never disable browser zoom.
- Use `font-variant-numeric: tabular-nums` for numeric readouts, counts, percentages, and tables.
- Colorblind-safe chart palette with text/icon redundancy (never color-only status cues) and a table alternative for chart data.
- Honor `prefers-reduced-motion`.

## Themes

The app has one theme: light. `html` sets `color-scheme: light` in `src/index.css`. There is no dark theme, theme toggle, or `prefers-color-scheme` styling. The dark band at the top of the page (`.app-header`) is part of this light theme.

## Color tokens

All custom properties below are declared on `:root` in `src/index.css`.

| Token | Value | Current use |
|---|---|---|
| `--bg-page` | `#f5f7f8` | Page background, inspector details, dropzone, citation cards, JSON textarea |
| `--bg-surface` | `#ffffff` | Cards, KPI cards, playback bar, modal, inputs |
| `--bg-subtle` | `#f1f5f9` | Segmented controls, privacy box, secondary hover, accepted flags |
| `--bg-selected` | `#eef6fb` | Selected table rows and inspector rows, dropzone with a file |
| `--bg-warn` | `#fff7ed` | Errors, losses, warnings, unresolved review flags |
| `--bg-usable` | `#ecfdf5` | Usable status chips, corrected flags |
| `--text-primary` | `#0f172a` | Main text; also the background of the dark header |
| `--text-secondary` | `#475569` | Subtitles, table headers, supporting text |
| `--text-muted` | `#64748b` | Hints, metadata, chart axis labels |
| `--accent` | `#0072b2` | Primary buttons, links, current step, sliders, focus rings |
| `--accent-hover` | `#005b8f` | Primary button hover |
| `--usable` | `#0f766e` | Usable values and status |
| `--loss` | `#c2410c` | Errors, loss labels, field errors |
| `--border-subtle` | `rgba(15, 23, 42, 0.08)` | Table rows, inspector rows, nested cards |
| `--border-strong` | `rgba(15, 23, 42, 0.16)` | Buttons, inputs, dropzone, checkbox pills |

### Hard-coded colors

Several colors in `src/index.css` are not tokens:

| Use | Values |
|---|---|
| Dark header | White title; subtitle `#94a3b8`; flask chip background `#e6f2f8`; study pill and neutral/accent badges background `#1e293b`, text `#e2e8f0`; edited badge background `rgba(15, 118, 110, 0.28)`, text `#99f6e4`, border `rgba(153, 246, 228, 0.35)`; secondary button border `rgba(255, 255, 255, 0.22)`; ghost button `#cbd5e1`; hover background `rgba(255, 255, 255, 0.1)`; white focus outline |
| Badges | `.badge-neutral`: `#e2e8f0` background, `#1e293b` text. `.badge-accent`: `#e0f2fe` background, `#0369a1` text |
| Warning and loss | `.status-warn`: `#fef3c7` background, `#92400e` text. Loss callout and error list text: `#7c2d12`. Flow loss subtext and effective `.badge-warn` text: `#9a3412` |
| Edited-field indicators | Text `#0f766e` with teal translucent backgrounds and borders based on `rgba(15, 118, 110, …)`, opacity from 0.06 to 0.3 |
| Warning borders | Orange translucent borders based on `rgba(194, 65, 12, …)`, opacity from 0.25 to 0.35 |
| Modal backdrop | `rgba(15, 23, 42, 0.48)` |

`index.html` sets the browser `theme-color` to `#0f172a`. The favicon is a flask outline stroked in `#0072b2`.

### Chart palette

From `src/ui/palette.ts`, whose comment describes it as an Okabe-Ito-inspired series palette. `seriesColorForIndex()` cycles through `SERIES_COLORS` in this order:

| Series | Value | Description in code |
|---|---|---|
| 1 | `#0072B2` | Deep blue |
| 2 | `#009E73` | Clinical teal-green |
| 3 | `#D97706` | Warm amber |
| 4 | `#8E5EA2` | Muted plum |
| 5 | `#2B7A78` | Slate cyan |
| 6 | `#B45309` | Ochre |

`LOSS_COLOR` is `#C2410C` and `USABLE_COLOR` is `#0F766E`.

`src/ui/FlowDiagram.tsx` and `src/ui/WeeklyTimeline.tsx` also set SVG colors directly. Flow nodes are white or `#EEF6FB` with `#CBD5E1` borders unless selected; loss nodes are `#FFF7ED`. Timeline grid lines use `#E2E8F0`.

## Typography

Fonts are defined in `src/index.css`. Both are system font stacks; the stylesheet loads no web fonts.

- `--font-sans`: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`
- `--font-mono`: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`, used for identifiers (`.mono-id`, 0.85em), the study code pill, tube codes, and the JSON editor.

`html` uses antialiased rendering. `body` sets `line-height: 1.5`. Neither `html` nor `body` sets a base font size. Declared font weights are 500, 600, and 700. Main titles use `text-wrap: balance`, and several subtitles and notes use `text-wrap: pretty`.

There is no tokenized type scale. Component rules declare their own sizes:

| Size | Examples |
|---|---|
| 1.5rem | KPI values, weight 700, letter spacing -0.02em |
| 1.375rem | App title, weight 700, letter spacing -0.02em |
| 1.05rem | Card titles, weight 700, letter spacing -0.01em |
| 1rem | Text, number, and date inputs, selects, JSON textarea; inspector detail title |
| 0.98rem, 0.96rem | Dropzone title; setup submit button |
| 0.92rem, 0.9rem | Review and override subheadings, disclosure summaries; buttons, app subtitle, editor titles |
| 0.88rem, 0.86rem, 0.85rem, 0.84rem, 0.83rem, 0.82rem | Tables, checkbox labels, card subtitles, segmented controls, legends, field labels, citations |
| 0.8rem, 0.78rem, 0.76rem, 0.75rem, 0.74rem, 0.72rem, 0.7rem | KPI labels and ranges, table headers, field errors and hints, badges (0.75rem), status chips (0.72rem), override fallback text (0.7rem) |
| 16px, 13px, 12px, 11px | SVG flow diagram and timeline labels |

## Spacing, layout, radius, and shadows

### Spacing

`src/index.css` defines no spacing tokens. Values are written directly in component rules. Common gaps are 4, 6, 8, 10, 12, 14, 16, and 18px, with 8px the most frequent. Other values also occur.

| Element | Current spacing |
|---|---|
| Content column | Centered, `max-width: 1440px`; side padding 20px, or the corresponding safe-area inset if larger; 12px at max-width 640px |
| App shell | Bottom padding 40px; 32px at max-width 640px; `body` adds the bottom safe-area inset |
| Main sections and screen stacks | 16px gaps |
| Workspace and setup grids | 18px gaps |
| Cards | Padding `16px 18px`; card header bottom margin 12px |
| KPI cards and grid | Padding `14px 16px`; grid gap 12px |
| Nested review and editor cards | Padding `10px 12px` or 12px |
| Form fields | 4px gap within a field; 12px gap between fields |
| Buttons | Padding `0 14px`; small buttons `0 12px` |

### Layout and breakpoints

The simulator workspace is a grid with a flexible main column and a 340px controls column. The controls panel is sticky at `top: 16px`. Setup uses a two-column grid (`1.15fr` and `0.85fr`), and KPI cards form four columns.

| Media query | Changes |
|---|---|
| `max-width: 1100px` | Workspace becomes one column; controls become a collapsible panel opened by the header toggle; KPIs become two columns |
| `max-width: 960px` | Setup grid becomes one column |
| `max-width: 760px` | Horizontal scroll hint appears; tube-code yield rows become one column; timeline week slots are at least 44px (`src/ui/timelineLayout.ts`) |
| `max-width: 640px` | KPIs and inspector become one column; page side padding becomes 12px; the expand-view button becomes full width; several controls get larger minimum sizes |

Flag and citation lists, and editor field grids, use `auto-fit` grids that wrap based on available width. Diagrams and tables scroll horizontally inside `.diagram-scroll` and `.table-scroll`.

In expanded time-lapse view (`.is-time-lapse-expanded`), the layout becomes full-bleed, playback stays sticky, and the controls and planning notice are hidden.

### Radius

| Token | Value | Current use in `src/index.css` |
|---|---|---|
| `--radius-outer` | `14px` | Cards, KPI cards, playback bar, modal |
| `--radius-inner` | `10px` | Buttons, segmented controls, selects, dropzone, nested editor cards |
| `--radius-sm` | `8px` | Text and number inputs, notices, inspector rows, error lists |

Other radii are hard-coded: 999px for badges, status chips, stepper pills, and yield bars; 10px for the brand mark; 6px for the study pill; 3px for legend swatches; 4px for the focused privacy link; and `calc(var(--radius-inner) - 3px)` for segmented buttons. Flow diagram SVG nodes use `rx` values of 8, 10, and 13.

### Shadows

From `src/index.css`:

- `--shadow-card`: `0 0 0 1px rgba(15, 23, 42, 0.06), 0 1px 2px -1px rgba(15, 23, 42, 0.06), 0 2px 6px 0 rgba(15, 23, 42, 0.04)`
- `--shadow-modal`: `0 0 0 1px rgba(15, 23, 42, 0.08), 0 12px 32px -8px rgba(15, 23, 42, 0.18)`

The active segmented button has a separate shadow, `0 1px 2px rgba(15, 23, 42, 0.1)`. Highlighted review visits and tube types use an accent border plus `0 0 0 2px rgba(0, 114, 178, 0.18)`.

## Components and patterns

- **Header** (`src/ui/Header.tsx`): Full-bleed dark band shared by setup, review, and simulator. It contains a 40×40px pale chip with a flask icon, the white app title, study badges, a muted subtitle, and actions. A white planning notice overlaps the bottom of the band.
- **Icons**: Inline SVG icons. Header and playback outline icons use `currentColor`, a 1.75 stroke width, and rounded caps and joins (`src/ui/Header.tsx`, `src/ui/PlaybackBar.tsx`).
- **Buttons**: `.btn` is at least 44px high with variants `.btn-primary` (blue), `.btn-secondary` (white with border), and `.btn-ghost` (transparent). `.btn-sm` and `.icon-btn` modify size. Disabled buttons have opacity 0.45. `.table-link-btn` is an underlined blue button for tables.
- **Cards and KPIs**: White `.card` surfaces with a wrapping title and action row. KPI cards in `src/ui/KpiStrip.tsx` show a label, a large value, and a range.
- **Setup and review**: Pill-shaped stepper, dashed upload dropzone, full-width setup submit button (at least 48px high), and a subtle privacy box. Review flags use orange warning cards; accepted flags become subtle gray and corrected flags become pale green, with text labels (`src/ui/ExtractionReviewPanel.tsx`).
- **Forms**: Labels above inputs, with hints and written field errors. Number, text, date, and select inputs have white backgrounds and strong borders. The JSON editor is a vertically resizable monospace textarea. Checkboxes sit inside labeled `.checkbox-pill` elements or beside their labels.
- **Segmented controls**: A subtle grouped container; the active segment is white with a small shadow. Buttons expose `aria-pressed`.
- **Charts**: `src/ui/FlowDiagram.tsx` draws the sample journey as an SVG with translucent flows, a dashed direct-bypass route, and labeled loss branches. `src/ui/WeeklyTimeline.tsx` draws stacked weekly bars with a text legend. `src/ui/TubeCodeYield.tsx` uses horizontal bars. Timeline and yield views have `Chart view` / `Table view` toggles, and `src/ui/DestinationTable.tsx` provides destination data. Legends use 11×11px color swatches beside text.
- **Tables**: `.data-table` has collapsed borders and subtle row dividers. Numeric `.num-col` cells are right-aligned and do not wrap. Selected rows use `.row-selected`.
- **Playback and inspector**: Playback combines previous/next and play controls with a range scrubber and segmented flow-window control. The inspector pairs a scrollable list of rows with a detail panel containing status chips, lineage, and loss callouts.
- **Errors and confirmations**: Errors use warm orange backgrounds, orange borders, and written messages. Review discard confirmation is an inline bar with `role="alertdialog"`.
- **Modal** (`src/ui/StudyEditorModal.tsx`): Centered dialog up to 820px wide and 90vh high, over a dark backdrop. It is a modal dialog that traps Tab focus, closes on Escape, and restores focus to the previously focused element.

## Motion

- CSS transitions in `src/index.css`: buttons transition background and border colors over 140ms and transform and opacity over 120ms, using `ease`. Segmented controls and the dropzone use 140ms color transitions. Inspector rows use 120ms.
- An enabled button scales to 0.98 while pressed.
- There are no CSS `@keyframes` or animation declarations in `src/index.css`, and `package.json` has no motion library.
- With `prefers-reduced-motion: reduce`, all transition and animation durations become `0.01ms !important`, and the pressed button no longer scales.
- In `src/ui/ExtractionReviewPanel.tsx`, navigation to review targets scrolls smoothly, or with `behavior: "auto"` when reduced motion is preferred.
- In `src/App.tsx`, user-started playback advances one week every 650ms, or every 950ms when reduced motion is preferred. Playback still runs under reduced motion; it advances in discrete weeks.

## Accessibility

- **Focus**: Global `:focus-visible` outline is 2px solid `--accent`, offset by 2px. Inside the dark header the outline is white. Timeline bars show focus as an accent stroke on their hit area. The main column and card-title headings, which receive programmatic focus, have no outline.
- **Navigation and announcements**: `src/App.tsx` includes a skip link to the main content and a visually hidden polite live region. `.sr-only` hides content visually while keeping it available to assistive technology. Field errors and other updates use live status messages. Escape exits the expanded time-lapse view.
- **Charts and status**: The flow diagram and weekly timeline SVGs have accessible labels. Flow destination nodes and timeline bars respond to Enter and Space. Inspector status chips and review flags include written status text.
- **Touch targets**: `.btn`, text and number inputs, selects, sliders, checkbox pills, and privacy links have a minimum height of 44px. `.icon-btn` is 44px wide. At `max-width: 640px`, `.seg-btn` and `.btn-sm` become at least 44px high (from 38px and 40px), and `.table-link-btn` becomes at least 44×44px (from 36px high). At `max-width: 760px`, timeline week slots are at least 44px wide.
- **Inputs**: `.number-input`, `.text-input`, `.select-input`, and `.json-textarea` use `font-size: 1rem`, which is 16px at the browser default root size. File inputs are visually hidden and opened through visible buttons.
- **Zoom**: The viewport meta tag in `index.html` is `width=device-width, initial-scale=1.0, viewport-fit=cover`, with no restriction on zoom.
- **Tabular numbers**: Use the `.tabular-nums` class or `font-variant-numeric: tabular-nums`. The class is applied to KPI values, playback labels, destination tables, and other readouts. It is not set globally on tables.

## Inconsistencies in the current implementation

- Typography and spacing have no shared tokens. Many similar font sizes are set per component.
- Some chart colors and all header-specific colors are hard-coded instead of using root tokens.
- `.badge-warn` is declared twice. The later rule changes its text from `--loss` to `#9a3412` and adds a border.
- `.details-summary` has a minimum height of 36px at every viewport width, and no mobile override increases it.
- `.data-table` and `.num-col` do not themselves set tabular numbers. Individual components add `.tabular-nums`.
- The comment in `src/ui/palette.ts` says the palette is WCAG-checked on light surfaces. Calculated against white, `#009E73` is about 3.4:1 and `#D97706` is about 3.2:1; the other series colors are above 4.5:1. These two colors therefore meet 3:1 for non-text graphics on white but not 4.5:1 for normal text.
- `--text-muted` (`#64748b`) is about 4.8:1 on white and about 4.4:1 on the `#f5f7f8` page background.

## What to avoid

- Adding a dark theme, CSS framework, paid or web fonts, new motion libraries, or emojis in UI copy, contrary to the house rules.
- Title case for headings, buttons, and labels. Keep sentence case, except for proper names and identifiers such as the product name.
- Mobile controls smaller than 44×44px, form inputs with text smaller than 16px, and any restriction on browser zoom.
- Communicating status by color alone, or adding a chart without a table alternative.
- Ignoring reduced-motion preferences.

## Reference

[Refero Styles](https://styles.refero.design/) is the place to pick a visual reference.

Chosen reference: **Not chosen yet (Mike's decision)**.

The repository does not currently link to another external visual reference.

## External references

Refero Styles suggestions from Researcher, relayed by Product Lead, Dec 30, 2026. These are candidates waiting for Mike's pick. Use them only as visual references; don't copy tokens, values or other details from them.

- Dub: https://styles.refero.design/style/b0d80806-b724-4ed1-a1d1-074edd3c9bc9 (moderate fit; provisional because it wasn't viewed live)
- Graphy: https://styles.refero.design/style/7f9eabb2-3f76-477d-849f-e868e698f421 (runner-up)
