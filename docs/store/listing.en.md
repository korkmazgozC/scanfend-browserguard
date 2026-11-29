# Store listing — English

**Name:** Scanfend Browser Guard

**Category:** Productivity → Tools (Edge: Productivity)

**Short description (≤132 chars):**
Stops personal-data leaks to AI tools, phishing and ClickFix attacks in the browser, on the device.

**Long description:**

Scanfend Browser Guard is a free, open-source protection extension for Chrome and Edge, for
personal and organisational use. It stops risks
in your employees' browsers, without the data ever leaving the device.

Data leaks to AI tools (DLP)
• Catches Turkish national ID numbers, tax IDs, TR IBANs and card numbers when they are pasted into
  or submitted to ChatGPT, Gemini, Copilot, Claude and similar tools.
• Applies the same rules in the WhatsApp Web and Telegram Web message box.
• Depending on policy it monitors, warns and asks for a reason, masks, or blocks.
• Detection runs entirely in the browser. The text itself is never sent to a server.

Phishing
• Notices when a corporate password is typed into a site impersonating your sign-in page.
• Flags pages that imitate Turkish government, bank, delivery and e-commerce sites and ask for a
  password, national ID, card or SMS code, naming the brand.
• Redirects blocklisted addresses to a block page before they load.

IBAN-change fraud
• Warns in Gmail and Outlook on the web about "our account number has changed" emails and about
  senders imitating the domains of companies you correspond with.

ClickFix
• Stops the "verify you are human: press Win+R and paste" trap at the moment a page writes a
  command to the clipboard.

Phishing and ClickFix drills
• When your organisation starts one, shows a harmless fake window once on an ordinary site, followed
  by a short explanation. Only totals are reported to the organisation.

Shadow AI visibility
• Reports which AI tools are used as numbers only: the tool name and uses per day. No content.

Privacy by design
• Every event sent to the server follows a fixed schema: event type, time, domain (registrable
  domain only, no path or query), and counts of detected data types.
• Gives the organisation an evidence pack (PDF) for the technical measures under KVKK Article 12.
• Pasted text, form contents, passwords, password hashes, full URLs and browsing history are never
  collected.

For yourself
Install it and it protects at once. No account, no server, nothing is sent anywhere. Click the
toolbar icon to choose what is monitored, warned about, masked or blocked.

For your organisation
Administrators deploy it with Group Policy, Intune, the Google Admin console or a macOS profile and
connect it to the organisation's own Scanfend server (free, open source, no user limit). The policy
comes from the admin console; in a managed browser the settings are read-only.

Source code and setup: https://github.com/korkmazgozC/scanfend-browserguard
Support: https://github.com/korkmazgozC/scanfend-browserguard/issues
