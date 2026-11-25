// Catalog of generative-AI sites. ONLY these domains are ever counted (PRD F3) and only here
// does the DLP content script activate. Selectors are best-effort hints; the content script
// also falls back to generic editable-element detection.

export interface AiTool {
  /** Stable key, used as `aiTool` in events. */
  key: string;
  name: string;
  /** Registrable hostnames; subdomains match too. */
  domains: readonly string[];
  /** Prompt input element selectors. */
  inputSelectors: readonly string[];
  /** Send button selectors. */
  sendSelectors: readonly string[];
}

const GENERIC_INPUTS = ['textarea', '[contenteditable="true"]', 'div[role="textbox"]'];
const GENERIC_SEND = ['button[type="submit"]', 'button[aria-label*="Send" i]', 'button[aria-label*="Gönder" i]'];

export const AI_CATALOG: readonly AiTool[] = [
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    domains: ['chatgpt.com', 'chat.openai.com'],
    // Logged-in: ProseMirror #prompt-textarea; logged-out (2026-11): textarea#mobile-composer-prompt.
    inputSelectors: ['#prompt-textarea', '#mobile-composer-prompt', 'textarea[name="prompt"]', ...GENERIC_INPUTS],
    sendSelectors: ['button[data-composer-submit]', 'button[data-testid="send-button"]', '#composer-submit-button', ...GENERIC_SEND],
  },
  {
    key: 'gemini',
    name: 'Google Gemini',
    domains: ['gemini.google.com'],
    inputSelectors: ['rich-textarea .ql-editor', ...GENERIC_INPUTS],
    // 2026-11: <gem-icon-button class="send-button"><button aria-label="Send message">.
    sendSelectors: ['.send-button button', 'button.send-button', 'button[aria-label*="Send message" i]', ...GENERIC_SEND],
  },
  {
    key: 'copilot',
    name: 'Microsoft Copilot',
    // copilot.microsoft.com redirects to copilot.com (2026-11).
    domains: ['copilot.microsoft.com', 'copilot.com', 'm365.cloud.microsoft', 'copilot.cloud.microsoft'],
    inputSelectors: ['#userInput', 'textarea[data-testid="composer-input"]', ...GENERIC_INPUTS],
    sendSelectors: ['button[data-testid="submit-button"]', ...GENERIC_SEND],
  },
  {
    key: 'claude',
    name: 'Claude',
    domains: ['claude.ai'],
    inputSelectors: ['div.ProseMirror[contenteditable="true"]', ...GENERIC_INPUTS],
    sendSelectors: ['button[aria-label="Send message"]', ...GENERIC_SEND],
  },
  {
    key: 'deepseek',
    name: 'DeepSeek',
    domains: ['chat.deepseek.com'],
    inputSelectors: ['#chat-input', ...GENERIC_INPUTS],
    sendSelectors: ['div[role="button"][aria-disabled="false"]', ...GENERIC_SEND],
  },
  {
    key: 'perplexity',
    name: 'Perplexity',
    domains: ['perplexity.ai'],
    // 2026-11: Lexical editor without an id.
    inputSelectors: ['#ask-input', 'div[data-lexical-editor="true"]', ...GENERIC_INPUTS],
    sendSelectors: ['button[aria-label="Submit"]', ...GENERIC_SEND],
  },
  {
    key: 'grok',
    name: 'Grok',
    domains: ['grok.com'],
    inputSelectors: GENERIC_INPUTS,
    sendSelectors: GENERIC_SEND,
  },
  {
    key: 'mistral',
    name: 'Mistral Le Chat',
    domains: ['chat.mistral.ai'],
    inputSelectors: GENERIC_INPUTS,
    sendSelectors: GENERIC_SEND,
  },
];

/**
 * Web messaging apps (ADR-0011). DLP runs here with the AI rules (unless `dlp.messaging` is off),
 * but they are not AI tools: their events carry only the domain, never `aiTool`, and no
 * `ai_usage`. Selectors target the message composer only (not search boxes).
 */
export const MESSAGING_CATALOG: readonly AiTool[] = [
  {
    key: 'whatsapp',
    name: 'WhatsApp',
    domains: ['web.whatsapp.com'],
    inputSelectors: ['footer div[contenteditable="true"]', '#main div[contenteditable="true"][role="textbox"]'],
    sendSelectors: ['button[aria-label="Send"]', 'button[aria-label="Gönder"]', 'button[data-tab="11"]', 'span[data-icon="send"]', 'span[data-icon="wds-ic-send-filled"]'],
  },
  {
    key: 'telegram',
    name: 'Telegram',
    domains: ['web.telegram.org'],
    inputSelectors: ['#editable-message-text', '.input-message-input[contenteditable="true"]'],
    sendSelectors: ['button.btn-send', 'button.send', 'button[aria-label="Send Message"]', 'button[aria-label="Mesaj Gönder"]'],
  },
];

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Returns the catalog entry for a hostname, or undefined. Never pass a full URL. */
export function findAiTool(hostname: string): AiTool | undefined {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return AI_CATALOG.find((t) => t.domains.some((d) => hostMatches(host, d)));
}

function findIn(catalog: readonly AiTool[], hostname: string): { tool: AiTool; domain: string } | undefined {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  for (const tool of catalog) {
    const domain = tool.domains.find((d) => hostMatches(host, d));
    if (domain !== undefined) return { tool, domain };
  }
  return undefined;
}

/** Messaging app entry for a hostname, or undefined. Never pass a full URL. */
export function findMessagingApp(hostname: string): AiTool | undefined {
  return findIn(MESSAGING_CATALOG, hostname)?.tool;
}

/** Messaging catalog domain (as listed); the `domain` of messaging DLP events. */
export function messagingDomain(hostname: string): string | undefined {
  return findIn(MESSAGING_CATALOG, hostname)?.domain;
}

/** Catalog domain (as listed) that matched; used as the `domain` field of ai_usage events. */
export function catalogDomain(hostname: string): string | undefined {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  for (const t of AI_CATALOG) {
    const d = t.domains.find((x) => hostMatches(host, x));
    if (d !== undefined) return d;
  }
  return undefined;
}
