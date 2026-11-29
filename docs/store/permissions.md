# İzin gerekçeleri ve gizlilik uygulamaları / Permission justifications and privacy practices

Chrome Web Store geliştirici panosunun "Gizlilik uygulamaları" sekmesine ve Edge Partner
Center'ın "Properties" adımına aynen girilecek metinler. Mağaza İngilizce metin istediği için
cevaplar İngilizcedir. İzin listesi `apps/extension/manifest.json` ile aynıdır; liste değişirse
CI durur (`scripts/check-manifest-permissions.mjs`).

## Single purpose

Scanfend Browser Guard protects the browser from personal-data leaks to AI tools, phishing and
ClickFix attacks, on the device. Individuals set the protection on the options page; organisations
set it centrally through managed policy.

## Permission justifications

| Permission | Justification |
| --- | --- |
| `storage` | Stores the protection settings chosen on the options page, or the organisation's policy, the phishing blocklist, the device enrolment and a short queue of pending events locally. Also reads the administrator-provided managed configuration (`storage.managed`). |
| `alarms` | Wakes the service worker once a minute to refresh the policy, send the heartbeat and flush queued events. Manifest V3 service workers cannot keep timers otherwise. |
| `management` | Builds the inventory of installed extensions (id, name, version, permissions, install type) so administrators can find risky extensions. It never enables, disables or removes other extensions. |
| `declarativeNetRequest` | Redirects addresses on the organisation's phishing blocklist to the extension's block page before the page loads. |
| `offscreen` | Runs on-device text recognition (OCR, bundled Tesseract WebAssembly) on images the user uploads or pastes into an AI tool, so national ID numbers, IBANs and card numbers in screenshots and scans can be detected. The image never leaves the device; the document is closed after two idle minutes. |
| `identity`, `identity.email` | Reads the signed-in profile's email address (`chrome.identity.getProfileUserInfo`) once at enrolment so administrators can tell devices apart in the console. No OAuth token is requested. |
| Host permission `<all_urls>` | The content scripts must run on every site: AI tools change domains often and new ones appear; phishing pages and ClickFix pages can be on any domain. All detection runs locally in the page; page content is never sent anywhere. |

## Remote code

No. All JavaScript and WebAssembly is packaged in the extension. CSP:
`script-src 'self' 'wasm-unsafe-eval'; object-src 'none'`. `'wasm-unsafe-eval'` only allows
compiling the bundled OCR engine (Tesseract); no `eval`, `new Function` or remote scripts
(lint-enforced).

## Data usage (CWS checkboxes)

Installed by an individual (no managed configuration) the extension collects nothing and makes no
network calls. The answers below describe organisational use, where the organisation's own server
receives the data; the extension's publisher never receives any.

| Data type | Collected? | Note |
| --- | --- | --- |
| Personally identifiable information | **Yes** | Work email address of the managed browser profile, at enrolment. |
| Health information | No | |
| Financial and payment information | No | Card numbers and IBANs are detected locally; only a count leaves the device, never the value. |
| Authentication information | No | Passwords and password hashes are never collected. |
| Personal communications | No | Pasted text and messages are never collected. |
| Location | No | |
| Web history | No | Only the registrable domain (eTLD+1) of the site where a security event happened, never full URLs or history. |
| User activity | **Yes** | Security events (type, time, domain, action taken, counts of detected data types), daily AI-tool usage counts, the reason a user types when overriding a warning. |
| Website content | No | |

Certifications to tick:
- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

Data goes only to the organisation's own Scanfend server (`apiBaseUrl` in the managed
configuration) over HTTPS.

Privacy policy URL (both stores):
`https://github.com/korkmazgozC/scanfend-browserguard/blob/main/PRIVACY.md`

## Edge Add-ons

- Category: Productivity.
- Privacy policy URL: same as Chrome.
- "Does your extension access, collect or transmit personal information?" **Yes** (same table).
- Testing notes for certification: "Without managed configuration it runs with the built-in
  default policy and makes no network calls. To see DLP: open chatgpt.com and paste
  `4969653287101221` (a generated test card number) into the prompt box; a block card appears. Click
  the toolbar icon to open the settings, set 'Card number' to 'Warn', save and reload the page:
  pasting the same number now asks for a reason."
