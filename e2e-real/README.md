# Real-backend E2E (CTO-07)

Mock-API journeys (`../e2e/`) prove UI behaviour; they cannot prove the
FE/BE contract. This suite runs the same browser against a **live API +
database**, same-origin with the SPA (production Caddy topology).

## Run locally / staging

1. Start a throwaway stack (backend `docker compose` with a scratch DB,
   or API + `wwwroot` = this repo's `dist/`). Never production: journeys
   register real accounts.
2. `DK_E2E_BASE_URL=http://127.0.0.1:8080 npx playwright test -c e2e-real/playwright.real.config.ts`

## CI / nightly (owner landing step)

The two repos are separate and private, so neither repo's
`GITHUB_TOKEN` can check out the other. Nightly CI needs one owner act:
a fine-grained PAT (contents:read on both repos) stored as a secret in
the repo that hosts the workflow, which then builds FE `dist/`, boots
the compose stack with a scratch DB + placeholder-free test env, waits
for `/health/ready`, and runs the command above. Until that secret
exists, run it manually against staging before releases — do not claim
real-backend coverage from mock-API green.

## Stale backend trees

Backend `e2e-tests/` and `tests/e2e/` are superseded by this suite
(marked in their READMEs); do not add journeys there.

## Next journeys (need seed, not mocks)

Onboarding -> plan -> publish menu -> storefront order -> kitchen ->
COD collect needs a seeded entitled tenant with a verified email.
Build that seed as a staging-only fixture (platform API), then extend
`core-real.spec.ts`; do not stub routes to simulate it.
