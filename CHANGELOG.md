# Changelog

All notable changes to this project are listed here. Versions follow
[Semantic Versioning](https://semver.org/); 0.x releases are pre-releases.
Release notes with download instructions: `docs/releases/`.

## [Unreleased]

### Changed

- Detectors: the card scan validates only prefixes that have a card length, so text made of many short digit groups is scanned faster. Results are unchanged.

## [0.9.2] - 2026-12-22

### Changed

- Extension, password protection in a managed browser (ADR-0031): the sign-in password typed on another site is no longer refused outright. On a site that does not look like phishing the card now lets the user keep using the password there; the site is remembered on the device and the choice is reported as a `password_reuse` event with the action `warn_override`. The default button still clears the password. An administrator who wants the old behaviour selects **Block** under password protection in the console (new optional policy field `password.reuse`). Pages that look like phishing, and fields inside frames, are blocked as before. No new permission or event field. Extensions before this version always block, and they reject a policy that sets Block and keep their last policy until they update.

## [0.9.1] - 2026-12-10

### Fixed

- Console, Devices: the extension and browser versions no longer stay at the values from the day a device enrolled (ADR-0030). The extension now reports both with every event batch in two request headers (`x-sbg-ext-version`, `x-sbg-browser-version`), and the server updates the device row. The same two values were already sent at enrolment; the event schema, permissions and endpoints are unchanged. A device corrects itself within a minute of updating to this version; a server that does not know the headers ignores them.

## [0.9.0] - 2026-12-10

### Added

- Server: optional national malicious-domain list (ADR-0029). With `SBG_INTEL_TR_NATIONAL=true` in `infra/.env` the new `intel` service fetches the domain list of T.C. Siber Güvenlik Başkanlığı (formerly USOM) once a day over HTTPS, and devices receive the newest entries (default: the last 180 days, at most 45,000) through the existing blocklist endpoint. Off by default; the extension is unchanged and never contacts the source; only a date filter leaves the server. A tenant's own entries are always kept; `gov.tr` names, common sign-in providers, the server's own host, each tenant's identity-provider hosts, bare registry suffixes and bare hosting platforms are never blocked by this list. An operator that serves the list to other organisations should read the source's terms first (see the ADR). Migration 0016.
- Extension, Turkish brands: logos are recognised by their shape. Pictures above the sensitive field are reduced on the device to a 16×16 brightness grid and compared with the grids of official logos (e-Devlet, İş Bankası, Garanti BBVA, Akbank, Yapı Kredi, VakıfBank, PTT, Yurtiçi Kargo, Aras Kargo, Hepsiburada); only the grids ship, nothing is fetched. A bank or public service logo above the field, with the wording of these scams, warns even when the brand is in neither the title nor the host; cargo and marketplace logos only support a name; two brands' logos (a checkout that lists banks) count for nobody.
- Releases: every release file carries signed build provenance (SLSA, GitHub artifact attestations). `gh attestation verify <file> --repo korkmazgozC/scanfend-browserguard` shows that a download was built by the CI workflow from this repository at that tag.
- Extension (managed): the settings page shows what this browser sent to the organisation's server: the latest 200 events exactly as sent, and those still waiting (ADR-0028). The list is kept on the device, is readable only by the extension's own pages and cannot be switched off by the organisation. No new permission, network call or event field.
- Server: installation with the organisation's own TLS certificate, for servers the internet cannot reach (ADR-0027). `infra/setup.sh --tls-cert <chain.pem> --tls-key <key.pem>` checks the files (the key belongs to the certificate, the name matches, not expired), installs them readable by root only and verifies that the server presents them. The same command renews. Let's Encrypt stays the default. The server still needs outbound access to download images during installation and to reach Google or Microsoft for console sign-in.

### Changed

- API: the policy carries the real blocklist version, so extensions download the blocklist only when it changes instead of on every policy poll. After the upgrade every device fetches its policy once more.

## [0.8.5] - 2026-12-10

### Fixed

- Extension, ClickFix: a download-and-run command counts as shown on the page only when a person can read it in the window. Text that is off screen, far below, transparent, tiny, in the background colour, clipped or under another element no longer counts, and neither does a command printed next to a "verify you are human" check.
- Extension, look-alike sign-in pages: a copy that shows the brand only as a logo (no brand in any word or attribute) is caught. Microsoft and Google marks are recognised by their four colours, from inline SVG and from images the page itself loaded; nothing is fetched.
- Extension, on-premises Outlook: a form counts as the organisation's own only when it posts to `/owa/auth.owa` on the same host and returns to the same host.
- Extension: customer-content parts of provider domains (`*.core.windows.net`, `*.cloudapp.azure.com`, `sites.google.com`) are no longer official sign-in hosts. Amazon's hosting domains (`amazonaws.com`, `amazoncognito.com`) are no longer official hosts for Turkish brands.
- Extension, Turkish brands: a host that spells a brand as its own word needs no second sign when the page asks for a card, identity number or SMS code. Official domains were verified against live evidence (bank sites, certificates, BDDK and TÖDEB lists); `ykyatirim.com.tr`, `dhlecommerce.com.tr`, `denizyatirim.com` and three Amazon country sites were added.
- Extension, invoice fraud in web mail: "from now on pay into this account" and "do not use the old account" are change announcements too. The first mail with an IBAN from a sender that has the name of a known sender under another ending (firma.com.tr / firma.co) shows a card once; the sender is then learned as before.
- Extension, password protection: password fields inside closed shadow roots are protected. On the identity provider the form's own submit button always counts as a sign-in, whatever its label.
- Detectors: a connection string whose password is the word `password`, `secret` or `changeme` is a placeholder only next to a host no real server has (`db`, `localhost`, `db.example.com`, `<host>`); on a real host name or address it is reported.
- Dependencies: minimatch 11.0.12 (GHSA-3924-r96c-gp9w, development tooling only).
- API, SIEM export: events are exported in the order they were stored (`ingest_seq`), so a slow ingest can no longer be skipped; the 30-second wait is gone. A failed or timed-out read now counts as a failure and backs off.
- API, KVKK evidence pack: prints the policy that was in force at the end of the period (new `policy_history` table); packs for periods before this release keep the note.
- Console: the device list loads in pages instead of stopping at 500.

### Added

- Operator-only tenant erasure for KVKK erasure requests and the end of a contract: `infra/erase-tenant.sh` (ADR-0025). The API role cannot call it; the audit log stays append-only for everyone else.

### Changed

- The SIEM worker no longer receives the master key: a one-shot `siem-key` service derives the one key it needs (ADR-0026). `docker compose up -d --build` is enough on an existing installation.
- Migrations 0013 to 0015 run on start. 0015 rewrites every `events` row once: expect a pause on a large table and take a backup first. Ingest of one organisation is now stored one batch after another.

## [0.8.4] - 2026-12-10

### Fixed

- Dependencies: preact 11.3.0, tldts 7.6.4 and the development tooling group.
- Console: a slow answer for an earlier filter can no longer replace the list of the current one (events, devices). Heartbeat is no longer offered as an event filter.
- CI: every GitHub Action is pinned to a commit (the tag is kept as a comment; Dependabot updates both).
- Extension: password, DLP and clipboard protection also run in frames without an address of their own (about:blank, srcdoc) and for password fields inside web components. The look-alike sign-in check runs again when a page draws its form late.
- Extension: a second warning card waits for the first instead of answering it for the user, and a card ignores key presses in its first 0.4 seconds (the Enter that submitted the form). On the identity provider, "show password", "forgot password" and buttons of another form no longer record the typed value as the corporate password.
- API: heartbeats are no longer stored as events (the device's last-seen time is still updated); migration 0012 removes the stored ones. They made up almost all rows and slowed reports and the SIEM export.
- API: AI usage totals (who used which tool on which day) are deleted after 90 days by the daily job, like events. Reports can no longer be requested for a period older than that.
- API: enrollment is rate limited on failed attempts (10 a minute per address) instead of on every request, so a roll-out behind one address is not refused; a wide limit of 300 a minute bounds the rest.
- API: two first policy saves at the same moment no longer overwrite each other; the second gets a conflict.
- API: the event list no longer ends early when a stored row cannot be read. A late, older extension inventory no longer replaces a newer one. Extensions of revoked devices are left out of the inventory, and the report counts every high-risk extension, not the first ten. User counts ignore the case of e-mail addresses.
- Console: a viewer sees what the audit log recorded but not the admins' e-mail addresses or roles (ADR-0024). The KVKK evidence pack says so when the policy was changed after the period it covers. `/login?error=constructor` no longer breaks the page.
- SIEM export waits 30 seconds (was 10) before reading new events, so a slow write is not skipped.
- Extension: block list rules come back when phishing protection is switched off and on again without a new list version. Hardening: the extension's local storage is closed to content scripts.
- Extension: pressing Enter in a sign-in form before the password check had answered swallowed the key press; the form is now submitted once the password is known to be clean. A held sign-in is released after 5 seconds if the check never answers. An open tab asks for the policy again when the user returns to it.
- Extension (managed): a browser enrolls once even when several parts ask at the same moment (each request used to register another device), and a failed enrollment waits longer after each attempt instead of retrying on every alarm. Moving to another organisation or server drops the old queue and policy. When the queue is full, heartbeats are dropped before real events.
- Detectors: the digit groups inside a spaced IBAN are no longer also reported as a card (about 5% of IBANs, which turned a warning into a block). Image file names such as `logo@2x.png` are not e-mail addresses. Connection strings with a placeholder password and the documentation sample access key are not secrets.
- Extension (web mail): the invoice-fraud warning no longer fires on everyday accounting mail ("güncel hesap ekstreniz", "account information was updated", a negated "değişmemiştir"). A sender with the same name under another suffix (firma.com / firma.com.tr) is new, not a look-alike, and is remembered; free mail providers are not look-alikes of each other.
- Extension: fewer false phishing warnings. A brand name next to a password box no longer warns on its own (on-premises Outlook, AD FS, intranet and university sign-in pages); the brand must be claimed in the title, a heading or a logo and the page must copy the genuine page or bait for the password. Bank group domains, Amazon country sites, Microsoft national clouds and Entra External ID are official hosts. Forum threads, news and coupon pages that name a Turkish brand no longer warn. On the measurement set false warnings fell from 15 of 33 ordinary pages to 0, with all 22 phishing pages still caught (`docs/TESPIT-OLCUMU.md`).
- Extension: the ClickFix guard no longer blocks ordinary copying. A text that merely names PowerShell, certutil or iex, and an install command printed on the page (`irm … | iex`, `curl … | sh`), can be copied. Encoded or hidden-window commands, script hosts fetching from the network and download-and-run commands the page does not show are still blocked (ADR-0008, addendum).
- Extension: the on-page ClickFix warning needs a human-check pretext and the three steps close together; help articles about Win+R and Ctrl+V no longer warn.
- Extension (personal use): a site where you keep using a reused password is now remembered in its own list. It no longer enters the allowed domains, which also switched the phishing checks off for that site. The list is shown on the settings page.
- Extension: typing a blocked password again shows the card again instead of leaving a form that does not submit.

## [0.8.3] - 2026-12-09

### Fixed

- Extension (personal use): a sign-in on an ordinary site with the same password as the Google or Microsoft sign-in could not be completed. The card now offers to keep using the password on that site; the site is added to the allowed list. Not offered on a page that looks like a fake sign-in page, and never in a managed browser (ADR-0015).
- Extension: the first password captured on a sign-in page could be stored twice, once with a salt that was then replaced; the salt is now created once.

## [0.8.2] - 2026-12-03

### Fixed

- Extension: the look-alike sign-in check no longer warns on ordinary sites whose own log-in form sits next to "sign in with Google/Microsoft" buttons, a reCAPTCHA notice, store badges or a partner footer. A brand named only in a button is weak evidence; shared-document lures are a new signal. Measured on a new page corpus: false alarms 9/18 to 0/18, catch rate unchanged at 19/19 (docs/TESPIT-OLCUMU.md).
- Extension: rich-text pastes and drops are read by a small text extractor instead of DOMParser; nothing from the pasted HTML is parsed into a document.

### Changed

- Dependencies: tldts 7.6.3, development tooling updates, actions/download-artifact v8 in the release job.
- Documentation: README rewritten in English and Turkish; the admin console guide moved to docs/CONSOLE-GUIDE.md and docs/KONSOL-KILAVUZU.md.

## [0.8.1] - 2026-12-02

### Security

- Pentest finding BG-001 (low): a device that holds its secret could skip the extension and store
  free text in event fields. The server now applies the extension's rules again: the override
  reason is masked with the shared `redactReason` (detected personal data and any run of 8 or more
  digits, checksum or not), an `aiTool` key outside the server's catalog is dropped, and `aiTool`
  and `errorCode` accept only code characters (`/^[A-Za-z0-9_.:-]{1,64}$/`). The extension
  normalises its own error codes to the same set. Events already stored are not rewritten.
- Code review of the API after the pentest:
  - dlp/ai_usage events keep only catalog (or messaging) domains, ai_usage events without a catalog
    tool are rejected, extension names are masked like a reason and `fileMeta.ext` accepts only
    letters and digits (the extension strips other characters).
  - The audit log page verifies the hash chain once a minute per tenant instead of on every page.
  - Removed admins keep their e-mail in audit, policy history, KVKK pack and SIEM settings
    (migration 0011, `former_admins` + `admin_emails` view).
  - Entra: an e-mail with `xms_edov=false` is refused and guest UPNs (`#EXT#`) are not used to
    claim an invite.
  - With `SIEM_ALLOW_PRIVATE_NETWORKS=true`, network error codes are shown to tenants as
    `connect_failed` (detail only in the server log).
  - Device requests signed before the API process started are refused (no replay after a restart).
- Code review of the extension:
  - Password reuse: only a password the user typed, pasted or had autofilled by the browser is
    checked. A page could set a value with a script, fire an input event and see from the cleared
    field whether its guess was the corporate password. Each tab may also ask for at most 20 checks
    a minute (`pw_rate_limited` error event).
  - DLP: approving a warning covers the approved values only. Before, approving one TCKN let
    another TCKN of the same count through without a warning.
  - DLP: a paste or drop that carries only rich text (`text/html`) is scanned too.
  - Tabs that open the same AI tool at once count as one visit in the AI usage report.
  - The extension's message schema accepts only the file extensions the event contract accepts.

## [0.8.0] - 2026-12-01

### Added

- Console management of administrators and enrolment tokens (ADR-0024). New **Admins** tab
  (owners and admins see e-mail, sign-in provider, role, invited/active, 2FA and last sign-in;
  owners with an MFA session invite, change roles and remove) and **Deployment** tab (tenantId,
  apiBaseUrl, enrolment tokens with the number of devices enrolled; owners and admins create a
  1–365 day token, shown once with copy buttons and a filled Windows script command line, and
  revoke it). Role changes and removals sign the person out of that organisation at once and
  removal deletes their 2FA; an organisation always keeps an owner (row locks, race-tested) and
  owners cannot change or remove themselves. Writes check Origin and MFA, are rate limited per
  admin and audited with the CLI's action names. New permissions `admins:read`, `tokens:read`,
  `tokens:write`. The operator CLI stays for set-up and recovery. No migration.

### Security

- The API image no longer contains npm, npx, corepack or yarn (only `node dist/*.js` runs), which
  removes their bundled dependencies from the image (cross-spawn, CVE-2026-137199, reported by
  Trivy).

## [0.7.0] - 2026-11-30

### Added

- AiTM proxy detection (ADR-0020): the real Microsoft or Google sign-in page relayed from another
  host (Evilginx-style) is recognised by the page's own bootstrap data and blocked before a
  password is typed. Policy `phishing.aitm` (console and options page) can switch it to a warning.
  Extensions before 0.7.0 reject a policy that sets it and keep their previous policy.
- SIEM export (ADR-0021): event summaries go to an HTTPS webhook (JSON batches, HMAC-SHA256
  signed) and/or Syslog over TLS in CEF format. Configured per organisation in the console's new
  Integrations tab (owner/admin, MFA, audited; test send; secret shown once). Delivered by a new
  `siem` compose service, at least once, with back-off. Targets on private networks need
  `SIEM_ALLOW_PRIVATE_NETWORKS=true`; connections are pinned to the checked address. Migration 0009.
- Firefox (140 ESR and later), Brave and Opera (ADR-0022). The Firefox build is derived from the
  same sources (`build.mjs --browser=firefox`), checked with `web-ext lint` in CI and released as a
  zip; a signed `.xpi` with `updates-firefox.json` is added when the AMO API keys are configured.
  OCR runs in a frame of the Firefox background page, which has no offscreen API. Brave is
  supported by the Windows policy script; Opera supports personal use only.
- MSSP multi-tenant console (ADR-0023): one sign-in identity can administer several
  organisations. A tenant switcher in the header and a Customers tab with per-customer summaries
  (plan, seats, 7-day event counts). Switching issues a fresh session, never carries a TOTP
  step-up or extends the session, and is audited in both organisations. Access is still granted
  per organisation by invitation (operator CLI). Migration 0010.

## [0.6.0] - 2026-11-30

### Added

- Policy: `dlp.unmaskableFiles` (console and options page: "Files that cannot be masked"). Where
  a data type is set to mask, images, PDFs and Office files, which cannot be masked, are blocked
  by default; administrators can choose warn or monitor instead (ADR-0019). Extensions before
  0.6.0 reject a policy that sets it and keep their previous policy.

## [0.5.0] - 2026-11-29

### Added

- PDF files, legacy Word and Excel files (`.doc`, `.xls`) and images (`.png`, `.jpg`, `.gif`,
  `.webp`, `.bmp`, `.avif`, and screenshots pasted from the clipboard) uploaded to AI tools are
  read on the device (ADR-0019). Images and scanned PDF pages go through on-device OCR (bundled
  Tesseract with the Turkish model; nothing is downloaded). Like Office files they cannot be
  masked: where the policy says mask, they are blocked.

### Changed

- New permission `offscreen` and `'wasm-unsafe-eval'` in the extension pages' CSP, both for the
  OCR engine. The package grows from about 0.6 MB to about 7.5 MB.

## [0.4.0] - 2026-11-29

### Added

- Word, Excel, PowerPoint and OpenDocument files (`.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`,
  `.odp`, up to 20 MB) uploaded to AI tools are read on the device and scanned like text
  (ADR-0018). They cannot be masked: where the policy says mask, they are blocked.

### Changed

- API: one invalid event no longer rejects the whole batch. Events are checked one by one; an
  invalid one is acknowledged and skipped, and count keys of data types the server does not know
  yet (sent by a newer extension) are dropped while the rest of the event is kept. The response
  adds `rejected`.

## [0.3.0] - 2026-11-29

### Added

- Secret detector (ADR-0017): SSH and other private keys, PuTTY key files, AWS, GitHub, GitLab,
  Slack, Google, Stripe and `sk-` API keys, JWTs and URLs with a password pasted into AI tools.
  Public keys and certificates are ignored. Default action: warn, also under policies saved before
  this type existed.

### Changed

- Warning cards say "sensitive data" instead of "personal data".
- Organisations: update the server before or together with the extension; an older server
  rejects a whole event batch that counts secrets, and the extension drops such a batch.

## [0.2.0] - 2026-11-29

### Added

- Settings page for personal use: per data type monitor, warn, mask or block, and the other
  protections on or off; read-only in a browser managed by an organisation (ADR-0015).
- Signed CRX3 package with a fixed extension id (`nboopkbmmaeimchbhnadgfjmaobiobpl`) and an update
  manifest on GitHub Releases, for force-installation without the stores (ADR-0016).
- `infra/setup.sh`: one-command server setup; a CI job installs the stack with it and enrolls a
  device.
- `PRIVACY.md`: privacy policy for personal and organisational use; store submission guide.

### Changed

- Without managed configuration no events are kept (previously queued locally).
- Warning and welcome texts no longer assume a company.
- Deployment templates install the signed package by default; `-Source Store` for store ids.
- Only `-`-suffixed tags are published as pre-releases.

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

[0.2.0]: https://github.com/korkmazgozC/scanfend-browserguard/releases/tag/v0.2.0
[0.1.0]: https://github.com/korkmazgozC/scanfend-browserguard/releases/tag/v0.1.0
