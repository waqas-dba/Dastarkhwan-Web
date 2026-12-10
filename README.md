# Dastarkhwan Web

The web app for **Dastarkhwan** — restaurant & café ordering and management for
Pakistan and AJK. One React SPA serving four experiences from a single build:

| Experience | Routes | Who it is for |
|---|---|---|
| Marketing site | `/`, `/features`, `/how-it-works`, `/pricing`, `/faq`, `/contact` | Restaurant owners thinking about joining |
| Customer storefront | `/s/{shop}`, `/s/{shop}/b/{branch}`, `/s/{shop}/checkout`, `/s/{shop}/order/{number}`, `/t/{table-token}` | Customers ordering food (no account, no app) |
| Tenant workspace | `/app/*`, `/onboarding` | Restaurant owners and their staff |
| Platform portal | `/platform/*` | Dastarkhwan staff only (separate login + MFA) |

The backend is the separate **Dastarkhwan** API (.NET 10). This app only ever
talks to it over HTTP — it contains no business rules of its own; the server
recalculates every price and total.

## Run it (development)

```bash
nvm use            # Node 22 (see .nvmrc)
npm install
npm run dev        # http://localhost:5173
```

In dev, `/identity`, `/tenants`, `/access`, `/subscription`, `/store`,
`/catalog`, `/orders`, `/onboarding`, `/s`, `/qr` and `/platform` are proxied
to the API at `http://localhost:5001` (the API's HTTP listener — HTTPS is on
5000; see `vite.config.ts`, override with `DEV_API_PROXY_TARGET`). Start the
API first, or set `VITE_API_BASE_URL` (below) to a running API.

## Configuration

Copy `.env.example` to `.env` if needed:

- `VITE_API_BASE_URL` — base URL of the API. **Leave empty in production**:
  the app is designed to be served from the **same origin** as the API, so
  calls are relative and no CORS or cross-site cookie issues arise.

## Production build & hosting

```bash
npm run build      # typecheck + Vite build → dist/
npm run preview    # serve the production build locally
```

Host `dist/` as static files **on the same origin as the API** and configure
an **SPA fallback**: every unknown path that is not an API route and not a
real file must return `dist/index.html` (client-side routes like
`/s/{shop}` and `/app/orders` must survive a refresh). Long-cache the hashed
files under `dist/assets/`; serve `index.html` with no-cache so deploys take
effect immediately.

## Checks

```bash
npm run typecheck  # tsc --noEmit (strict)
npm run lint       # ESLint
npm test           # Vitest + Testing Library
npm run build      # all of typecheck + production build
```

## Design rules worth knowing

- **Plain words first.** The audience includes low-literacy users: icon + text
  on important actions, 44–48px touch targets, one primary action per screen,
  no technical terms in the UI ("your restaurant's online menu address", never
  "slug").
- **Mobile first.** Most users are on low-end Android phones over slow
  networks. Route-level code splitting keeps the storefront bundle small
  (budget: ≤120 KB gzip JS on the storefront route — see the build report).
- **Urdu.** i18n from day one; English is complete, Urdu covers the storefront
  and key flows (auth, onboarding, orders) with full RTL layout.
- **Money is display-only in the browser.** Cart totals are estimates; the
  server is the pricing authority and the UI handles its `price_changed`
  answer gracefully.
- **Tokens:** the access token lives in memory only, never in web storage.
  The refresh token is kept in `sessionStorage` as an interim measure until
  the API offers an HttpOnly refresh cookie (recommended backend follow-up).
