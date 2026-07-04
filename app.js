/* =============================================================
   AutoVet — Car Inspection Walkthrough
   Vanilla-JS single-page app. State machine drives three
   screens: Start → Walkthrough (section intros + step cards)
   → Summary. AI photo analysis calls a Netlify function so
   the API key never touches the browser.
   ============================================================= */
(function () {
  "use strict";

  /* -----------------------------------------------------------
     Icon set (inline SVG so nothing loads from a CDN)
     ----------------------------------------------------------- */
  var I = {
    car:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l1.6-4.8A2 2 0 018.5 7h7a2 2 0 011.9 1.2L19 13"/><path d="M3.5 13h17v4a1 1 0 01-1 1h-1.5a1 1 0 01-1-1v-1H7v1a1 1 0 01-1 1H4.5a1 1 0 01-1-1z"/><circle cx="7.5" cy="15.5" r="0.8"/><circle cx="16.5" cy="15.5" r="0.8"/></svg>',
    engine:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h3V7h4v3h3l3 3v-2h2v6h-2v-2l-2 2h-4v3H7v-3H4z"/><path d="M11 7V5h3"/></svg>',
    seat:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4a2 2 0 012 2v6h6a2 2 0 012 2v2"/><path d="M6 12v6a2 2 0 002 2h9"/><path d="M6 12H4"/></svg>',
    road:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21L10 3M16 21l-2-18"/><path d="M12 6v2M12 12v2M12 18v1"/></svg>',
    doc:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h7l4 4v13a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/></svg>',
    deal:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M5.5 5.5l2 2M18.5 5.5l-2 2"/><path d="M4 12l5 5 3-3 3 3 5-5"/><path d="M9 17v3M15 17v3"/></svg>',
    camera:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z"/><circle cx="12" cy="13" r="3.2"/></svg>',
    lens:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-3.2-3.2"/></svg>',
    chev:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5 11-11"/></svg>',
    flag:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4h11l-1.5 3.5L16 11H5"/></svg>',
    skip:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 6l6 6-6 6M15 6v12"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.5L18 9l-4.2 1.5L12 15l-1.8-4.5L6 9l4.2-1.5z"/><path d="M19 15l.7 1.8L21.5 17l-1.8.7L19 19l-.7-1.3L16.5 17l1.8-.2z"/></svg>',
    warn:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l9 15.5H3z"/><path d="M12 10v4M12 17v.5"/></svg>',
    tag:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10V4h6l10 10-6 6z"/><circle cx="8" cy="8" r="1.3"/></svg>',
    list:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>',
    print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 9V4h10v5"/><path d="M7 18H5a2 2 0 01-2-2v-3a2 2 0 012-2h14a2 2 0 012 2v3a2 2 0 01-2 2h-2"/><rect x="7" y="15" width="10" height="5" rx="1"/></svg>',
    refresh:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 0114-5.3L20 8"/><path d="M20 4v4h-4"/><path d="M20 12a8 8 0 01-14 5.3L4 16"/><path d="M4 20v-4h4"/></svg>',
    dot:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/></svg>'
  };

  var GENERIC_PROMPT =
    "You are a used-car inspection assistant. Look at this photo taken during a used-car inspection and give a short, plain-English assessment (2-3 sentences) a non-expert buyer can act on. Note anything that looks worn, damaged, or concerning.";

  /* -----------------------------------------------------------
     Inspection data — 6 sections, 32 checks
     camera:true  -> shows the photo + AI analysis panel
     aiPrompt     -> the tailored prompt sent with the photo
     flagNote     -> negotiation talking point when flagged
     ----------------------------------------------------------- */
  var SECTIONS = [
    {
      id: "exterior", name: "Exterior", icon: I.car,
      intro: "Walk slowly around the whole car in good light. You're looking for signs of past accidents, hidden rust, and honest wear.",
      advice: "Inspect in <b>daylight and dry conditions</b> — water hides scratches and a fresh wash hides a lot of sins.",
      checks: [
        { id:"ext-gaps", title:"Panel gaps are even and consistent", sev:"high", camera:true,
          detail:"Look along the edges of the doors, bonnet and boot. Every gap should be a straight, even line the same width all the way down. Uneven or wavy gaps usually mean a panel was replaced or the car has been in a crash and poorly repaired.",
          aiPrompt:"Assess the panel gaps and body alignment in this photo. Are the gaps between panels even and consistent, or do they suggest a repair or past accident damage? Give a 2-3 sentence plain-English assessment for a used-car buyer.",
          flagNote:"Uneven panel gaps can indicate past accident damage. Ask for the repair history and use it to negotiate — or request an independent bodyshop inspection before committing." },
        { id:"ext-paint", title:"Paint condition and colour match", sev:"medium", camera:true,
          detail:"Stand at the front and look down each side. All panels should be the same shade with no cloudy patches, overspray on rubber trim, or orange-peel texture. A mismatched panel means a respray — often hiding a repair.",
          aiPrompt:"Assess the paint condition and colour consistency across the body panels in this photo. Look for mismatched shade, overspray, swirl marks, or signs of a respray. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Mismatched paint suggests a panel respray. Factor a professional paint-depth check into your offer." },
        { id:"ext-rust", title:"Rust and corrosion on body and arches", sev:"high", camera:true,
          detail:"Check the wheel arches, sills (the strip under the doors), and the bottoms of doors. Surface rust is cosmetic; bubbling paint or flaky brown metal means rot underneath, which is expensive and can be an MOT failure.",
          aiPrompt:"Inspect this photo for rust or corrosion, especially on wheel arches, sills and lower panels. Distinguish light surface rust from structural corrosion. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Structural rust is costly to fix and can fail an MOT. Get a quote for the repair and deduct it from your offer, or walk away if it's on the chassis." },
        { id:"ext-tyres", title:"Tyre tread depth and even wear", sev:"high", camera:true,
          detail:"The legal minimum is 1.6mm. Wear should be even across the whole tyre. If the inner or outer edge is worn more than the middle, the wheels need aligning or there's a suspension problem — worn tyres are also a bargaining chip.",
          aiPrompt:"Assess the tyre in this photo. Comment on the tread depth (deep, marginal, or worn near the legal limit) and whether wear looks even across the tyre or heavier on one edge, which can indicate alignment or suspension issues. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Worn or unevenly worn tyres cost £80-£150+ each to replace, and uneven wear hints at alignment/suspension issues. Use replacement cost as a straight discount." },
        { id:"ext-wheels", title:"Alloy wheels and kerb damage", sev:"low", camera:true,
          detail:"Look around the rim of each wheel for scrapes, gouges or corrosion. Light kerb rash is cosmetic and common; deep gouges or cracks can affect the tyre seal. Refurb costs are a fair negotiating point.",
          aiPrompt:"Assess this alloy wheel for kerb damage, scuffs, corrosion or cracks. Note how cosmetic or serious it appears. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Kerbed alloys cost around £50-£90 each to refurbish. Bundle them into your discount request." },
        { id:"ext-lights", title:"All lights and indicators work", sev:"medium", camera:false,
          detail:"With a helper or a reflection in a window, test headlights (dip and full beam), brake lights, indicators, reversing and fog lights. Condensation inside a lamp unit or dead bulbs are cheap but a hassle, and a failed light is an instant MOT fail." },
        { id:"ext-glass", title:"Windscreen chips and cracks", sev:"medium", camera:true,
          detail:"A chip smaller than a 5p in your line of sight, or any crack, can fail an MOT and may mean a full screen replacement. Check for chips directly in the driver's view and along the edges where cracks start.",
          aiPrompt:"Inspect this windscreen/glass photo for chips, cracks or pitting, especially in the driver's line of sight. Note whether it looks like a repairable chip or a full replacement. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"A cracked or badly chipped windscreen can fail an MOT. A replacement is often £150-£400 depending on sensors — get it fixed before purchase or discounted." }
      ]
    },
    {
      id: "engine", name: "Under the Bonnet", icon: I.engine,
      intro: "This is where big-ticket problems hide. You don't need to be a mechanic — you're mainly checking fluids and looking for leaks.",
      advice: "<b>Let the engine cool first.</b> Never open a hot radiator or coolant cap — pressurised coolant can scald you.",
      checks: [
        { id:"eng-oil", title:"Engine oil colour and level", sev:"high", camera:true,
          detail:"Pull the dipstick, wipe it, dip again and read the level — it should sit between the two marks. Clean oil is amber to light brown. Very black, gritty oil means poor servicing. Never trust a car whose oil looks neglected.",
          aiPrompt:"Assess the engine oil shown on this dipstick or in this photo. Comment on the colour (healthy amber/brown vs very dark/black or contaminated) and the level relative to the dipstick marks if visible. Flag anything milky or frothy. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Dirty or low oil points to skipped servicing. Ask for service receipts and budget for an immediate oil and filter change." },
        { id:"eng-coolant", title:"Coolant colour and level", sev:"high", camera:true,
          detail:"With the engine cold, look at the coolant reservoir. The fluid should be a bright, clean colour (pink, blue or green) between the min and max lines. Rusty brown or an oily film on top is a warning sign of internal engine trouble.",
          aiPrompt:"Assess the coolant in this reservoir photo. Comment on the colour (clean bright coolant vs rusty, murky, or oily) and level relative to min/max marks if visible. Flag any oil film or 'milky' appearance which can indicate a head gasket problem. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Discoloured or oily coolant can signal a head gasket issue — one of the most expensive engine repairs. Treat as a serious red flag and get a compression test." },
        { id:"eng-leaks", title:"Signs of leaks under the engine", sev:"high", camera:true,
          detail:"Look at the top of the engine and, if you can, underneath. Wet, oily patches or dried residue around seals point to leaks. Also glance at the ground where the car was parked for fresh drips of oil or coloured fluid.",
          aiPrompt:"Inspect this engine bay / under-engine photo for signs of fluid leaks — wet oily patches, residue around seals, or fresh drips. Note where any leak appears to come from and how serious it looks. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Active leaks worsen over time and hint at tired seals or gaskets. Get the source diagnosed and use the repair estimate in negotiation." },
        { id:"eng-battery", title:"Battery terminals and corrosion", sev:"medium", camera:true,
          detail:"Look at the two terminals on top of the battery. A white or bluish crusty powder means corrosion, which causes starting problems. Also check the battery is clamped down securely and isn't visibly swollen.",
          aiPrompt:"Assess this car battery photo. Look for corrosion (white/blue powder) on the terminals, loose or damaged clamps, or a swollen case. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"A corroded or ageing battery is cheap to replace (£60-£120) but a handy small discount and worth flagging so you're not stranded." },
        { id:"eng-belts", title:"Belts and hoses condition", sev:"medium", camera:false,
          detail:"Look at the rubber drive belt(s) at the front of the engine for cracks or fraying, and squeeze the thick rubber hoses — they should be firm, not rock-hard or spongy. Perished belts and hoses can fail suddenly and strand you." },
        { id:"eng-oilcap", title:"Oil filler cap — no mayonnaise or sludge", sev:"high", camera:true,
          detail:"Unscrew the oil filler cap (engine cold) and look at the underside. It should be oily. A creamy, mayonnaise-like beige gunk is a classic sign of coolant mixing with oil — often a failing head gasket, a very costly repair.",
          aiPrompt:"Look at the underside of this oil filler cap / oil area. Is it clean oil, or is there a creamy, mayonnaise-like beige/white sludge that indicates coolant mixing with oil (a possible head gasket failure)? Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Mayonnaise-like sludge on the oil cap is a red flag for head gasket failure. This is a walk-away or heavy-discount issue — insist on a professional inspection." }
      ]
    },
    {
      id: "interior", name: "Interior", icon: I.seat,
      intro: "Sit inside as if it's already yours. Wear should match the mileage, everything electrical should work, and there should be no nasty surprises on the dash.",
      advice: "Turn the ignition to the <b>second position without starting</b> to see every warning light illuminate, then start up and check they all go out.",
      checks: [
        { id:"int-seats", title:"Seats and upholstery wear", sev:"low", camera:true,
          detail:"Check the driver's seat bolster (the side you slide across) and the pedals and steering wheel for wear. Heavy wear on a supposedly low-mileage car is a warning that the odometer may not tell the whole story.",
          aiPrompt:"Assess the interior wear in this photo — seat bolsters, upholstery, steering wheel or pedals. Note whether wear looks consistent with a well-kept car or unusually heavy. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"Wear heavier than the mileage suggests can hint at odometer tampering. Cross-check the MOT mileage history online." },
        { id:"int-dash", title:"Dashboard warning lights", sev:"high", camera:true,
          detail:"With the engine running, no warning lights should stay lit — especially the orange engine-management light, the ABS light, or a red oil/battery light. A lit warning light after start-up means a fault the seller should explain.",
          aiPrompt:"Look at this dashboard/instrument cluster photo. Identify any illuminated warning lights (e.g. engine management/check-engine, ABS, airbag, oil, battery, coolant temperature) that are lit while running. Explain what a lit light of that type could mean. Give a 2-3 sentence assessment for a used-car buyer.",
          flagNote:"A lit warning light indicates a stored fault. Ask the seller to explain it and have the fault codes read before you buy — the cost of the fix is negotiable." },
        { id:"int-electrics", title:"Electronics — windows, aircon, infotainment", sev:"medium", camera:false,
          detail:"Work through every electric window, the air-conditioning (it should blow genuinely cold within a minute), the heater, central locking, the infotainment screen, and the horn. Electrical faults are fiddly and expensive to chase down." },
        { id:"int-odo", title:"Odometer reading matches the advert", sev:"medium", camera:true,
          detail:"Photograph the mileage and compare it to the advert and the last MOT record. A reading that's lower than a previous MOT, or wildly out of step with the wear, is a serious fraud warning.",
          aiPrompt:"Read the odometer/mileage shown in this photo if legible and report the number. Note if the display shows any warning indicators. Give a 2-3 sentence assessment reminding the buyer to cross-check this figure against the MOT history.",
          flagNote:"Always cross-check the odometer against the online MOT mileage history. Any inconsistency is a fraud red flag and grounds to walk away." },
        { id:"int-smell", title:"Smells — damp, smoke or burning", sev:"medium", camera:false,
          detail:"A musty damp smell can mean a water leak and hidden electrical corrosion. A strong smell of smoke affects resale value. A burning or hot smell after a drive could point to brakes, clutch or an oil leak onto hot parts." }
      ]
    },
    {
      id: "drive", name: "Test Drive", icon: I.road,
      intro: "The single most revealing part of the inspection. Drive it like you'd drive it every day — town, faster roads, a hill and a rough surface if you can.",
      advice: "Drive for <b>at least 15 minutes</b> on varied roads, and start the engine from cold — many faults only show on a cold start.",
      checks: [
        { id:"drv-start", title:"Cold start — smoke and noise", sev:"high", camera:false,
          detail:"Ideally start the engine from stone cold. It should fire promptly and settle to a smooth idle. Blue smoke means burning oil, white smoke that lingers can mean coolant, and black smoke means running rich. Listen for knocking or rattling." },
        { id:"drv-steer", title:"Steering — pulling or vibration", sev:"high", camera:false,
          detail:"On a straight, flat road, briefly loosen your grip — the car should track straight, not pull to one side. Vibration through the wheel at speed suggests balancing or suspension issues; a clunk when turning can mean worn joints." },
        { id:"drv-brakes", title:"Brakes — response, noise and judder", sev:"high", camera:false,
          detail:"In a safe spot, brake firmly. The car should stop straight and without drama. Grinding or squealing means worn pads or discs; a pulsing or juddering pedal means warped discs; a soft or sinking pedal is a serious hydraulic warning." },
        { id:"drv-gears", title:"Gearbox and clutch — smooth shifts", sev:"high", camera:false,
          detail:"Manual: the clutch should bite smoothly (not right at the top) and gears should engage without crunching. Automatic: shifts should be smooth, not jerky or hesitant. A slipping clutch — revs rise but speed doesn't — is an expensive fix." },
        { id:"drv-susp", title:"Suspension — knocks over bumps", sev:"medium", camera:false,
          detail:"Drive over a rough surface or speed bump and listen. Clonks, knocks or a crashy ride point to worn shock absorbers, bushes or joints. The car should settle quickly after a bump, not keep bouncing." },
        { id:"drv-power", title:"Engine — power and smoke on acceleration", sev:"high", camera:false,
          detail:"Accelerate firmly through the gears. Power should build smoothly with no hesitation, flat spots or warning lights. Have a passenger watch the exhaust in the mirror — a cloud of smoke under acceleration is a bad sign." }
      ]
    },
    {
      id: "history", name: "History & Documents", icon: I.doc,
      intro: "Paperwork protects you from buying a stolen, written-off, or finance-encumbered car. Do these checks before any money changes hands.",
      advice: "<b>Never pay until the paperwork checks out.</b> Verify the seller's name and address match the V5C, and confirm you're at that address.",
      checks: [
        { id:"his-v5c", title:"V5C logbook matches car and seller", sev:"high", camera:true,
          detail:"The V5C (logbook) should show the same make, colour, registration and VIN as the car, and the seller's name and address. Check the watermark is genuine and the document isn't a suspicious photocopy. Missing V5C is a big warning sign.",
          aiPrompt:"This is a photo of a UK V5C logbook (or similar vehicle document). Note any legible details a buyer should cross-check — registration, make, colour, VIN, registered keeper. Remind the buyer to confirm these match the actual car and the seller's identity. Flag anything that looks altered or like a photocopy. Give a 2-3 sentence assessment.",
          flagNote:"If the V5C details don't match the car or seller, stop the transaction — this is a theft or fraud red flag. Do not hand over any money." },
        { id:"his-service", title:"Service history and receipts", sev:"medium", camera:true,
          detail:"Look for a stamped service book or a folder of garage invoices showing regular servicing, especially cambelt changes on cars that need them. A full history adds value and reassurance; big gaps are a bargaining point.",
          aiPrompt:"This is a photo of a car's service history (service book stamps or invoices). Comment on how complete and regular the servicing appears from what's visible, and note anything a buyer should verify (e.g. cambelt change). Give a 2-3 sentence assessment.",
          flagNote:"Gaps in service history reduce value and increase risk. Use missing services — especially a due cambelt — to negotiate the price down." },
        { id:"his-mot", title:"MOT history online check", sev:"high", camera:false,
          detail:"On your phone, look up the car's MOT history on the official government service using the registration. Check the mileage rises consistently year to year, and read the advisory notes — recurring advisories reveal ongoing problems." },
        { id:"his-vin", title:"VIN plate matches the V5C", sev:"high", camera:true,
          detail:"Find the VIN (a 17-character code) — usually at the base of the windscreen and on a plate in the door shut or under the bonnet. Every VIN on the car must match each other and the V5C. A mismatch or a tampered plate means walk away.",
          aiPrompt:"This is a photo of a vehicle VIN plate or stamped VIN. Report the VIN if legible and note whether the plate looks original and untampered (rivets, font, cleanliness). Remind the buyer to confirm it matches the windscreen VIN and the V5C. Give a 2-3 sentence assessment.",
          flagNote:"A mismatched or tampered VIN is a serious sign of a stolen or 'cut-and-shut' car. Walk away and report your concern." },
        { id:"his-finance", title:"Outstanding finance / HPI check", sev:"high", camera:false,
          detail:"Run a paid HPI-style history check using the registration and VIN. It reveals outstanding finance (the car could be repossessed), whether it's been written off, an insurance category, or reported stolen. Well worth the small fee before you buy." }
      ]
    },
    {
      id: "negotiate", name: "Negotiation & Next Steps", icon: I.deal,
      intro: "You've done the hard part. Now turn everything you found into leverage and close the deal safely.",
      advice: "Every flagged item is a <b>fair, evidence-based reason</b> to ask for money off. Stay calm, be specific, and be ready to walk away.",
      checks: [
        { id:"neg-issues", title:"Compile your flagged issues", sev:"low", camera:false,
          detail:"Gather the specific problems you found — with photos and rough repair costs. A concrete list ('two tyres near the limit, a windscreen chip, and a service gap') is far more persuasive than a vague 'it needs work'." },
        { id:"neg-value", title:"Research the fair market value", sev:"low", camera:false,
          detail:"Compare the asking price against similar cars for sale with the same age, mileage and spec. Knowing the genuine market price tells you whether the car is already keenly priced or has room to move." },
        { id:"neg-close", title:"Agree the price and pay safely", sev:"medium", camera:false,
          detail:"Once you've agreed a figure, get a signed receipt with both names, the price, the car's details and 'sold as seen' noted honestly. Prefer a bank transfer over cash, complete the V5C, and never pay a deposit before seeing the car." }
      ]
    }
  ];

  /* Flatten steps into a single indexable list, tagging section info */
  var STEPS = [];
  SECTIONS.forEach(function (sec, si) {
    sec.checks.forEach(function (c) {
      STEPS.push({
        data: c,
        sectionId: sec.id,
        sectionName: sec.name,
        sectionIndex: si,
        isSectionStart: false
      });
    });
  });
  var TOTAL = STEPS.length; // 32

  /* -----------------------------------------------------------
     State
     ----------------------------------------------------------- */
  var state = {
    idx: 0,                 // index into STEPS
    showingIntro: true,     // are we on a section-intro card?
    results: {},            // stepId -> { status, photo, ai }
    lastSectionShown: -1
  };

  /* -----------------------------------------------------------
     DOM refs
     ----------------------------------------------------------- */
  var $ = function (id) { return document.getElementById(id); };
  var screens = {
    start: $("screen-start"),
    walk: $("screen-walk"),
    summary: $("screen-summary")
  };
  var mount = $("step-mount");
  var summaryMount = $("summary-mount");
  var walkScroll = $("walk-scroll");
  var hud = $("hud");

  /* -----------------------------------------------------------
     Helpers
     ----------------------------------------------------------- */
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function showScreen(name) {
    Object.keys(screens).forEach(function (k) {
      screens[k].classList.toggle("active", k === name);
    });
    // reset scroll on the newly shown screen
    var sc = screens[name].querySelector(".scroll");
    if (sc) sc.scrollTop = 0;
  }

  var toastTimer;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }

  /* Count-up animation for the start-screen stats */
  function animateCounts() {
    document.querySelectorAll("[data-count]").forEach(function (el) {
      var target = parseInt(el.getAttribute("data-count"), 10);
      var suffix = el.getAttribute("data-suffix") || "";
      var start = 0, dur = 1100, t0 = null;
      function tick(ts) {
        if (!t0) t0 = ts;
        var p = Math.min((ts - t0) / dur, 1);
        var eased = 1 - Math.pow(1 - p, 3);
        el.textContent = Math.round(start + (target - start) * eased) + (p === 1 ? suffix : "");
        if (p < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
  }

  /* -----------------------------------------------------------
     HUD (progress + score)
     ----------------------------------------------------------- */
  function decided() {
    return Object.keys(state.results).filter(function (k) {
      return state.results[k] && state.results[k].status;
    }).length;
  }
  function counts() {
    var pass = 0, flag = 0, skip = 0;
    Object.keys(state.results).forEach(function (k) {
      var s = state.results[k] && state.results[k].status;
      if (s === "pass") pass++;
      else if (s === "flag") flag++;
      else if (s === "skip") skip++;
    });
    return { pass: pass, flag: flag, skip: skip };
  }

  function updateHud() {
    var step = STEPS[state.idx];
    $("hud-section").textContent = step.sectionName;
    $("hud-step").innerHTML = "Step <b>" + (state.idx + 1) + "</b> of " + TOTAL;
    $("progress-fill").style.width = (decided() / TOTAL * 100) + "%";
    var c = counts();
    $("score-pass").textContent = c.pass;
    $("score-flag").textContent = c.flag;
    $("score-left").textContent = TOTAL - decided();
    $("btn-back").disabled = (state.idx === 0 && state.showingIntro);
    hud.classList.toggle("hidden", state.showingIntro);
  }

  /* -----------------------------------------------------------
     Render: section intro
     ----------------------------------------------------------- */
  function renderIntro(sectionIndex) {
    var sec = SECTIONS[sectionIndex];
    var n = sec.checks.length;
    mount.innerHTML =
      '<div class="section-intro stagger">' +
        '<span class="sec-badge">Section ' + (sectionIndex + 1) + ' of 6</span>' +
        '<div class="sec-ico">' + sec.icon + '</div>' +
        '<h2>' + esc(sec.name) + '</h2>' +
        '<p>' + esc(sec.intro) + '</p>' +
        '<div class="advice">' + I.warn + '<p>' + sec.advice + '</p></div>' +
        '<div class="sec-count">' + I.list + '&nbsp;<b>' + n + '</b>&nbsp;checks in this section</div>' +
        '<button class="btn btn-block btn-lg" id="intro-go">Begin ' + esc(sec.name) + ' ' + I.arrow + '</button>' +
      '</div>';
    $("intro-go").addEventListener("click", function () {
      state.showingIntro = false;
      renderStep();
    });
    walkScroll.scrollTop = 0;
    updateHud();
  }

  /* -----------------------------------------------------------
     Render: step card
     ----------------------------------------------------------- */
  function renderStep() {
    var step = STEPS[state.idx];
    var c = step.data;
    var res = state.results[c.id] || {};
    var sevClass = "sev-" + c.sev;
    var sevLabel = { high: "High priority", medium: "Medium", low: "Low" }[c.sev];

    var html =
      '<div class="step-wrap stagger">' +
        '<span class="step-label">Step ' + (state.idx + 1) + ' / ' + TOTAL + ' · ' + esc(step.sectionName) + '</span>' +
        '<div class="step-head">' +
          '<h2 class="step-title">' + esc(c.title) + '</h2>' +
          '<span class="sev ' + sevClass + '">' + sevLabel + '</span>' +
        '</div>' +
        '<div class="expand" id="expand">' +
          '<button class="expand-btn" id="expand-btn">' +
            '<span class="lens">' + I.lens + '</span> What to look for' +
            '<span class="chev">' + I.chev + '</span>' +
          '</button>' +
          '<div class="expand-body"><div class="expand-inner"><p>' + esc(c.detail) + '</p></div></div>' +
        '</div>';

    if (c.camera) {
      html += '<div class="camera" id="camera"></div>';
    }

    html +=
        '<div class="verdict">' +
          '<div class="verdict-label">Your decision</div>' +
          '<div class="verdict-row">' +
            '<button class="vbtn pass' + (res.status === "pass" ? " selected" : "") + '" data-v="pass">' +
              '<span class="vico">' + I.check + '</span>Pass</button>' +
            '<button class="vbtn flag' + (res.status === "flag" ? " selected" : "") + '" data-v="flag">' +
              '<span class="vico">' + I.flag + '</span>Flag</button>' +
          '</div>' +
        '</div>' +
        '<div class="step-nav">' +
          '<button class="skip" id="btn-skip">Can\'t check · Skip</button>' +
          '<button class="btn" id="btn-next" ' + (res.status ? "" : "disabled") + '>' +
            (state.idx === TOTAL - 1 ? "See results" : "Next") + ' ' + I.arrow + '</button>' +
        '</div>' +
      '</div>';

    mount.innerHTML = html;

    // expand toggle
    var expand = $("expand");
    $("expand-btn").addEventListener("click", function () { expand.classList.toggle("open"); });

    // camera
    if (c.camera) renderCamera(c);

    // verdict buttons
    mount.querySelectorAll(".vbtn").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(c.id, b.getAttribute("data-v")); });
    });

    // skip / next
    $("btn-skip").addEventListener("click", function () {
      setStatus(c.id, "skip");
      toast("Step skipped");
      setTimeout(goNext, 260);
    });
    $("btn-next").addEventListener("click", goNext);

    walkScroll.scrollTop = 0;
    updateHud();
  }

  /* -----------------------------------------------------------
     Camera + AI panel
     ----------------------------------------------------------- */
  function renderCamera(c) {
    var el = $("camera");
    var res = state.results[c.id] || {};
    if (!res.photo) {
      el.innerHTML =
        '<label class="cam-drop" for="cam-in">' +
          '<span class="cam-ring">' + I.camera + '</span>' +
          '<b>Tap to take a photo</b>' +
          '<small>Opens your camera · optional AI analysis</small>' +
          '<input class="cam-input" type="file" accept="image/*" capture="environment" id="cam-in" />' +
        '</label>';
      $("cam-in").addEventListener("change", function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function (ev) {
          ensure(c.id).photo = ev.target.result;
          delete ensure(c.id).ai;
          renderCamera(c);
        };
        reader.readAsDataURL(file);
      });
    } else {
      el.innerHTML =
        '<div class="cam-preview"><img src="' + res.photo + '" alt="Captured inspection photo" /></div>' +
        '<div class="cam-actions">' +
          '<button class="btn btn-ghost" id="cam-retake">Retake</button>' +
          '<button class="btn" id="cam-analyse">' + I.spark + ' Analyse photo</button>' +
        '</div>' +
        '<div id="ai-zone"></div>';
      $("cam-retake").addEventListener("click", function () {
        delete ensure(c.id).photo;
        delete ensure(c.id).ai;
        renderCamera(c);
      });
      $("cam-analyse").addEventListener("click", function () { analyse(c); });
      if (res.ai) renderAi(c, res.ai);
    }
  }

  function ensure(id) {
    if (!state.results[id]) state.results[id] = {};
    return state.results[id];
  }

  function renderAi(c, ai) {
    var zone = $("ai-zone");
    if (!zone) return;
    if (ai.loading) {
      zone.innerHTML =
        '<div class="ai-loading"><span class="spinner"></span>' +
        '<span class="txt">Analysing photo…<small>Comparing against expert inspection criteria</small></span></div>';
      return;
    }
    if (ai.error) {
      zone.innerHTML =
        '<div class="ai-error">' + I.warn + '<div><b>Couldn\'t analyse this photo</b>' +
        esc(ai.error) +
        '<br><button id="ai-retry">Try again</button></div></div>';
      var r = $("ai-retry");
      if (r) r.addEventListener("click", function () { analyse(c); });
      return;
    }
    var verdictLabel = { pass: "Looks good", warning: "Worth a closer look", flag: "Concern found" }[ai.verdict] || "Assessed";
    zone.innerHTML =
      '<div class="ai-card">' +
        '<div class="ai-head">' +
          '<span class="ai-badge ' + ai.verdict + '"><span class="dot"></span>' + verdictLabel + '</span>' +
          '<span class="ai-tag">' + I.spark + ' AI analysis</span>' +
        '</div>' +
        '<div class="ai-body">' + esc(ai.text) + '</div>' +
        '<div class="ai-foot">' +
          '<button class="btn btn-ghost" id="ai-override">Override</button>' +
          '<button class="btn" id="ai-accept">Accept verdict</button>' +
        '</div>' +
      '</div>';
    $("ai-accept").addEventListener("click", function () {
      var status = ai.verdict === "flag" ? "flag" : (ai.verdict === "warning" ? "flag" : "pass");
      setStatus(c.id, status);
      toast(status === "pass" ? "Marked as pass" : "Marked as flag");
    });
    $("ai-override").addEventListener("click", function () {
      toast("Set your own decision below");
      var v = document.querySelector(".verdict");
      if (v) v.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  function analyse(c) {
    var res = ensure(c.id);
    res.ai = { loading: true };
    renderAi(c, res.ai);
    var prompt = c.aiPrompt || GENERIC_PROMPT;

    callAnalyzeApi(res.photo, prompt)
      .then(function (out) {
        res.ai = { text: out.text, verdict: out.verdict };
        renderAi(c, res.ai);
      })
      .catch(function (err) {
        res.ai = { error: err && err.message ? err.message : "Please check your connection and try again." };
        renderAi(c, res.ai);
      });
  }

  /* Calls the Netlify function. The image is sent as a data URL;
     the function strips the header and forwards to the AI provider. */
  function callAnalyzeApi(dataUrl, prompt) {
    return fetch("/.netlify/functions/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl, prompt: prompt })
    }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j.error || ("The analysis service returned an error (" + r.status + ")."));
        });
      }
      return r.json();
    }).then(function (j) {
      var text = (j.text || "").trim();
      if (!text) throw new Error("The analysis came back empty. Please try again.");
      // Parse a trailing "VERDICT: pass|warning|flag" token if present.
      var verdict = "warning";
      var m = text.match(/verdict\s*[:\-]\s*(pass|warning|flag)/i);
      if (m) {
        verdict = m[1].toLowerCase();
        text = text.replace(/\s*verdict\s*[:\-]\s*(pass|warning|flag)\.?\s*$/i, "").trim();
      }
      return { text: text, verdict: verdict };
    });
  }

  /* -----------------------------------------------------------
     Status + navigation
     ----------------------------------------------------------- */
  function setStatus(id, status) {
    ensure(id).status = status;
    // update verdict buttons in place
    mount.querySelectorAll(".vbtn").forEach(function (b) {
      b.classList.toggle("selected", b.getAttribute("data-v") === status);
    });
    var next = $("btn-next");
    if (next) next.disabled = !status;
    updateHud();
  }

  function goNext() {
    var step = STEPS[state.idx];
    if (!state.results[step.data.id] || !state.results[step.data.id].status) return;

    if (state.idx === TOTAL - 1) { showSummary(); return; }

    state.idx++;
    var nextStep = STEPS[state.idx];
    // entering a new section? show its intro first
    if (nextStep.sectionIndex !== step.sectionIndex) {
      state.showingIntro = true;
      renderIntro(nextStep.sectionIndex);
    } else {
      renderStep();
    }
  }

  function goBack() {
    if (state.showingIntro) {
      // from an intro, step back into the previous step
      if (state.idx === 0) return;
      state.idx--;
      state.showingIntro = false;
      renderStep();
      return;
    }
    var step = STEPS[state.idx];
    // if we're at the first step of a section, back goes to that section's intro
    var firstOfSection = state.idx === 0 || STEPS[state.idx - 1].sectionIndex !== step.sectionIndex;
    if (firstOfSection) {
      state.showingIntro = true;
      renderIntro(step.sectionIndex);
    } else {
      state.idx--;
      renderStep();
    }
  }

  /* -----------------------------------------------------------
     Summary
     ----------------------------------------------------------- */
  function verdictFor(flags) {
    if (flags === 0) return {
      cls: "clear", ring: I.check,
      title: "All clear",
      sub: "Nothing was flagged during your inspection. On this evidence the car looks like a sound buy — proceed with normal caution and finalise the paperwork checks."
    };
    if (flags === 1) return {
      cls: "minor", ring: I.warn,
      title: "One point to note",
      sub: "Just one item was flagged. It's likely minor — use it as a small negotiating point, but this car looks broadly healthy."
    };
    if (flags <= 3) return {
      cls: "minor", ring: I.warn,
      title: "Some concerns found",
      sub: "A few items need attention. None need be a deal-breaker, but get repair estimates and use them to negotiate the price down before you commit."
    };
    return {
      cls: "concern", ring: I.flag,
      title: "Significant concerns found",
      sub: "Several items were flagged. Weigh the likely repair costs carefully — negotiate hard, arrange a professional inspection, or be prepared to walk away."
    };
  }

  function buildNegotiation() {
    var items = [];
    STEPS.forEach(function (step) {
      var res = state.results[step.data.id];
      if (res && res.status === "flag" && step.data.flagNote) {
        items.push({ title: step.data.title, note: step.data.flagNote });
      }
    });
    return items;
  }

  function showSummary() {
    var c = counts();
    var v = verdictFor(c.flag);

    var html =
      '<div class="summary stagger">' +
        '<div class="verdict-hero">' +
          '<div class="verdict-ring ' + v.cls + '"><span class="badge">' + v.ring + '</span></div>' +
          '<span class="eyebrow">Inspection complete</span>' +
          '<h2 style="margin-top:12px">' + esc(v.title) + '</h2>' +
          '<p class="verdict-sub">' + esc(v.sub) + '</p>' +
        '</div>' +
        '<div class="sum-stats">' +
          '<div class="sum-stat pass"><div class="n">' + c.pass + '</div><span class="k">Passed</span></div>' +
          '<div class="sum-stat flag"><div class="n">' + c.flag + '</div><span class="k">Flagged</span></div>' +
          '<div class="sum-stat skip"><div class="n">' + c.skip + '</div><span class="k">Skipped</span></div>' +
        '</div>';

    var nego = buildNegotiation();
    if (nego.length) {
      html += '<div class="block-title">' + I.tag + ' Your negotiation points</div><div class="nego">';
      nego.forEach(function (n) {
        html += '<div class="nego-item"><h4>' + esc(n.title) + '</h4><p>' + esc(n.note) + '</p></div>';
      });
      html += '</div>';
    }

    // full breakdown grouped by section
    html += '<div class="block-title">' + I.list + ' Full breakdown</div><div class="breakdown">';
    SECTIONS.forEach(function (sec) {
      html += '<div class="bd-section"><h3>' + esc(sec.name) + '</h3><div class="bd-list">';
      sec.checks.forEach(function (chk) {
        var res = state.results[chk.id] || {};
        var st = res.status || "skip";
        var ico = st === "pass" ? I.check : st === "flag" ? I.flag : I.skip;
        var label = st === "pass" ? "Passed" : st === "flag" ? "Flagged" : "Skipped";
        html +=
          '<div class="bd-item">' +
            '<span class="bd-ico ' + st + '">' + ico + '</span>' +
            '<span>' + esc(chk.title) + '</span>' +
            '<span class="bd-status ' + st + '">' + label + '</span>' +
          '</div>';
      });
      html += '</div></div>';
    });
    html += '</div>';

    html +=
      '<div class="summary-actions">' +
        '<button class="btn btn-block btn-lg" id="btn-print">' + I.print + ' Save / print report</button>' +
        '<button class="btn btn-ghost btn-block" id="btn-restart">' + I.refresh + ' Start a new inspection</button>' +
      '</div>' +
    '</div>';

    summaryMount.innerHTML = html;
    $("btn-print").addEventListener("click", function () { window.print(); });
    $("btn-restart").addEventListener("click", restart);
    showScreen("summary");
  }

  function restart() {
    state.idx = 0;
    state.showingIntro = true;
    state.results = {};
    showScreen("start");
    animateCounts();
  }

  /* -----------------------------------------------------------
     Wiring
     ----------------------------------------------------------- */
  $("btn-begin").addEventListener("click", function () {
    showScreen("walk");
    state.idx = 0;
    state.showingIntro = true;
    renderIntro(0);
  });
  $("btn-back").addEventListener("click", goBack);

  // initial count-up
  animateCounts();
})();
