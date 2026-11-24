import { describe, expect, it } from 'vitest';
import { AI_CATALOG, catalogDomain, findAiTool } from '../src/index.js';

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
  it('does not match look-alike hosts', () => {
    expect(findAiTool('notchatgpt.com')).toBeUndefined();
    expect(findAiTool('chatgpt.com.evil.tr')).toBeUndefined();
    expect(findAiTool('google.com')).toBeUndefined();
    expect(catalogDomain('example.com')).toBeUndefined();
  });
});
