import { makesLoop } from '@/lib/rules';
import { getState, updateState, type State } from '@/lib/store';

const $ = (id: string) => document.getElementById(id)!;
const active = $('active') as HTMLInputElement;

function render({ paused, rules }: State) {
  active.checked = !paused;
  $('empty').hidden = rules.length > 0;
  $('rules').classList.toggle('paused', paused);
  $('rules').replaceChildren(
    ...rules.map((rule) => {
      const toggle = Object.assign(document.createElement('input'), { type: 'checkbox', checked: rule.enabled });
      toggle.onchange = async () => {
        const enabled = toggle.checked;
        render(
          await updateState((state) => {
            const next = state.rules.map((item) => (item.id === rule.id ? { ...item, enabled } : item));
            // The settings page explains a circular redirect; here the switch just stays off.
            return enabled && makesLoop({ ...rule, enabled }, next) ? state : { ...state, rules: next };
          }),
        );
      };
      const from = Object.assign(document.createElement('code'), { textContent: rule.from });
      const to = Object.assign(document.createElement('code'), { textContent: `→ ${rule.to}`, className: 'to' });
      const addresses = Object.assign(document.createElement('span'), { className: 'addresses' });
      addresses.append(from, to);
      const label = Object.assign(document.createElement('label'), { className: 'rule' });
      label.append(toggle, addresses);
      const item = Object.assign(document.createElement('li'), { className: rule.enabled ? '' : 'disabled' });
      item.append(label);
      return item;
    }),
  );
}

active.onchange = async () => render(await updateState((state) => ({ ...state, paused: !active.checked })));
$('settings').onclick = async () => {
  await browser.runtime.openOptionsPage();
  window.close();
};

render(await getState());
const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
if (tab?.url && /^https?:/.test(tab.url)) {
  const { origin, host } = new URL(tab.url);
  $('add').textContent = `Redirect ${host}…`;
  $('add').hidden = false;
  $('add').onclick = async () => {
    await browser.tabs.create({ url: browser.runtime.getURL(`/options.html?from=${encodeURIComponent(`${origin}/*`)}` as '/options.html') });
    window.close();
  };
}
