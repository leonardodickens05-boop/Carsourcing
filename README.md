# Shipway Sourcing

A two-page marketing website for a luxury &amp; prestige car sourcing company.

- **`index.html`** — Landing page: hero, what we do, how it works, why us, and a call to action.
- **`contact.html`** — Contact page: phone, email, office address, opening hours, and an enquiry form.
- **`styles.css`** — Shared styling (navy blue &amp; champagne-gold luxury theme, fully responsive).
- **`script.js`** — Client-side validation + confirmation for the contact form.

## Running it

It's a static site — no build step. Just open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Customising

- Replace the brand name, contact details, and stats with your own.
- The contact form currently shows a confirmation message only — it does not send
  anywhere. Connect it to an email service (e.g. Formspree) or your own backend to
  receive submissions.
