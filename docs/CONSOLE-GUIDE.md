# Admin console guide

**English** · [Türkçe](KONSOL-KILAVUZU.md)

How IT and security staff use the Scanfend Browser Guard admin console, and what employees see in the browser. Installation: [README](../README.md#deployment) and [`DEPLOYMENT.md`](DEPLOYMENT.md).

## 1. Sign-in and roles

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

## 2. Two-step verification (Security tab)

Changing the policy requires a session verified with a second factor. If your identity provider
does not guarantee this (e.g. personal Gmail):

1. Open the **Security** tab. This must be done within 15 minutes of signing in.
2. Scan the QR code with Google Authenticator, Microsoft Authenticator or a similar app.
3. Enter the 6-digit code from the app.
4. Store the **10 recovery codes** you are shown somewhere safe. Each works once.

On later sign-ins you enter a 6-digit code before changing the policy. If you lose your phone, use
a recovery code. If all are lost, the operator reset procedure is in `infra/README.md`.

## 3. Events

Recent events: DLP (monitored, warned, warning overridden, masked, blocked), phishing, password
reuse, ClickFix, IBAN fraud warnings, extension inventory and errors. You can filter by event type.
The reason typed by a user who overrode a warning appears here. For messaging events the "Site"
column shows the app's domain (e.g. `web.whatsapp.com`). Content never appears, because it never
reaches the server. Drill events are not listed here (see §10).

## 4. Devices

For each enrolled device you see:

- its status and when it was last seen;
- browser, extension version and operating system;
- enrolment date.

A device with no heartbeat for 72 hours shows **red**. This may mean the extension was removed or
the device is off.

The list starts with the devices in the worst state and loads 100 at a time; **Load more** fetches
the next page. The summary numbers at the top cover all devices of the organisation.

## 5. Extensions

Browser extensions installed on the devices, collected once a day. Each row shows the name, id,
version, install type, permissions, how many devices have it, and a 0-100 risk score. The score is
computed on the server from permissions and install type: **70 and above is High** (red), **40 and
above Medium**. The riskiest are listed first. No extension content or browsing data is collected.

## 6. Policy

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
| **Phishing and ClickFix drill** | Choose scenarios and a duration (1–14 days), then **Start campaign**; end an active one with **Stop campaign** (see §10) |

Saving creates a new version, and extensions pick it up within minutes. If two administrators edit
at the same time, the second one is warned and the latest version is reloaded. Every change is
written to a tamper-evident audit log (hash chain).

## 7. Report (Shadow AI Report)

Choose a date range (up to 90 days) and download a PDF in Turkish or English. The report contains:

- the number of devices covered;
- usage counts per AI tool;
- allowed versus unapproved tools;
- DLP event summaries;
- the 10 riskiest browser extensions.

It contains numbers only, no content. It works well together with `Monitor only` mode during a
trial.

## 8. KVKK compliance evidence pack

The second card on the Report tab; only **owners** and **admins** see it. The period defaults to
the last 30 days (up to 90). The Turkish or English PDF contains:

1. **Technical measures:** each protection, the KVKK measure area it supports, its state at the end
   of the period and its event count. The state is read from the policy in force at the end of the
   period; policies saved before 0.8.5 have no history, so for those periods today's policy is
   printed and the document says so;
2. **Policy history:** changes in the period (version, date, changed sections, email of the admin
   who made it) and the audit log hash chain verification result;
3. **Event summary:** data type × action and totals for the other protections (counts only);
4. **Coverage and data minimisation:** device health and a statement of what the product never
   collects.

It is not legal advice. Every download is written to the audit log.

## 9. Audit log

A tamper-evident record of console and server operator actions: sign-ins, two-step verification,
policy changes, report downloads, invitations and enrollment token actions. Each entry shows the
time, who did it, the action and a short detail. Entries are linked by a hash chain that the
server verifies every time the page opens. If the chain is broken (an entry was altered in the
database) a red alert is shown. All roles can view it.

## 10. Drills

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

## 11. What employees see

- **On first install** a welcome page explains what the extension does, what it collects and what
  it does not. If your organisation provided a link, the privacy notice is there too.
- **What was sent:** on the extension's settings page (the toolbar icon) the employee sees the
  latest 200 records this browser sent to the organisation's server, exactly as sent (ADR-0028).
  This table cannot be switched off from the console.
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
