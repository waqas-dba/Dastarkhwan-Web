# Dastarkhwan Web

The web app for **Dastarkhwan** — restaurant & café ordering and management for
Pakistan and AJK. One React SPA serving four experiences from a single build:

| Experience | Routes | Who it is for |
|---|---|---|
| Marketing site | `/`, `/features`, `/how-it-works`, `/pricing`, `/faq`, `/contact` | Restaurant owners thinking about joining |
| Customer storefront | `/s/{shop}`, `/s/{shop}/b/{branch}`, `/s/{shop}/checkout`, `/s/{shop}/order/{number}`, `/t/{table-token}` | Customers ordering food (no account, no app) |
| Tenant workspace | `/app/*`, `/onboarding` | Restaurant owners and their staff |
| Platform portal | `/platform/*` | Dastarkhwan staff only (separate login + MFA) |

Agent/governance rules: see `AGENTS.md`. Binding decisions live in the backend repo (`decisions.md` + `docs/decisions/`).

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
to the API (see `vite.config.ts`). Start the API first (its normal dev
profile, `dotnet run` in `Dastarkhwan.Web`), then `npm run dev` here.

**Port note (read this before changing ports):** the backend's dev profile
(`Dastarkhwan.Web/Properties/launchSettings.json`) serves **HTTPS on 5000**
and **plain HTTP on 5001**, and its HTTPS-redirection middleware answers
every plain-HTTP request on 5001 with a 307 redirect to the HTTPS port.
The Vite proxy therefore targets **`https://localhost:5000` with
`secure: false`** (Node accepts the ASP.NET dev certificate; the browser
only ever talks to the Vite server on 5173, so calls stay same-origin and
the refresh cookie works). The two obvious alternatives are both broken:

- `http://localhost:5000` — plain HTTP to an HTTPS port gets *no HTTP
  response at all*; every API call fails at the network level, which the UI
  shows as a generic "Something went wrong. Please try again." on
  signup/login.
- `http://localhost:5001` — the browser receives the backend's 307 and
  follows it cross-origin to `https://localhost:5000`, where the self-signed
  dev certificate fails the request the same way.

## Configuration

Copy `.env.example` to `.env` if needed:

- `VITE_API_BASE_URL` — base URL of the API. **Leave empty in production**:
  the app is designed to be served from the **same origin** as the API, so
  calls are relative and no CORS or cross-site cookie issues arise.
- `VITE_PLATFORM_HOSTS` — comma-separated platform hosts (e.g.
  `dastarkhwan.pk,www.dastarkhwan.pk`). **Set this in production.** The same
  SPA bundle is also served on shops' custom domains: on any host not listed
  here, boot asks `GET /domains/current` which shop this host is and opens
  that shop; an unknown/unentitled host gets a plain not-found. Without this
  setting a resolved custom domain still opens its shop, but an unresolved
  host falls back to the platform home page (the two cannot be told apart).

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
- **English only.** No language toggle (owner directive 2026-12-10); plain,
  simple English everywhere. Tenant-entered Urdu product names still display.
- **Money is display-only in the browser.** Cart totals are estimates; the
  server is the pricing authority and the UI handles its `price_changed`
  answer gracefully.
- **Tokens:** access tokens live in memory only, never in web storage.
  Refresh tokens live only in HttpOnly cookies the client never sees
  (`dk_refresh` for tenant sign-in, `dk_platform_refresh` for platform
  staff; "Remember me on this device", ticked by default, chooses a
  persistent cookie over a session-only one). Silent refresh is
  cookie-only with the `X-Requested-With` CSRF header; logout revokes
  the family server-side either way.
