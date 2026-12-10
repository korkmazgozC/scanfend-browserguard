# Scanfend Browser Guard

[![ci](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/korkmazgozC/scanfend-browserguard?label=release)](https://github.com/korkmazgozC/scanfend-browserguard/releases/latest)

**English** · [Türkçe](README.tr.md)

**Browser data loss prevention and phishing protection for organisations in Turkey.**

Scanfend Browser Guard is a managed Chrome and Edge extension that stops personal data and secrets
from leaking into generative AI tools, and blocks phishing and ClickFix attacks. Every decision is
made in the browser, on the device. An optional self-hosted server distributes policy and receives
event counts; it never receives content.

<p>
  <img src="docs/store/screenshots/en/01-dlp-block.png" alt="A card number pasted into an AI chat is blocked" width="49%">
  <img src="docs/store/screenshots/en/03-clickfix.png" alt="A ClickFix page trying to write a command to the clipboard is blocked" width="49%">
</p>

## Why Browser Guard

| | |
| --- | --- |
| **Built for Turkish data** | Checksum-validated detectors for T.C. kimlik no, VKN, TR IBAN and payment cards; phishing detection for look-alikes of e-Devlet, Turkish banks, delivery and e-commerce brands; a KVKK compliance evidence pack. |
| **Private by design** | Content, prompts, passwords and browsing history never leave the device. The server receives only which rule fired, where (registrable domain) and how often. |
| **Enterprise deployment** | Force-installed through Group Policy, Intune, Google Admin or a macOS profile. Signed packages update themselves; users cannot remove the extension. |
| **Self-hosted and open** | AGPL-3.0. One Linux host with Docker Compose, no user limit, no data shared with third parties. |

## Capabilities

| Area | What it does |
| --- | --- |
| **AI data loss prevention** | Scans text, files (Word, Excel, PowerPoint, OpenDocument, PDF) and images (on-device OCR) pasted, dropped, typed or uploaded into ChatGPT, Gemini, Copilot, Claude and the other catalogued AI tools. Per data type: monitor, warn with a reason, mask or block. |
| **Messaging DLP** | The same rules in the WhatsApp Web and Telegram Web message box. |
| **Phishing protection** | Microsoft and Google sign-in look-alikes (including copies that show the brand only as a logo, recognised on the device by its colours), Turkish brand impersonation (e-Devlet and bank logos are recognised on the device by their shape), adversary-in-the-middle (Evilginx-style) sign-in proxies and an organisation blocklist. Optional: the server fetches the malicious-domain list of Türkiye's national cyber security agency (USOM) once a day and adds it to the blocklist (off by default). |
| **Password reuse** | Stops the corporate password being submitted on outside sites; compared in memory as a one-way hash, never stored or sent. |
| **ClickFix** | Blocks pages that write a command to the clipboard and tell the user to run it. Install commands a page prints readably can be copied; hidden ones cannot. |
| **IBAN-change fraud** | Warns in Gmail and Outlook on the web when an email announces a new bank account, including from look-alike sender domains. |
| **Visibility** | Shadow AI usage report, browser extension inventory with risk scores, device health. |
| **Integrations** | SIEM export over HTTPS webhook (signed JSON) or Syslog over TLS (CEF). |
| **Awareness** | Harmless phishing and ClickFix drills with aggregate results only. |
| **Compliance** | KVKK Article 12 evidence pack (PDF, with the policy in force at the end of the period), a tamper-evident audit log, and operator-only tenant erasure for erasure requests. |
| **Multi-tenant** | MSSP console: one sign-in for several customer organisations. |

## Privacy

**Never leaves the device:** pasted or typed text, prompts, form and file contents, passwords and
password hashes, full web addresses, browsing history and the detected values themselves.

**Sent to the server** (fixed schema, `packages/contracts/src/event.ts`): event type and time, the
registrable domain, the AI tool's catalogue key, the action and channel, counts per data type, an
optional user-typed reason with personal data masked on the device and again on the server, file
extension and size, the extension inventory and drill outcomes.

Events are deleted after 90 days. The organisation is the data controller under KVKK and GDPR;
when self-hosted, no third party receives any data. Employees can read the records sent to their
organisation, exactly as sent, on the extension's settings page. Privacy policy: [`PRIVACY.md`](PRIVACY.md).

## How it works

```
 Employee's browser                            Scanfend server (single host, Docker Compose)
┌─────────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────┐
│ Extension (Manifest V3)         │ ────────► │ Caddy (TLS, security headers)            │
│  content scripts                │  event    │  ├─ /api  → Fastify API (Zod, RLS)       │
│   DLP · phishing · ClickFix     │  counts   │  └─ /     → Admin console (React)        │
│  service worker                 │ ◄──────── │ PostgreSQL 16 (row-level security per    │
│   enrolment · policy · queue    │  policy   │   tenant)                                │
└─────────────────────────────────┘           │ Daily maintenance (90-day retention)     │
                                              └──────────────────────────────────────────┘
```

The extension works on its own with a built-in policy. Organisations add the server for central
policy, reporting and the admin console. Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Deployment

**Individuals.** Download `scanfend-browser-guard-<version>.zip` from the
[latest release](https://github.com/korkmazgozC/scanfend-browserguard/releases/latest), unzip it,
open `chrome://extensions` or `edge://extensions`, enable **Developer mode** and choose
**Load unpacked**. No account or server is needed; repeat for each release. Store listings are
planned.

**Organisations.**

1. **Server.** On a Linux host with Docker and a domain name:

   ```bash
   git clone https://github.com/korkmazgozC/scanfend-browserguard.git /opt/sbg && cd /opt/sbg
   sudo bash infra/setup.sh --domain guard.example.com --email it@example.com \
        --org "Example Ltd." --admin-email it@example.com --google
   ```

   The script generates secrets, starts the stack, creates the organisation, invites the first
   owner and prints `tenantId`, `apiBaseUrl` and an enrolment token. Sign-in uses Google or
   Microsoft Entra ID (OIDC). Operations, upgrades and backups: [`infra/README.md`](infra/README.md).
   Servers the internet cannot reach can use the organisation's own TLS certificate (`--tls-cert`,
   `--tls-key`). The national malicious-domain list is switched on with
   `SBG_INTEL_TR_NATIONAL=true` in `infra/.env`; for the source's terms of use see
   [ADR-0029](docs/adr/0029-ulusal-zararli-baglanti-listesi.md) (Turkish). These two, and logo
   recognition for Turkish brands, are in releases after 0.8.5.
2. **Extension.** Force-install the signed package with the templates in [`deploy/`](deploy/)
   (GPO / Intune, Google Admin, macOS). Extension id `nboopkbmmaeimchbhnadgfjmaobiobpl`, update URL
   `https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml`.
   Chrome and Edge accept packages from outside the stores on managed devices only. Step by step:
   [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
3. **Policy.** Sign in at `https://<your domain>/` and configure the policy. Start in
   **Monitor only** mode on a pilot group. Console guide: [`docs/CONSOLE-GUIDE.md`](docs/CONSOLE-GUIDE.md).

**Supported browsers:** Chrome and Edge (managed deployment); Brave and Opera (manual install);
Firefox 140 or later (signed `.xpi` when published).

## Security

- Every change passes gitleaks, ESLint security rules, Semgrep, CodeQL, OSV-Scanner, Trivy, an
  SBOM build and a manifest permission gate, plus unit, PostgreSQL integration and Playwright tests
  with the extension loaded. Releases add OWASP ZAP and a reproducible build check.
- Release files carry signed build provenance (SLSA): you can check yourself that a download was
  built in CI from this repository at that tag:
  `gh attestation verify scanfend-browser-guard-<version>.zip --repo korkmazgozC/scanfend-browserguard`
  (releases after 0.8.5).
- The extension requests no new permission without an architecture decision record; content
  scripts never write HTML into pages and accept no commands from them.
- Threat model and controls: [`docs/SECURITY.md`](docs/SECURITY.md). Security review history:
  [`docs/SECURITY-REVIEW-S4-07.md`](docs/SECURITY-REVIEW-S4-07.md).
- **Reporting a vulnerability:** use GitHub private vulnerability reporting as described in
  [`SECURITY.md`](SECURITY.md). Please do not open a public issue. Target for a critical fix: 72 hours.

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/CONSOLE-GUIDE.md`](docs/CONSOLE-GUIDE.md) | Admin console guide and what employees see |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Deploying the extension with GPO, Intune, Google Admin and macOS (Turkish) |
| [`infra/README.md`](infra/README.md) | Server installation, maintenance, backup and restore |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Architecture, API, data model, event and policy schemas |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Security rules, threat model, CI gates |
| [`docs/DETECTORS.md`](docs/DETECTORS.md) | Turkish data detectors and test vectors |
| [`docs/TESPIT-OLCUMU.md`](docs/TESPIT-OLCUMU.md) | Phishing detection measurement (Turkish) |
| [`docs/PRD.md`](docs/PRD.md) · [`docs/ROADMAP.md`](docs/ROADMAP.md) | Product requirements and roadmap |
| [`docs/adr/`](docs/adr/) | Architecture decision records |
| [`CHANGELOG.md`](CHANGELOG.md) · [`docs/releases/`](docs/releases/) | Release history and notes |

## Project status

Version 0.x. All listed features are implemented and covered by automated tests, and a full server
installation runs in CI on every change. The extension is distributed as a signed package through
GitHub Releases; Chrome Web Store and Edge Add-ons listings are planned. We recommend a pilot group
in monitor-only mode before an organisation-wide rollout.

## Development

Requirements: Node.js 22, pnpm, Docker.

```bash
pnpm install
pnpm build        # all packages; extension in apps/extension/dist
pnpm lint         # ESLint, security rules, manifest permission gate
pnpm typecheck
pnpm test         # unit and integration (PostgreSQL via Testcontainers)
pnpm test:e2e     # Playwright, Chromium with the extension loaded
```

```
apps/extension      Extension (Manifest V3)
apps/api            API (Fastify), operator CLI, maintenance
apps/console        Admin console (React)
packages/           Shared contracts, Turkish detectors, AI catalogue, SQL migrations
infra/  deploy/     Server stack and device deployment templates
docs/               Product, architecture, security and operations documents
```

Engineering rules (content never leaves the device, a single network module, no HTML injection,
new permissions require an ADR): [`CLAUDE.md`](CLAUDE.md). Contributions: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License and commercial use

Scanfend Browser Guard is free software under the
[GNU Affero General Public License v3.0](LICENSE).

- **Use within your organisation** is free, with no user limit or licence fee, including modifying
  the code.
- **Offering a modified version over a network** (for example as a hosted service) requires
  publishing your changes under the same licence.
- **Commercial licence:** for embedding in a closed product or offering it as a service without
  AGPL obligations, a separate commercial licence is available. A hosted service is planned.

Contact: open an issue titled "Commercial licence" or reach the maintainer through the
[GitHub profile](https://github.com/korkmazgozC).

The "Scanfend" name and logo are not licensed under the AGPL; forks must use a different name. The
software is provided without warranty (AGPL §15–16).
