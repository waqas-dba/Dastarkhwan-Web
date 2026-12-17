# AGENTS.md — Dastarkhwan Web (frontend governance, E-16 2026-12-17)

One React + TypeScript + Vite + Tailwind + shadcn/ui SPA. Stack is locked: no SSR/Next, no per-tenant codebase. Routes/experiences, dev proxy/port trap, same-origin hosting and checks: see `README.md` (do not duplicate it here).

## Where decisions live

Binding product decisions live in the backend repo: root `decisions.md` + `docs/decisions/` (D-155…D-164 are the Dec 14–17 storefront rules). Current implementation truth: backend `current-state.md` Truth reset section. This file carries only frontend-specific rules; if it disagrees with a D-record, the D-record wins.

## Frontend rules

- **Plain words, mobile first, English only** (D-151/D-162): low-literacy users, icon + text, ≥44px touch targets up to 1023px, compact density at lg and above, lightly rounded (no pill controls), one shared dialog/dropdown pattern.
- **Approved storefront layout is preserved** (D-155, GloriaFood reference, own branding): defect fixes only; no sticky bottom cart bar; one ShopNavbar on every shop page.
- **Mandatory location gate** (D-159): no menu (incl. deep links) before valid city + eligible branch; contact reachable at the gate. Dine-in QR bypasses the gate.
- **Scan-and-order default** (D-161): table QR lands on the menu; waiter activation is a per-branch option; guest identity at the table is optional.
- **Money is display-only**: server recalculates every price/total; never show a total the server will contradict; unknown delivery fee is "shop will confirm", never Rs. 0. No invented ratings/ETA/minimum order.
- **Tokens**: access token in memory only; refresh only in HttpOnly cookies; "Remember me" default on. Public order links carry the unguessable per-order token (D-164) — never build phone-only order lookup.
- **Permission-true UI**: hide/disable by real permission and entitlement; non-writable fields disabled; validation mirrors the backend. No invented feature keys or numeric catalog limits.
- Verify the exact customer/staff journey at phone width before calling anything done; sandbox/mock evidence is labelled as such.
