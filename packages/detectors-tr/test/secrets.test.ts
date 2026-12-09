// Secret detector (ADR-0017). Every vector is assembled at run time from harmless pieces and
// filler bodies, so the source holds no key-shaped literal for secret scanners (gitleaks,
// semgrep p/secrets) to flag, and none of them is a real credential.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mask, scan } from '../src/index.js';

const count = (text: string) => scan(text).counts;
const join = (...parts: string[]) => parts.join('');
const body = (n: number, alphabet = 'AbCdEf0123') => alphabet.repeat(Math.ceil(n / alphabet.length)).slice(0, n);

const BEGIN = (label: string) => join('-----BEG', 'IN ', label, ' KEY-----');
const END = (label: string) => join('-----EN', 'D ', label, ' KEY-----');
const pem = (label: string) => `${BEGIN(label)}\n${body(64)}\n${body(64)}\n${END(label)}`;

describe('secret: private keys', () => {
  it.each(['OPENSSH PRIVATE', 'RSA PRIVATE', 'EC PRIVATE', 'DSA PRIVATE', 'PRIVATE', 'ENCRYPTED PRIVATE'])('detects a %s key', (label) => {
    expect(count(`anahtarım:\n${pem(label)}\nbu`)).toEqual({ secret: 1 });
  });
  it('detects a PGP private key block', () => {
    const text = join('-----BEG', 'IN PGP PRIVATE KEY BLOCK-----\n', body(80), '\n-----EN', 'D PGP PRIVATE KEY BLOCK-----');
    expect(count(text)).toEqual({ secret: 1 });
  });
  it('detects a PuTTY private key file', () => {
    expect(count(join('PuTTY-User-', 'Key-File-3: ssh-ed25519\nEncryption: none\n'))).toEqual({ secret: 1 });
  });
  it('covers the whole key block, header to footer, so masking hides the body', () => {
    const key = pem('OPENSSH PRIVATE');
    const text = `x ${key} y`;
    const { matches } = scan(text);
    expect(matches).toEqual([{ type: 'secret', start: 2, end: 2 + key.length }]);
    expect(mask(text, matches)).toBe(`x ${'*'.repeat(key.length)} y`);
  });
  it('still flags a header pasted without its footer', () => {
    expect(count(`${BEGIN('RSA PRIVATE')}\n${body(40)}`)).toEqual({ secret: 1 });
  });
  it('without a footer, covers the base64 body up to the first other character', () => {
    const head = `${BEGIN('RSA PRIVATE')}\nProc-Type: 4,ENCRYPTED\n${body(64)}\n${body(20)}`;
    const text = `${head}\n\nThanks!`;
    // Base64 letters cannot be told apart from words: the span runs to the first other character.
    expect(scan(text).matches).toEqual([{ type: 'secret', start: 0, end: text.indexOf('!') }]);
    const cut = `${head}\n-----END RSA`; // footer cut off before its closing dashes
    expect(scan(cut).matches).toEqual([{ type: 'secret', start: 0, end: cut.length }]);
  });
  it('does not join a header to a footer more than 20,000 characters away', () => {
    const text = `${BEGIN('PRIVATE')}\n${body(64)}!${' '.repeat(20_001)}${END('PRIVATE')}`;
    expect(scan(text).matches).toEqual([{ type: 'secret', start: 0, end: BEGIN('PRIVATE').length + 65 }]);
  });
  it('covers a PuTTY key file up to its Private-MAC line', () => {
    const file = join('PuTTY-User-', 'Key-File-3: ssh-ed25519\nPrivate-Lines: 1\n', body(44), '\nPrivate-MAC: ', 'ab12'.repeat(16));
    expect(scan(`${file}\nnext`).matches).toEqual([{ type: 'secret', start: 0, end: file.length }]);
    expect(scan(file).matches).toEqual([{ type: 'secret', start: 0, end: file.length }]);
    const far = join('PuTTY-User-', 'Key-File-3: x\n', ' '.repeat(20_001), 'Private-MAC: 00');
    expect(scan(far).matches).toEqual([{ type: 'secret', start: 0, end: far.indexOf('\n') }]);
  });
  it('treats a token inside a URL with a password as one secret', () => {
    expect(count(join('https', '://u:', 'ey', 'J', body(20), '.', 'ey', 'J', body(20), '.', body(20), '@h.example.com'))).toEqual({ secret: 1 });
  });
  it('ignores public keys and certificates', () => {
    expect(count(join('ssh-', 'ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI', body(43), ' me@laptop'))).toEqual({});
    expect(count(join('ssh-', 'rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ', body(200)))).toEqual({});
    expect(count(`${BEGIN('PUBLIC')}\n${body(64)}\n${END('PUBLIC')}`)).toEqual({});
    expect(count(join('-----BEG', 'IN CERTIFICATE-----\n', body(64), '\n-----EN', 'D CERTIFICATE-----'))).toEqual({});
  });
});

describe('secret: tokens and API keys', () => {
  const tokens: [string, string][] = [
    ['AWS access key id', join('AK', 'IA', 'ABCDEFGHIJ234567')],
    ['AWS temporary key id', join('AS', 'IA', 'ABCDEFGHIJ234567')],
    ['GitHub classic token', join('gh', 'p_', body(36))],
    ['GitHub OAuth token', join('gh', 'o_', body(36))],
    ['GitHub fine-grained token', join('github', '_pat_', body(22), '_', body(59))],
    ['GitLab token', join('gl', 'pat-', body(20))],
    ['Slack token', join('xo', 'xb-', '1234567890-', body(24))],
    ['Google API key', join('AI', 'za', body(35))],
    ['Stripe live key', join('sk', '_live_', body(24))],
    ['OpenAI-style key', join('sk', '-proj-', body(40))],
    ['Anthropic-style key', join('sk', '-ant-api03-', body(40))],
    ['JWT', join('ey', 'J', body(20), '.', 'ey', 'J', body(30), '.', body(43))],
    ['URL with a password', join('postgres', '://app:', 'S3cr3tPa55', '@db.example.com:5432/app')],
  ];
  it.each(tokens)('detects a %s', (_name, token) => {
    expect(count(`config: ${token} end`)).toEqual({ secret: 1 });
    expect(count(token)).toEqual({ secret: 1 });
  });
  it.each(tokens)('masks a %s completely', (_name, token) => {
    const text = `a ${token} b`;
    expect(mask(text, scan(text).matches)).toBe(`a ${'*'.repeat(token.length)} b`);
  });
  it('counts each secret', () => {
    expect(count(`${join('gh', 'p_', body(36))} and ${join('AK', 'IA', 'ABCDEFGHIJ234567')}`)).toEqual({ secret: 2 });
  });
  it.each([
    ['a too short GitHub token', join('gh', 'p_', body(20))],
    ['a prefix inside a word', join('xgh', 'p_', body(36))],
    ['a lowercase AWS-like id', join('ak', 'ia', 'abcdefghij234567')],
    ['a short sk- word', 'sk-learn and sk-12'],
    ['a URL with a user but no password', 'https://user@example.com/path'],
    ['a plain https URL', 'https://example.com:8443/a:b@c'],
    ['an email address', 'ali@example.com'],
    ['a JWT-like text without three parts', join('ey', 'J', body(20), '.', body(10))],
  ])('ignores %s', (_name, text) => {
    expect(count(text)).toEqual({});
  });
});

describe('secret: what documentation prints instead of a secret', () => {
  it.each([
    join('postgresql', '://user:', 'password', '@localhost:5432/mydb'),
    join('mongodb+srv', '://<username>:', '<password>', '@cluster0.example.net/app'),
    join('mysql', '://root:', '${DB_PASS}', '@db/app'),
    join('redis', '://default:', '{{password}}', '@cache:6379'),
    join('amqp', '://guest:', '[PASSWORD]', '@mq/'),
    join('https', '://deploy:', '%TOKEN%', '@git.example.com/x.git'),
    join('postgres', '://app:', 'CHANGEME', '@db/app'),
    join('postgres', '://app:', 'xxxxx', '@db/app'),
    join('postgres', '://app:', '****', '@db/app'),
    join('postgres', '://app:', 'şifre', '@db/app'),
    join('postgres', '://app:', 'password', '@127.0.0.1/app'),
    join('postgres', '://app:', 'secret', '@db.example.com:5432/app'),
    join('postgres', '://app:', 'password', '@pg.internal/app'),
    join('mongodb+srv', '://app:', 'password', '@your-cluster.mongodb.net/app'),
    join('mysql', '://app:', 'password', '@<host>:3306/app'),
    join('redis', '://app:', 'changeme', '@cache'),
    join('AKIA', 'IOSFODNN7', 'EXAMPLE'),
  ])('is not a secret: %s', (text) => {
    expect(scan(`config: ${text} end`).counts.secret).toBeUndefined();
  });
  it('a real-looking password or key next to them still is', () => {
    expect(scan(join('postgres', '://user:', 'password1Aq9', '@db/app')).counts.secret).toBe(1);
    // The word itself on a real host is a password somebody set.
    expect(scan(join('postgres', '://app:', 'password', '@db.firma.com.tr:5432/app')).counts.secret).toBe(1);
    expect(scan(join('postgres', '://app:', 'changeme', '@10.0.4.12/app')).counts.secret).toBe(1);
    expect(scan(join('AKIA', 'IOSFODNN7', 'EXAMPLF')).counts.secret).toBe(1);
  });
});

describe('secret: other detectors inside a secret', () => {
  it('does not count an ID number or card inside a key or token', () => {
    expect(count(join('gh', 'p_', 'ab20433218148', body(23)))).toEqual({ secret: 1 });
    expect(count(`${BEGIN('OPENSSH PRIVATE')}
4969653287101221${body(48)}
${END('OPENSSH PRIVATE')}`)).toEqual({ secret: 1 });
  });
  it('does not count an address inside a URL with a password towards bulk email', () => {
    const urls = ['a', 'b', 'c', 'd', 'e'].map((u) => join('smtp', `://${u}:pw${u}1234@mail${u}.example.com`)).join(' ');
    expect(count(urls)).toEqual({ secret: 5 });
  });
  it('still counts personal data next to a secret', () => {
    expect(count(`TC 20433218148 ${join('AK', 'IA', 'ABCDEFGHIJ234567')}`)).toEqual({ tckn: 1, secret: 1 });
  });
});

describe('secret: robustness', () => {
  it('stays linear on long runs of key characters', () => {
    const long = join('gh', 'p_', 'a'.repeat(150_000));
    const t0 = performance.now();
    scan(long);
    scan(`${'-'.repeat(100_000)}BEGIN`);
    scan(`${'a:'.repeat(50_000)}@`);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
  it('masking removes every finding (property)', () => {
    const pieces = [
      join('gh', 'p_', body(36)),
      join('AK', 'IA', 'ABCDEFGHIJ234567'),
      pem('OPENSSH PRIVATE'),
      join('sk', '-ant-api03-', body(40)),
    ];
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), fc.constantFrom(...pieces), fc.string({ maxLength: 40 }), (a, s, b) => {
        const text = `${a} ${s} ${b}`;
        const masked = mask(text, scan(text).matches);
        expect(scan(masked).counts.secret).toBeUndefined();
        expect(masked).toHaveLength(text.length);
      }),
    );
  });
});
