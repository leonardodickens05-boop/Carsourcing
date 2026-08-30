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
    if (!facts.providerSlug && !facts.brand.trim()) {
      return ineligible("We need to know which company this is about.");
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
        `${provider.name} is in the compensation scheme, but we need to know whether this is a residential or a business account before applying it. The scheme covers residential customers only.`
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

  // src/claim.ts
  var CHANNEL_LABELS = {
    phone: "On the phone",
    chat: "On live chat",
    email: "Writing emails",
    in_person: "In a shop or branch",
    other: "Sorting it out"
  };
  function totalMinutes(events) {
    return events.reduce((sum, e) => sum + (Number.isFinite(e.minutes) ? Math.max(0, e.minutes) : 0), 0);
  }
  function timeAmountPence(minutes, hourlyRatePence) {
    return Math.round(minutes / 60 * hourlyRatePence);
  }
  function emptyRequest(standing, note) {
    return { total: 0, lines: [], standing, note };
  }
  var TIME_CLAIM_NOTE = "This part is what you are asking for, not what you are owed. No rule entitles anyone to bill a company for their own time, and a company can decline it without breaking any obligation. It carries weight as a statement of what the problem cost you, which is what an ombudsman looks at \u2014 not as a debt.";
  var COSTS_NOTE = "Money you actually spent because of the problem. This is the part most likely to be paid, and the part most likely to be asked for evidence of \u2014 keep the receipts.";
  function calculateTimeRequest(facts) {
    const rate = facts.hourlyRatePence;
    const events = facts.timeEvents.filter((e) => e.minutes > 0);
    if (!rate || rate <= 0 || events.length === 0) {
      return emptyRequest("requested_not_owed", TIME_CLAIM_NOTE);
    }
    const byChannel = /* @__PURE__ */ new Map();
    for (const event of events) {
      const bucket = byChannel.get(event.channel) ?? [];
      bucket.push(event);
      byChannel.set(event.channel, bucket);
    }
    const lines = [...byChannel.entries()].map(([channel, group]) => {
      const minutes = totalMinutes(group);
      const dates = group.map((e) => e.date).filter((d) => typeof d === "string").sort();
      const when = dates.length > 0 ? ` (${dates.map(formatUk).join(", ")})` : "";
      const hours = (minutes / 60).toFixed(2).replace(/\.?0+$/, "");
      return {
        rule: `time_${channel}`,
        basis: `${CHANNEL_LABELS[channel]}: ${group.length} occasion${group.length === 1 ? "" : "s"}, ${minutes} minutes${when}. ${hours} hours at ${formatPence(rate)} per hour.`,
        minutes,
        amount: poundsFromPence(timeAmountPence(minutes, rate))
      };
    });
    const total = poundsFromPence(lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0));
    return { total, lines, standing: "requested_not_owed", note: TIME_CLAIM_NOTE };
  }
  function calculateCosts(facts) {
    const items = facts.outOfPocket.filter((c) => c.amountPence > 0 && c.description.trim() !== "");
    if (items.length === 0) return emptyRequest("reimbursement_requested", COSTS_NOTE);
    const lines = items.map((c, i) => ({
      rule: `out_of_pocket_${i + 1}`,
      basis: c.description.trim(),
      amount: poundsFromPence(Math.round(c.amountPence))
    }));
    const total = poundsFromPence(lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0));
    return { total, lines, standing: "reimbursement_requested", note: COSTS_NOTE };
  }
  function buildClaim(facts, pack, options = {}) {
    const entitlement = calculateEntitlement(facts, pack, options);
    const time = calculateTimeRequest(facts);
    const costs = calculateCosts(facts);
    const entitlementTotal = entitlement.eligible ? entitlement.total : 0;
    const grandTotal = poundsFromPence(
      Math.round(entitlementTotal * 100) + Math.round(time.total * 100) + Math.round(costs.total * 100)
    );
    return { entitlement, time, costs, grandTotal };
  }

  // src/brand.ts
  function normaliseBrand(input) {
    return input.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\b(ltd|limited|plc|uk|group|broadband|mobile|the|inc)\b/g, " ").replace(/\s+/g, " ").trim();
  }
  function matchBrand(pack, input) {
    const needle = normaliseBrand(input);
    if (needle.length < 2) return null;
    for (const provider of pack.providers) {
      const candidates = [provider.slug, provider.name, ...provider.aliases ?? []].map(normaliseBrand).filter((c) => c.length >= 2);
      for (const candidate of candidates) {
        if (candidate === needle) return provider;
        const words = needle.split(" ");
        const candidateWords = candidate.split(" ");
        if (words.includes(candidate) || candidateWords.includes(needle)) return provider;
      }
    }
    return null;
  }

  // src/documents.ts
  function hoursLabel(minutes) {
    if (minutes < 60) return `${minutes} minutes`;
    const hours = minutes / 60;
    const rounded = Math.round(hours * 10) / 10;
    return `${rounded} hour${rounded === 1 ? "" : "s"}`;
  }
  function buildEmail(input) {
    const { facts, claim, pack, senderName } = input;
    const today = input.today ?? todayIso();
    const provider = findProvider(pack, facts.providerSlug);
    const brand = provider?.name ?? facts.brand.trim() ?? "your company";
    const minutes = totalMinutes(facts.timeEvents);
    const weeks = pack.policy.complaintDeadlineWeeks;
    const parts = [];
    parts.push(`Dear ${brand},`);
    const opening = minutes > 0 ? `I am writing about a problem I have been trying to get resolved, and about the ${hoursLabel(minutes)} it has taken me so far.` : `I am writing about a problem I have been trying to get resolved.`;
    parts.push(opening);
    if (facts.summary.trim()) {
      parts.push(`What happened:
${facts.summary.trim()}`);
    }
    if (facts.timeEvents.length > 0) {
      const rows = [...facts.timeEvents].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).map((e) => {
        const when = e.date ? formatUk(e.date) : "date not recorded";
        const what = e.description.trim() ? ` \u2014 ${e.description.trim()}` : "";
        return `- ${when}: ${e.minutes} minutes${what}`;
      });
      parts.push(`Each time I contacted you:
${rows.join("\n")}`);
      parts.push(`That is ${hoursLabel(minutes)} in total.`);
    }
    if (facts.referenceNumbers.length > 0) {
      parts.push(`Reference numbers I was given: ${facts.referenceNumbers.join(", ")}.`);
    }
    if (claim.entitlement.eligible && claim.entitlement.total > 0) {
      const breakdown = claim.entitlement.lines.map((l) => {
        const rule = pack.rules[l.rule];
        return `- ${rule ? rule.label : l.rule}: ${formatGbp(l.amount)}`;
      }).join("\n");
      parts.push(
        `Separately, under the ${pack.scheme.name} you owe me ${formatGbp(claim.entitlement.total)}, which should already have been credited to my account automatically:
${breakdown}`
      );
    }
    if (claim.costs.total > 0) {
      parts.push(
        `The problem also cost me ${formatGbp(claim.costs.total)} directly, and I can send receipts for that.`
      );
    }
    if (claim.time.total > 0) {
      parts.push(
        `I have attached an invoice setting out the whole thing, including ${formatGbp(claim.time.total)} for my own time. I want to be straight with you about that last figure: I am asking for it, not claiming you are obliged to pay it. It is what the time was worth to me.`
      );
    }
    parts.push(
      claim.grandTotal > 0 ? `That comes to ${formatGbp(claim.grandTotal)} in total. Please let me know what you can do.` : `Please let me know what you can do.`
    );
    parts.push(
      `If I have not heard back within ${weeks} weeks, or if you tell me this is as far as you can go, I will take it to the relevant ombudsman.`
    );
    parts.push(`Thanks,
${senderName}`);
    const body = parts.join("\n\n");
    const subject = facts.referenceNumbers[0] ? `Complaint and request for compensation \u2014 ${facts.referenceNumbers[0]}` : `Complaint and request for compensation \u2014 ${formatUk(today)}`;
    return { subject, body, wordCount: body.split(/\s+/).filter(Boolean).length };
  }
  function invoiceNumber(facts, issuedOn) {
    const seed = `${facts.brand}|${facts.summary}|${facts.timeEvents.length}|${issuedOn}`;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = hash * 31 + seed.charCodeAt(i) >>> 0;
    const suffix = hash.toString(36).toUpperCase().padStart(4, "0").slice(-4);
    return `TC-${issuedOn.replace(/-/g, "")}-${suffix}`;
  }
  function requestSection(title, standing, request) {
    if (request.lines.length === 0) return null;
    return {
      title,
      standing,
      lines: request.lines.map((l) => {
        const description = l.basis.split(".")[0] ?? l.basis;
        const detail = l.basis.trim() === description.trim() ? "" : l.basis;
        return { description, detail, amount: l.amount };
      }),
      subtotal: request.total
    };
  }
  function buildInvoice(input) {
    const { facts, claim, pack, senderName } = input;
    const issuedOn = input.today ?? todayIso();
    const provider = findProvider(pack, facts.providerSlug);
    const sections = [];
    if (claim.entitlement.eligible && claim.entitlement.lines.length > 0) {
      sections.push({
        title: "Compensation owed under a published scheme",
        standing: `Payable. Each line is a fixed rate under the ${pack.scheme.name} (rates version ${pack.version}), and should already have been credited automatically.`,
        lines: claim.entitlement.lines.map((l) => {
          const rule = pack.rules[l.rule];
          return {
            description: rule ? rule.label : l.rule,
            detail: `${l.basis} ${rule ? rule.provision : ""}`.trim(),
            amount: l.amount
          };
        }),
        subtotal: claim.entitlement.total
      });
    }
    const costs = requestSection(
      "Costs incurred",
      "Reimbursement requested. Money actually spent because of the problem; receipts available.",
      claim.costs
    );
    if (costs) sections.push(costs);
    const time = requestSection(
      "Time spent resolving this",
      "Requested, not owed. There is no rule entitling a customer to bill for their own time. This is a statement of what the problem cost me, at a rate I have set myself.",
      claim.time
    );
    if (time) sections.push(time);
    const terms = [];
    if (claim.entitlement.eligible && claim.entitlement.total > 0) {
      terms.push(
        `The scheme compensation above is an existing obligation, not a new claim \u2014 it should have reached me as a bill credit without my asking.`
      );
    }
    if (claim.time.total > 0) {
      terms.push(
        `The time figure is a request. I am not asserting a contractual right to it and you are not in breach of anything by declining it.`
      );
    }
    terms.push(
      `If this is not resolved within ${pack.policy.complaintDeadlineWeeks} weeks I intend to refer the matter to the relevant ombudsman, who will look at what the problem cost me.`
    );
    return {
      number: invoiceNumber(facts, issuedOn),
      issuedOn,
      from: {
        name: senderName,
        email: input.senderEmail?.trim() ?? "",
        address: input.senderAddress?.trim() ?? ""
      },
      to: provider?.name ?? facts.brand.trim(),
      references: [
        ...input.accountNumber?.trim() ? [`Account ${input.accountNumber.trim()}`] : [],
        ...facts.referenceNumbers
      ],
      sections,
      total: claim.grandTotal,
      terms
    };
  }
  function renderInvoiceText(doc) {
    const out = [];
    out.push(`INVOICE ${doc.number}`);
    out.push(`Issued ${formatUk(doc.issuedOn)}`);
    out.push("");
    out.push(`From: ${doc.from.name}`);
    if (doc.from.email) out.push(`       ${doc.from.email}`);
    if (doc.from.address) out.push(`       ${doc.from.address}`);
    out.push(`To:   ${doc.to}`);
    if (doc.references.length) out.push(`Ref:  ${doc.references.join(", ")}`);
    for (const section of doc.sections) {
      out.push("");
      out.push(section.title.toUpperCase());
      out.push(section.standing);
      for (const line of section.lines) {
        out.push(`  ${line.description}  ${formatGbp(line.amount)}`);
        if (line.detail) out.push(`    ${line.detail}`);
      }
      out.push(`  Subtotal: ${formatGbp(section.subtotal)}`);
    }
    out.push("");
    out.push(`TOTAL: ${formatGbp(doc.total)}`);
    out.push("");
    for (const term of doc.terms) out.push(`- ${term}`);
    return out.join("\n");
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
    const providerName = provider?.name ?? facts.brand.trim() ?? "my provider";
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
      brand: "",
      providerSlug: null,
      accountType: null,
      summary: "",
      timeEvents: [],
      hourlyRatePence: null,
      outOfPocket: [],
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
  var KEY = "compensation-assistant/case/v2";
  var RETENTION_DAYS = 90;
  var RATE_PRESETS = [
    { pence: 1e3, label: "\xA310" },
    { pence: 1500, label: "\xA315" },
    { pence: 2500, label: "\xA325" },
    { pence: 5e3, label: "\xA350" }
  ];
  function freshState() {
    return {
      step: "company",
      facts: emptyCaseFacts(),
      senderName: "",
      senderEmail: "",
      accountNumber: "",
      regulatedIssues: { lossOfService: false, missedAppointment: false, delayedStart: false },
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
      const base = freshState();
      return {
        ...base,
        ...parsed,
        facts: { ...emptyCaseFacts(), ...parsed.facts ?? {} },
        regulatedIssues: { ...base.regulatedIssues, ...parsed.regulatedIssues ?? {} }
      };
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
  function factsForCalculation(state2) {
    const f = { ...state2.facts };
    if (!state2.regulatedIssues.lossOfService) {
      f.totalLossConfirmed = null;
      f.faultReportedDate = null;
      f.serviceRestoredDate = null;
      f.bothServicesAffected = false;
    }
    if (!state2.regulatedIssues.missedAppointment) f.appointments = [];
    if (!state2.regulatedIssues.delayedStart) {
      f.promisedStartDate = null;
      f.actualStartDate = null;
    }
    return f;
  }

  // src/web/main.ts
  var STEPS = [
    { id: "company", label: "The company" },
    { id: "time", label: "Your time" },
    { id: "extras", label: "Costs" },
    { id: "figure", label: "Your figure" },
    { id: "documents", label: "Email & invoice" },
    { id: "clock", label: "The clock" }
  ];
  var packs = [];
  var state = freshState();
  var docTab = "email";
  var downloadsApi = null;
  var downloadsResolved = false;
  var root = () => document.getElementById("app");
  var esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function currentPack(facts) {
    const date = pricingDate(
      [
        facts.faultReportedDate,
        facts.promisedStartDate,
        ...facts.appointments.map((a) => a.date),
        ...facts.timeEvents.map((e) => e.date)
      ],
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
  function docInput(pack, facts, claim) {
    return {
      facts,
      claim,
      pack,
      senderName: state.senderName.trim() || "[your name]",
      senderEmail: state.senderEmail.trim(),
      accountNumber: state.accountNumber.trim() || null
    };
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
  function stepCompany(pack) {
    const f = state.facts;
    const matched = f.brand.trim() ? matchBrand(pack, f.brand) : null;
    return `<section class="card">
    <h2>Who wasted your time?</h2>
    <p class="lede">Any company. If they happen to be covered by a compensation scheme with
    published rates, we will add that on top \u2014 but the time is the point.</p>

    <label class="field">
      <span>Company name</span>
      <input type="text" id="brand" value="${esc(f.brand)}" placeholder="Currys, British Gas, Ryanair, your bank\u2026" autocomplete="organization">
    </label>

    ${matched ? `<div class="notice accent">
      <strong>${esc(matched.name)} is in the Ofcom automatic compensation scheme.</strong>
      <p>That means some of what you are owed has a published rate behind it and is genuinely
      enforceable. We will ask a few extra questions later to work that part out.</p>
    </div>` : f.brand.trim() ? `<div class="notice quiet">
      <p><strong>${esc(f.brand.trim())}</strong> is not in a scheme we hold published rates for \u2014
      which is the normal case. Your claim will be built from your time and your costs.</p>
    </div>` : ""}

    <label class="field">
      <span>What happened?</span>
      <textarea id="summary" rows="5" placeholder="The oven arrived broken. Three replacement deliveries were cancelled on the day, twice while I was waiting at home.">${esc(f.summary)}</textarea>
      <small>In your own words. This goes into the email as you write it \u2014 we do not rewrite it,
      and nothing here is used to work out a figure.</small>
    </label>

    <div class="notice quiet">
      <strong>What we do with this.</strong>
      <p>Everything stays in this browser \u2014 nothing is uploaded and there is no account to create.
      A saved case is kept on this device for up to ${RETENTION_DAYS} days, and
      <em>Erase everything</em> at the bottom of the page wipes it.</p>
    </div>

    ${nav(null, { step: "time", label: "Continue" }, f.brand.trim().length > 1)}
  </section>`;
  }
  function stepTime() {
    const events = state.facts.timeEvents;
    const minutes = totalMinutes(events);
    const rows = events.map((e, i) => `<div class="event" data-idx="${i}">
    <div class="event-grid">
      <label class="field tight"><span>Date</span>
        <input type="date" data-ev-date="${i}" value="${e.date ? esc(e.date) : ""}"></label>
      <label class="field tight"><span>Minutes</span>
        <input type="number" min="0" max="1440" step="1" data-ev-min="${i}" value="${e.minutes || ""}" placeholder="45"></label>
      <label class="field tight"><span>How</span>
        <select data-ev-channel="${i}">
          ${Object.keys(CHANNEL_LABELS).map((c) => `<option value="${c}" ${e.channel === c ? "selected" : ""}>${esc(CHANNEL_LABELS[c])}</option>`).join("")}
        </select></label>
      <button class="btn tiny ghost" data-remove-ev="${i}">Remove</button>
    </div>
    <label class="field tight"><span>What happened on this one</span>
      <input type="text" data-ev-desc="${i}" value="${esc(e.description)}" placeholder="Held 25 minutes, then cut off"></label>
  </div>`).join("");
    return `<section class="card">
    <h2>How much of your time did they take?</h2>
    <p class="lede">One entry per call, chat or email. Include the hold time \u2014 that is the part
    companies never count, and it is usually most of it.</p>

    <div class="events">${rows || '<p class="empty">No contact logged yet. Add the first one below.</p>'}</div>
    <button class="btn small" id="addEvent">Add a call or message</button>

    ${minutes > 0 ? `<div class="tally">
      <span>${events.length} contact${events.length === 1 ? "" : "s"}</span>
      <strong>${esc(formatDuration(minutes))}</strong>
    </div>` : ""}

    ${nav("company", { step: "extras", label: "Continue" })}
  </section>`;
  }
  function formatDuration(minutes) {
    if (minutes < 60) return `${minutes} minutes`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `${h} hour${h === 1 ? "" : "s"}` : `${h}h ${m}m`;
  }
  function dateField(id, label, value, hint = "") {
    return `<label class="field"><span>${esc(label)}</span>
    <input type="date" id="${id}" value="${value ? esc(value) : ""}">
    ${hint ? `<small>${esc(hint)}</small>` : ""}</label>`;
  }
  function regulatedBlock(pack) {
    const f = state.facts;
    const i = state.regulatedIssues;
    const provider = findProvider(pack, f.providerSlug);
    if (!provider) return "";
    const tile = (key, title, rate) => `<label class="tile ${i[key] ? "on" : ""}">
      <input type="checkbox" data-reg="${key}" ${i[key] ? "checked" : ""}>
      <span class="tile-body"><strong>${esc(title)}</strong><span class="rate">${esc(rate)}</span></span>
    </label>`;
    const blocks = [];
    if (i.lossOfService) {
      blocks.push(`<fieldset class="field">
      <legend>Did you have no service at all?</legend>
      <div class="choices">
        <label class="choice ${f.totalLossConfirmed === true ? "on" : ""}">
          <input type="radio" name="totalLoss" value="yes" ${f.totalLossConfirmed === true ? "checked" : ""}><span>No service at all</span></label>
        <label class="choice ${f.totalLossConfirmed === false ? "on" : ""}">
          <input type="radio" name="totalLoss" value="no" ${f.totalLossConfirmed === false ? "checked" : ""}><span>Slow or dropping out</span></label>
      </div>
      <small>${esc(pack.policy.totalLossOnlyReason)}</small>
    </fieldset>
    ${dateField(
        "faultReportedDate",
        "Date you first reported it",
        f.faultReportedDate,
        "The clock starts when you report it. An outage you never reported earns nothing."
      )}
    ${dateField("serviceRestoredDate", "Date it came back", f.serviceRestoredDate, "Leave blank if still down.")}
    <label class="check"><input type="checkbox" id="bothServices" ${f.bothServicesAffected ? "checked" : ""}>
      <span>Broadband and landline both went down</span></label>`);
    }
    if (i.missedAppointment) {
      const rows = f.appointments.map((a, idx) => `<div class="appt">
      <input type="date" data-appt-date="${idx}" value="${esc(a.date)}">
      <select data-appt-kind="${idx}">
        <option value="missed" ${a.kind === "missed" ? "selected" : ""}>Engineer did not turn up</option>
        <option value="cancelled_short_notice" ${a.kind === "cancelled_short_notice" ? "selected" : ""}>Cancelled by them</option>
      </select>
      ${a.kind === "cancelled_short_notice" ? `<input type="number" min="0" max="720" placeholder="Hours' notice" data-appt-notice="${idx}" value="${a.noticeHours ?? ""}">` : '<span class="spacer"></span>'}
      <button class="btn tiny ghost" data-remove-appt="${idx}">Remove</button></div>`).join("");
      blocks.push(`<div class="appts">${rows || '<p class="empty">No appointments added yet.</p>'}</div>
      <button class="btn small" id="addAppt">Add an appointment</button>`);
    }
    if (i.delayedStart) {
      blocks.push(`${dateField("promisedStartDate", "Date you were promised", f.promisedStartDate)}
      ${dateField("actualStartDate", "Date it actually started", f.actualStartDate, "Leave blank if it still has not.")}`);
    }
    return `<div class="block">
    <h3>Published-rate compensation from ${esc(provider.name)}</h3>
    <p class="hint">These have fixed rates behind them, so they are the enforceable part.
    Tick anything that applies.</p>
    <div class="tiles">
      ${tile("lossOfService", "My service stopped working", `${formatGbp(pack.rules.loss_of_service.ratePence / 100)} a day`)}
      ${tile("missedAppointment", "An engineer did not turn up", `${formatGbp(pack.rules.missed_appointment.ratePence / 100)} each`)}
      ${tile("delayedStart", "My new service started late", `${formatGbp(pack.rules.delayed_start.ratePence / 100)} a day`)}
    </div>
    ${blocks.join("")}
    ${state.regulatedIssues.lossOfService || state.regulatedIssues.missedAppointment || state.regulatedIssues.delayedStart ? `<fieldset class="field"><legend>Is this a home account or a business account?</legend>
        <div class="choices">
          ${["residential", "business"].map((v) => `<label class="choice ${f.accountType === v ? "on" : ""}">
            <input type="radio" name="accountType" value="${v}" ${f.accountType === v ? "checked" : ""}>
            <span>${v === "residential" ? "Home" : "Business"}</span></label>`).join("")}
        </div>
        <small>${esc(pack.policy.residentialOnlyReason)}</small>
      </fieldset>` : ""}
  </div>`;
  }
  function stepExtras(pack) {
    const f = state.facts;
    const rows = f.outOfPocket.map((c, i) => `<div class="cost">
    <input type="text" data-cost-desc="${i}" value="${esc(c.description)}" placeholder="Taxi to the shop">
    <div class="money-input"><span>\xA3</span>
      <input type="number" min="0" step="0.01" data-cost-amt="${i}" value="${c.amountPence ? (c.amountPence / 100).toFixed(2) : ""}" placeholder="0.00"></div>
    <button class="btn tiny ghost" data-remove-cost="${i}">Remove</button>
  </div>`).join("");
    return `<section class="card">
    <h2>What else did it cost you?</h2>
    <p class="lede">Money you actually spent because of the problem. This is the part most likely
    to be paid \u2014 and the part they are most likely to want receipts for.</p>

    <div class="costs">${rows || '<p class="empty">Nothing added. Skip this if there was nothing.</p>'}</div>
    <button class="btn small" id="addCost">Add a cost</button>

    <div class="block">
      <h3>Reference numbers</h3>
      <label class="field">
        <input type="text" id="refs" value="${esc(f.referenceNumbers.join(", "))}" placeholder="CUR-77120, CASE-9912">
        <small>Separate them with commas. Copy them exactly \u2014 we will not tidy them up.</small>
      </label>
    </div>

    ${regulatedBlock(pack)}

    ${nav("time", { step: "figure", label: "Set my figure" })}
  </section>`;
  }
  function requestLines(claim, which) {
    const part = claim[which];
    if (part.lines.length === 0) return "";
    return `<ul class="lines">${part.lines.map((l) => `<li>
    <div class="line-head"><span class="line-label">${esc(l.basis.split(".")[0] ?? l.basis)}</span>
      <span class="line-amount">${esc(formatGbp(l.amount))}</span></div>
    <p class="line-basis">${esc(l.basis)}</p></li>`).join("")}</ul>`;
  }
  function stepFigure(pack, facts, claim) {
    const minutes = totalMinutes(facts.timeEvents);
    const rate = facts.hourlyRatePence;
    const presets = RATE_PRESETS.map((p) => `<label class="choice ${rate === p.pence ? "on" : ""}">
    <input type="radio" name="rate" value="${p.pence}" ${rate === p.pence ? "checked" : ""}>
    <span>${esc(p.label)}/hr</span></label>`).join("");
    const sections = [];
    if (claim.entitlement.eligible && claim.entitlement.lines.length > 0) {
      sections.push(`<div class="part payable">
      <div class="part-head"><h3>Owed under a published scheme</h3>
        <span class="part-total">${esc(formatGbp(claim.entitlement.total))}</span></div>
      <p class="standing">Payable. Fixed rates, and it should already have been credited to your bill.</p>
      <ul class="lines">${claim.entitlement.lines.map((l) => {
        const rule = pack.rules[l.rule];
        return `<li><div class="line-head"><span class="line-label">${esc(rule?.label ?? l.rule)}</span>
          <span class="line-amount">${esc(formatGbp(l.amount))}</span></div>
          <p class="line-basis">${esc(l.basis)}</p>
          <p class="line-rule"><code>${esc(l.rule)}</code> \xB7 ${esc(rule?.provision ?? "")}</p></li>`;
      }).join("")}</ul></div>`);
    } else if (claim.entitlement.ineligibleReason && facts.providerSlug) {
      sections.push(`<div class="part"><div class="part-head"><h3>Published-rate compensation</h3></div>
      <p class="standing">${esc(claim.entitlement.ineligibleReason)}</p></div>`);
    }
    if (claim.costs.total > 0) {
      sections.push(`<div class="part"><div class="part-head"><h3>Costs you paid out</h3>
      <span class="part-total">${esc(formatGbp(claim.costs.total))}</span></div>
      <p class="standing">${esc(claim.costs.note)}</p>
      ${requestLines(claim, "costs")}</div>`);
    }
    if (claim.time.total > 0) {
      sections.push(`<div class="part requested"><div class="part-head"><h3>Your time</h3>
      <span class="part-total">${esc(formatGbp(claim.time.total))}</span></div>
      <p class="standing">${esc(claim.time.note)}</p>
      ${requestLines(claim, "time")}</div>`);
    }
    return `<section class="card">
    <h2>Pick your figure</h2>
    ${minutes > 0 ? `<p class="lede">You logged ${esc(formatDuration(minutes))}. What is an hour of your time worth?
         This is your call \u2014 there is no published rate for it, which is exactly why you get to set it.</p>` : `<p class="lede">You have not logged any time yet, so there is nothing to price.
         <button class="btn tiny ghost" data-go="time">Go back and add it</button></p>`}

    ${minutes > 0 ? `<fieldset class="field">
      <legend>Your hourly rate</legend>
      <div class="choices">${presets}
        <label class="choice custom ${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? "on" : ""}">
          <span>\xA3</span><input type="number" min="0" max="1000" step="1" id="customRate"
            value="${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? rate / 100 : ""}" placeholder="other"></label>
      </div>
      <small>A company can decline this and be within its rights. It still matters: an ombudsman
      looks at what the problem actually cost you, and this is how you show it.</small>
    </fieldset>` : ""}

    ${claim.grandTotal > 0 ? `<div class="total">
      <span class="total-label">You are asking for</span>
      <span class="total-figure">${esc(formatGbp(claim.grandTotal))}</span>
      ${claim.entitlement.eligible && claim.entitlement.total > 0 ? `<span class="total-split">${esc(formatGbp(claim.entitlement.total))} of that is genuinely owed to you</span>` : ""}
    </div>` : ""}

    ${sections.join("")}

    ${claim.entitlement.caveats.length && claim.entitlement.eligible ? `<div class="caveats">
      <h3>Things to know</h3><ul>${claim.entitlement.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    </div>` : ""}

    ${nav("extras", { step: "documents", label: "Write it up" }, claim.grandTotal > 0)}
  </section>`;
  }
  function renderInvoiceHtml(doc) {
    return `<div class="invoice" id="invoiceDoc">
    <div class="inv-top">
      <div><div class="inv-title">Invoice</div><div class="inv-num">${esc(doc.number)}</div></div>
      <div class="inv-meta">
        <div><span>Issued</span> ${esc(formatUk(doc.issuedOn))}</div>
        <div><span>To</span> ${esc(doc.to)}</div>
        <div><span>From</span> ${esc(doc.from.name)}</div>
        ${doc.from.email ? `<div><span></span> ${esc(doc.from.email)}</div>` : ""}
        ${doc.references.length ? `<div><span>Ref</span> ${esc(doc.references.join(", "))}</div>` : ""}
      </div>
    </div>
    ${doc.sections.map((s) => `<div class="inv-section">
      <div class="inv-section-head"><h4>${esc(s.title)}</h4><span>${esc(formatGbp(s.subtotal))}</span></div>
      <p class="inv-standing">${esc(s.standing)}</p>
      <table><tbody>${s.lines.map((l) => `<tr>
        <td><strong>${esc(l.description)}</strong>${l.detail ? `<br><span>${esc(l.detail)}</span>` : ""}</td>
        <td class="inv-amt">${esc(formatGbp(l.amount))}</td></tr>`).join("")}</tbody></table>
    </div>`).join("")}
    <div class="inv-total"><span>Total</span><strong>${esc(formatGbp(doc.total))}</strong></div>
    <ul class="inv-terms">${doc.terms.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
  </div>`;
  }
  function stepDocuments(pack, facts, claim) {
    const input = docInput(pack, facts, claim);
    const email = buildEmail(input);
    const invoice = buildInvoice(input);
    const isRegulated = claim.entitlement.eligible && claim.entitlement.total > 0;
    const tabs = [
      { id: "email", label: "Email" },
      { id: "invoice", label: "Invoice" },
      ...isRegulated ? [{ id: "letter", label: "Formal letter" }] : []
    ];
    let panel = "";
    if (docTab === "email") {
      panel = `<label class="field"><span>Subject</span>
        <input type="text" id="emailSubject" value="${esc(email.subject)}" readonly></label>
      <pre id="emailBody" class="letter">${esc(email.body)}</pre>
      <div class="letter-meta">${email.wordCount} words</div>
      <div class="btn-row">
        <button class="btn primary" id="copyEmail">Copy the email</button>
        <button class="btn" id="openMail">Open in your mail app</button>
      </div>`;
    } else if (docTab === "invoice") {
      const canSave = !window.__NO_DOWNLOADS__ || downloadsApi !== null;
      panel = `${renderInvoiceHtml(invoice)}
      <div class="btn-row">
        ${canSave ? '<button class="btn primary" id="savePdf">Save as PDF</button>' : ""}
        <button class="btn ${canSave ? "" : "primary"}" id="copyInvoice">Copy as text</button>
      </div>
      ${!canSave && downloadsResolved ? '<p class="hint">Saving files is switched off where this page is hosted. Copy the invoice as text, or open the app from its own address to download the PDF.</p>' : ""}
      <pre id="invoiceText" class="visually-hidden">${esc(renderInvoiceText(invoice))}</pre>`;
    } else {
      const letter = buildLetter({
        facts,
        entitlement: claim.entitlement,
        pack,
        senderName: state.senderName.trim() || "[your name]",
        accountNumber: state.accountNumber.trim() || null
      });
      panel = `<p class="hint">For the published-rate part only, if you would rather post it.</p>
      <pre id="letterText" class="letter">${esc(letter.text)}</pre>
      <div class="letter-meta">${letter.wordCount} words</div>
      <div class="btn-row"><button class="btn primary" id="copyLetter">Copy the letter</button></div>`;
    }
    return `<section class="card">
    <h2>Send it yourself</h2>
    <p class="lede">You send this from your own email. We never contact the company for you, never
    act as your representative, and take nothing out of whatever you get back.</p>

    <div class="row">
      <label class="field"><span>Your name</span>
        <input type="text" id="senderName" value="${esc(state.senderName)}" placeholder="As it appears on the account"></label>
      <label class="field"><span>Your email</span>
        <input type="email" id="senderEmail" value="${esc(state.senderEmail)}" placeholder="you@example.com"></label>
    </div>
    <label class="field"><span>Account or order number (optional)</span>
      <input type="text" id="accountNumber" value="${esc(state.accountNumber)}"></label>

    <div class="tabs">${tabs.map((t) => `<button class="tab ${docTab === t.id ? "on" : ""}" data-tab="${t.id}">${esc(t.label)}</button>`).join("")}</div>
    <div class="panel">${panel}</div>

    ${nav("figure", { step: "clock", label: "I have sent it" })}
  </section>`;
  }
  function stepClock(pack, facts, claim) {
    const sent = state.letterSentDate;
    const route = escalationRoute(pack, facts.providerSlug);
    const weeks = pack.policy.complaintDeadlineWeeks;
    if (!sent) {
      return `<section class="card">
      <h2>The ${weeks}-week clock</h2>
      <p class="lede">They get ${weeks} weeks. After that, or the moment they tell you this is as
      far as they will go, you can take it to an ombudsman.</p>
      <label class="field"><span>What date did you send it?</span>
        <input type="date" id="letterSentDate" value="${esc(todayIso())}"></label>
      <button class="btn primary" id="startClock">Start the clock</button>
      ${nav("documents", null)}
    </section>`;
    }
    const clock = caseClock(sent, pack);
    const stageCopy = {
      waiting: `Give them time. Worth chasing on ${formatUk(clock.nudgeAt)} if you have heard nothing.`,
      nudge_due: "It has been four weeks. Worth chasing \u2014 a short reply on the same thread is enough.",
      escalation_due: `The ${weeks} weeks are up. You can escalate now.`
    };
    const escalatable = clock.stage === "escalation_due" || state.deadlockReceived;
    const summary = escalatable ? buildEscalationSummary({
      facts,
      record: buildCalculationRecord(facts, pack),
      pack,
      senderName: state.senderName.trim() || "[your name]",
      letterSentDate: sent,
      deadlockReceived: state.deadlockReceived
    }) + timeAddendum(claim) : "";
    return `<section class="card">
    <h2>The ${weeks}-week clock</h2>
    <div class="timeline">
      ${[
      { label: "Sent", date: sent, done: true },
      { label: "Chase them", date: clock.nudgeAt, done: clock.stage !== "waiting" },
      { label: "You can escalate", date: clock.escalateAt, done: clock.stage === "escalation_due" }
    ].map((m) => `<div class="milestone ${m.done ? "done" : ""}">
        <span class="milestone-dot"></span><strong>${esc(m.label)}</strong>
        <span>${esc(formatUk(m.date))}</span></div>`).join("")}
    </div>
    <p class="stage">${esc(stageCopy[clock.stage] ?? "")}</p>

    <label class="check"><input type="checkbox" id="deadlock" ${state.deadlockReceived ? "checked" : ""}>
      <span>They have told me this is their final answer (you can escalate straight away)</span></label>

    ${escalatable ? `<div class="block">
      <h3>Where this goes next</h3>
      <div class="notice ${route.verified ? "" : "warn"}">
        <strong>${esc(route.scheme ? route.scheme.name : "Find the right ombudsman")}</strong>
        <p>${esc(route.available ? route.guidance : ombudsmanFallback(facts))}</p>
        ${route.scheme ? `<p><a href="${esc(route.scheme.applyUrl)}" target="_blank" rel="noopener">${esc(route.scheme.applyUrl)}</a></p>` : ""}
      </div>
      <h3>Your escalation summary</h3>
      <pre id="summaryText" class="letter">${esc(summary)}</pre>
      <div class="btn-row"><button class="btn primary" id="copySummary">Copy the summary</button></div>
    </div>` : `<p class="hint">The escalation summary appears here once the ${weeks} weeks are up,
      or as soon as you tick the box above.</p>`}

    <div class="btn-row"><button class="btn ghost" id="resetClock">Change the date I sent it</button></div>
    ${nav("documents", null)}
  </section>`;
  }
  function ombudsmanFallback(facts) {
    return `We do not hold an ombudsman for ${facts.brand.trim() || "this company"}. Most sectors have one, and the company's complaints policy has to name it \u2014 ask them directly which scheme they belong to, and they must tell you. Where there is none, the small claims track is the route for costs you actually incurred.`;
  }
  function timeAddendum(claim) {
    if (claim.time.total === 0) return "";
    return `

Time spent: ${formatGbp(claim.time.total)} requested at my own hourly rate. I am not asserting a right to this figure; it is what the problem cost me in time, which I understand is something you take into account.`;
  }
  function render() {
    const facts = factsForCalculation(state);
    const pack = currentPack(facts);
    const claim = buildClaim(facts, pack);
    let body = "";
    switch (state.step) {
      case "company":
        body = stepCompany(pack);
        break;
      case "time":
        body = stepTime();
        break;
      case "extras":
        body = stepExtras(pack);
        break;
      case "figure":
        body = stepFigure(pack, facts, claim);
        break;
      case "documents":
        body = stepDocuments(pack, facts, claim);
        break;
      case "clock":
        body = stepClock(pack, facts, claim);
        break;
    }
    root().innerHTML = `${progress()}${body}
    <footer class="foot">
      <p>Published rates: <code>${esc(pack.id)}</code> v<code>${esc(pack.version)}</code>,
      in force from ${esc(formatUk(pack.effectiveFrom))}.</p>
      <p>This is information, not legal advice. We are not a claims company: you send everything
      yourself, and we never take a cut of what you get back.</p>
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
  function liveText(sel, apply) {
    on(sel, "input", (el) => {
      apply(state, el.value);
      saveState(state);
    });
    on(sel, "change", () => render());
  }
  function wire() {
    on("[data-go]", "click", (el) => go(el.dataset["go"]));
    on("[data-tab]", "click", (el) => {
      docTab = el.dataset["tab"];
      render();
    });
    liveText("#brand", (s, v) => {
      s.facts.brand = v;
      const pack = currentPack(s.facts);
      s.facts.providerSlug = matchBrand(pack, v)?.slug ?? null;
    });
    liveText("#summary", (s, v) => {
      s.facts.summary = v;
    });
    on("#addEvent", "click", () => update((s) => {
      s.facts.timeEvents.push({ date: todayIso(), minutes: 0, channel: "phone", description: "" });
    }));
    on("[data-remove-ev]", "click", (el) => update((s) => {
      s.facts.timeEvents.splice(Number(el.dataset["removeEv"]), 1);
    }));
    on("[data-ev-date]", "change", (el) => update((s) => {
      const e = s.facts.timeEvents[Number(el.dataset["evDate"])];
      if (e) e.date = dateValue(el);
    }));
    on("[data-ev-min]", "change", (el) => update((s) => {
      const e = s.facts.timeEvents[Number(el.dataset["evMin"])];
      if (e) e.minutes = Math.max(0, Math.round(Number(el.value) || 0));
    }));
    on("[data-ev-channel]", "change", (el) => update((s) => {
      const e = s.facts.timeEvents[Number(el.dataset["evChannel"])];
      if (e) e.channel = el.value;
    }));
    on("[data-ev-desc]", "input", (el) => {
      const e = state.facts.timeEvents[Number(el.dataset["evDesc"])];
      if (e) {
        e.description = el.value;
        saveState(state);
      }
    });
    on("#addCost", "click", () => update((s) => {
      s.facts.outOfPocket.push({ description: "", amountPence: 0 });
    }));
    on("[data-remove-cost]", "click", (el) => update((s) => {
      s.facts.outOfPocket.splice(Number(el.dataset["removeCost"]), 1);
    }));
    on("[data-cost-desc]", "input", (el) => {
      const c = state.facts.outOfPocket[Number(el.dataset["costDesc"])];
      if (c) {
        c.description = el.value;
        saveState(state);
      }
    });
    on("[data-cost-amt]", "change", (el) => update((s) => {
      const c = s.facts.outOfPocket[Number(el.dataset["costAmt"])];
      if (c) c.amountPence = Math.max(0, Math.round((Number(el.value) || 0) * 100));
    }));
    on("#refs", "change", (el) => setFact("referenceNumbers", el.value.split(",").map((r) => r.trim()).filter(Boolean)));
    on("[data-reg]", "change", (el) => update((s) => {
      const key = el.dataset["reg"];
      s.regulatedIssues[key] = el.checked;
    }));
    on('input[name="accountType"]', "change", (el) => setFact("accountType", el.value));
    on('input[name="totalLoss"]', "change", (el) => setFact("totalLossConfirmed", el.value === "yes"));
    on("#faultReportedDate", "change", (el) => setFact("faultReportedDate", dateValue(el)));
    on("#serviceRestoredDate", "change", (el) => setFact("serviceRestoredDate", dateValue(el)));
    on("#promisedStartDate", "change", (el) => setFact("promisedStartDate", dateValue(el)));
    on("#actualStartDate", "change", (el) => setFact("actualStartDate", dateValue(el)));
    on("#bothServices", "change", (el) => setFact("bothServicesAffected", el.checked));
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
    on('input[name="rate"]', "change", (el) => setFact("hourlyRatePence", Number(el.value)));
    on("#customRate", "change", (el) => {
      const pounds = Number(el.value);
      setFact("hourlyRatePence", pounds > 0 ? Math.round(pounds * 100) : null);
    });
    liveText("#senderName", (s, v) => {
      s.senderName = v;
    });
    liveText("#senderEmail", (s, v) => {
      s.senderEmail = v;
    });
    liveText("#accountNumber", (s, v) => {
      s.accountNumber = v;
    });
    on("#copyEmail", "click", (el) => copy("emailBody", el, "Email copied"));
    on("#copyLetter", "click", (el) => copy("letterText", el, "Letter copied"));
    on("#copyInvoice", "click", (el) => copy("invoiceText", el, "Invoice copied"));
    on("#copySummary", "click", (el) => copy("summaryText", el, "Summary copied"));
    on("#openMail", "click", () => {
      const subject = document.getElementById("emailSubject")?.value ?? "";
      const body = document.getElementById("emailBody")?.textContent ?? "";
      window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    });
    on("#savePdf", "click", (el) => savePdf(el));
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
  function drawInvoice(pdf, doc) {
    const LEFT = 18, RIGHT = 192, WIDTH = RIGHT - LEFT;
    let y = 24;
    const pageBreak = (needed) => {
      if (y + needed > 275) {
        pdf.addPage();
        y = 24;
      }
    };
    const wrapped = (text, size, width = WIDTH) => {
      pdf.setFontSize(size);
      return pdf.splitTextToSize(text, width);
    };
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(22);
    pdf.setTextColor(20, 30, 26);
    pdf.text("Invoice", LEFT, y);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.setTextColor(110, 118, 114);
    pdf.text(doc.number, RIGHT, y, { align: "right" });
    y += 10;
    pdf.setTextColor(40, 48, 44);
    pdf.setFontSize(10);
    const meta = [
      `Issued: ${formatUk(doc.issuedOn)}`,
      `To: ${doc.to}`,
      `From: ${doc.from.name}${doc.from.email ? `, ${doc.from.email}` : ""}`,
      ...doc.references.length ? [`Reference: ${doc.references.join(", ")}`] : []
    ];
    for (const row of meta) {
      pdf.text(row, LEFT, y);
      y += 5;
    }
    y += 3;
    pdf.setDrawColor(220, 220, 214);
    pdf.line(LEFT, y, RIGHT, y);
    y += 9;
    for (const section of doc.sections) {
      pageBreak(30);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(12);
      pdf.setTextColor(20, 30, 26);
      pdf.text(section.title, LEFT, y);
      pdf.text(formatGbp(section.subtotal), RIGHT, y, { align: "right" });
      y += 5;
      pdf.setFont("helvetica", "italic");
      pdf.setTextColor(120, 128, 124);
      for (const row of wrapped(section.standing, 8.5)) {
        pageBreak(6);
        pdf.text(row, LEFT, y);
        y += 4;
      }
      y += 3;
      pdf.setFont("helvetica", "normal");
      for (const line of section.lines) {
        pageBreak(14);
        pdf.setFontSize(10);
        pdf.setTextColor(30, 38, 34);
        pdf.setFont("helvetica", "bold");
        pdf.text(line.description, LEFT, y);
        pdf.text(formatGbp(line.amount), RIGHT, y, { align: "right" });
        y += 4.5;
        pdf.setFont("helvetica", "normal");
        pdf.setTextColor(110, 118, 114);
        if (line.detail) {
          for (const row of wrapped(line.detail, 8.5, WIDTH - 26)) {
            pageBreak(6);
            pdf.text(row, LEFT, y);
            y += 4;
          }
        }
        y += 3;
      }
      y += 4;
    }
    pageBreak(24);
    pdf.setDrawColor(30, 38, 34);
    pdf.line(LEFT, y, RIGHT, y);
    y += 8;
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(14);
    pdf.setTextColor(20, 30, 26);
    pdf.text("Total", LEFT, y);
    pdf.text(formatGbp(doc.total), RIGHT, y, { align: "right" });
    y += 12;
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(110, 118, 114);
    for (const term of doc.terms) {
      for (const row of wrapped(`\u2014 ${term}`, 8.5)) {
        pageBreak(6);
        pdf.text(row, LEFT, y);
        y += 4;
      }
      y += 2;
    }
  }
  var DOWNLOAD_ERRORS = {
    declined: "Save cancelled",
    too_large: "The file is too large to save",
    rate_limited: "Too many saves at once \u2014 try again in a moment",
    rejected_extension: "PDFs cannot be saved here \u2014 copy as text instead",
    extension_not_enabled: "PDFs cannot be saved here \u2014 copy as text instead"
  };
  async function savePdf(button) {
    const label = button.textContent;
    const restore = (message, ms = 2500) => {
      button.textContent = message;
      setTimeout(() => {
        button.textContent = label;
      }, ms);
    };
    const ctor = window.jspdf?.jsPDF;
    if (!ctor) {
      restore("PDF library did not load \u2014 copy as text instead", 3500);
      return;
    }
    const facts = factsForCalculation(state);
    const pack = currentPack(facts);
    const doc = buildInvoice(docInput(pack, facts, buildClaim(facts, pack)));
    const pdf = new ctor({ unit: "mm", format: "a4" });
    drawInvoice(pdf, doc);
    const filename = `invoice-${doc.number}.pdf`;
    if (!window.__NO_DOWNLOADS__) {
      pdf.save(filename);
      restore("Saved");
      return;
    }
    if (!downloadsApi) {
      restore("Saving is not available here \u2014 copy as text instead", 3500);
      return;
    }
    try {
      await downloadsApi.save({ filename, data: pdf.output("blob") });
      restore("Saved");
    } catch (error) {
      const code = error?.code ?? "";
      restore(DOWNLOAD_ERRORS[code] ?? "Could not save \u2014 copy as text instead", 3500);
    }
  }
  async function boot() {
    try {
      packs = window.__RULES_PACKS__ ?? await loadPacks("./rules", (url) => fetch(url));
      if (packs.length === 0) throw new Error("no rules packs");
    } catch {
      root().innerHTML = `<section class="card"><h2>Rates unavailable</h2>
      <p class="lede">The rules pack could not be loaded, so the published-rate part cannot be
      calculated. Rates live in <code>/rules</code> as versioned JSON \u2014 reload once it is reachable.</p></section>`;
      return;
    }
    state = loadState();
    render();
    if (window.__NO_DOWNLOADS__ && window.claude?.use) {
      void window.claude.use("downloads").then((api) => {
        downloadsApi = api ?? null;
      }).catch(() => {
        downloadsApi = null;
      }).finally(() => {
        downloadsResolved = true;
        if (state.step === "documents") render();
      });
    } else {
      downloadsResolved = true;
    }
  }
  boot();
})();
