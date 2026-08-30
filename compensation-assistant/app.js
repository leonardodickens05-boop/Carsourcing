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

  // src/call.ts
  var CHANNELS = [
    { id: "phone", label: "Phone call", verb: "Say", hint: "Timed live, with the transcript running." },
    { id: "chat", label: "Live chat", verb: "Paste", hint: "Timed live. Paste each line into the chat box." },
    { id: "email", label: "Email", verb: "Write", hint: "Log the time you spend writing and waiting." },
    { id: "in_person", label: "In a shop or branch", verb: "Say", hint: "Timed live, from the moment you join the queue." }
  ];
  function channelVerb(channel) {
    return CHANNELS.find((c) => c.id === channel)?.verb ?? "Say";
  }
  function openingScript(callNumber, ratePerHour, channel = "phone") {
    const recording = channel === "email" ? {
      text: "I am keeping a record of this correspondence and the time it takes.",
      why: "Sets the frame in writing, which is the easiest kind of evidence to keep."
    } : {
      text: "Before we start \u2014 I'm recording this for my own records.",
      why: "Say it out loud. It is the honest thing to do, it is usually what they are doing to you, and an ombudsman will not look at a recording you hid."
    };
    return [
      recording,
      {
        text: channel === "email" ? "Please give me a reference number for this complaint, and the name of the person handling it." : "Can I take your name, and a reference number for this call?",
        why: "A named person and a reference are the two things that stop a company later saying it never happened."
      },
      {
        text: `I'm also timing this. This is contact number ${callNumber} about the same problem. If it isn't resolved today, I'll be asking you to cover the time it has cost me, at ${ratePerHour} an hour.`,
        why: `Name the figure now, while they can still avoid it. It makes the request something you warned them about \u2014 but saying it does not sign them up to it, and the app will never claim it did.`
      }
    ];
  }
  var CALL_PROMPTS = [
    {
      kind: "hold_started",
      label: "Put on hold",
      why: "Hold time is the part they never count. Tap again when they come back."
    },
    {
      kind: "transferred",
      label: "Transferred",
      say: "Before you transfer me \u2014 can you tell the next person what we have covered, so I don't start again?",
      why: "Being passed around, and having to repeat yourself, is the single most quotable thing in a complaint."
    },
    {
      kind: "repeated_myself",
      label: "Had to repeat myself",
      why: "Count these. Three is a pattern, and a pattern is what an ombudsman reads."
    },
    {
      kind: "promise_made",
      label: "They promised something",
      say: "Can you confirm exactly what will happen, by when, and who is doing it?",
      why: "A dated, specific promise is evidence. A vague one is not \u2014 so make them make it specific."
    },
    {
      kind: "no_further_action",
      label: "They said nothing more can be done",
      say: "So is there anything else you can do for me today? And is that your final position?",
      why: "A clear no is deadlock. It is what lets you go to the ombudsman without waiting eight weeks."
    },
    {
      kind: "position_stated",
      label: "Put my position on the record",
      say: "I want to be clear, for my own records: I don't think this is being resolved, and I consider this time wasted.",
      why: "Your own view, said at the time, timestamped. That is evidence of what you thought while it was happening \u2014 which is exactly what an ombudsman weighs. It works because it is your statement, not theirs."
    },
    {
      kind: "compensation_requested",
      label: "Ask them to cover the time",
      say: "I'd like you to compensate me for the time this has taken. As I said at the start, I'm asking for {rate} an hour. Can you do that?",
      why: "Ask plainly. This is the single highest-value thing you can do on the call \u2014 a yes from a named person is worth more than any amount of inference, and a no is deadlock."
    },
    {
      kind: "cut_off",
      label: "Cut off",
      why: "Log it. A dropped call after a long hold is its own complaint."
    },
    {
      kind: "note",
      label: "Note something",
      why: "Anything you want quoted back to them later."
    }
  ];
  var MARKER_LABELS = {
    hold_started: "Put on hold",
    hold_ended: "Came back from hold",
    transferred: "Transferred",
    cut_off: "Cut off",
    promise_made: "Promised something",
    no_further_action: "Said nothing more could be done",
    repeated_myself: "Had to repeat myself",
    note: "Note",
    rate_stated: "Told them my rate",
    position_stated: "Said on the record that my time was being wasted",
    compensation_requested: "Asked them to cover the time",
    compensation_agreed: "They agreed to cover it",
    compensation_refused: "They refused to cover it",
    compensation_referred: "They referred it to someone else"
  };
  var OUTCOME_OPTIONS = [
    { id: "agreed", label: "They agreed", kind: "compensation_agreed" },
    { id: "refused", label: "They said no", kind: "compensation_refused" },
    { id: "referred", label: "They passed it on", kind: "compensation_referred" }
  ];
  function newCallId() {
    return `call-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }
  function newCall(id, startedAt, channel = "phone") {
    return {
      id,
      channel,
      startedAt,
      endedAt: null,
      durationSeconds: 0,
      holdSeconds: 0,
      agentName: null,
      referenceGiven: null,
      noticeGiven: false,
      rateStatedPence: null,
      rateStatedAt: null,
      compensationAsked: false,
      compensationOutcome: null,
      agreedAmountPence: null,
      deadlockStated: false,
      markers: [],
      transcript: []
    };
  }
  function agreementFrom(calls) {
    const agreed = [...calls].filter((c) => c.compensationOutcome === "agreed").sort((a, b) => a.startedAt.localeCompare(b.startedAt)).pop();
    if (!agreed) return null;
    return {
      by: agreed.agentName,
      on: agreed.startedAt.slice(0, 10),
      amount: agreed.agreedAmountPence === null ? null : agreed.agreedAmountPence / 100,
      reference: agreed.referenceGiven
    };
  }
  function anyRefusal(calls) {
    return calls.some((c) => c.compensationOutcome === "refused");
  }
  function rateStatedOn(calls) {
    return [...calls].filter((c) => c.rateStatedPence !== null).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0] ?? null;
  }
  function holdSecondsFrom(markers, durationSeconds) {
    let total = 0;
    let openedAt = null;
    for (const marker of [...markers].sort((a, b) => a.at - b.at)) {
      if (marker.kind === "hold_started" && openedAt === null) openedAt = marker.at;
      if (marker.kind === "hold_ended" && openedAt !== null) {
        total += Math.max(0, marker.at - openedAt);
        openedAt = null;
      }
    }
    if (openedAt !== null) total += Math.max(0, durationSeconds - openedAt);
    return Math.min(total, durationSeconds);
  }
  function billableMinutes(call) {
    if (call.durationSeconds <= 0) return 0;
    return Math.max(1, Math.ceil(call.durationSeconds / 60));
  }
  function hasEvidence(call) {
    return billableMinutes(call) > 0 || call.compensationOutcome !== null || call.markers.length > 0 || call.transcript.length > 0 || call.agentName !== null || call.referenceGiven !== null || call.rateStatedPence !== null;
  }
  function totalCallMinutes(calls) {
    return calls.reduce((sum, c) => sum + billableMinutes(c), 0);
  }
  function plural(n, word, pluralForm) {
    return `${n} ${n === 1 ? word : pluralForm ?? `${word}s`}`;
  }
  function formatClock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }
  function countMarkers(call, kind) {
    return call.markers.filter((m) => m.kind === kind).length;
  }
  function anyDeadlock(calls) {
    return calls.some((c) => c.deadlockStated || countMarkers(c, "no_further_action") > 0);
  }
  function describeCall(call, date) {
    const bits = [`${date}: ${plural(billableMinutes(call), "minute")}`];
    const heldMinutes = Math.round(call.holdSeconds / 60);
    if (heldMinutes >= 1) bits.push(`${heldMinutes} of them on hold`);
    if (call.agentName) bits.push(`spoke to ${call.agentName}`);
    if (call.referenceGiven) bits.push(`ref ${call.referenceGiven}`);
    const extras = [];
    const transfers = countMarkers(call, "transferred");
    const repeats = countMarkers(call, "repeated_myself");
    if (transfers > 0) extras.push(`transferred ${plural(transfers, "time")}`);
    if (repeats > 0) extras.push(`had to explain it again ${plural(repeats, "time")}`);
    if (countMarkers(call, "cut_off") > 0) extras.push("cut off");
    if (call.deadlockStated || countMarkers(call, "no_further_action") > 0) {
      extras.push("told nothing further could be done");
    }
    if (call.compensationOutcome === "agreed") extras.push("agreed to cover the time");
    if (call.compensationOutcome === "refused") extras.push("refused to cover the time");
    if (call.compensationOutcome === "referred") extras.push("passed the request on");
    return bits.join(", ") + (extras.length ? ` \u2014 ${extras.join(", ")}` : "");
  }
  function renderTranscript(call) {
    if (call.transcript.length === 0) return "";
    const speaker = {
      me: "Me",
      them: "Them",
      note: "Note",
      heard: "Heard"
    };
    return call.transcript.map((line) => `[${formatClock(line.at)}] ${speaker[line.speaker]}: ${line.text}`).join("\n");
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
  function allMinutes(facts) {
    return totalCallMinutes(facts.calls) + totalMinutes(facts.timeEvents);
  }
  function timeAmountPence(minutes, hourlyRatePence) {
    return Math.round(minutes / 60 * hourlyRatePence);
  }
  function emptyRequest(standing, note) {
    return { total: 0, lines: [], standing, note };
  }
  var AGREED_NOTE = "Someone at the company agreed to cover this. That is a promise they actually made, not one inferred from how the conversation went \u2014 which is why it is the strongest line in the whole claim. Quote the name, the date and the reference.";
  var TIME_CLAIM_NOTE = "This part is what you are asking for, not what you are owed. No rule entitles anyone to bill a company for their own time, and a company can decline it without breaking any obligation. It carries weight as a statement of what the problem cost you, which is what an ombudsman looks at \u2014 not as a debt.";
  var COSTS_NOTE = "Money you actually spent because of the problem. This is the part most likely to be paid, and the part most likely to be asked for evidence of \u2014 keep the receipts.";
  function calculateTimeRequest(facts) {
    const rate = facts.hourlyRatePence;
    const events = facts.timeEvents.filter((e) => e.minutes > 0);
    const calls = facts.calls.filter((c) => billableMinutes(c) > 0);
    if (!rate || rate <= 0 || events.length === 0 && calls.length === 0) {
      return emptyRequest("requested_not_owed", TIME_CLAIM_NOTE);
    }
    const lines = [];
    if (calls.length > 0) {
      const minutes = totalCallMinutes(calls);
      const held = calls.reduce((sum, c) => sum + c.holdSeconds, 0);
      const detail = [...calls].sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map((c) => describeCall(c, formatUk(c.startedAt.slice(0, 10)))).join("; ");
      const hours = (minutes / 60).toFixed(2).replace(/\.?0+$/, "");
      lines.push({
        rule: "time_calls_timed",
        basis: `Calls timed in the app: ${plural(calls.length, "call")}, ${plural(minutes, "minute")}` + (Math.round(held / 60) >= 1 ? ` (${Math.round(held / 60)} of them on hold)` : "") + `. ${hours} hours at ${formatPence(rate)} per hour. ${detail}.`,
        minutes,
        amount: poundsFromPence(timeAmountPence(minutes, rate))
      });
    }
    const byChannel = /* @__PURE__ */ new Map();
    for (const event of events) {
      const bucket = byChannel.get(event.channel) ?? [];
      bucket.push(event);
      byChannel.set(event.channel, bucket);
    }
    for (const [channel, group] of byChannel.entries()) {
      const minutes = totalMinutes(group);
      const dates = group.map((e) => e.date).filter((d) => typeof d === "string").sort();
      const when = dates.length > 0 ? ` (${dates.map(formatUk).join(", ")})` : "";
      const hours = (minutes / 60).toFixed(2).replace(/\.?0+$/, "");
      lines.push({
        rule: `time_${channel}`,
        basis: `${CHANNEL_LABELS[channel]}: ${plural(group.length, "occasion")}, ${plural(minutes, "minute")}${when}. ${hours} hours at ${formatPence(rate)} per hour.`,
        minutes,
        amount: poundsFromPence(timeAmountPence(minutes, rate))
      });
    }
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
    const costs = calculateCosts(facts);
    const agreedOnCall = agreementFrom(facts.calls);
    let time = calculateTimeRequest(facts);
    if (agreedOnCall) {
      if (agreedOnCall.amount !== null && agreedOnCall.amount > 0) {
        const worked = time.lines.map((l) => l.basis).join(" ");
        const detail = worked ? ` For reference, the time itself: ${worked}` : "";
        time = {
          total: agreedOnCall.amount,
          lines: [{
            rule: "time_agreed_on_call",
            basis: `Compensation for time, agreed${agreedOnCall.by ? ` by ${agreedOnCall.by}` : ""} on ${formatUk(agreedOnCall.on)}${agreedOnCall.reference ? `, reference ${agreedOnCall.reference}` : ""}.${detail}`,
            amount: agreedOnCall.amount
          }],
          standing: "agreed_on_call",
          note: AGREED_NOTE
        };
      } else if (time.lines.length > 0) {
        time = { ...time, standing: "agreed_on_call", note: AGREED_NOTE };
      }
    }
    const entitlementTotal = entitlement.eligible ? entitlement.total : 0;
    const grandTotal = poundsFromPence(
      Math.round(entitlementTotal * 100) + Math.round(time.total * 100) + Math.round(costs.total * 100)
    );
    return { entitlement, time, costs, agreedOnCall, grandTotal };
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
    if (minutes < 60) return plural(minutes, "minute");
    const rounded = Math.round(minutes / 60 * 10) / 10;
    return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
  }
  function buildEmail(input) {
    const { facts, claim, pack, senderName } = input;
    const today = input.today ?? todayIso();
    const provider = findProvider(pack, facts.providerSlug);
    const brand = provider?.name ?? facts.brand.trim() ?? "your company";
    const minutes = allMinutes(facts);
    const weeks = pack.policy.complaintDeadlineWeeks;
    const parts = [];
    parts.push(`Dear ${brand},`);
    const opening = minutes > 0 ? `I am writing about a problem I have been trying to get resolved, and about the ${hoursLabel(minutes)} it has taken me so far.` : `I am writing about a problem I have been trying to get resolved.`;
    parts.push(opening);
    if (facts.summary.trim()) {
      parts.push(`What happened:
${facts.summary.trim()}`);
    }
    const rows = [];
    for (const call of facts.calls) {
      if (billableMinutes(call) === 0) continue;
      const day = call.startedAt.slice(0, 10);
      rows.push({ sort: day, text: `- ${describeCall(call, formatUk(day))}` });
    }
    for (const event of facts.timeEvents) {
      if (event.minutes <= 0) continue;
      const when = event.date ? formatUk(event.date) : "date not recorded";
      const what = event.description.trim() ? ` \u2014 ${event.description.trim()}` : "";
      rows.push({ sort: event.date ?? "9999", text: `- ${when}: ${event.minutes} minutes${what}` });
    }
    if (rows.length > 0) {
      rows.sort((a, b) => a.sort.localeCompare(b.sort));
      parts.push(`Each time I contacted you:
${rows.map((r) => r.text).join("\n")}`);
      parts.push(`That is ${hoursLabel(minutes)} in total.`);
    }
    const timedCalls = facts.calls.filter((c) => billableMinutes(c) > 0);
    if (timedCalls.length > 0) {
      const announced = timedCalls.filter((c) => c.noticeGiven).length;
      const one = timedCalls.length === 1;
      parts.push(
        `Those durations were timed as the calls happened, not estimated afterwards, and I have a log of each one.` + (announced > 0 ? ` I told your ${one ? "colleague" : "colleagues"} at the start that I was recording.` : "")
      );
    }
    const warned = rateStatedOn(facts.calls);
    if (warned && warned.rateStatedPence !== null) {
      const when = formatUk(warned.startedAt.slice(0, 10));
      const at = warned.rateStatedAt === null ? "" : ` ${formatClock(warned.rateStatedAt)} into the call,`;
      parts.push(
        `I told you this at the time. On ${when},${at} I said that if it was not resolved I would be asking you to cover my time at ${formatGbp(warned.rateStatedPence / 100)} an hour. I am not suggesting that bound you to anything \u2014 I am pointing out that the request below is not coming out of nowhere.`
      );
    }
    if (claim.agreedOnCall) {
      const a = claim.agreedOnCall;
      parts.push(
        `On ${formatUk(a.on)}${a.by ? `, ${a.by}` : ""} agreed that you would cover this` + (a.amount !== null ? `, at ${formatGbp(a.amount)}` : "") + `${a.reference ? ` (reference ${a.reference})` : ""}. That has not reached me, so I am writing to have it honoured.`
      );
    } else if (anyRefusal(facts.calls)) {
      parts.push(
        `I asked on the call whether you would cover the time and was told no. I am putting the request in writing so it is on your record, and so whoever looks at this next can see it.`
      );
    }
    if (anyDeadlock(facts.calls)) {
      parts.push(
        `On the last call I was told there was nothing further that could be done. I am treating that as your final position, which means I do not have to wait ${weeks} weeks before taking it to the ombudsman \u2014 but I would rather settle it with you.`
      );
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
        claim.agreedOnCall ? `I have attached an invoice setting out the whole thing, with the ${formatGbp(claim.time.total)} for my time as agreed.` : `I have attached an invoice setting out the whole thing, including ${formatGbp(claim.time.total)} for my own time. I want to be straight with you about that last figure: I am asking for it, not claiming you are obliged to pay it. It is what the time was worth to me.`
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
    if (claim.agreedOnCall && claim.time.lines.length > 0) {
      const a = claim.agreedOnCall;
      sections.push({
        title: "Time spent resolving this \u2014 agreed on the call",
        standing: `Agreed${a.by ? ` by ${a.by}` : ""} on ${formatUk(a.on)}${a.reference ? `, reference ${a.reference}` : ""}. This is a commitment someone at the company actually made when asked, not an inference drawn from the conversation.`,
        lines: claim.time.lines.map((l) => {
          const description = l.basis.split(".")[0] ?? l.basis;
          return { description, detail: l.basis.trim() === description.trim() ? "" : l.basis, amount: l.amount };
        }),
        subtotal: claim.time.total
      });
    }
    const costs = requestSection(
      "Costs incurred",
      "Reimbursement requested. Money actually spent because of the problem; receipts available.",
      claim.costs
    );
    if (costs) sections.push(costs);
    const time = claim.agreedOnCall ? null : requestSection(
      "Time spent resolving this",
      "Requested, not owed. There is no rule entitling a customer to bill for their own time. This is a statement of what the problem cost me, at a rate I have set myself.",
      claim.time
    );
    if (time) sections.push(time);
    const timedCalls = facts.calls.filter((c) => billableMinutes(c) > 0);
    const warnedOn = rateStatedOn(facts.calls);
    const terms = [];
    if (timedCalls.length > 0) {
      const announced = timedCalls.filter((c) => c.noticeGiven).length;
      terms.push(
        `The call durations above were measured at the time, not estimated afterwards, and a timed log of each call is available on request.` + (announced > 0 ? ` I told your ${timedCalls.length === 1 ? "colleague" : "colleagues"} at the start that I was recording.` : "")
      );
    }
    if (claim.entitlement.eligible && claim.entitlement.total > 0) {
      terms.push(
        `The scheme compensation above is an existing obligation, not a new claim \u2014 it should have reached me as a bill credit without my asking.`
      );
    }
    if (warnedOn && warnedOn.rateStatedPence !== null) {
      terms.push(
        `I stated this rate at the start of our conversation on ${formatUk(warnedOn.startedAt.slice(0, 10))}, before the time was spent. That is a note of when you were told, not a claim that you accepted it.`
      );
    }
    if (claim.agreedOnCall) {
      terms.push(
        `This was agreed${claim.agreedOnCall.by ? ` by ${claim.agreedOnCall.by}` : ""} on ${formatUk(claim.agreedOnCall.on)}. I am asking you to honour that.`
      );
    } else if (claim.time.total > 0) {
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
  function buildCallLog(input) {
    const { facts } = input;
    const calls = facts.calls.filter(hasEvidence);
    if (calls.length === 0) return "";
    const out = [`Call log \u2014 ${facts.brand.trim()}`, ""];
    for (const [index, call] of [...calls].sort((a, b) => a.startedAt.localeCompare(b.startedAt)).entries()) {
      const day = call.startedAt.slice(0, 10);
      out.push(`Call ${index + 1} \u2014 ${describeCall(call, formatUk(day))}`);
      if (!call.noticeGiven) {
        out.push("  (I did not state at the start of this call that I was recording it.)");
      }
      if (call.rateStatedPence !== null) {
        out.push(
          `  I stated my rate of ${formatGbp(call.rateStatedPence / 100)} an hour` + (call.rateStatedAt === null ? "." : ` at ${formatClock(call.rateStatedAt)}.`)
        );
      }
      for (const marker of [...call.markers].sort((a, b) => a.at - b.at)) {
        if (marker.kind === "hold_started" || marker.kind === "hold_ended") continue;
        out.push(`  ${marker.note}`);
      }
      if (call.compensationAsked) {
        const answer = call.compensationOutcome === "agreed" ? `agreed${call.agreedAmountPence !== null ? ` to ${formatGbp(call.agreedAmountPence / 100)}` : ""}` : call.compensationOutcome === "refused" ? "declined" : call.compensationOutcome === "referred" ? "passed it on" : "gave no answer";
        out.push(`  I asked them to cover the time. They ${answer}.`);
      }
      const transcript = renderTranscript(call);
      if (transcript) {
        out.push("", "  Transcript:", ...transcript.split("\n").map((l) => `  ${l}`));
      }
      out.push("");
    }
    const repeats = calls.reduce((sum, c) => sum + countMarkers(c, "repeated_myself"), 0);
    const transfers = calls.reduce((sum, c) => sum + countMarkers(c, "transferred"), 0);
    const summary = [plural(calls.length, "call")];
    if (transfers > 0) summary.push(plural(transfers, "transfer"));
    if (repeats > 0) summary.push(`explained it again ${plural(repeats, "time")}`);
    out.push(`In total: ${summary.join(", ")}.`);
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
      calls: [],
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
  var KEY = "fair-dues/case/v3";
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
      channel: "phone",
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
    { id: "call", label: "On the call" },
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
  var live = null;
  var micState = "unknown";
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

    ${nav(null, { step: "call", label: "Continue" }, f.brand.trim().length > 1)}
  </section>`;
  }
  function pastCalls() {
    const calls = state.facts.calls.filter(hasEvidence);
    if (calls.length === 0) return "";
    return `<div class="block"><h3>Calls so far</h3>
    <div class="calls">${[...calls].sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map((c) => `<div class="call-row">
        <div><strong>${esc(formatUk(c.startedAt.slice(0, 10)))}</strong>
          <span>${esc(describeCall(c, formatUk(c.startedAt.slice(0, 10))).split(": ").slice(1).join(": "))}</span></div>
        <button class="btn tiny ghost" data-remove-call="${esc(c.id)}">Remove</button>
      </div>`).join("")}</div></div>`;
  }
  function stepCallIdle() {
    const brand = state.facts.brand.trim() || "them";
    const channel = state.channel;
    const rate = state.facts.hourlyRatePence;
    const rateLabel = rate ? formatGbp(rate / 100) : "\xA3[your rate]";
    const script = openingScript(state.facts.calls.length + 1, rateLabel, channel);
    const verb = channelVerb(channel);
    const presets = RATE_PRESETS.map((p) => `<label class="choice ${rate === p.pence ? "on" : ""}">
    <input type="radio" name="rate" value="${p.pence}" ${rate === p.pence ? "checked" : ""}>
    <span>${esc(p.label)}/hr</span></label>`).join("");
    return `<section class="card">
    <h2>Before you get in touch</h2>
    <p class="lede">Decide your rate, then ${verb.toLowerCase()} these three lines at the start.
    They take fifteen seconds and they are what makes everything afterwards stand up.</p>

    <fieldset class="field">
      <legend>How are you contacting ${esc(brand)}?</legend>
      <div class="choices">${CHANNELS.map((c) => `<label class="choice ${channel === c.id ? "on" : ""}">
        <input type="radio" name="channel" value="${c.id}" ${channel === c.id ? "checked" : ""}>
        <span>${esc(c.label)}</span></label>`).join("")}</div>
      <small>${esc(CHANNELS.find((c) => c.id === channel)?.hint ?? "")}</small>
    </fieldset>

    <fieldset class="field">
      <legend>What is your time worth?</legend>
      <div class="choices">${presets}
        <label class="choice custom ${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? "on" : ""}">
          <span>\xA3</span><input type="number" min="0" max="1000" step="1" id="customRate"
            value="${rate && !RATE_PRESETS.some((p) => p.pence === rate) ? rate / 100 : ""}" placeholder="other"></label>
      </div>
      <small>Name it before you start, so you can say it out loud while they can still avoid it.</small>
    </fieldset>

    <ol class="script">${script.map((line) => `<li>
      <p class="script-say">${verb === "Write" ? "" : "\u201C"}${esc(line.text)}${verb === "Write" ? "" : "\u201D"}</p>
      <p class="script-why">${esc(line.why)}</p>
    </li>`).join("")}</ol>

    <div class="notice quiet">
      <strong>On what that third line is, and is not.</strong>
      <p>It puts ${esc(brand)} on notice, with a timestamp, that the clock is running while they
      can still do something about it \u2014 and the invoice quotes it back. It does not sign them up
      to anything: you cannot create a debt by reading terms at someone who never asked for them,
      and the person on the other end has no authority to commit their employer to paying you.
      The way to turn this into something they are committed to is on the next screen \u2014 ask them
      for it, and record what they say.</p>
    </div>

    <div class="notice quiet">
      <strong>Recording.</strong>
      <p>Say out loud that you are recording \u2014 most companies announce it to you, and a recording
      you hid is one an ombudsman will not look at. The audio never leaves this browser: this page
      only keeps a text transcript on this device, and <em>Erase everything</em> wipes it.</p>
    </div>

    <button class="btn primary big" id="startCall" ${rate ? "" : "disabled"}>
      ${rate ? `Start \u2014 ${esc(channel === "email" ? "writing" : "the conversation")}` : "Choose your rate first"}
    </button>
    ${pastCalls()}
    ${nav("company", { step: "time", label: "Skip \u2014 log time by hand" })}
  </section>`;
  }
  function promptButton(p, onHold, rateLabel) {
    const isHold = p.kind === "hold_started";
    const label = isHold && onHold ? "Back from hold" : p.label;
    const done = live?.record.markers.some((m) => m.kind === p.kind) ?? false;
    const say = p.say?.replace("{rate}", rateLabel);
    return `<button class="prompt ${isHold && onHold ? "active" : ""} ${done && !isHold ? "done" : ""}"
      data-prompt="${p.kind}">
    <strong>${esc(label)}${done && !isHold ? " \u2713" : ""}</strong>
    ${say ? `<span class="prompt-say">\u201C${esc(say)}\u201D</span>` : ""}
    <span class="prompt-why">${esc(p.why)}</span>
  </button>`;
  }
  function stepCallLive() {
    const call = live.record;
    const onHold = live.onHoldSince !== null;
    const rateLabel = state.facts.hourlyRatePence ? formatGbp(state.facts.hourlyRatePence / 100) : "\xA30.00";
    return `<section class="card live">
    <div class="call-head">
      <div class="clock ${onHold ? "hold" : ""}">
        <span class="clock-time" id="callClock">${esc(formatClock(0))}</span>
        <span class="clock-label">${onHold ? "On hold" : "Call running"}</span>
      </div>
      <button class="btn danger" id="endCall">End the call</button>
    </div>

    <div class="row">
      <label class="field"><span>Who are you speaking to?</span>
        <input type="text" id="agentName" value="${esc(call.agentName ?? "")}" placeholder="First name is enough"></label>
      <label class="field"><span>Reference for this call</span>
        <input type="text" id="callRef" value="${esc(call.referenceGiven ?? "")}" placeholder="They will have one"></label>
    </div>

    <div class="checks">
      <label class="check"><input type="checkbox" id="noticeGiven" ${call.noticeGiven ? "checked" : ""}>
        <span>I told them I am recording</span></label>
      <label class="check"><input type="checkbox" id="rateStated" ${call.rateStatedPence !== null ? "checked" : ""}>
        <span>I said my rate is ${esc(rateLabel)} an hour</span></label>
    </div>

    ${call.compensationAsked ? `<div class="ask-answer">
      <h3>You asked them to cover the time. What did they say?</h3>
      <div class="choices">${OUTCOME_OPTIONS.map((o) => `<label class="choice ${call.compensationOutcome === o.id ? "on" : ""}">
        <input type="radio" name="outcome" value="${o.id}" ${call.compensationOutcome === o.id ? "checked" : ""}>
        <span>${esc(o.label)}</span></label>`).join("")}</div>
      ${call.compensationOutcome === "agreed" ? `<label class="field">
        <span>How much did they agree to? Leave blank if they did not say a figure.</span>
        <div class="money-input"><span>\xA3</span>
          <input type="number" min="0" step="0.01" id="agreedAmount"
            value="${call.agreedAmountPence !== null ? (call.agreedAmountPence / 100).toFixed(2) : ""}" placeholder="0.00"></div>
        <small>Get their name and a reference before you hang up \u2014 that is what makes this stick.</small>
      </label>` : ""}
      ${call.compensationOutcome === "agreed" ? '<p class="hint good">That is the strongest thing in your whole claim. The invoice will lead with it.</p>' : call.compensationOutcome === "refused" ? '<p class="hint">Fine. Ask the deadlock question next \u2014 a clear no on both counts is what gets you to the ombudsman.</p>' : ""}
    </div>` : ""}

    <h3>As it happens</h3>
    <div class="prompts">${CALL_PROMPTS.filter((p) => p.kind !== "note").map((p) => promptButton(p, onHold, rateLabel)).join("")}</div>

    <h3>Transcript</h3>
    <p class="hint" id="micState">${esc(MIC_COPY[micState])}</p>
    <div class="transcript" id="transcript">${renderLiveTranscript()}</div>
    <div class="note-row">
      <input type="text" id="noteText" placeholder="Type anything worth quoting later, then press enter">
      <button class="btn small" id="addNote">Add</button>
    </div>
  </section>`;
  }
  function renderLiveTranscript() {
    if (!live) return '<p class="empty">Nothing captured yet.</p>';
    const who = { me: "Me", them: "Them", note: "Note", heard: "Heard" };
    const rows = [
      ...live.record.transcript.map((l) => ({
        at: l.at,
        kind: l.speaker,
        who: who[l.speaker] ?? l.speaker,
        text: l.text
      })),
      ...live.record.markers.map((m) => ({
        at: m.at,
        kind: "flag",
        who: "Flag",
        text: MARKER_LABELS[m.kind]
      }))
    ].sort((a, b) => a.at - b.at);
    if (rows.length === 0) return '<p class="empty">Nothing captured yet.</p>';
    return rows.map((r) => `<p class="tline ${esc(r.kind)}">
    <span class="tat">${esc(formatClock(r.at))}</span>
    <span class="twho">${esc(r.who)}</span>
    <span class="ttext">${esc(r.text)}</span></p>`).join("");
  }
  function stepCall() {
    return live ? stepCallLive() : stepCallIdle();
  }
  function stepTime() {
    const events = state.facts.timeEvents;
    const minutes = totalMinutes(events);
    const timed = allMinutes(state.facts) - minutes;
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
    <h2>Anything before you had this open?</h2>
    <p class="lede">${timed > 0 ? `We timed ${esc(formatDuration(timed))} of calls for you. Add anything from before that \u2014
         earlier calls, chats, emails \u2014 and include the hold time.` : `One entry per call, chat or email. Include the hold time \u2014 that is the part companies
         never count, and it is usually most of it.`}</p>

    <div class="events">${rows || '<p class="empty">No contact logged yet. Add the first one below.</p>'}</div>
    <button class="btn small" id="addEvent">Add a call or message</button>

    ${allMinutes(state.facts) > 0 ? `<div class="tally">
      <span>${esc(plural(state.facts.calls.length + events.length, "contact"))} in total</span>
      <strong>${esc(formatDuration(allMinutes(state.facts)))}</strong>
    </div>` : ""}

    ${nav("call", { step: "extras", label: "Continue" })}
  </section>`;
  }
  function formatDuration(minutes) {
    if (minutes < 60) return plural(minutes, "minute");
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? plural(h, "hour") : `${h}h ${m}m`;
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
    const minutes = allMinutes(facts);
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
         <button class="btn tiny ghost" data-go="call">Go back and add it</button></p>`}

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
    const callLog = buildCallLog(input);
    const tabs = [
      { id: "email", label: "Email" },
      { id: "invoice", label: "Invoice" },
      ...callLog ? [{ id: "calllog", label: "Call log" }] : [],
      ...isRegulated ? [{ id: "letter", label: "Formal letter" }] : []
    ];
    if (docTab === "calllog" && !callLog) docTab = "email";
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
    } else if (docTab === "calllog") {
      panel = `<p class="hint">Attach this to the email, or paste it into an ombudsman form. It is
      facts only \u2014 when, how long, who, and what was said.</p>
      <pre id="callLogText" class="letter">${esc(callLog)}</pre>
      <div class="btn-row"><button class="btn primary" id="copyCallLog">Copy the call log</button></div>`;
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
  function elapsed() {
    return live ? Math.floor((Date.now() - live.startedMs) / 1e3) : 0;
  }
  function tick() {
    const clock = document.getElementById("callClock");
    if (clock) clock.textContent = formatClock(elapsed());
  }
  function appendTranscript(speaker, text) {
    if (!live || !text.trim()) return;
    live.record.transcript.push({ at: elapsed(), speaker, text: text.trim() });
    const box = document.getElementById("transcript");
    if (box) {
      box.innerHTML = renderLiveTranscript();
      box.scrollTop = box.scrollHeight;
    }
  }
  var MIC_COPY = {
    unknown: "Starting the microphone\u2026",
    listening: "Listening. The microphone cannot tell who is speaking, so lines are logged as heard.",
    unavailable: "This browser will not transcribe here. Type the bits worth quoting instead \u2014 they carry the same weight.",
    denied: "Microphone blocked. Type the bits worth quoting instead \u2014 they carry the same weight."
  };
  function showMicState() {
    const label = document.getElementById("micState");
    if (label) label.textContent = MIC_COPY[micState];
  }
  function startListening() {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) return "unavailable";
    try {
      const recognition = new Recognition();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = "en-GB";
      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result && result.isFinal && result[0]) appendTranscript("heard", result[0].transcript);
        }
      };
      recognition.onerror = (event) => {
        micState = event.error === "not-allowed" || event.error === "service-not-allowed" ? "denied" : "unavailable";
        showMicState();
      };
      recognition.onend = () => {
        if (live && micState === "listening") {
          try {
            recognition.start();
          } catch {
          }
        }
      };
      recognition.start();
      if (live) live.recognition = recognition;
      return "listening";
    } catch {
      return "unavailable";
    }
  }
  function stopListening() {
    if (!live?.recognition) return;
    const recognition = live.recognition;
    live.recognition = null;
    micState = "unknown";
    try {
      recognition.stop();
    } catch {
    }
  }
  function beginCall() {
    const now = /* @__PURE__ */ new Date();
    live = {
      record: newCall(newCallId(), now.toISOString(), state.channel),
      startedMs: now.getTime(),
      onHoldSince: null,
      timer: null,
      recognition: null
    };
    micState = "unknown";
    render();
    micState = startListening();
    showMicState();
    live.timer = window.setInterval(tick, 1e3);
  }
  function markCall(kind, note) {
    if (!live) return;
    const at = elapsed();
    if (kind === "hold_started") {
      if (live.onHoldSince === null) {
        live.onHoldSince = at;
        live.record.markers.push({ at, kind: "hold_started", note: "Put on hold" });
      } else {
        const held = at - live.onHoldSince;
        live.onHoldSince = null;
        live.record.markers.push({
          at,
          kind: "hold_ended",
          note: `Back from hold after ${formatClock(held)}`
        });
      }
      render();
      return;
    }
    const label = MARKER_LABELS[kind];
    live.record.markers.push({ at, kind, note: note ?? `[${formatClock(at)}] ${label}` });
    if (kind === "no_further_action") live.record.deadlockStated = true;
    if (kind === "compensation_requested") live.record.compensationAsked = true;
    render();
  }
  function endCall() {
    if (!live) return;
    const record = live.record;
    const seconds = elapsed();
    if (live.timer !== null) window.clearInterval(live.timer);
    stopListening();
    record.durationSeconds = seconds;
    record.endedAt = (/* @__PURE__ */ new Date()).toISOString();
    record.holdSeconds = holdSecondsFrom(record.markers, seconds);
    live = null;
    if (hasEvidence(record)) {
      update((s) => {
        s.facts.calls.push(record);
        if (record.deadlockStated) s.deadlockReceived = true;
      });
    } else {
      render();
    }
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
      case "call":
        body = stepCall();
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
    if (live && state.step !== "call") state.step = "call";
    root().innerHTML = `${progress()}${body}
    <footer class="foot">
      <p>Published rates: <code>${esc(pack.id)}</code> v<code>${esc(pack.version)}</code>,
      in force from ${esc(formatUk(pack.effectiveFrom))}.</p>
      <p>This is information, not legal advice. We are not a claims company: you send everything
      yourself, and we never take a cut of what you get back.</p>
      <button class="btn tiny ghost" id="wipe">Erase everything</button>
    </footer>`;
    wire();
    if (live) tick();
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
    on("#startCall", "click", () => beginCall());
    on("#endCall", "click", () => endCall());
    on("[data-prompt]", "click", (el) => markCall(el.dataset["prompt"]));
    on("[data-remove-call]", "click", (el) => update((s) => {
      const id = el.dataset["removeCall"];
      s.facts.calls = s.facts.calls.filter((c) => c.id !== id);
    }));
    on("#agentName", "input", (el) => {
      if (live) live.record.agentName = el.value.trim() || null;
    });
    on("#callRef", "input", (el) => {
      if (live) live.record.referenceGiven = el.value.trim() || null;
    });
    on("#noticeGiven", "change", (el) => {
      if (live) live.record.noticeGiven = el.checked;
    });
    on("#rateStated", "change", (el) => {
      if (!live) return;
      live.record.rateStatedPence = el.checked ? state.facts.hourlyRatePence : null;
      live.record.rateStatedAt = el.checked ? elapsed() : null;
      if (el.checked) markCall("rate_stated");
    });
    on('input[name="outcome"]', "change", (el) => {
      if (!live) return;
      const outcome = el.value;
      live.record.compensationOutcome = outcome;
      if (outcome !== "agreed") live.record.agreedAmountPence = null;
      const option = OUTCOME_OPTIONS.find((o) => o.id === outcome);
      if (option) markCall(option.kind);
      else render();
    });
    on("#agreedAmount", "change", (el) => {
      if (!live) return;
      const pounds = Number(el.value);
      live.record.agreedAmountPence = pounds > 0 ? Math.round(pounds * 100) : null;
    });
    on('input[name="channel"]', "change", (el) => update((s) => {
      s.channel = el.value;
    }));
    const addNote = () => {
      const input = document.getElementById("noteText");
      if (!input || !input.value.trim()) return;
      appendTranscript("note", input.value);
      input.value = "";
    };
    on("#addNote", "click", addNote);
    on("#noteText", "keydown", (el, ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        addNote();
      }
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
    on("#copyCallLog", "click", (el) => copy("callLogText", el, "Call log copied"));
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
