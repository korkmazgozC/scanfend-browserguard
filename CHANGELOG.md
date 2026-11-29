# Changelog

All notable changes to this project are listed here. Versions follow
[Semantic Versioning](https://semver.org/); 0.x releases are pre-releases.
Release notes with download instructions: `docs/releases/`.

## [0.1.0] - 2026-11-29

First public pre-release.

### Added

- Browser extension (Chrome, Edge; Manifest V3): DLP for AI tools and WhatsApp/Telegram Web
  (T.C. kimlik no, VKN, TR IBAN, card numbers, bulk e-mail/phone; monitor, warn, mask, block),
  phishing look-alike detection with a Turkey pack and blocklist, IBAN-change fraud warnings in web
  mail, password reuse protection, ClickFix clipboard protection, extension inventory, drills.
- API (Fastify, PostgreSQL 16 with row-level security): enrollment, policy distribution, event
  summaries, 90-day retention, operator CLI.
- Admin console (React): policy, events, devices and revocation, extensions with risk scores, audit
  log with hash chain, drills, Shadow AI report and KVKK evidence pack (PDF).
- Deployment templates for GPO/Intune, Google Admin and macOS; Docker Compose stack with Caddy and
  encrypted backups.
- Licensed under AGPL-3.0; self-hosted installations have no user limit.

[0.1.0]: https://github.com/korkmazgozC/scanfend-browserguard/releases/tag/v0.1.0
