# Dependencies (CTO-08)

Audit in CI: `.github/workflows/dependency-audit.yml` (`npm audit
--audit-level=high`, push/PR/weekly; web-editor landing). Updates:
Dependabot weekly, minor+patch grouped; majors are separate
owner-approved rounds with full `npm run ci` + e2e + live test.
Full process: backend `docs/DEPENDENCY-PROCESS.md`.
