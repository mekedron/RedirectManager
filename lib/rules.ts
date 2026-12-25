export interface Rule {
  id: string;
  enabled: boolean;
  /** wildcard: `*` matches anything. regex: `from` is an RE2 regular expression. */
  kind: 'wildcard' | 'regex';
  from: string;
  /** `$1`…`$9` insert what the wildcards or regex groups matched. */
  to: string;
}

export type RuleInput = Pick<Rule, 'kind' | 'from' | 'to'>;

export interface CompiledRule {
  regex: string;
  /** Target with `$n` placeholders. */
  target: string;
  hasPlaceholders: boolean;
  /** Sites Chrome must grant access to before the rule can work. */
  origins: string[];
}

/** The message is shown to the person as is. */
export class RuleError extends Error {}

export const ALL_SITES = '*://*/*';
const MAX_HOPS = 20;
const STAND_IN = 'wildcardstandin';

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const encodeNonAscii = (text: string) => text.replace(/[^\x21-\x7e]+/gu, encodeURIComponent);

function compileWildcard(input: string): { regex: string; groups: number; origins: string[] } {
  const match = /^(?:(\*|https?):\/\/)?([^/?#]+)([^#]*)$/i.exec(input);
  if (!match || match[2].includes('@') || match[2].endsWith(':')) {
    throw new RuleError('"From" must be a web address, for example https://example.com/*');
  }
  const scheme = (match[1] ?? '*').toLowerCase();
  let host: string;
  try {
    // Chrome's URL parser escapes or rejects `*` in a host, so a plain word stands in for it.
    host = new URL(`${scheme === '*' ? 'http' : scheme}://${match[2].replaceAll('*', STAND_IN)}`).host.replaceAll(STAND_IN, '*');
    if (host.split('*').length !== match[2].split('*').length) throw new Error('Wildcard lost');
  } catch {
    throw new RuleError(`"${match[2]}" is not a valid site name.`);
  }
  let path = encodeNonAscii(match[3]);
  if (path === '') path = '/*';
  else if (!path.startsWith('/')) path = `/${path}`;

  // A wildcard in the host stops at the first slash. Otherwise
  // https://*.example.com/* would also match https://other.net/x.example.com/.
  const hostRegex = host.split('*').map(escapeRegex).join('([^/]*)');
  const pathRegex = path.split('*').map(escapeRegex).join('(.*)');

  const bareHost = host.replace(/:\d+$/, '');
  const grantable = !bareHost.replace(/^\*(\.|$)/, '').includes('*');
  return {
    regex: `^${scheme === '*' ? 'https?' : scheme}://${hostRegex}${pathRegex}$`,
    groups: (host + path).split('*').length - 1,
    origins: [`${scheme}://${grantable ? bareHost : '*'}/*`],
  };
}

function compileRegex(input: string): { regex: string; groups: number; origins: string[] } {
  try {
    new RegExp(input);
    const groups = new RegExp(`${input}|`).exec('')!.length - 1;
    return { regex: input, groups, origins: [ALL_SITES] };
  } catch {
    throw new RuleError('"From" is not a valid regular expression.');
  }
}

export function compileRule({ kind, from, to }: RuleInput): CompiledRule {
  if (!from.trim()) throw new RuleError('Fill in "From".');
  if (!to.trim()) throw new RuleError('Fill in "To".');
  const { regex, groups, origins } = kind === 'regex' ? compileRegex(from.trim()) : compileWildcard(from.trim());

  let target = encodeNonAscii(to.trim());
  if (!/^[a-z][a-z\d+.-]*:/i.test(target) || /^[^/:]+:\d+(\/|$)/.test(target)) target = `https://${target}`;
  const used = [...target.matchAll(/\$([1-9])/g)].map((m) => Number(m[1]));
  const missing = used.find((n) => n > groups);
  if (missing) {
    throw new RuleError(`"To" uses $${missing}, but "From" has only ${groups} ${kind === 'regex' ? 'group(s)' : 'wildcard(s)'}.`);
  }
  let parsed: URL | undefined;
  try {
    parsed = new URL(sample(target));
  } catch {
    // Reported below.
  }
  if (!parsed || !/^https?:$/.test(parsed.protocol)) {
    throw new RuleError('"To" must be a web address, for example https://example.com/');
  }
  return { regex, target, hasPlaceholders: used.length > 0, origins };
}

/** Every site these rules need access to. */
export function originsOf(rules: RuleInput[]): string[] {
  const origins = new Set<string>();
  for (const rule of rules) {
    try {
      compileRule(rule).origins.forEach((origin) => origins.add(origin));
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
    }
  }
  return [...origins];
}

const sample = (target: string) => target.replace(/\$[1-9]/g, 'x');

function applyRule(rule: CompiledRule, url: string): string | undefined {
  const match = new RegExp(rule.regex, 'i').exec(url);
  if (!match) return undefined;
  if (!rule.hasPlaceholders) return new URL(rule.target).href;
  // Chrome replaces only the matched part of the address.
  const filled = rule.target.replace(/\$([1-9])/g, (_, n) => match[Number(n)] ?? '');
  try {
    return new URL(url.slice(0, match.index) + filled + url.slice(match.index + match[0].length)).href;
  } catch {
    return undefined;
  }
}

/** Where one step of the enabled rules sends the address; the first matching rule wins. */
export function resolve(url: string, rules: Rule[]): { rule: Rule; url: string } | undefined {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    let next: string | undefined;
    try {
      next = applyRule(compileRule(rule), url);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
    }
    if (next !== undefined) return next === url ? undefined : { rule, url: next };
  }
  return undefined;
}

/** True when the rule's own target would be redirected again and again. */
export function makesLoop(rule: Rule, rules: Rule[]): boolean {
  let url = new URL(sample(compileRule(rule).target)).href;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const next = resolve(url, rules);
    if (!next) return false;
    url = next.url;
  }
  return true;
}

export function toDnrRules(rules: Rule[]): Browser.declarativeNetRequest.Rule[] {
  const result: Browser.declarativeNetRequest.Rule[] = [];
  rules.forEach((rule, index) => {
    if (!rule.enabled) return;
    let compiled: CompiledRule;
    try {
      compiled = compileRule(rule);
    } catch (error) {
      if (error instanceof RuleError) return;
      throw error;
    }
    const { regex, target, hasPlaceholders } = compiled;
    result.push({
      id: index + 1,
      priority: rules.length - index,
      condition: { regexFilter: regex, isUrlFilterCaseSensitive: false, resourceTypes: ['main_frame'] },
      action: {
        type: 'redirect',
        redirect: hasPlaceholders
          ? { regexSubstitution: target.replace(/\\/g, '\\\\').replace(/\$([1-9])/g, '\\$1') }
          : { url: new URL(target).href },
      },
    });
  });
  return result;
}

/** Reads an exported file. Throws RuleError when any rule in it is broken. */
export function parseImport(text: string): Array<RuleInput & { enabled: boolean }> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new RuleError('This file is not valid JSON.');
  }
  const list = (data as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) throw new RuleError('This file has no list of rules.');
  return list.map((item, index) => {
    if (typeof item?.from !== 'string' || typeof item?.to !== 'string') {
      throw new RuleError(`Rule ${index + 1} in the file has no "from" or "to".`);
    }
    const rule: RuleInput & { enabled: boolean } = {
      kind: item.kind === 'regex' ? 'regex' : 'wildcard',
      from: item.from,
      to: item.to,
      enabled: item.enabled !== false,
    };
    try {
      compileRule(rule);
    } catch (error) {
      throw new RuleError(`Rule ${index + 1} in the file: ${(error as Error).message}`);
    }
    return rule;
  });
}
