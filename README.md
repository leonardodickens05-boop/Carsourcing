# AutoVet — AI Used-Car Inspection Walkthrough

A mobile-first web app that turns a phone into an expert car inspector. It walks
a buyer through **32 checks across 6 sections** before they buy a used car, and
adds **instant AI photo analysis** on the checks that benefit from it.

Premium, navy-and-black design language: deep near-black canvas, frosted glass
cards, electric-blue glow accents, crisp white type, and smooth motion throughout.

## Screens

1. **Start** — brand, headline, three animated stats (32 checks · 6 sections · ~20 min) and a single call to action.
2. **Walkthrough** — a section intro card before each of the 6 sections, then one card per check with a severity badge, an expandable "what to look for" explainer, an optional camera + AI analysis panel, and pass / flag / skip controls. A sticky HUD keeps the section, step number, progress bar and live pass/flag/left counters in view.
3. **Summary** — an overall verdict that adapts to how many items were flagged, pass/flag/skip totals, auto-compiled negotiation talking points, a full breakdown grouped by section, and buttons to print/save the report or start again.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | App shell and the three screen containers |
| `styles.css` | The full design system (tokens, components, animations) |
| `app.js` | Inspection data (6 sections / 32 checks), state machine, rendering, AI flow |
| `netlify/functions/analyze.js` | Serverless function that adds the API key and calls the AI provider |
| `netlify.toml` | Netlify config (static publish + functions) |

## Running locally

It's a static front end. For the plain UI (no AI), just serve the folder:

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

To run the AI photo analysis locally you need the serverless function, so use the
Netlify CLI:

```bash
npm install -g netlify-cli
netlify env:set ANTHROPIC_API_KEY sk-ant-...   # stored on Netlify, never in the browser
netlify dev                                    # serves the site + functions together
```

## Deploying

```bash
netlify env:set ANTHROPIC_API_KEY sk-ant-...   # one-time, on your Netlify project
netlify deploy --prod
```

### How the AI works (and why there's no key screen)

The browser sends the captured photo and a check-specific prompt to
`/.netlify/functions/analyze`. That function — running on Netlify's servers —
attaches the `ANTHROPIC_API_KEY` and forwards the request to the Claude Messages
API, then returns a short plain-English assessment and a `pass` / `warning` /
`flag` verdict. **The key lives only on the server**, so buyers never see or
enter one. (The old client-side "enter your API key" screen has been removed.)

The model can be overridden with the `ANTHROPIC_MODEL` env var (defaults to
`claude-sonnet-5`). Each analysed photo is one API call, so running cost scales
with how many photos buyers choose to analyse.

## Still to do (product, not design)

- **Access control for paying customers.** Anyone with the URL can currently use
  the tool. The planned approach is a unique per-purchase link (e.g. via Gumroad)
  so each buyer gets access without an account system.
