# Owed — consumer compensation assistant (MVP)

Works out what a UK **residential broadband or landline** customer is owed under
Ofcom's automatic compensation scheme, and writes the letter that chases it.

The user sends that letter themselves. We are not a claims management company:
we never contact the provider, never act as anyone's representative, and take no
percentage of anything recovered.

## The one rule that shapes everything

**Money is computed in code, never by a model.** The model's only job — when it
is added — is turning unstructured input into structured facts. A plain
TypeScript function turns those facts into a figure. Every pound on screen is
`rate × count`, where the rate comes from a versioned JSON rules pack and the
count comes from dates the user confirmed.

`src/extraction.ts` holds the model's contract and its system prompt. The prompt
tells it to return `null` rather than infer, and that it does not calculate
anything. `parseExtractedFacts` then throws away anything malformed — a
hallucinated date fails the ISO check and becomes `null` rather than quietly
entering a calculation.

## What is built

| Build-order step | State |
| --- | --- |
| 1. Rules engine + tests | Done — 61 tests, pure functions, no UI, no model |
| 2. Manual intake → calculation → letter | Done — the wizard in `index.html` |
| 3. Transcription and extraction | Contract and validation done (`src/extraction.ts`); audio not wired |
| 4. Clock and nudge emails | Clock and escalation done in-app; email nudges need a backend |

Steps 1 and 2 are the shippable MVP and they are complete. See
**Not built yet** below for what steps 3 and 4 still need.

## Layout

```
rules/
  index.json                          the packs on file, and when each was in force
  ofcom-uk-telecoms.2026-04-01.json   rates, providers, ADR schemes, bank holidays
src/
  types.ts        ExtractedFacts (model output) and CaseFacts (engine input)
  dates.ts        UTC calendar-date arithmetic and full-working-day counting
  money.ts        integer pence in, pounds out — no float drift
  engine.ts       calculateEntitlement: the only place a figure is produced
  rules.ts        pack loading, and picking the pack in force on a given date
  facts.ts        extraction → engine input, and which gaps to ask the user about
  letter.ts       deterministic letter assembly from a fixed template
  escalation.ts   the 8-week clock and the ADR route
  extraction.ts   the model's schema, system prompt, and output validator
  web/            the wizard
test/             node:test suites, plus a browser walkthrough
build-artifact.mjs  bundles the wizard into one self-contained HTML file
```

## Running it

```bash
npm install
npm test            # the maths, the letter, the clock — 61 tests
npm run build       # typecheck + bundle the wizard into app.js
npx serve .         # or any static server; open the folder
npm run test:browser  # optional: walks the whole wizard in a real browser
npm run build:single  # one self-contained owed.html, rules packs inlined
```

The wizard is static. It fetches `rules/index.json` at runtime, so it is served
from the repository root's existing Netlify config with no build step — the
committed `app.js` is the bundle.

## The rules pack

Rates change every April, and a claim must be priced at the rate in force when
it arose — so rates are data, never constants.

```jsonc
"loss_of_service": {
  "unit": "per_calendar_day",
  "ratePence": 1034,
  "qualifyingFullWorkingDays": 2,
  "provision": "Ofcom automatic compensation — delayed repair following total loss of service"
}
```

Editing `ratePence` changes every future calculation with no code deploy, and
`selectPack` prices an older claim from the pack whose window contains it. Every
calculation is stamped with the pack id and version so a result can be
reproduced later. Both behaviours are covered in `test/rules.test.ts`.

### Rates on file (effective 1 April 2026)

| Trigger | Amount |
| --- | --- |
| Total loss of service not fixed after 2 full working days from report | £10.34 per calendar day |
| Missed engineer appointment, or cancelled under 24 hours' notice | £32.31 per occurrence |
| New service starts later than the agreed date | £6.46 per calendar day, including the missed start date |

### Gates the engine enforces

- **Scheme members only.** BT, EE, Hyperoptic, Plusnet, Sky (including NOW
  Broadband), TalkTalk, Utility Warehouse, Virgin Media, Vodafone, Zen Internet.
  Anyone else gets an explanation and the alternative route, not a number.
- **Residential only.** A business account is refused with the reason.
- **Total loss only.** Slow or intermittent is not covered, so the UI asks
  directly rather than inferring it from a transcript.
- **The clock starts at the report.** An outage that was never reported earns
  nothing.
- **One service, not two,** where broadband and landline failed together.
- **The 60-day cap is flagged, not applied** — a provider may only cap with 30
  days' prior notice, which we cannot verify, so we show the uncapped figure and
  say what the capped one would be.
- **The framing is chasing, not claiming.** This money should already have
  arrived as a bill credit, so the first thing the letter asks is whether it has.

### Working days

The two-working-day repair window skips weekends and England & Wales bank
holidays, taken from `https://www.gov.uk/bank-holidays.json` and stored in the
pack (2024–2027 on file). Refresh them from that URL when the pack is next
revised; `test/dates.test.ts` covers the awkward cases, including Christmas.

### ADR schemes — the one piece of data still to verify

`adrVerified: true` means the provider appears on that scheme's own published
member list. Sky/NOW, TalkTalk, Virgin Media, Vodafone and Zen were read off
CEDR's published CISAS member list on 2026-08-30.

The other five — BT, EE, Hyperoptic, Plusnet, Utility Warehouse — are marked
`adrVerified: false`. They are absent from the CISAS list, so they are almost
certainly with the Communications Ombudsman, but that was inferred rather than
read off a member list, and the escalation step says so instead of pretending.
**Confirm all ten against Ofcom's published ADR list before launch.** Sending
someone to the wrong ombudsman costs them weeks.

The rates themselves came from the product specification. Confirm them against
Ofcom's published rate table before launch too.

## The letter

Assembled deterministically from a fixed template with the engine's figures
injected — it cannot assert anything the case record does not contain, and it
cannot invent an amount. Tests assert that it stays under 400 words, that every
date and every amount in it appears in the case record, and that it contains no
threats or legalese.

`LETTER_SYSTEM_PROMPT` and `letterPromptPayload` are there for an optional model
pass over the finished draft whose only permitted job is wording; it is not
wired up, because the deterministic draft is what makes the letter safe.

## Privacy

The case record lives in the browser's `localStorage` and nothing is uploaded.
The retention period is stated in the intake step and **Erase everything** wipes
the record. This gets materially more serious in step 3: call recordings carry
third-party voices, so they need encrypted storage, a retention window tied to
the case being open, and the delete button reaching the audio too.

## Not built yet

- **Audio.** Transcription (Whisper or Deepgram) and the extraction call. The
  schema, prompt and validator are ready; the upload, storage and API call are not.
- **A backend.** `users`, `cases`, `evidence_files`, `extractions`,
  `calculations`, `letters`, `case_events`. The clock currently runs in the
  browser, which means no email nudges at week 4 and week 8 — those need
  persistence and Resend.
- **Verified ADR membership** for the five providers noted above.

## What this deliberately does not do

No fee schedules. No billing anyone for the user's time. No unilateral contract
claims. No invented legal theories. Every pound quoted traces to a published
rate in the rules pack, and where the scheme does not apply the app says so
rather than reaching for a number.
