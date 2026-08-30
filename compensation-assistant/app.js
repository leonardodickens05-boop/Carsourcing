"use strict";
(() => {
  // src/dates.ts
  var ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  function isIsoDate(value) {
    if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
    const t = Date.parse(`${value}T00:00:00Z`);
    if (Number.isNaN(t)) return false;
    return new Date(t).toISOString().slice(0, 10) === value;
  }
  function parseDate(iso) {
    if (!isIsoDate(iso)) throw new Error(`Not an ISO calendar date: ${JSON.stringify(iso)}`);
    return /* @__PURE__ */ new Date(`${iso}T00:00:00Z`);
  }
  function toIso(d) {
    return d.toISOString().slice(0, 10);
  }
  function addDays(iso, n) {
    const d = parseDate(iso);
    d.setUTCDate(d.getUTCDate() + n);
    return toIso(d);
  }
  function daysBetween(a, b) {
    const ms = parseDate(b).getTime() - parseDate(a).getTime();
    return Math.round(ms / 864e5);
  }
  function inclusiveDayCount(from, to) {
    const n = daysBetween(from, to) + 1;
    return n > 0 ? n : 0;
  }
  function isWeekend(iso) {
    const day = parseDate(iso).getUTCDay();
    return day === 0 || day === 6;
  }
  function isWorkingDay(iso, holidays) {
    return !isWeekend(iso) && !holidays.includes(iso);
  }
  function addFullWorkingDays(from, n, holidays) {
    if (n < 0) throw new Error("n must be >= 0");
    let cursor = from;
    let counted = 0;
    let guard = 0;
    while (counted < n) {
      cursor = addDays(cursor, 1);
      if (isWorkingDay(cursor, holidays)) counted += 1;
      if (++guard > 3650) throw new Error("addFullWorkingDays: runaway loop");
    }
    return cursor;
  }
  var MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December"
  ];
  function formatUk(iso) {
    const d = parseDate(iso);
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  function todayIso() {
    return toIso(/* @__PURE__ */ new Date());
  }

  // src/money.ts
  function poundsFromPence(pence) {
    if (!Number.isInteger(pence)) throw new Error(`Pence must be an integer: ${pence}`);
    return Math.round(pence) / 100;
  }
  function formatGbp(pounds) {
    return `\xA3${pounds.toFixed(2)}`;
  }
  function formatPence(pence) {
    return formatGbp(poundsFromPence(pence));
  }

  // src/engine.ts
  function findProvider(pack, slug) {
    if (!slug) return null;
    const needle = slug.trim().toLowerCase();
    return pack.providers.find(
      (p) => p.slug === needle || p.name.toLowerCase() === needle || (p.aliases ?? []).includes(needle)
    ) ?? null;
  }
  function fill(template, values) {
    return template.replace(
      /\{(\w+)\}/g,
      (whole, key) => key in values ? String(values[key]) : whole
    );
  }
  function ineligible(reason, caveats = []) {
    return { total: 0, lines: [], caveats, eligible: false, ineligibleReason: reason };
  }
  function dedupeAppointments(appointments) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const a of appointments) {
      const key = `${a.date}|${a.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(a);
    }
    return out;
  }
  function calculateEntitlement(facts, pack, options = {}) {
    const asOf = options.asOf ?? todayIso();
    const holidays = pack.holidayCalendar.dates;
    const caveats = [];
    const lines = [];
    if (!facts.providerSlug) {
      return ineligible(
        "We need to know which provider the service is with before anything can be worked out."
      );
    }
    const provider = findProvider(pack, facts.providerSlug);
    if (!provider || !provider.schemeMember) {
      return ineligible(
        `${pack.nonMemberRoute.headline} ${pack.nonMemberRoute.detail}`,
        [pack.nonMemberRoute.detail]
      );
    }
    if (facts.accountType === null) {
      return ineligible(
        "We need to know whether this is a residential or a business account. The scheme covers residential customers only."
      );
    }
    if (pack.policy.residentialOnly && facts.accountType !== "residential") {
      return ineligible(pack.policy.residentialOnlyReason);
    }
    const repair = pack.rules.loss_of_service;
    if (facts.totalLossConfirmed === false && facts.faultReportedDate) {
      caveats.push(pack.policy.totalLossOnlyReason);
    }
    if (facts.totalLossConfirmed === true && !facts.faultReportedDate) {
      caveats.push(
        "No fault report date was given. The repair clock only starts when the fault is reported, so an outage that was never reported earns nothing under the scheme. Add the date you first reported it to include this."
      );
    }
    if (facts.totalLossConfirmed === true && facts.faultReportedDate) {
      const reported = facts.faultReportedDate;
      const restored = facts.serviceRestoredDate;
      const ongoing = restored === null;
      const end = restored ?? asOf;
      if (!isIsoDate(reported) || restored !== null && !isIsoDate(restored)) {
        caveats.push("One of the fault dates was not a valid calendar date, so no repair payment was calculated.");
      } else if (daysBetween(reported, end) < 0) {
        caveats.push(
          "The date service came back is before the date the fault was reported, so no repair payment was calculated. Please check those two dates."
        );
      } else {
        const qualifyingDays = repair.qualifyingFullWorkingDays ?? 2;
        const deadline = addFullWorkingDays(reported, qualifyingDays, holidays);
        if (daysBetween(end, deadline) >= 0) {
          caveats.push(
            `The service was back on ${formatUk(end)}, within the ${qualifyingDays} full working days the provider is allowed for a repair (up to the end of ${formatUk(deadline)}). No repair payment is due under the scheme for that.`
          );
        } else {
          const days = inclusiveDayCount(reported, end);
          const amountPence = days * repair.ratePence;
          lines.push({
            rule: repair.id,
            basis: fill(repair.basisTemplate ?? "", {
              reportedDate: formatUk(reported),
              qualifyingDeadline: formatUk(deadline),
              days,
              rate: formatPence(repair.ratePence),
              from: formatUk(reported),
              to: formatUk(end)
            }),
            days,
            amount: poundsFromPence(amountPence)
          });
          if (ongoing) {
            caveats.push(
              `Your service was still down as at ${formatUk(asOf)}, so this figure keeps growing by ${formatPence(repair.ratePence)} a day until it is fixed.`
            );
          }
          if (days > pack.policy.possibleCapDays) {
            const capped = pack.policy.possibleCapDays * repair.ratePence;
            caveats.push(
              `${pack.policy.capNote} Your outage runs to ${days} days; capped at ${pack.policy.possibleCapDays} days it would be ${formatPence(capped)}. We have not applied the cap \u2014 ask your provider whether it gave you the required ${pack.policy.capRequiresPriorNoticeDays} days' notice of one.`
            );
          }
          if (facts.bothServicesAffected && pack.policy.singleServiceOnly) {
            caveats.push(pack.policy.singleServiceReason);
          }
        }
      }
    }
    const appt = pack.rules.missed_appointment;
    const candidates = dedupeAppointments(facts.appointments.filter((a) => isIsoDate(a.date)));
    const qualifying = [];
    for (const a of candidates) {
      if (a.kind === "missed") {
        qualifying.push(a);
        continue;
      }
      if (a.noticeHours === null || a.noticeHours < appt.cancellationNoticeHours) {
        qualifying.push(a);
        continue;
      }
      caveats.push(
        `The appointment on ${formatUk(a.date)} was cancelled with ${a.noticeHours} hours' notice. The scheme only pays where notice was under ${appt.cancellationNoticeHours} hours, so it is not included.`
      );
    }
    if (qualifying.length > 0) {
      const sorted = [...qualifying].sort((a, b) => a.date.localeCompare(b.date));
      const amountPence = sorted.length * appt.ratePence;
      lines.push({
        rule: appt.id,
        basis: fill(appt.basisTemplate ?? "", {
          count: sorted.length,
          rate: formatPence(appt.ratePence),
          dates: sorted.map((a) => formatUk(a.date)).join(", ")
        }),
        amount: poundsFromPence(amountPence)
      });
    }
    const start = pack.rules.delayed_start;
    if (facts.promisedStartDate && isIsoDate(facts.promisedStartDate)) {
      const promised = facts.promisedStartDate;
      const actual = facts.actualStartDate;
      const notStartedYet = actual === null;
      if (actual !== null && !isIsoDate(actual)) {
        caveats.push("The actual start date was not a valid calendar date, so no delayed-start payment was calculated.");
      } else {
        const days = notStartedYet ? inclusiveDayCount(promised, asOf) : daysBetween(promised, actual);
        if (days <= 0) {
          caveats.push(
            `Your service started on ${formatUk(actual)}, on or before the agreed date of ${formatUk(promised)}, so no delayed-start payment is due.`
          );
        } else {
          const amountPence = days * start.ratePence;
          lines.push({
            rule: start.id,
            basis: fill(start.basisTemplate ?? "", {
              promised: formatUk(promised),
              actual: notStartedYet ? "has still not started" : formatUk(actual),
              days,
              rate: formatPence(start.ratePence)
            }),
            days,
            amount: poundsFromPence(amountPence)
          });
          if (notStartedYet) {
            caveats.push(
              `Your service had still not started as at ${formatUk(asOf)}, so this figure keeps growing by ${formatPence(start.ratePence)} a day.`
            );
          }
          if (days > pack.policy.possibleCapDays) {
            const capped = pack.policy.possibleCapDays * start.ratePence;
            caveats.push(
              `${pack.policy.capNote} Your delay runs to ${days} days; capped at ${pack.policy.possibleCapDays} days it would be ${formatPence(capped)}. We have not applied the cap.`
            );
          }
        }
      }
    }
    const totalPence = lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0);
    if (lines.length === 0) {
      caveats.unshift(
        "Nothing in what you have told us triggers a payment under the automatic scheme. That does not mean you have no complaint \u2014 it means the fixed scheme rates do not apply."
      );
    } else if (pack.policy.paidAutomaticallyAsBillCredit) {
      caveats.unshift(
        "This money should already have been paid to you automatically, as a credit on your bill, without you asking. Check your recent bills first: your letter is chasing an unpaid automatic entitlement, not making a claim."
      );
      if (facts.alreadyCredited === true) {
        caveats.push(
          "You said some credit has already appeared on your bill. Subtract anything already credited for this issue from the figure above before you send the letter."
        );
      }
    }
    caveats.push(
      `Calculated with rules pack ${pack.id} version ${pack.version} (rates effective ${formatUk(pack.effectiveFrom)}).`
    );
    return { total: poundsFromPence(totalPence), lines, caveats, eligible: true };
  }
  function buildCalculationRecord(facts, pack, options = {}) {
    const asOf = options.asOf ?? todayIso();
    return {
      entitlement: calculateEntitlement(facts, pack, { asOf }),
      rulesPackId: pack.id,
      rulesPackVersion: pack.version,
      computedAt: (/* @__PURE__ */ new Date()).toISOString(),
      asOf,
      facts
    };
  }

  // src/letter.ts
  var LETTER_WORD_LIMIT = 400;
  function countWords(text) {
    return text.split(/\s+/).filter(Boolean).length;
  }
  function serviceWord(facts) {
    return facts.bothServicesAffected ? "broadband and landline" : "service";
  }
  function assemble(input, includeOptional) {
    const { facts, entitlement, pack, senderName } = input;
    const today = input.today ?? todayIso();
    const provider = findProvider(pack, facts.providerSlug);
    const providerName = provider?.name ?? "my provider";
    const adr = provider?.adrScheme ? pack.adrSchemes[provider.adrScheme] : void 0;
    const weeks = pack.policy.complaintDeadlineWeeks;
    const parts = [];
    parts.push(`${providerName}
Complaints team`);
    parts.push(formatUk(today));
    const refLine = input.accountNumber ? ` \u2014 account ${input.accountNumber}` : "";
    parts.push(`Dear ${providerName},`);
    parts.push(`Re: automatic compensation that has not been paid${refLine}`);
    parts.push(
      `I am writing about a problem with my ${serviceWord(facts)} and the compensation your automatic compensation scheme provides for it. My first question is simply whether it has already been paid: I can see no credit for it on my bills, and under the scheme it should have been applied without my asking.`
    );
    const events = [];
    if (facts.totalLossConfirmed === true && facts.faultReportedDate) {
      events.push(
        facts.serviceRestoredDate ? `I reported a total loss of service on ${formatUk(facts.faultReportedDate)}. It was not restored until ${formatUk(facts.serviceRestoredDate)}.` : `I reported a total loss of service on ${formatUk(facts.faultReportedDate)}. As at ${formatUk(today)} it has still not been restored.`
      );
    }
    const appts = [...facts.appointments].sort((a, b) => a.date.localeCompare(b.date));
    if (appts.length > 0) {
      const described = appts.map(
        (a) => a.kind === "missed" ? `${formatUk(a.date)} (engineer did not attend)` : `${formatUk(a.date)} (cancelled at short notice)`
      ).join("; ");
      events.push(`Engineer appointments affected: ${described}.`);
    }
    if (facts.promisedStartDate) {
      events.push(
        facts.actualStartDate ? `My service was due to start on ${formatUk(facts.promisedStartDate)} but did not start until ${formatUk(facts.actualStartDate)}.` : `My service was due to start on ${formatUk(facts.promisedStartDate)} and has still not started.`
      );
    }
    if (events.length > 0) parts.push(`What happened:
${events.map((e) => `- ${e}`).join("\n")}`);
    if (facts.referenceNumbers.length > 0) {
      parts.push(`Reference numbers I was given: ${facts.referenceNumbers.join(", ")}.`);
    }
    if (entitlement.lines.length > 0) {
      const breakdown = entitlement.lines.map((l) => {
        const rule = pack.rules[l.rule];
        const label = rule ? rule.label : l.rule;
        return `- ${label}: ${formatGbp(l.amount)}`;
      }).join("\n");
      parts.push(
        `Under the scheme I make the amount due ${formatGbp(entitlement.total)}:
${breakdown}`
      );
    }
    if (includeOptional && input.quotes && input.quotes.length > 0) {
      const q = input.quotes[0];
      if (q) {
        parts.push(
          `On the calls I was told: \u201C${q.text.trim().replace(/[“”]/g, "")}\u201D.`
        );
      }
    }
    parts.push(
      `Please confirm whether this has already been credited to my account. If it has not, please pay it, and let me know the date it will reach me.`
    );
    const adrName = adr ? adr.name : "the ADR scheme my provider belongs to";
    parts.push(
      `If this is not resolved within ${weeks} weeks of the date of this letter, or if you send me a deadlock letter before then, I will refer the matter to ${adrName}.`
    );
    parts.push(`Yours faithfully,
${senderName}`);
    return parts.join("\n\n");
  }
  function buildLetter(input) {
    let text = assemble(input, true);
    let trimmed = false;
    if (countWords(text) > LETTER_WORD_LIMIT) {
      text = assemble(input, false);
      trimmed = true;
    }
    return { text, wordCount: countWords(text), trimmed };
  }

  // src/escalation.ts
  function caseClock(sentDate, pack, asOf = todayIso()) {
    const nudgeAt = addDays(sentDate, 28);
    const escalateAt = addDays(sentDate, pack.policy.complaintDeadlineWeeks * 7);
    const daysRemaining = daysBetween(asOf, escalateAt);
    const stage = daysRemaining <= 0 ? "escalation_due" : daysBetween(asOf, nudgeAt) <= 0 ? "nudge_due" : "waiting";
    return { sentDate, nudgeAt, escalateAt, daysRemaining, stage };
  }
  function escalationRoute(pack, providerSlug) {
    const provider = findProvider(pack, providerSlug);
    if (!provider) {
      return {
        available: false,
        scheme: null,
        verified: false,
        guidance: "We do not hold an ADR scheme for this provider. Its complaints code of practice names the scheme it belongs to, and Ofcom publishes a checker."
      };
    }
    const scheme = provider.adrScheme ? pack.adrSchemes[provider.adrScheme] ?? null : null;
    if (!scheme) {
      return {
        available: false,
        scheme: null,
        verified: false,
        guidance: `We do not hold an ADR scheme for ${provider.name}. Check its complaints code of practice, which must name the scheme it belongs to.`
      };
    }
    const verified = provider.adrVerified === true;
    return {
      available: true,
      scheme,
      verified,
      guidance: verified ? `${provider.name} is listed as a member of ${scheme.name}. Take your complaint there once you have a deadlock letter or ${pack.policy.complaintDeadlineWeeks} weeks have passed. Apply at ${scheme.applyUrl}.` : `Our records put ${provider.name} with ${scheme.name}, but we have not confirmed that against a published member list. Check the ADR scheme named in ${provider.name}'s complaints code of practice before you apply.`
    };
  }
  function buildEscalationSummary(input) {
    const { facts, record, pack, senderName, letterSentDate } = input;
    const asOf = input.asOf ?? todayIso();
    const provider = findProvider(pack, facts.providerSlug);
    const route = escalationRoute(pack, facts.providerSlug);
    const clock = caseClock(letterSentDate, pack, asOf);
    const lines = [];
    lines.push(`Complaint summary \u2014 ${senderName}`);
    lines.push(`Provider: ${provider?.name ?? "unknown"}`);
    if (facts.referenceNumbers.length > 0) {
      lines.push(`References: ${facts.referenceNumbers.join(", ")}`);
    }
    lines.push("");
    lines.push("What happened");
    if (facts.totalLossConfirmed === true && facts.faultReportedDate) {
      lines.push(
        `- Total loss of service reported ${formatUk(facts.faultReportedDate)}` + (facts.serviceRestoredDate ? `, restored ${formatUk(facts.serviceRestoredDate)}.` : `, still not restored as at ${formatUk(asOf)}.`)
      );
    }
    for (const a of [...facts.appointments].sort((x, y) => x.date.localeCompare(y.date))) {
      lines.push(
        `- Engineer appointment ${formatUk(a.date)}: ` + (a.kind === "missed" ? "not attended." : "cancelled at short notice.")
      );
    }
    if (facts.promisedStartDate) {
      lines.push(
        `- Service promised for ${formatUk(facts.promisedStartDate)}` + (facts.actualStartDate ? `, started ${formatUk(facts.actualStartDate)}.` : ", not yet started.")
      );
    }
    lines.push("");
    lines.push(
      `Amount sought: ${formatGbp(record.entitlement.total)}, under the ${pack.scheme.name} (rates version ${record.rulesPackVersion}).`
    );
    for (const l of record.entitlement.lines) {
      lines.push(`- ${l.rule}: ${formatGbp(l.amount)} \u2014 ${l.basis}`);
    }
    lines.push("");
    lines.push(`Complaint sent to the provider: ${formatUk(letterSentDate)}.`);
    if (input.deadlockReceived) {
      lines.push("The provider has issued a deadlock letter.");
    } else {
      lines.push(
        clock.stage === "escalation_due" ? `More than ${pack.policy.complaintDeadlineWeeks} weeks have passed without resolution.` : `${clock.daysRemaining} days remain of the ${pack.policy.complaintDeadlineWeeks}-week period.`
      );
    }
    if (input.providerResponse) {
      lines.push("");
      lines.push(`Provider's response: ${input.providerResponse}`);
    }
    lines.push("");
    lines.push(`Route: ${route.guidance}`);
    return lines.join("\n");
  }

  // src/rules.ts
  function selectPack(packs2, onDate) {
    if (packs2.length === 0) throw new Error("No rules packs available");
    if (!isIsoDate(onDate)) throw new Error(`selectPack needs an ISO date, got ${onDate}`);
    const sorted = [...packs2].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    const inForce = sorted.filter(
      (p) => p.effectiveFrom <= onDate && (p.effectiveTo === null || onDate <= p.effectiveTo)
    );
    if (inForce.length > 0) return inForce[inForce.length - 1];
    return sorted[0];
  }
  function pricingDate(dates, fallback) {
    const valid = dates.filter((d) => typeof d === "string" && isIsoDate(d)).sort();
    return valid[0] ?? fallback;
  }
  async function loadPacks(baseUrl, fetcher) {
    const indexRes = await fetcher(`${baseUrl}/index.json`);
    if (!indexRes.ok) throw new Error("Could not load the rules pack index");
    const index = await indexRes.json();
    const packs2 = await Promise.all(
      index.packs.map(async (entry) => {
        const res = await fetcher(`${baseUrl}/${entry.file}`);
        if (!res.ok) throw new Error(`Could not load rules pack ${entry.file}`);
        return await res.json();
      })
    );
    return packs2;
  }

  // src/facts.ts
  function emptyCaseFacts() {
    return {
      providerSlug: null,
      accountType: null,
      totalLossConfirmed: null,
      faultReportedDate: null,
      serviceRestoredDate: null,
      bothServicesAffected: false,
      appointments: [],
      promisedStartDate: null,
      actualStartDate: null,
      referenceNumbers: [],
      capNoticeGiven: null,
      alreadyCredited: null
    };
  }

  // src/web/state.ts
  var KEY = "compensation-assistant/case/v1";
  var RETENTION_DAYS = 90;
  function freshState() {
    return {
      step: "start",
      facts: emptyCaseFacts(),
      issues: { lossOfService: false, missedAppointment: false, delayedStart: false },
      senderName: "",
      accountNumber: "",
      letterSentDate: null,
      deadlockReceived: false,
      savedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return freshState();
      const parsed = JSON.parse(raw);
      return { ...freshState(), ...parsed, facts: { ...emptyCaseFacts(), ...parsed.facts ?? {} } };
    } catch {
      return freshState();
    }
  }
  function saveState(state2) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...state2, savedAt: (/* @__PURE__ */ new Date()).toISOString() }));
    } catch {
    }
  }
  function wipeState() {
    try {
      localStorage.removeItem(KEY);
    } catch {
    }
  }
  function providerOptions(pack) {
    return [...pack.providers].sort((a, b) => a.name.localeCompare(b.name));
  }
  function factsWithIssues(state2) {
    const f = { ...state2.facts };
    if (!state2.issues.lossOfService) {
      f.totalLossConfirmed = null;
      f.faultReportedDate = null;
      f.serviceRestoredDate = null;
      f.bothServicesAffected = false;
    }
    if (!state2.issues.missedAppointment) f.appointments = [];
    if (!state2.issues.delayedStart) {
      f.promisedStartDate = null;
      f.actualStartDate = null;
    }
    return f;
  }

  // src/web/main.ts
  var STEPS = [
    { id: "start", label: "Your provider" },
    { id: "issue", label: "What went wrong" },
    { id: "details", label: "The details" },
    { id: "result", label: "What you are owed" },
    { id: "letter", label: "Your letter" },
    { id: "clock", label: "The 8-week clock" }
  ];
  var packs = [];
  var state = freshState();
  var root = () => document.getElementById("app");
  var esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function currentPack(facts) {
    const date = pricingDate(
      [facts.faultReportedDate, facts.promisedStartDate, ...facts.appointments.map((a) => a.date)],
      todayIso()
    );
    return selectPack(packs, date);
  }
  function go(step) {
    state.step = step;
    saveState(state);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function update(fn) {
    fn(state);
    saveState(state);
    render();
  }
  function progress() {
    const idx = STEPS.findIndex((s) => s.id === state.step);
    return `<ol class="steps">${STEPS.map((s, i) => {
      const cls = i < idx ? "done" : i === idx ? "now" : "";
      return `<li class="${cls}"><span class="dot">${i < idx ? "\u2713" : i + 1}</span><span class="lbl">${esc(s.label)}</span></li>`;
    }).join("")}</ol>`;
  }
  function nav(back, next, nextEnabled = true) {
    return `<div class="nav">
    ${back ? `<button class="btn ghost" data-go="${back}">Back</button>` : "<span></span>"}
    ${next ? `<button class="btn primary" data-go="${next.step}" ${nextEnabled ? "" : "disabled"}>${esc(next.label)}</button>` : ""}
  </div>`;
  }
  function stepStart(pack) {
    const f = state.facts;
    const options = providerOptions(pack).map((p) => `<option value="${esc(p.slug)}" ${f.providerSlug === p.slug ? "selected" : ""}>${esc(p.name)}</option>`).join("");
    const notCovered = f.providerSlug === "__other__";
    return `<section class="card">
    <h2>Who is your provider?</h2>
    <p class="lede">${esc(pack.scheme.summary)}</p>

    <label class="field">
      <span>Provider</span>
      <select id="provider">
        <option value="">Choose your provider\u2026</option>
        ${options}
        <option value="__other__" ${notCovered ? "selected" : ""}>Someone else / not listed</option>
      </select>
    </label>

    ${notCovered ? `<div class="notice warn">
      <strong>${esc(pack.nonMemberRoute.headline)}</strong>
      <p>${esc(pack.nonMemberRoute.detail)}</p>
    </div>` : ""}

    <fieldset class="field">
      <legend>Is this a home account or a business account?</legend>
      <div class="choices">
        ${["residential", "business"].map((v) => `<label class="choice ${f.accountType === v ? "on" : ""}">
          <input type="radio" name="accountType" value="${v}" ${f.accountType === v ? "checked" : ""}>
          <span>${v === "residential" ? "Home" : "Business"}</span>
        </label>`).join("")}
      </div>
    </fieldset>

    ${f.accountType === "business" ? `<div class="notice warn">
      <strong>The scheme does not cover business lines.</strong>
      <p>${esc(pack.policy.residentialOnlyReason)}</p>
    </div>` : ""}

    <div class="notice quiet">
      <strong>What we do with your answers.</strong>
      <p>Everything you type stays in this browser \u2014 nothing is uploaded to us, and there is
      no account to create. A saved case is kept on this device for up to ${RETENTION_DAYS} days
      and you can erase it at any time with <em>Erase everything</em> at the bottom of the page.</p>
    </div>

    ${nav(
      null,
      { step: "issue", label: "Continue" },
      !!f.providerSlug && f.providerSlug !== "__other__" && f.accountType === "residential"
    )}
  </section>`;
  }
  function stepIssue(pack) {
    const i = state.issues;
    const box = (key, title, blurb, rate) => `<label class="tile ${i[key] ? "on" : ""}">
      <input type="checkbox" data-issue="${key}" ${i[key] ? "checked" : ""}>
      <span class="tile-body">
        <strong>${esc(title)}</strong>
        <span>${esc(blurb)}</span>
        <span class="rate">${esc(rate)}</span>
      </span>
    </label>`;
    const any = i.lossOfService || i.missedAppointment || i.delayedStart;
    return `<section class="card">
    <h2>What went wrong?</h2>
    <p class="lede">Tick everything that applies. Each one is paid separately.</p>
    <div class="tiles">
      ${box(
      "lossOfService",
      "My service stopped working",
      "A total loss of service that took more than two full working days to fix.",
      `${formatGbp(pack.rules.loss_of_service.ratePence / 100)} a day`
    )}
      ${box(
      "missedAppointment",
      "An engineer did not turn up",
      "Or the appointment was cancelled with less than 24 hours\u2019 notice.",
      `${formatGbp(pack.rules.missed_appointment.ratePence / 100)} each`
    )}
      ${box(
      "delayedStart",
      "My new service started late",
      "It did not go live on the date you were promised.",
      `${formatGbp(pack.rules.delayed_start.ratePence / 100)} a day`
    )}
    </div>
    ${nav("start", { step: "details", label: "Continue" }, any)}
  </section>`;
  }
  function dateField(id, label, value, hint = "") {
    return `<label class="field">
    <span>${esc(label)}</span>
    <input type="date" id="${id}" value="${value ? esc(value) : ""}">
    ${hint ? `<small>${esc(hint)}</small>` : ""}
  </label>`;
  }
  function stepDetails(pack) {
    const f = state.facts;
    const i = state.issues;
    const blocks = [];
    if (i.lossOfService) {
      blocks.push(`<div class="block">
      <h3>Your service stopped working</h3>

      <fieldset class="field">
        <legend>Did you have no service at all?</legend>
        <div class="choices">
          <label class="choice ${f.totalLossConfirmed === true ? "on" : ""}">
            <input type="radio" name="totalLoss" value="yes" ${f.totalLossConfirmed === true ? "checked" : ""}>
            <span>No service at all</span>
          </label>
          <label class="choice ${f.totalLossConfirmed === false ? "on" : ""}">
            <input type="radio" name="totalLoss" value="no" ${f.totalLossConfirmed === false ? "checked" : ""}>
            <span>Slow or dropping in and out</span>
          </label>
        </div>
        <small>${esc(pack.policy.totalLossOnlyReason)}</small>
      </fieldset>

      ${f.totalLossConfirmed === false ? `<div class="notice warn">
        <p>${esc(pack.policy.totalLossOnlyReason)} You can still complain, but the fixed rate will not apply.</p>
      </div>` : ""}

      ${dateField(
        "faultReportedDate",
        "The date you first reported the fault",
        f.faultReportedDate,
        "The clock starts when you report it. An outage you never reported earns nothing."
      )}
      ${dateField(
        "serviceRestoredDate",
        "The date it came back",
        f.serviceRestoredDate,
        "Leave blank if it is still not working."
      )}

      <label class="check">
        <input type="checkbox" id="bothServices" ${f.bothServicesAffected ? "checked" : ""}>
        <span>Broadband and landline both went down</span>
      </label>
      ${f.bothServicesAffected ? `<small class="hint">${esc(pack.policy.singleServiceReason)}</small>` : ""}
    </div>`);
    }
    if (i.missedAppointment) {
      const rows = f.appointments.map((a, idx) => `<div class="appt" data-idx="${idx}">
      <input type="date" data-appt-date="${idx}" value="${esc(a.date)}">
      <select data-appt-kind="${idx}">
        <option value="missed" ${a.kind === "missed" ? "selected" : ""}>Engineer did not turn up</option>
        <option value="cancelled_short_notice" ${a.kind === "cancelled_short_notice" ? "selected" : ""}>Cancelled by the provider</option>
      </select>
      ${a.kind === "cancelled_short_notice" ? `<input type="number" min="0" max="720" placeholder="Hours' notice" data-appt-notice="${idx}" value="${a.noticeHours ?? ""}">` : '<span class="spacer"></span>'}
      <button class="btn tiny ghost" data-remove-appt="${idx}" aria-label="Remove">Remove</button>
    </div>`).join("");
      blocks.push(`<div class="block">
      <h3>Engineer appointments</h3>
      <p class="hint">Add each appointment that was missed, or cancelled on you with under
      ${pack.rules.missed_appointment.cancellationNoticeHours} hours\u2019 notice.</p>
      <div class="appts">${rows || '<p class="empty">No appointments added yet.</p>'}</div>
      <button class="btn small" id="addAppt">Add an appointment</button>
    </div>`);
    }
    if (i.delayedStart) {
      blocks.push(`<div class="block">
      <h3>Your new service started late</h3>
      ${dateField("promisedStartDate", "The date you were promised", f.promisedStartDate)}
      ${dateField(
        "actualStartDate",
        "The date it actually started",
        f.actualStartDate,
        "Leave blank if it still has not started."
      )}
    </div>`);
    }
    blocks.push(`<div class="block">
    <h3>Anything else worth quoting</h3>
    <label class="field">
      <span>Reference numbers you were given</span>
      <input type="text" id="refs" value="${esc(f.referenceNumbers.join(", "))}" placeholder="e.g. VOL012-3456789, CR-99201">
      <small>Separate them with commas. Copy them exactly \u2014 we will not tidy them up.</small>
    </label>
    <fieldset class="field">
      <legend>Has any credit for this already appeared on a bill?</legend>
      <div class="choices">
        ${[["yes", "Yes, some"], ["no", "No"], ["unknown", "Not sure"]].map(([v, label]) => {
      const on2 = v === "yes" && f.alreadyCredited === true || v === "no" && f.alreadyCredited === false || v === "unknown" && f.alreadyCredited === null;
      return `<label class="choice ${on2 ? "on" : ""}">
            <input type="radio" name="credited" value="${v}" ${on2 ? "checked" : ""}><span>${esc(label)}</span>
          </label>`;
    }).join("")}
      </div>
      <small>This money is supposed to arrive automatically as a bill credit, so it is worth checking first.</small>
    </fieldset>
  </div>`);
    return `<section class="card">
    <h2>The details</h2>
    <p class="lede">Only the dates matter to the maths. Leave anything you are unsure of blank \u2014
    we would rather leave a line out than guess it.</p>
    ${blocks.join("")}
    ${nav("issue", { step: "result", label: "Work out what I am owed" })}
  </section>`;
  }
  function renderEntitlement(e, pack) {
    if (!e.eligible) {
      return `<div class="notice warn big">
      <strong>We are not going to put a figure on this.</strong>
      <p>${esc(e.ineligibleReason)}</p>
    </div>`;
    }
    const lines = e.lines.map((l) => {
      const rule = pack.rules[l.rule];
      return `<li>
      <div class="line-head">
        <span class="line-label">${esc(rule?.label ?? l.rule)}</span>
        <span class="line-amount">${esc(formatGbp(l.amount))}</span>
      </div>
      <p class="line-basis">${esc(l.basis)}</p>
      <p class="line-rule"><code>${esc(l.rule)}</code> \xB7 ${esc(rule?.provision ?? "")}</p>
    </li>`;
    }).join("");
    return `
    <div class="total ${e.total > 0 ? "" : "zero"}">
      <span class="total-label">${e.total > 0 ? "You should have been paid" : "Nothing is due under the fixed scheme rates"}</span>
      ${e.total > 0 ? `<span class="total-figure">${esc(formatGbp(e.total))}</span>` : ""}
    </div>
    ${e.lines.length ? `<ul class="lines">${lines}</ul>` : ""}
    ${e.caveats.length ? `<div class="caveats">
      <h3>Things to know</h3>
      <ul>${e.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    </div>` : ""}`;
  }
  function stepResult(pack, e) {
    return `<section class="card">
    <h2>What you are owed</h2>
    <p class="lede">Every line below is a rate from the rules pack multiplied by days or
    occurrences you confirmed. Nothing here was estimated.</p>
    ${renderEntitlement(e, pack)}
    ${nav("details", e.eligible && e.total > 0 ? { step: "letter", label: "Write my letter" } : null)}
    ${!e.eligible || e.total === 0 ? `<div class="nav"><button class="btn ghost" data-go="details">Back</button></div>` : ""}
  </section>`;
  }
  function stepLetter(pack, facts, e) {
    const letter = buildLetter({
      facts,
      entitlement: e,
      pack,
      senderName: state.senderName.trim() || "[your name]",
      accountNumber: state.accountNumber.trim() || null
    });
    return `<section class="card">
    <h2>Your letter</h2>
    <p class="lede">You send this yourself, from your own email or in the post. We never contact
    your provider for you, and we take nothing out of whatever you get back.</p>

    <div class="row">
      <label class="field"><span>Your name</span>
        <input type="text" id="senderName" value="${esc(state.senderName)}" placeholder="As it appears on the account"></label>
      <label class="field"><span>Account number (optional)</span>
        <input type="text" id="accountNumber" value="${esc(state.accountNumber)}"></label>
    </div>

    <div class="letter-wrap">
      <pre id="letterText" class="letter">${esc(letter.text)}</pre>
      <div class="letter-meta">${letter.wordCount} words${letter.trimmed ? " \xB7 shortened to stay under 400" : ""}</div>
    </div>

    <div class="btn-row">
      <button class="btn primary" id="copyLetter">Copy the letter</button>
      ${window.__NO_DOWNLOADS__ ? "" : '<button class="btn" id="downloadLetter">Download as a text file</button>'}
    </div>

    ${nav("result", { step: "clock", label: "I have sent it" })}
  </section>`;
  }
  function stepClock(pack, facts, e) {
    const sent = state.letterSentDate;
    const route = escalationRoute(pack, facts.providerSlug);
    const scheme = route.scheme;
    if (!sent) {
      return `<section class="card">
      <h2>The 8-week clock</h2>
      <p class="lede">Your provider gets ${pack.policy.complaintDeadlineWeeks} weeks. After that,
      or the moment it sends you a deadlock letter, you can take it to an independent ombudsman.</p>
      <label class="field"><span>What date did you send the letter?</span>
        <input type="date" id="letterSentDate" value="${esc(todayIso())}"></label>
      <button class="btn primary" id="startClock">Start the clock</button>
      ${nav("letter", null)}
    </section>`;
    }
    const clock = caseClock(sent, pack);
    const stageCopy = {
      waiting: `Give them time. We would chase on ${formatUk(clock.nudgeAt)} if you have heard nothing.`,
      nudge_due: `It has been four weeks. Worth chasing \u2014 a short reply on the same email thread is enough.`,
      escalation_due: `The ${pack.policy.complaintDeadlineWeeks} weeks are up. You can escalate now.`
    };
    const summary = buildEscalationSummary({
      facts,
      record: buildCalculationRecord(facts, pack),
      pack,
      senderName: state.senderName.trim() || "[your name]",
      letterSentDate: sent,
      deadlockReceived: state.deadlockReceived
    });
    const escalatable = clock.stage === "escalation_due" || state.deadlockReceived;
    return `<section class="card">
    <h2>The 8-week clock</h2>

    <div class="timeline">
      ${[
      { label: "Letter sent", date: sent, done: true },
      { label: "Chase them", date: clock.nudgeAt, done: clock.stage !== "waiting" },
      { label: "You can escalate", date: clock.escalateAt, done: clock.stage === "escalation_due" }
    ].map((m) => `<div class="milestone ${m.done ? "done" : ""}">
        <span class="milestone-dot"></span>
        <strong>${esc(m.label)}</strong>
        <span>${esc(formatUk(m.date))}</span>
      </div>`).join("")}
    </div>

    <p class="stage">${esc(stageCopy[clock.stage] ?? "")}</p>

    <label class="check">
      <input type="checkbox" id="deadlock" ${state.deadlockReceived ? "checked" : ""}>
      <span>They sent me a deadlock letter (you can escalate straight away)</span>
    </label>

    ${escalatable ? `<div class="block">
      <h3>Where this goes next</h3>
      <div class="notice ${route.verified ? "" : "warn"}">
        <strong>${esc(scheme ? scheme.name : "Check your provider\u2019s complaints code")}</strong>
        <p>${esc(route.guidance)}</p>
        ${scheme ? `<p><a href="${esc(scheme.applyUrl)}" target="_blank" rel="noopener">${esc(scheme.applyUrl)}</a>${scheme.phone ? ` \xB7 ${esc(scheme.phone)}` : ""}</p>` : ""}
      </div>
      <h3>Your escalation summary</h3>
      <pre id="summaryText" class="letter">${esc(summary)}</pre>
      <div class="btn-row"><button class="btn primary" id="copySummary">Copy the summary</button></div>
    </div>` : `<p class="hint">The escalation summary appears here once the ${pack.policy.complaintDeadlineWeeks}
      weeks are up, or as soon as you tick the deadlock box.</p>`}

    <div class="btn-row"><button class="btn ghost" id="resetClock">Change the date I sent it</button></div>
    ${nav("letter", null)}
  </section>`;
  }
  function render() {
    const facts = factsWithIssues(state);
    const pack = currentPack(facts);
    const entitlement = calculateEntitlement(facts, pack);
    let body = "";
    switch (state.step) {
      case "start":
        body = stepStart(pack);
        break;
      case "issue":
        body = stepIssue(pack);
        break;
      case "details":
        body = stepDetails(pack);
        break;
      case "result":
        body = stepResult(pack, entitlement);
        break;
      case "letter":
        body = stepLetter(pack, facts, entitlement);
        break;
      case "clock":
        body = stepClock(pack, facts, entitlement);
        break;
    }
    root().innerHTML = `${progress()}${body}
    <footer class="foot">
      <p>Rates: <code>${esc(pack.id)}</code> v<code>${esc(pack.version)}</code>,
      in force from ${esc(formatUk(pack.effectiveFrom))}.</p>
      <p>This is information, not legal advice. We are not a claims company: you send the
      letter yourself, and we never take a cut of what you get back.</p>
      <button class="btn tiny ghost" id="wipe">Erase everything</button>
    </footer>`;
    wire();
  }
  function setFact(key, value) {
    update((s) => {
      s.facts[key] = value;
    });
  }
  function on(sel, event, fn) {
    root().querySelectorAll(sel).forEach((el) => el.addEventListener(event, (ev) => fn(el, ev)));
  }
  function dateValue(el) {
    const v = el.value.trim();
    return v && isIsoDate(v) ? v : null;
  }
  function wire() {
    on("[data-go]", "click", (el) => go(el.dataset["go"]));
    on("#provider", "change", (el) => setFact("providerSlug", el.value || null));
    on('input[name="accountType"]', "change", (el) => setFact("accountType", el.value));
    on("[data-issue]", "change", (el) => update((s) => {
      const key = el.dataset["issue"];
      s.issues[key] = el.checked;
    }));
    on('input[name="totalLoss"]', "change", (el) => setFact("totalLossConfirmed", el.value === "yes"));
    on("#faultReportedDate", "change", (el) => setFact("faultReportedDate", dateValue(el)));
    on("#serviceRestoredDate", "change", (el) => setFact("serviceRestoredDate", dateValue(el)));
    on("#promisedStartDate", "change", (el) => setFact("promisedStartDate", dateValue(el)));
    on("#actualStartDate", "change", (el) => setFact("actualStartDate", dateValue(el)));
    on("#bothServices", "change", (el) => setFact("bothServicesAffected", el.checked));
    on("#refs", "change", (el) => setFact("referenceNumbers", el.value.split(",").map((r) => r.trim()).filter(Boolean)));
    on('input[name="credited"]', "change", (el) => setFact("alreadyCredited", el.value === "unknown" ? null : el.value === "yes"));
    on("#addAppt", "click", () => update((s) => {
      s.facts.appointments.push({ date: todayIso(), kind: "missed", noticeHours: null });
    }));
    on("[data-remove-appt]", "click", (el) => update((s) => {
      s.facts.appointments.splice(Number(el.dataset["removeAppt"]), 1);
    }));
    on("[data-appt-date]", "change", (el) => update((s) => {
      const a = s.facts.appointments[Number(el.dataset["apptDate"])];
      if (a && isIsoDate(el.value)) a.date = el.value;
    }));
    on("[data-appt-kind]", "change", (el) => update((s) => {
      const a = s.facts.appointments[Number(el.dataset["apptKind"])];
      if (a) {
        a.kind = el.value;
        if (a.kind === "missed") a.noticeHours = null;
      }
    }));
    on("[data-appt-notice]", "change", (el) => update((s) => {
      const a = s.facts.appointments[Number(el.dataset["apptNotice"])];
      if (a) a.noticeHours = el.value.trim() === "" ? null : Number(el.value);
    }));
    on("#senderName", "input", (el) => {
      state.senderName = el.value;
      saveState(state);
    });
    on("#accountNumber", "input", (el) => {
      state.accountNumber = el.value;
      saveState(state);
    });
    on("#senderName", "change", () => render());
    on("#accountNumber", "change", () => render());
    on("#copyLetter", "click", (el) => copy("letterText", el, "Letter copied"));
    on("#copySummary", "click", (el) => copy("summaryText", el, "Summary copied"));
    on("#downloadLetter", "click", () => {
      const text = document.getElementById("letterText")?.textContent ?? "";
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "complaint-letter.txt";
      a.click();
      URL.revokeObjectURL(url);
    });
    on("#startClock", "click", () => {
      const input = document.getElementById("letterSentDate");
      const value = input && isIsoDate(input.value) ? input.value : todayIso();
      update((s) => {
        s.letterSentDate = value;
      });
    });
    on("#resetClock", "click", () => update((s) => {
      s.letterSentDate = null;
    }));
    on("#deadlock", "change", (el) => update((s) => {
      s.deadlockReceived = el.checked;
    }));
    on("#wipe", "click", () => {
      if (!confirm("Erase this case from your browser? This cannot be undone.")) return;
      wipeState();
      state = freshState();
      render();
    });
  }
  async function copy(elementId, button, done) {
    const text = document.getElementById(elementId)?.textContent ?? "";
    const label = button.textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = done;
    } catch {
      button.textContent = "Select the text and copy it";
    }
    setTimeout(() => {
      button.textContent = label;
    }, 2e3);
  }
  async function boot() {
    try {
      packs = window.__RULES_PACKS__ ?? await loadPacks("./rules", (url) => fetch(url));
      if (packs.length === 0) throw new Error("no rules packs");
    } catch {
      root().innerHTML = `<section class="card"><h2>Rates unavailable</h2>
      <p class="lede">The rules pack could not be loaded, so nothing can be calculated.
      Rates live in <code>/rules</code> as versioned JSON \u2014 reload once it is reachable.</p></section>`;
      return;
    }
    state = loadState();
    render();
  }
  boot();
})();
