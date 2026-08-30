# Fair Dues — get paid for the time they wasted

Times the calls a company puts you through, prices them at a rate you set, and
generates the email, the PDF invoice and the call log that ask for it. Where the
company is in a compensation scheme with published rates, that money is worked
out too — and kept visibly separate, because only one of the two is enforceable.

Any company. The old broadband-only vertical is now just the part with
published rates behind it.

## On the call

The centre of the product. Pick how you are getting in touch — phone, live chat,
email, or in a shop — pick your rate, and you get three lines to open with,
worded for that channel. From the moment you start, a clock runs, hold time
accumulates when you flag it, and one tap logs a transfer, a repeated
explanation, a broken promise or a flat refusal. Live transcription runs where
the browser allows it — the microphone cannot separate the speakers, so captured
lines are logged as *heard* rather than attributed. Where it is blocked, you type
the quotable bits and everything else still works.

### Ask them, and record what they said

Two prompts matter more than the rest.

**Put your position on the record** — *"I want to be clear, for my own records:
I don't think this is being resolved, and I consider this time wasted."* Your own
view, said at the time, timestamped. That is evidence of what you thought while
it was happening, and it works precisely because it is your statement rather than
one you needed them to co-sign.

**Ask them to cover the time** — *"I'd like you to compensate me for the time
this has taken. As I said at the start, I'm asking for £25 an hour. Can you do
that?"* Then record the answer: agreed, refused, or passed on.

A recorded yes from a named person is the only thing in the app that turns a
request into a commitment. When it happens, the invoice leads with it — *"Agreed
by Dan on 30 August 2026, reference CUR-77120"* — the "requested, not owed"
framing disappears because it is no longer accurate, and if they named a figure
that figure becomes the amount claimed, with the time calculation kept as
supporting detail. A refusal changes nothing about the standing, and pairs with
the deadlock question to get you to the ombudsman without waiting.

A measured call beats a remembered one, and it changes what the documents can
say: not "about half an hour, I think", but 34 minutes, 19 of them on hold,
spoke to Dan, ref CUR-77120, transferred twice.

### What the opening script does, and what it deliberately does not do

The three lines state that you are recording, ask for a name and a reference,
and put the company on notice that you are timing the call and will be asking
them to cover it **at a named rate**. All three are statements of fact and all
three are useful later — the rate is timestamped into the call log, and the email
quotes it back: *"On 30 August 2026, 00:45 into the call, I said that if it was
not resolved I would be asking you to cover my time at £25.00 an hour. I am not
suggesting that bound you to anything — I am pointing out that the request below
is not coming out of nowhere."*

**It is not a contract, and the app never pretends it is.** Reciting terms at
someone who never asked for them creates no obligation — there is no offer, no
acceptance, and nothing given in return. Implied consent needs the other side to
have known the terms and been genuinely free to reject them; a call-centre agent
cannot hang up and cannot bind their employer, so neither limb is met. There is
therefore no "by continuing this call you agree to my hourly rate", and no prompt
is a leading question designed to make an agent appear to consent.

The distinction the app draws is between the two phrasings people reach for.
*"**I** consider this time wasted"* is the user's own contemporaneous position —
evidence, and built in. *"**We can both agree** we're not progressing"* is
fishing for a yes in order to re-characterise it later as assent to a payment
term the agent never heard as one. An invoice resting on that asserts a debt that
does not exist, and the user is the one holding it when a company pushes back.
The honest route to the same place is to ask outright and log the answer, which
is what the compensation prompt does.

What the prompts ask for instead are facts a company cannot argue with: a named
agent, a reference number, a dated and specific promise, and *"is there anything
else you can do for me today?"* — because a clear no is deadlock, and deadlock is
what lets you skip the eight-week wait and go straight to the ombudsman. Those
tests are enforced in `test/call.test.ts`, which fails if the script or the
prompts ever start reaching for agreement.

## The two kinds of money

This is the whole design, and everything else follows from it.

| | Where the number comes from | What it is |
| --- | --- | --- |
| **Entitlement** | A published rate in a versioned rules pack | Payable. Enforceable. Should already have been credited |
| **Costs** | Money the user actually spent | Reimbursement, with receipts |
| **Time** | The user's own hourly rate × logged minutes | **A request. Nobody is obliged to pay it** |

`Claim` carries all three separately and never merges them. Every place a figure
is shown — the wizard, the email, the invoice, the escalation summary — prints
the standing alongside the amount. The invoice says, in the document itself,
that the time figure is not a debt:

> Requested, not owed. There is no rule entitling a customer to bill for their
> own time. This is a statement of what the problem cost me, at a rate I have
> set myself.

That wording is deliberate and load-bearing. An invoice that implies a legal
debt where none exists is the kind a complaints team dismisses on sight, and
the user is the one who wears that. Stated honestly it still does real work: an
ombudsman weighs what the problem cost you, and this is how you evidence it.

## The one rule that has not changed

**Money is computed in code, never by a model.** The user picks a rate; a pure
function multiplies. `src/extraction.ts` still holds the model's contract and
its system prompt — return `null` rather than infer, and never calculate
anything — and `parseExtractedFacts` throws away anything malformed before it
can reach a calculation. No model is called yet.

## The flow

1. **The company** — free-text name, plus what happened in the user's own words.
   The name is matched against scheme members; a match adds the regulated layer,
   no match is the normal case and changes nothing else.
2. **Your time** — one entry per call, chat or email: date, minutes, channel,
   what happened. Hold time included, since that is most of it.
3. **Costs** — out-of-pocket spending, reference numbers, and the published-rate
   questions if the company is in a scheme.
4. **Your figure** — pick an hourly rate, watch the three parts and the total.
5. **Email & invoice** — both generated, plus the formal postal letter where
   there is a regulated entitlement to chase.
6. **The clock** — 8 weeks, then the ombudsman route and an escalation summary.

## What is built

| Build-order step | State |
| --- | --- |
| 1. Rules engine + tests | Done — 124 tests, pure functions, no UI, no model |
| 2. Manual intake → calculation → documents | Done — the wizard in `index.html` |
| 3. Transcription and extraction | Contract and validation done; audio not wired |
| 4. Clock and nudge emails | Clock and escalation done in-app; email nudges need a backend |

## Layout

```
rules/
  index.json                          the packs on file, and when each was in force
  ofcom-uk-telecoms.2026-04-01.json   rates, providers, ADR schemes, bank holidays
src/
  types.ts        ExtractedFacts (model output), CaseFacts (engine input), Claim (output)
  dates.ts        UTC calendar-date arithmetic and full-working-day counting
  money.ts        integer pence in, pounds out — no float drift
  engine.ts       calculateEntitlement: published rates only
  call.ts         channels, the script, the prompts, and call arithmetic
  claim.ts        the time and cost requests, and the three-part total
  brand.ts        free text → scheme member, deliberately conservative
  rules.ts        pack loading, and picking the pack in force on a given date
  facts.ts        extraction → engine input, and which gaps to ask about
  documents.ts    the email, the invoice and the call log
  letter.ts       the formal postal letter, for the regulated part
  escalation.ts   the 8-week clock and the ombudsman route
  extraction.ts   the model's schema, system prompt, and output validator
  web/            the wizard
test/             node:test suites, plus a browser walkthrough
vendor/           jsPDF, only for the single-file build
build-artifact.mjs  bundles the wizard into one self-contained HTML file
```

## Running it

```bash
npm install
npm test              # 124 tests
npm run build         # typecheck + bundle the wizard into app.js
npx serve .           # any static server; open the folder
npm run test:browser  # optional: walks the whole wizard in a real browser
npm run build:single  # one self-contained owed.html, rules and jsPDF inlined
```

The wizard is static and fetches `rules/index.json` at runtime, so it is served
from the repository root's Netlify config with no build step. jsPDF comes from
cdnjs on the hosted site and is inlined in the single-file build.

### Downloads

`pdf.save()` works on a normal host. The single-file build sets
`__NO_DOWNLOADS__` and asks the host for a mediated save instead
(`claude.use('downloads')`); if the host does not answer, the save button is
never rendered and the invoice is offered as text. No dead controls.

## The rules pack

Rates change every April and a claim must be priced at the rate in force when it
arose, so rates are data, never constants. Editing `ratePence` changes every
future calculation with no code deploy; `selectPack` prices an older claim from
the pack whose window contains it; every calculation is stamped with the pack id
and version. Covered in `test/rules.test.ts`.

### Rates on file (effective 1 April 2026)

| Trigger | Amount |
| --- | --- |
| Total loss of service not fixed after 2 full working days from report | £10.34 per calendar day |
| Missed engineer appointment, or cancelled under 24 hours' notice | £32.31 per occurrence |
| New service starts later than the agreed date | £6.46 per calendar day, including the missed start date |

### Gates the entitlement layer enforces

Scheme members only; residential only; total loss only (not slow or
intermittent); the clock starts at the report, so an unreported outage earns
nothing; one service, not two, where broadband and landline failed together; and
the 60-day cap is flagged rather than applied, since a provider may only cap
with 30 days' prior notice and we cannot verify that. The framing is chasing an
unpaid automatic credit, not making a claim.

The two-working-day repair window skips weekends and England & Wales bank
holidays, taken from `https://www.gov.uk/bank-holidays.json` and stored in the
pack (2024–2027 on file).

### The brand box

`matchBrand` is deliberately conservative — an exact match on a name or alias,
or one clearly containing the other, on whole words only. "Zenith Windows" does
not match Zen Internet. We would rather return no match and offer the time claim
alone than quote an Ofcom rate at a company that is not in the scheme.

## Data still to verify

**ADR scheme membership.** `adrVerified: true` means the provider appears on that
scheme's own published member list. Sky/NOW, TalkTalk, Virgin Media, Vodafone
and Zen were read off CEDR's published CISAS member list on 2026-08-30. BT, EE,
Hyperoptic, Plusnet and Utility Warehouse are marked `adrVerified: false` —
absent from the CISAS list, so almost certainly Communications Ombudsman, but
inferred rather than read off a member list, and the escalation step says so
instead of pretending. **Confirm all ten against Ofcom's published ADR list
before launch.** Sending someone to the wrong ombudsman costs them weeks.

**The rates themselves** came from the product specification, not from Ofcom's
published table. Confirm before launch.

**Ombudsmen outside telecoms.** For any other sector the app tells the user to
ask the company which scheme it belongs to, because we hold no data for them.
Worth filling in — it is the weakest part of the escalation step.

## Not built yet

- **Audio.** Transcription and the extraction call. The schema, prompt and
  validator are ready; upload, storage and the API call are not.
- **A backend.** `users`, `cases`, `evidence_files`, `extractions`,
  `calculations`, `letters`, `case_events`. The clock runs in the browser, so
  there are no email nudges at week 4 and week 8.
- **Attaching the invoice to the email.** The email says an invoice is attached;
  the user attaches the downloaded PDF themselves.
- **Dialling and recording the call itself.** The app times and transcribes what
  the browser hears; it cannot place a call or capture the audio stream. Doing
  that properly needs telephony (Twilio or similar) plus per-jurisdiction consent
  handling, since recording rules differ by country and a two-party-consent
  jurisdiction makes a silent recording unlawful.
- **Audio capture.** The app times calls and transcribes live where the browser
  allows it, but it never records audio. The documents are written to match:
  they claim a timed log, and mention recording only where the user ticked that
  they announced it. Nothing asserts a recording that may not exist.

## What this still does not do

We are not a claims management company: the user sends everything from their own
email, we never act as their representative, and we take no percentage. No
percentage of redress, no invented statutory rights, and no figure presented as
owed unless a published rate says it is.
