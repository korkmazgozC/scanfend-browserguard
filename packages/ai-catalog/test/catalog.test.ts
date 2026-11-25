import { describe, expect, it } from 'vitest';
import { AI_CATALOG, MESSAGING_CATALOG, catalogDomain, findAiTool, findMessagingApp, messagingDomain } from '../src/index.js';

describe('ai-catalog', () => {
  it('covers the 8 MVP tools with unique keys', () => {
    const keys = AI_CATALOG.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(['chatgpt', 'gemini', 'copilot', 'claude', 'deepseek', 'perplexity', 'grok', 'mistral']);
  });
  it('matches exact hosts and subdomains', () => {
    expect(findAiTool('chatgpt.com')?.key).toBe('chatgpt');
    expect(findAiTool('www.perplexity.ai')?.key).toBe('perplexity');
    expect(findAiTool('CLAUDE.AI.')?.key).toBe('claude');
    expect(catalogDomain('www.perplexity.ai')).toBe('perplexity.ai');
  });
  it('follows site moves seen on the live sites (2026-11)', () => {
    expect(findAiTool('copilot.com')?.key).toBe('copilot');
    const chatgpt = findAiTool('chatgpt.com');
    expect(chatgpt?.inputSelectors).toContain('#mobile-composer-prompt');
    expect(chatgpt?.sendSelectors).toContain('button[data-composer-submit]');
    expect(findAiTool('gemini.google.com')?.sendSelectors).toContain('.send-button button');
    expect(findAiTool('perplexity.ai')?.inputSelectors).toContain('div[data-lexical-editor="true"]');
  });
  it('messaging apps (ADR-0011) are a separate catalog', () => {
    expect(MESSAGING_CATALOG.map((t) => t.key)).toEqual(['whatsapp', 'telegram']);
    expect(findMessagingApp('web.whatsapp.com')?.key).toBe('whatsapp');
    expect(findMessagingApp('web.telegram.org')?.key).toBe('telegram');
    expect(messagingDomain('web.telegram.org')).toBe('web.telegram.org');
    expect(findMessagingApp('whatsapp.com')).toBeUndefined(); // marketing site, not the web app
    expect(findMessagingApp('web.whatsapp.com.evil.tr')).toBeUndefined();
    expect(findAiTool('web.whatsapp.com')).toBeUndefined();
    expect(catalogDomain('web.telegram.org')).toBeUndefined();
  });
  it('does not match look-alike hosts', () => {
    expect(findAiTool('notchatgpt.com')).toBeUndefined();
    expect(findAiTool('chatgpt.com.evil.tr')).toBeUndefined();
    expect(findAiTool('google.com')).toBeUndefined();
    expect(catalogDomain('example.com')).toBeUndefined();
  });
});
