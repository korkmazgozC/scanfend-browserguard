# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for security problems.

Report privately through GitHub: **Security** tab → **Report a vulnerability** (private
vulnerability reporting). Include the affected component (extension, API, console), the version or
commit, and steps to reproduce.

- We acknowledge reports within 3 working days.
- The target for a fix of a critical issue is 72 hours after confirmation.
- We credit reporters in the release notes unless you prefer otherwise.

Self-hosted servers also publish a contact at `/.well-known/security.txt`; operators of a server
fill it in themselves.

## Scope

In scope: the browser extension, the API, the admin console, the deployment templates in `deploy/`
and the Docker Compose stack in `infra/`.

Out of scope: third-party sites, and issues that need an already compromised device or browser.

## How the project is secured

The security rules, threat model and CI gates are in `docs/SECURITY.md`; the latest pre-release
review is `docs/SECURITY-REVIEW-S4-07.md`.
