---
name: AI Study Buddy
description: Study app that turns a student's own curriculum into checked practice material. Stock shadcn/ui on Next.js + Tailwind 3 (with-supabase starter); this DESIGN.md specifies only the verification-status layer on top.
status: final
created: 2026-10-19
updated: 2026-12-11
sources:
  - .docs/planning-artifacts/prds/prd-ai-study-buddy-2026-10-16/prd.md
  - .docs/planning-artifacts/architecture/architecture-ai-study-buddy-2026-10-19/ARCHITECTURE-SPINE.md
colors:
  # All other shadcn tokens (background, foreground, secondary, muted, accent,
  # card, popover, border, input, destructive) inherit the starter's default
  # palette unchanged. 2026-12-11 (Minimal+): primary and ring are one blue
  # accent colour. The verification states are added.
  # [ASSUMPTION] values from the Tailwind default palette.
  primary: '#1D4ED8'                 # blue-700, white text (6.70:1); ring follows
  primary-dark: '#93B4FD'            # light blue, near-black #0A0A0A text (9.60:1)
  status-verified: '#047857'          # emerald-700
  status-verified-bg: '#ECFDF5'       # emerald-50
  status-unverified: '#78350F'        # amber-900
  status-unverified-bg: '#FEF3C7'     # amber-100
  status-unverified-border: '#B45309' # amber-700
  status-verified-dark: '#34D399'     # emerald-400
  status-verified-bg-dark: '#022C22'  # emerald-950
  status-unverified-dark: '#FDE68A'   # amber-200
  status-unverified-bg-dark: '#451A03'      # amber-950
  status-unverified-border-dark: '#B45309'  # amber-700
typography:
  inherited: { note: 'shadcn / with-supabase starter ramp, no overrides' }
rounded:
  inherited: { note: 'shadcn defaults, no overrides' }
spacing:
  inherited: { note: 'Tailwind default scale, no overrides' }
components:
  badge-checking:
    variant: 'shadcn Badge secondary'
    icon: 'lucide Clock'
  badge-not-checked:
    variant: 'shadcn Badge outline'
    icon: 'lucide CircleDashed'
  badge-verified:
    foreground: '{colors.status-verified}'
    background: '{colors.status-verified-bg}'
    foreground-dark: '{colors.status-verified-dark}'
    background-dark: '{colors.status-verified-bg-dark}'
    icon: 'lucide CheckCircle2'
  badge-unverified:
    foreground: '{colors.status-unverified}'
    background: '{colors.status-unverified-bg}'
    foreground-dark: '{colors.status-unverified-dark}'
    background-dark: '{colors.status-unverified-bg-dark}'
    icon: 'lucide AlertTriangle'
  unverified-reason:
    foreground: '{colors.status-unverified}'
    foreground-dark: '{colors.status-unverified-dark}'
    card-border-left: '{colors.status-unverified-border}'
    card-border-left-dark: '{colors.status-unverified-border-dark}'
  source-chip:
    variant: 'shadcn Button link, size sm'
    icon: 'lucide FileText'
  answer-feedback:
    background: 'shadcn muted'
    foreground: 'shadcn foreground'
    icons: 'lucide Check (Riktig) · CircleMinus (Delvis riktig) · X (Feil)'
---

## Brand & Style

AI Study Buddy has no brand design of its own. It uses the shadcn/ui look from the `with-supabase` starter as it ships: the neutral default palette, the starter's font, and the standard radii, plus light and dark mode. The product's character comes from the copy (see `EXPERIENCE.md` Voice and Tone) and from one visual layer that is specific to the product: how the trust status of every AI-generated item is shown.

Restyling shadcn components or adding brand colors goes against this spec. The defaults are the contract, with one exception since 2026-12-11: the primary colour is blue (see Change log).

## Colors

- **All shadcn tokens** inherit the starter's default palette with no overrides, except `--primary` and `--ring`.
- **Primary blue** (2026-12-11): `{colors.primary}` with white text in light mode, `{colors.primary-dark}` with near-black text in dark mode. It marks the main action on a screen (filled buttons such as "Ta quiz" and "Logg inn"), the focus ring, the native radio buttons and the landing page's step numbers. It is never used for status: green stays "Verifisert" only, amber "Ikke verifisert" only. `--muted-foreground`, `--destructive`, `--destructive-text` and `.muted-surface` are unchanged.
- **Verification green** (`{colors.status-verified}` on `{colors.status-verified-bg}`) is used only on the "Verifisert" badge. It is never used on buttons, success toasts, quiz feedback, or decoration, so green keeps the single meaning "checked against the source".
- **Verification amber** (`{colors.status-unverified}` on `{colors.status-unverified-bg}`, with `{colors.status-unverified-border}` as the card's left border) is used only for "Ikke verifisert". It is amber and not `destructive` red, because an unverified item is a caution and not an error.
- **"Sjekkes" and "Ikke sjekket"** use shadcn's `secondary` and `outline` badges and add no color of their own. They are neutral states.
- **Dark mode** binds the `-dark` tokens, as listed per component in the frontmatter.

Measured contrast (WCAG 2.x):

| Pair | Light | Dark | Needed |
|---|---|---|---|
| Verified badge text on its background | 5.21:1 | 7.88:1 | 4.5 |
| Unverified badge text on its background | 8.15:1 | 12.03:1 | 4.5 |
| Unverified reason on the card | 9.07:1 | 15.98:1 | 4.5 |
| Unverified left border against the card | 5.02:1 | 3.96:1 | 3.0 |
| Primary button text on primary (2026-12-11) | 6.70:1 | 9.60:1 | 4.5 |
| Primary as text or ring on the background | 6.70:1 | 9.60:1 | 4.5 |

## Typography

Inherited from the starter (Geist). Since 2026-12-11 the large headings (the landing page h1 and the Document page h1) use `tracking-tight` and a larger step of the ramp (`text-4xl`/`sm:text-5xl` on the landing page, `text-3xl` on the Document page), and section headings on the finished Document page are `text-lg font-semibold`. No new font. The unverified reason is set at body size (`text-sm`), not caption size, because it is content the user has to read.

## Layout & Spacing

The Tailwind default scale is inherited. Reading surfaces (material lists, quiz, and Q&A) are centered at `max-w-3xl`. On desktop the source view uses the full width, split into an item column and a source column of about 50% each, and neither column can be dragged below 30%.

## Elevation & Depth

Inherited from shadcn. Items are `Card`s with the default border and no shadow.

## Shapes

Inherited from shadcn. Badges use shadcn's Badge shape.

## Components

Used unchanged from shadcn: `Button`, `Card`, `Badge`, `Dialog`, `AlertDialog`, `Sheet`, `Progress`, `RadioGroup`, `Textarea`, `Label`, `Toast` (Sonner), `Skeleton`, `ScrollArea`, `ResizablePanelGroup`, `Toggle`.

The product-specific components are combinations of these:

- **Verification badge.** A shadcn `Badge` with an icon and a text label, placed in the top-right corner of the item card. There are four variants: `badge-checking` "Sjekkes", `badge-not-checked` "Ikke sjekket", `badge-verified` "Verifisert", and `badge-unverified` "Ikke verifisert". The icon and the text are always shown together. The "Ikke sjekket" explanation line is `text-sm text-muted-foreground`, not amber.
- **Edited marker.** `text-xs text-muted-foreground`, next to the badge.
- **Unverified reason.** A line under the item content in `text-sm` and `{colors.status-unverified}`, with an `AlertTriangle` icon in front. The card gets a 4px left border (`border-l-4`) in `{colors.status-unverified-border}`, so unverified items stand out when scrolling a list.
- **Source chip.** One small link button per referenced page ("s. 12"), led by the label "Kilde:", bottom-left on the item card. Where a list mixes Documents, the Document name comes before the page: "Kilde: Uke 5 – Datamodellering, s. 12".
- **Answer feedback.** A block under the question on a `muted` background. From top to bottom it shows:
  - the verdict as an icon and bold text in `foreground`: "Riktig", "Delvis riktig", or "Feil";
  - for multiple choice, the options with text markers: "✓ Riktig svar" on the correct option and "Ditt svar" on the user's choice;
  - the explanation or AI feedback;
  - the unverified reason, if the question has one;
  - the source chip.

  Neither the verification green nor `destructive` red is used here.
- **Source view.** On desktop, a `ResizablePanelGroup`; on mobile, a full-screen `Sheet`. The PDF page is drawn at the panel's full width on a `muted` background, so the page edge is visible. The text mode shows plain text in a `ScrollArea`.
- **Upload dropzone.** A `Card` with a dashed `border` and a "Velg filer" button in the middle. It switches to a `muted` background while a file is dragged over it, and to 50% opacity with an explanation line while it is disabled.
- **Generation progress.** A vertical list of steps, each with a status icon: `Circle` for waiting, `Loader2` (spinning) for in progress, and `Check` for done. The step name and its status are always shown as text.
- **Document card.** A `Card` with the file name, the page count and a status `Badge`: `secondary` while extracting ("Leser filen …"), `outline` when "Klar", and `destructive` for "Kan ikke leses" and "Noe gikk galt", because those are real errors. "Slett" is an `outline` button.

→ Visual references: `mockups/upload.html`, `mockups/quiz.html`, and `mockups/source-view.html`. Where a mock and this spec disagree, the spec wins.

## Do's and Don'ts

| Do | Don't |
|---|---|
| Use shadcn components and tokens unchanged (the blue primary is the one exception) | Introduce more brand colors, custom fonts, or custom radii |
| Use the blue primary for the main action and focus | Use the blue primary for status or quiz feedback |
| Show every verification state and quiz verdict as an icon and text | Signal status or right/wrong with color alone |
| Use amber for "Ikke verifisert" | Use `destructive` red for unverified items. They are a caution, not an error |
| Reserve green for "Verifisert" | Use the verification green on buttons, toasts, or quiz feedback |
| Show the unverified reason in full, at body size | Put the reason only in a tooltip |

## Change log

### 2026-12-11: one accent colour (Minimal+)

The spec said "no accent colour": every shadcn token unchanged, colour only for verification status. That is replaced by one accent colour, a blue `--primary` (and `--ring`) in both themes.

Why: the course lecturer puts weight on design. Five design directions were sketched on 2026-12-11 (Minimal+, Kildefokus, Lesesal, Kveldsøkt, Plakat; see `.docs/planning-artifacts/ux-designs/design-directions-2026-12-11/`), and the student chose Minimal+: closest to the current app, keeps the study-material layout, lowest risk. The agent had recommended Kildefokus.

What stays: the status colours and their rules, `--muted-foreground`, `--destructive`, `--destructive-text`, `.muted-surface`, the radii and Geist. The landing page and the Document page layout changes are described in `EXPERIENCE.md`.
