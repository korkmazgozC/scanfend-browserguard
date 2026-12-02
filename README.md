# Scanfend Browser Guard

[![ci](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

**English** · [Türkçe](README.tr.md)

Free, open-source browser protection for individuals and organisations, built for Turkey. A Chrome
and Edge extension stops leaks of personal data and secret keys to AI tools (pasted text, screenshots,
Office files and PDFs), phishing and ClickFix attacks **in the browser, on the device**. It works on
its own for one person; organisations add a small self-hosted server that distributes the policy
and collects event counts, never content.

<p>
  <img src="docs/store/screenshots/en/01-dlp-block.png" alt="A card number pasted into an AI chat is blocked" width="49%">
  <img src="docs/store/screenshots/en/03-clickfix.png" alt="A ClickFix page trying to write a command to the clipboard is blocked" width="49%">
</p>

- **On the device.** Detection runs in the browser. Pasted text, prompts, passwords and browsing
  history never leave it; the server only sees which rule fired and how often.
- **Made for Turkish data.** Detectors for T.C. kimlik no, VKN, TR IBAN and card numbers with
  checksums; phishing look-alikes of e-Devlet, Turkish banks and delivery firms; KVKK evidence report.
- **Free to run yourself.** AGPL-3.0, one Linux host with Docker Compose, no user limit.

> **Status: v0.x.** All features below work and are covered by tests (unit, PostgreSQL
> integration, Playwright with the extension loaded on six AI site composers, a full server install
> in CI). The extension is not in the Chrome Web Store or Edge Add-ons yet; organisations install
> the signed package from GitHub Releases. Try it on a pilot group first.

## Get started

**For yourself: no server, no account.** The extension protects your browser with its built-in
policy as soon as it is installed. Click its toolbar icon to choose what is only noticed, warned
about, masked or blocked. Nothing is sent anywhere.

- Chrome Web Store and Edge Add-ons: coming soon.
- Until then: download `scanfend-browser-guard-<version>.zip` from the
  [latest release](https://github.com/korkmazgozC/scanfend-browserguard/releases/latest), unzip it, open `chrome://extensions` (or `edge://extensions`), turn on
  **Developer mode** and click **Load unpacked**. An unpacked extension does not update itself:
  repeat this for each release. The same zip works in **Brave** (`brave://extensions`) and
  **Opera** (`opera://extensions`).
- **Firefox** 140 or later: install the signed `.xpi` from the release when it is listed there; the
  `-firefox.zip` can only be loaded temporarily from `about:debugging` (ADR-0022).

**For your organisation.**

1. **Server:** on a Linux host with Docker and a domain name, run `sudo bash infra/setup.sh`
   ([§6](#6-server-installation)). It generates the secrets, starts the stack and prints the three
   values the extension needs.
2. **Extension:** force-install it with GPO, Intune, Google Admin or a macOS profile
   ([§7](#7-deploying-the-extension)). The signed package installs without the stores on managed
   devices and updates itself.
3. **Policy:** sign in to the admin console at `https://<your domain>/` ([§8](#8-admin-console-user-guide)).

## Contents

1. [What is it?](#1-what-is-it)
2. [What does it protect against?](#2-what-does-it-protect-against)
3. [Privacy: what is and is not collected](#3-privacy-what-is-and-is-not-collected)
4. [Architecture](#4-architecture)
5. [Quick start (developers)](#5-quick-start-developers)
6. [Server installation](#6-server-installation)
7. [Deploying the extension](#7-deploying-the-extension)
8. [Admin console user guide](#8-admin-console-user-guide)
9. [What employees see](#9-what-employees-see)
10. [Security and vulnerability reporting](#10-security-and-vulnerability-reporting)
11. [Repository layout and documents](#11-repository-layout-and-documents)
12. [License and commercial use](#12-license-and-commercial-use)
13. [Contributing](#13-contributing)

### 1. What is it?

Scanfend Browser Guard has three parts:

| Part | What it does |
| --- | --- |
| **Extension** (Chrome / Edge, Manifest V3) | Runs in the employee's browser. All detection and blocking happens here, on the device. |
| **Server** (API + PostgreSQL) | Distributes the organisation's policy to extensions and collects event **summaries**. It never sees content. |
| **Admin console** (web) | IT/security staff edit the policy, monitor events and devices, and download reports. |

Administrators **force-install** the extension through Group Policy (GPO), Intune or the Google
Admin console. Users cannot remove or disable it.

### 2. What does it protect against?

| Protection | Description |
| --- | --- |
| **Data leaks to AI tools (DLP)** | Turkish national ID numbers, tax IDs, TR IBANs, card numbers, bulk email addresses or phone numbers, and secrets (SSH private keys, API keys and tokens; public keys are ignored) pasted, dropped, submitted or uploaded as text, Word, Excel, PowerPoint, OpenDocument, PDF or image files to ChatGPT, Gemini, Copilot, Claude and the other catalogued tools. The action is set per data type: **monitor, warn** (asks for a reason), **mask** or **block**. Text up to 5 MB is scanned in full. For larger text the policy decides (default: block). Office files (also old `.doc` / `.xls`) and PDFs are read on the device; images and scanned PDF pages are read with on-device OCR (Turkish model bundled, nothing downloaded). These files cannot be masked: where the policy says mask, they are blocked (administrators can choose warn or monitor instead). |
| **Data leaks in messaging** | The same rules apply in the **WhatsApp Web** and **Telegram Web** message box (the message box only; the search box and chats are not read). It can be turned off separately in the policy. These events do not count as AI usage. |
| **Phishing** | Sites imitating your corporate sign-in page (Microsoft, Google) are flagged. **Turkey pack:** pages that imitate e-Devlet and other government sites, banks, delivery and e-commerce companies and ask for a password, national ID, card or SMS code are flagged with the brand's name. Blocklisted domains are redirected to the extension's block page before they load. **AiTM proxies:** the real Microsoft or Google sign-in page relayed through another address (Evilginx-style, which defeats MFA) is blocked before a password is typed. |
| **IBAN-change fraud** | In Gmail and Outlook on the web, opening an email that says "our account number has changed" and gives a new IBAN shows a warning; it warns again if the sender's domain looks like one you have corresponded with (e.g. `tedarikcii.com.tr`). Copying the IBAN shows one more reminder. Sender domains are kept only on the device, as digests. |
| **Password reuse** | If the corporate password is typed on an outside site, the field is cleared and the submission stopped. The password is compared only in memory as a one-way hash (PBKDF2) and is never sent anywhere. |
| **ClickFix** | The "verify you are human: press Win+R and paste" trap. Blocked the moment a page tries to write a command to the clipboard. Such instructions on a page are also flagged. |
| **Shadow AI visibility** | Which AI tools are used, and how often, reported as daily counts (PDF). |
| **Extension inventory** | Other browser extensions on devices and their permissions are collected. The 10 riskiest appear in the report. |
| **SIEM export** | Event summaries to your SIEM: HTTPS webhook (signed JSON) and/or Syslog over TLS in CEF format, set up in the console's Integrations tab. |
| **MSSP console** | One sign-in for several customer organisations: tenant switcher and a Customers tab with summary counts only; access per organisation by invitation. |
| **Phishing and ClickFix drills** | A harmless drill started from the console: during the campaign each device sees a fake sign-in window or a fake CAPTCHA once, followed by a short explanation. Results are totals only. |
| **KVKK compliance evidence pack** | A PDF with the technical measures under KVKK Article 12, the policy history and event counts (owners and admins only). |

**Monitor-only mode:** During a trial, DLP only records and never blocks. The phishing blocklist and
ClickFix protection still block.

### 3. Privacy: what is and is not collected

**Never leaves the device:** pasted or typed text, prompts, form and file contents, passwords and
password hashes, full web addresses, browsing history, the detected value itself.

**Events sent to the server** follow a fixed schema (`packages/contracts/src/event.ts`, `.strict()`):

- event type and time;
- the registrable domain (e.g. `example.com`, no path or query);
- the AI tool's catalog key (the server drops keys it does not know);
- the action taken and the channel;
- **counts** of the detected data types;
- the reason a user typed (max. 200 characters), with detected personal data and any run of 8 or
  more digits masked on the device and again on the server;
- file extension and size;
- the extension inventory;
- drills: campaign id, scenario and outcome (no domain).

**Other rules:**

- Events are deleted automatically after 90 days.
- The organisation (employer) is the data controller (GDPR / KVKK). When you self-host, no third
  party receives any data; with a hosted service, its operator is the data processor.
- Privacy policy (also used by the stores): `PRIVACY.md`.

### 4. Architecture

```
 Employee's browser                            Scanfend server (single host, Docker Compose)
┌─────────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────┐
│ Extension                       │ ────────► │ Caddy (TLS, security headers)            │
│  content scripts (in the page)  │  event    │  ├─ /api  → Fastify API (Zod, RLS)       │
│   DLP · phishing · ClickFix     │  summaries│  └─ /     → Admin console (React)        │
│  background (service worker)    │ ◄──────── │ PostgreSQL 16 (row-level security per    │
│   enrol · policy · queue        │  policy   │   tenant, monthly partitions)            │
└─────────────────────────────────┘           │ maintenance (daily: 90-day deletion)     │
                                              └──────────────────────────────────────────┘
```

Details: `docs/ARCHITECTURE.md`.

### 5. Quick start (developers)

Requirements: Node.js 22, pnpm 12, Docker (for integration tests and the stack).

```bash
pnpm install
pnpm build            # all packages (extension: apps/extension/dist)
pnpm lint             # ESLint + security rules + manifest permission gate
pnpm typecheck
pnpm test             # unit + integration (PostgreSQL via Testcontainers)
pnpm test:e2e         # Playwright, Chromium with the extension loaded
pnpm dev:ext          # build the extension in watch mode
```

To try the extension by hand:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Use **Load unpacked** and select `apps/extension/dist`.

Working rules (content never leaves the device, `fetch` in one module only, no `innerHTML`, a new
permission requires an ADR, and so on): `CLAUDE.md`. Before every change,
`pnpm lint && pnpm typecheck && pnpm test` must be green.

### 6. Server installation

The server runs on a single Linux host (2 vCPU, 4 GB RAM is plenty) with Docker Compose. You need
a domain name pointing at the host and ports 80 and 443 open. For console sign-in, create an OIDC
app at Google or Microsoft Entra ID with the redirect URI
`https://<your domain>/api/v1/console/auth/callback`.

```bash
git clone https://github.com/korkmazgozC/scanfend-browserguard.git /opt/sbg && cd /opt/sbg
sudo bash infra/setup.sh --domain guard.example.com --email it@example.com \
     --org "Example Ltd." --admin-email it@example.com --google
```

`infra/setup.sh` writes `infra/.env` with fresh random secrets (it never overwrites an existing
one), builds the console in a container, starts the stack, waits for HTTPS, creates the
organisation, invites you as the console owner and prints `tenantId`, `apiBaseUrl` and a 90-day
`enrollmentToken`. It asks for the OIDC client id and secret (or reads them from
`SBG_OIDC_GOOGLE_*` / `SBG_OIDC_ENTRA_*`). Running it again is safe. Manual steps, upgrades,
backups and restore: `infra/README.md`.

Services:

| Service | Role |
| --- | --- |
| `caddy` | The only public service. TLS (Let's Encrypt), security headers. |
| `api` | Fastify API. |
| `postgres` | Database. |
| `migrate` | Schema updates; runs once at start-up. |
| `maintenance` | Daily maintenance: creates partitions, deletes events older than 90 days. |

**More organisations, the first owner and the first enrolment token** (operator CLI). After the
first owner has signed in, administrators and enrolment tokens are managed in the console
(Admins and Deployment tabs, ADR-0024); the CLI remains for set-up and recovery:

```bash
alias sbg-admin='docker compose -f infra/docker-compose.yml run --rm -T migrate node dist/admin.js'
sbg-admin tenant:create "Example Ltd."                 # self-hosted: unlimited
sbg-admin admin:invite <tenantId> google it@example.com owner
sbg-admin token:create <tenantId> 90
```

A self-hosted tenant has no user limit and no end date. Plans and user limits (ADR-0014:
`tenant:create --trial`, `plan:set`) exist only for running a hosted service.

Backups (`infra/backup.sh`, encrypted and off-site) and restore are also described in
`infra/README.md`.

### 7. Deploying the extension

Step-by-step guide (in Turkish): **`docs/DEPLOYMENT.md`**. Ready-made templates are in `deploy/`:

| Environment | Template |
| --- | --- |
| GPO / Intune (Windows) | `deploy/windows/scanfend-policy.ps1`: force install and configuration for Chrome and Edge |
| Google Admin console | `deploy/google-admin/policy-for-extensions.json` |
| macOS (Jamf, Intune, Kandji) | `deploy/macos/scanfend-browser-guard.mobileconfig` |

The extension receives three values: `tenantId`, `enrollmentToken` and `apiBaseUrl` (https).
Optionally it can also receive `privacyNoticeUrl` (your employee privacy notice).

Until the store listings exist, the templates install the **signed package** from GitHub Releases:

| Extension id | Update URL |
| --- | --- |
| `nboopkbmmaeimchbhnadgfjmaobiobpl` | `https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml` |

The id never changes and browsers fetch new releases themselves. Chrome and Edge install packages
from outside the stores only on managed devices (Active Directory or Entra ID joined, MDM enrolled,
or Chrome Enterprise Core). Background: ADR-0016.

### 8. Admin console user guide

#### 8.1 Sign-in and roles

The console is at `https://<your-domain>/`.

- Sign in with a **Google** or **Microsoft Entra ID** account. Only invited email addresses can
  sign in.
- Sessions last 8 hours. Cookies are HttpOnly, Secure and SameSite=Strict.

| Role | Can see | Can change |
| --- | --- | --- |
| **Owner** | Everything | Policy, administrators, enrolment tokens |
| **Admin** | Everything | Policy, enrolment tokens |
| **Viewer** | Everything except the KVKK evidence pack, the admin list and the Deployment tab | Nothing |

Owners invite, re-role and remove administrators on the **Admins** tab; owners and admins create
and revoke enrolment tokens on the **Deployment** tab, which also shows `tenantId` and `apiBaseUrl`
and the token once, with a ready Windows command line (ADR-0024). The operator CLI
(`admin:invite`, `token:create`) still works.

#### 8.2 Two-step verification (Security tab)

Changing the policy requires a session verified with a second factor. If your identity provider
does not guarantee this (e.g. personal Gmail):

1. Open the **Security** tab. This must be done within 15 minutes of signing in.
2. Scan the QR code with Google Authenticator, Microsoft Authenticator or a similar app.
3. Enter the 6-digit code from the app.
4. Store the **10 recovery codes** you are shown somewhere safe. Each works once.

On later sign-ins you enter a 6-digit code before changing the policy. If you lose your phone, use
a recovery code. If all are lost, the operator reset procedure is in `infra/README.md`.

#### 8.3 Events

Recent events: DLP (monitored, warned, warning overridden, masked, blocked), phishing, password
reuse, ClickFix, IBAN fraud warnings, extension inventory and errors. You can filter by event type.
The reason typed by a user who overrode a warning appears here. For messaging events the "Site"
column shows the app's domain (e.g. `web.whatsapp.com`). Content never appears, because it never
reaches the server. Drill events are not listed here (see 8.10).

#### 8.4 Devices

For each enrolled device you see:

- its status and when it was last seen;
- browser, extension version and operating system;
- enrolment date.

A device with no heartbeat for 72 hours shows **red**. This may mean the extension was removed or
the device is off.

#### 8.5 Extensions

Browser extensions installed on the devices, collected once a day. Each row shows the name, id,
version, install type, permissions, how many devices have it, and a 0-100 risk score. The score is
computed on the server from permissions and install type: **70 and above is High** (red), **40 and
above Medium**. The riskiest are listed first. No extension content or browsing data is collected.

#### 8.6 Policy

| Setting | Description |
| --- | --- |
| **Mode** | `Enforce` (normal) or `Monitor only` (trial: DLP records but does not block) |
| **DLP: action per data type** | Separately for national ID, tax ID, IBAN, card, bulk email, bulk phone, secret keys and tokens: Monitor / Warn / Mask / Block |
| **DLP: files that cannot be masked** | Images, PDFs and Office files where a type is set to Mask: Block (default) / Warn / Monitor |
| **DLP: text over 5 MB** | Large text that cannot be fully scanned: Block (recommended) or Warn |
| **DLP: messaging apps** | Apply the same rules in WhatsApp Web and Telegram Web (on by default) |
| **Allowed AI tools** | Tools your organisation has approved. DLP still runs; they show as "allowed" in the report. |
| **Password protection** | Corporate sign-in (IdP) domains and extra domains where the password may be used |
| **Phishing** | Blocklist on/off; relayed sign-in page (AiTM): Block (default) / Warn |
| **ClickFix** | On/off; Warn or Block |
| **IBAN-change fraud** | Web mail warning on/off |
| **Phishing and ClickFix drill** | Choose scenarios and a duration (1–14 days), then **Start campaign**; end an active one with **Stop campaign** (see 8.10) |

Saving creates a new version, and extensions pick it up within minutes. If two administrators edit
at the same time, the second one is warned and the latest version is reloaded. Every change is
written to a tamper-evident audit log (hash chain).

#### 8.7 Report (Shadow AI Report)

Choose a date range (up to 90 days) and download a PDF in Turkish or English. The report contains:

- the number of devices covered;
- usage counts per AI tool;
- allowed versus unapproved tools;
- DLP event summaries;
- the 10 riskiest browser extensions.

It contains numbers only, no content. It works well together with `Monitor only` mode during a
trial.

#### 8.8 KVKK compliance evidence pack

The second card on the Report tab; only **owners** and **admins** see it. The period defaults to
the last 30 days (up to 90). The Turkish or English PDF contains:

1. **Technical measures:** each protection, the KVKK measure area it supports, its state at the end
   of the period and its event count;
2. **Policy history:** changes in the period (version, date, changed sections, email of the admin
   who made it) and the audit log hash chain verification result;
3. **Event summary:** data type × action and totals for the other protections (counts only);
4. **Coverage and data minimisation:** device health and a statement of what the product never
   collects.

It is not legal advice. Every download is written to the audit log.

#### 8.9 Audit log

A tamper-evident record of console and server operator actions: sign-ins, two-step verification,
policy changes, report downloads, invitations and enrollment token actions. Each entry shows the
time, who did it, the action and a short detail. Entries are linked by a hash chain that the
server verifies every time the page opens. If the chain is broken (an entry was altered in the
database) a red alert is shown. All roles can view it.

#### 8.10 Drills

1. **Policy** → **Phishing and ClickFix drill**: choose the scenarios (fake sign-in window, ClickFix
   fake CAPTCHA) and the duration, click **Start campaign**, then **Save** (two-step verification
   required).
2. During the campaign each device sees the drill **once**, at a random moment on an ordinary site.
   It never appears on AI tools, messaging, web mail, identity provider pages or trusted sites such
   as banks and e-Devlet.
3. The drill is harmless: the sign-in fields are read-only (nothing typed exists) and nothing is
   copied to the clipboard. Clicking a field, the "Verify" button or the Windows key counts as
   "fell for it"; closing or Esc counts as "noticed".
4. The **Drills** tab shows device counts and shares per campaign and scenario: shown, fell for it,
   noticed, no reaction. Who fell for it is neither recorded nor shown.

### 9. What employees see

- **On first install** a welcome page explains what the extension does, what it collects and what
  it does not. If your organisation provided a link, the privacy notice is there too.
- **Block:** a "Sensitive data blocked" card. The content is not pasted or sent.
- **Warn:** the card asks for a reason. If the user enters one and clicks "Continue", the content
  goes through and the action is recorded.
- **Mask:** personal data is pasted with `*` in its place.
- **Phishing / blocklist:** the extension's block page opens instead of the site. For Turkish
  brand look-alikes the card names the brand and the kind of page (e.g. "Possible fake delivery
  page").
- **ClickFix:** a "Suspicious command blocked" card. The command never reaches the clipboard.
- **IBAN change:** a warning card on the opened email, and one more reminder when the IBAN is copied.
- **Messaging:** DLP cards in the WhatsApp/Telegram message box ("… cannot be sent via WhatsApp").
- **Drill:** a fake window once, then a "This was a security drill" explanation.

Cards are shown in a layer isolated from the page. The page cannot read or change them.

### 10. Security and vulnerability reporting

- Security principles and threat model: `docs/SECURITY.md`.
- Latest pre-release security review (findings, ZAP results, hostile-page tests):
  `docs/SECURITY-REVIEW-S4-07.md`.
- CI runs these on every change: gitleaks, ESLint security rules, Semgrep, CodeQL, OSV-Scanner,
  Trivy, SBOM and the manifest permission gate. Releases also run OWASP ZAP and a reproducible
  build check.
- To report a vulnerability, see [`SECURITY.md`](SECURITY.md) (private reporting on GitHub). The
  target for a critical fix is 72 hours.

### 11. Repository layout and documents

```
apps/extension     Extension (MV3): content scripts, background, warning UI, e2e tests
apps/api           API (Fastify), operator CLI, daily maintenance
apps/console       Admin console (React + Vite)
packages/contracts Shared Zod schemas (event, policy, console)
packages/detectors-tr  National ID / tax ID / IBAN / card detectors
packages/ai-catalog    AI tool catalog
packages/db        SQL migrations (RLS)
infra/             Docker Compose, Caddy, backups, ZAP rules
deploy/            GPO / Intune / Google Admin / macOS templates
docs/              PRD, architecture, security, detectors, roadmap, ADRs, store, deployment
test/malicious-pages  Hostile test pages
```

| Document | Contents |
| --- | --- |
| `docs/PRD.md` | Product requirements |
| `docs/ARCHITECTURE.md` | Architecture, API endpoints, tables, event and policy schemas |
| `docs/SECURITY.md` | Security rules, threat model, CI gates |
| `docs/DETECTORS.md` | Detectors and test vectors |
| `docs/ROADMAP.md` | Roadmap and acceptance criteria |
| `docs/DEPLOYMENT.md` | Deployment guide |
| `docs/MANUAL-TEST.md` | Manual test scenarios for the installed extension (in Turkish) |
| `docs/adr/` | Architecture decisions |
| `docs/store/` | Store texts, privacy policy, screenshots |
| `infra/README.md` | Server installation, maintenance, backups |

### 12. License and commercial use

Scanfend Browser Guard is free software under the **GNU Affero General Public License v3.0**
([`LICENSE`](LICENSE)).

- **Use it in your organisation for free:** install the server, deploy the extension, change the
  code. There is no user limit and no licence fee.
- **If you offer a modified version to others over a network** (for example as a hosted service),
  the AGPL requires you to publish your changes under the same licence.
- **Commercial licence:** if you want to embed it in a closed product or run it as a service
  without the AGPL obligations, a separate commercial licence is available from the maintainer.
- **Hosted service:** if you would rather not run the server yourself, a hosted option is planned.

For a commercial licence or the hosted service, open an issue titled "Commercial licence" or contact
the maintainer through the [GitHub profile](https://github.com/korkmazgozC).

The name "Scanfend" and its logo are not covered by the AGPL; a fork must use a different name.
The software comes without warranty (AGPL §15–16).

### 13. Contributing

Issues and pull requests are welcome: see [`CONTRIBUTING.md`](CONTRIBUTING.md). Security problems
go through [`SECURITY.md`](SECURITY.md), not public issues.
