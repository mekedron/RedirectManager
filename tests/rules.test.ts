import { describe, expect, test } from 'vitest';
import { ALL_SITES, compileRule, makesLoop, parseImport, resolve, toDnrRules, type Rule } from '../lib/rules';

let id = 0;
const rule = (from: string, to: string, extra: Partial<Rule> = {}): Rule => ({
  id: String(++id), enabled: true, kind: 'wildcard', from, to, ...extra,
});
const go = (url: string, ...rules: Rule[]) => resolve(url, rules)?.url;

describe('wildcard rules', () => {
  test('ChatGPT to Claude', () => {
    const chatgpt = rule('https://chatgpt.com/*', 'https://claude.ai/');
    expect(go('https://chatgpt.com/', chatgpt)).toBe('https://claude.ai/');
    expect(go('https://chatgpt.com/c/123?model=x', chatgpt)).toBe('https://claude.ai/');
    expect(go('https://help.chatgpt.com/', chatgpt)).toBeUndefined();
    expect(go('https://chatgpt.com.evil.net/', chatgpt)).toBeUndefined();
    expect(go('https://google.com/?q=https://chatgpt.com/', chatgpt)).toBeUndefined();
  });

  test('$n inserts what the wildcards matched', () => {
    expect(go('https://old.com/a/b?c=d', rule('https://old.com/*', 'https://new.com/$1'))).toBe('https://new.com/a/b?c=d');
    expect(go('https://fi.old.com/x', rule('https://*.old.com/*', 'https://new.com/$1/$2'))).toBe('https://new.com/fi/x');
  });

  test('a bare site name covers the whole site on http and https', () => {
    const bare = rule('example.com', 'example.org');
    expect(go('http://example.com/', bare)).toBe('https://example.org/');
    expect(go('https://example.com/page', bare)).toBe('https://example.org/');
  });

  test('a host wildcard does not reach into the path', () => {
    expect(go('https://other.net/x.example.com/', rule('https://*.example.com/*', 'https://a.org/'))).toBeUndefined();
  });

  test('non-Latin addresses match in the form Chrome uses', () => {
    expect(go('https://xn--e1afmkfd.xn--p1ai/%D1%8F/1', rule('https://пример.рф/я/*', 'https://a.org/$1'))).toBe('https://a.org/1');
  });
});

test('regular expressions replace only the part they match', () => {
  const regex = rule('^https://([a-z]+)\\.old\\.com/', 'https://new.com/$1/', { kind: 'regex' });
  expect(go('https://fi.old.com/page', regex)).toBe('https://new.com/fi/page');
});

test('the first enabled rule wins', () => {
  const first = rule('https://a.com/x*', 'https://first.org/');
  const second = rule('https://a.com/*', 'https://second.org/');
  expect(go('https://a.com/x', first, second)).toBe('https://first.org/');
  expect(go('https://a.com/x', { ...first, enabled: false }, second)).toBe('https://second.org/');
});

test.each([
  ['https://chatgpt.com/*', ['https://chatgpt.com/*']],
  ['example.com:8080/x', ['*://example.com/*']],
  ['https://*.example.com/*', ['https://*.example.com/*']],
  ['https://ex*.com/*', ['https://*/*']],
])('%s asks for access to %j', (from, origins) => {
  expect(compileRule({ kind: 'wildcard', from, to: 'https://a.org' }).origins).toEqual(origins);
});

test('a regular expression asks for all sites', () => {
  expect(compileRule({ kind: 'regex', from: 'x', to: 'https://a.org' }).origins).toEqual([ALL_SITES]);
});

test.each([
  ['', 'https://a.org'],
  ['ftp://a.com/*', 'https://a.org'],
  ['https://a.com/#x', 'https://a.org'],
  ['https://a.com/*', ''],
  ['https://a.com/*', 'javascript:alert(1)'],
  ['https://a.com/*', 'https://a.org/$2'],
])('rejects %j to %j', (from, to) => {
  expect(() => compileRule({ kind: 'wildcard', from, to })).toThrow();
});

test('finds circular redirects', () => {
  const self = rule('https://a.com/*', 'https://a.com/new/$1');
  expect(makesLoop(self, [self])).toBe(true);
  const there = rule('https://a.com/*', 'https://b.com/');
  const back = rule('https://b.com/*', 'https://a.com/');
  expect(makesLoop(back, [there, back])).toBe(true);
  const upgrade = rule('*://a.com/*', 'https://a.com/$1');
  expect(makesLoop(upgrade, [upgrade])).toBe(false);
});

test('Chrome receives only enabled rules, page loads only, highest first', () => {
  const rules = toDnrRules([rule('https://a.com/*', 'https://b.com/$1'), rule('c.com', 'd.com', { enabled: false }), rule('e.com', 'f.com')]);
  expect(rules.map(({ priority }) => priority)).toEqual([3, 1]);
  expect(rules[0].condition.resourceTypes).toEqual(['main_frame']);
  expect(rules[0].action.redirect).toEqual({ regexSubstitution: 'https://b.com/\\1' });
  expect(rules[1].action.redirect).toEqual({ url: 'https://f.com/' });
});

test('import reads an exported file and names the broken rule', () => {
  expect(parseImport('{"rules":[{"from":"a.com","to":"b.com"}]}')).toEqual([{ kind: 'wildcard', from: 'a.com', to: 'b.com', enabled: true }]);
  expect(() => parseImport('nope')).toThrow('not valid JSON');
  expect(() => parseImport('{"rules":[{"from":"a.com","to":"b.com"},{"from":"a.com","to":""}]}')).toThrow('Rule 2');
});
