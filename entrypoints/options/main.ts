import { compileRule, makesLoop, parseImport, resolve, RuleError, toDnrRules, type Rule, type RuleInput } from '@/lib/rules';
import { getState, STATE_KEY, updateState, type State } from '@/lib/store';

const PRESETS: Array<RuleInput & { title: string }> = [
  { title: 'ChatGPT → Claude', kind: 'wildcard', from: 'https://chatgpt.com/*', to: 'https://claude.ai/' },
];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const from = $<HTMLInputElement>('from');
const to = $<HTMLInputElement>('to');
const regex = $<HTMLInputElement>('regex');
const test = $<HTMLInputElement>('test');
const active = $<HTMLInputElement>('active');

let state: State = { paused: false, rules: [] };
let editing: string | undefined;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: object, ...children: Node[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function button(text: string, label: string, onclick: () => void, className = 'secondary compact') {
  const node = el('button', { type: 'button', textContent: text, className, onclick });
  node.setAttribute('aria-label', label);
  return node;
}

function show(node: HTMLElement, text: string, isError = false) {
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle('error', isError);
}

const same = (a: RuleInput, b: RuleInput) => a.from === b.from && a.to === b.to && a.kind === b.kind;

function originsOf(rules: RuleInput[]): string[] {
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

/** Chrome shows its prompt only when this runs directly from a click, before any await. */
const requestAccess = (rules: RuleInput[]) => {
  const origins = originsOf(rules);
  return origins.length ? browser.permissions.request({ origins }).catch(() => false) : Promise.resolve(true);
};

/** Gives back access to sites that no rule needs. */
async function dropUnusedAccess(rules: Rule[]) {
  const needed = originsOf(rules);
  const { origins = [] } = await browser.permissions.getAll();
  const unused = origins.filter((origin) => !needed.includes(origin));
  if (unused.length) await browser.permissions.remove({ origins: unused }).catch(() => false);
}

/** Checks that only Chrome can do; compileRule has already passed. */
async function assertSupported(rule: Rule) {
  const [dnr] = toDnrRules([{ ...rule, enabled: true }]);
  const { isSupported } = await browser.declarativeNetRequest.isRegexSupported({
    regex: dnr.condition.regexFilter!,
    isCaseSensitive: false,
    requireCapturing: 'regexSubstitution' in dnr.action.redirect!,
  });
  if (!isSupported) throw new RuleError('Chrome does not support this expression. It may be too long, or use lookahead or backreferences.');
}

function assertNoLoop(rule: Rule, rules: Rule[]) {
  if (rule.enabled && makesLoop(rule, rules)) {
    throw new RuleError('This would redirect in a circle: the address in "To" is itself redirected.');
  }
}

async function saveRule(input: RuleInput, id?: string) {
  const access = requestAccess([input]);
  const rule: Rule = { ...input, id: id ?? crypto.randomUUID(), enabled: true };
  await assertSupported(rule);
  await access;
  state = await updateState((current) => {
    const exists = current.rules.some((item) => item.id === rule.id);
    const rules = exists ? current.rules.map((item) => (item.id === rule.id ? rule : item)) : [...current.rules, rule];
    assertNoLoop(rule, rules);
    return { ...current, rules };
  });
  await dropUnusedAccess(state.rules);
}

async function changeRules(change: (rules: Rule[]) => Rule[]) {
  state = await updateState((current) => ({ ...current, rules: change(current.rules) }));
  await dropUnusedAccess(state.rules);
  await render();
}

function closeForm() {
  editing = undefined;
  from.value = '';
  to.value = '';
  regex.checked = false;
  $('form-title').textContent = 'Add a redirect';
  $('save').textContent = 'Add redirect';
  $('cancel').hidden = true;
  show($('form-error'), '');
}

function openForm(rule: Rule) {
  editing = rule.id;
  from.value = rule.from;
  to.value = rule.to;
  regex.checked = rule.kind === 'regex';
  $('form-title').textContent = 'Edit the redirect';
  $('save').textContent = 'Save';
  $('cancel').hidden = false;
  show($('form-error'), '');
  from.focus();
}

async function ruleRow(rule: Rule, index: number) {
  const toggle = el('input', { type: 'checkbox', checked: rule.enabled });
  toggle.setAttribute('aria-label', `Redirect ${rule.from}`);
  const error = el('p', { className: 'status error', hidden: true });
  toggle.onchange = async () => {
    const enabled = toggle.checked;
    try {
      const rules = state.rules.map((item) => (item.id === rule.id ? { ...item, enabled } : item));
      assertNoLoop({ ...rule, enabled }, rules);
      await changeRules((current) => current.map((item) => (item.id === rule.id ? { ...item, enabled } : item)));
    } catch (problem) {
      toggle.checked = !enabled;
      show(error, (problem as Error).message, true);
    }
  };
  const move = (offset: number) =>
    void changeRules((rules) => {
      const at = rules.findIndex((item) => item.id === rule.id);
      const next = [...rules];
      if (at < 0 || !next[at + offset]) return rules;
      [next[at], next[at + offset]] = [next[at + offset], next[at]];
      return next;
    });

  const up = button('↑', `Move ${rule.from} up`, () => move(-1));
  const down = button('↓', `Move ${rule.from} down`, () => move(1));
  up.disabled = index === 0;
  down.disabled = index === state.rules.length - 1;

  const row = el(
    'li',
    { className: rule.enabled ? '' : 'disabled' },
    el(
      'div',
      { className: 'rule' },
      toggle,
      el(
        'div',
        { className: 'addresses' },
        el('code', { textContent: rule.from }),
        el('span', { className: 'to' }, el('span', { textContent: '→ ' }), el('code', { textContent: rule.to })),
      ),
      ...(state.rules.length > 1 ? [up, down] : []),
      button('Edit', `Edit ${rule.from}`, () => openForm(rule)),
      button('Delete', `Delete ${rule.from}`, () => {
        if (editing === rule.id) closeForm();
        void changeRules((rules) => rules.filter((item) => item.id !== rule.id));
      }),
    ),
    error,
  );
  if (rule.enabled && !(await browser.permissions.contains({ origins: originsOf([rule]) }))) {
    row.append(
      el(
        'p',
        { className: 'status error access' },
        el('span', { textContent: 'Does not work yet: Chrome has no access to this site.' }),
        button('Allow access', `Allow access for ${rule.from}`, () => void requestAccess([rule]).then(render), 'compact'),
      ),
    );
  }
  return row;
}

function renderPresets() {
  const missing = PRESETS.filter((preset) => !state.rules.some((rule) => same(rule, preset)));
  $('presets-section').hidden = missing.length === 0;
  $('presets').replaceChildren(
    ...missing.map(({ title, ...input }) => {
      const error = el('p', { className: 'status error', hidden: true });
      const add = button('Add', `Add ${title}`, () => {
        saveRule(input).then(render, (problem) => show(error, problem.message, true));
      }, '');
      return el('div', {}, el('div', { className: 'rule' }, el('div', { className: 'addresses' },
        el('b', { textContent: title }),
        el('span', { className: 'muted', textContent: `${input.from} → ${input.to}` })), add), error);
    }),
  );
}

function renderTest() {
  const text = test.value.trim();
  if (!text) return show($('test-result'), '');
  let url: string;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`).href;
  } catch {
    return show($('test-result'), 'This is not a web address.', true);
  }
  const hit = resolve(url, state.rules);
  show($('test-result'), hit ? `Goes to ${hit.url}${state.paused ? ' (when redirects are on)' : ''}` : 'Opens as usual, no redirect matches.');
}

let renderCount = 0;
async function render() {
  const turn = ++renderCount;
  const rows = await Promise.all(state.rules.map(ruleRow));
  // A newer render has started while Chrome was answering.
  if (turn !== renderCount) return;
  active.checked = !state.paused;
  $('rules').replaceChildren(...rows);
  $('empty').hidden = state.rules.length > 0;
  $('order-hint').hidden = state.rules.length < 2;
  renderPresets();
  renderTest();
}

$('form').onsubmit = (event) => {
  event.preventDefault();
  const input: RuleInput = { kind: regex.checked ? 'regex' : 'wildcard', from: from.value.trim(), to: to.value.trim() };
  try {
    compileRule(input);
  } catch (error) {
    return show($('form-error'), (error as Error).message, true);
  }
  saveRule(input, editing).then(
    () => {
      closeForm();
      return render();
    },
    (error) => show($('form-error'), error.message, true),
  );
};
$('cancel').onclick = closeForm;
test.oninput = renderTest;
active.onchange = async () => {
  state = await updateState((current) => ({ ...current, paused: !active.checked }));
  await render();
};

$('export').onclick = () => {
  const rules = state.rules.map(({ id: _id, ...rule }) => rule);
  const url = URL.createObjectURL(new Blob([JSON.stringify({ rules }, null, 2)], { type: 'application/json' }));
  el('a', { href: url, download: 'redirects.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const file = $<HTMLInputElement>('file');
$('import').onclick = () => file.click();
file.onchange = async () => {
  const chosen = file.files?.[0];
  if (!chosen) return;
  try {
    const incoming = parseImport(await chosen.text()).map((rule) => ({ ...rule, id: crypto.randomUUID() }));
    for (const rule of incoming) await assertSupported(rule);
    let added = 0;
    state = await updateState((current) => {
      const fresh = incoming.filter((rule) => !current.rules.some((item) => same(item, rule)));
      const rules = [...current.rules, ...fresh];
      fresh.forEach((rule) => assertNoLoop(rule, rules));
      added = fresh.length;
      return { ...current, rules };
    });
    show($('import-status'), `Added ${added} of ${incoming.length}. Redirects already in the list were skipped.`);
    await render();
  } catch (error) {
    show($('import-status'), (error as Error).message, true);
  }
  file.value = '';
};

browser.storage.local.onChanged.addListener(async (changes) => {
  if (!(STATE_KEY in changes)) return;
  state = await getState();
  await render();
});
browser.permissions.onAdded.addListener(() => void render());
browser.permissions.onRemoved.addListener(() => void render());

state = await getState();
await render();
const site = new URLSearchParams(location.search).get('from');
if (site) {
  from.value = site;
  to.focus();
}
