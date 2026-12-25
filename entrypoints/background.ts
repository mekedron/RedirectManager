import { originsOf, toDnrRules } from '@/lib/rules';
import { getState, STATE_KEY } from '@/lib/store';

/** Hands the saved rules to Chrome, which does the redirecting by itself. */
async function sync() {
  const { paused, rules } = await getState();
  const addRules: Browser.declarativeNetRequest.Rule[] = [];
  for (const rule of paused ? [] : toDnrRules(rules)) {
    // One unsupported expression would make Chrome refuse the whole update.
    const { isSupported } = await browser.declarativeNetRequest.isRegexSupported({
      regex: rule.condition.regexFilter!,
      isCaseSensitive: false,
      requireCapturing: 'regexSubstitution' in rule.action.redirect!,
    });
    if (isSupported) addRules.push(rule);
  }
  const current = await browser.declarativeNetRequest.getDynamicRules();
  await browser.declarativeNetRequest.updateDynamicRules({ removeRuleIds: current.map((rule) => rule.id), addRules });
  await browser.action.setBadgeText({ text: paused ? 'off' : '' });

  // See redirect.ts: it covers pages that a site's service worker answers.
  const matches = paused ? [] : originsOf(rules.filter((rule) => rule.enabled));
  await browser.scripting.unregisterContentScripts();
  if (matches.length) {
    await browser.scripting.registerContentScripts([{ id: 'redirect', js: ['redirect.js'], matches, runAt: 'document_start' }]);
  }
}

export default defineBackground(() => {
  // Updates run one after another, so the last saved state always wins.
  let queue = Promise.resolve();
  const schedule = () => {
    queue = queue.then(sync).catch((error) => console.error('Could not apply the rules', error));
  };

  browser.storage.local.onChanged.addListener((changes) => {
    if (STATE_KEY in changes) schedule();
  });
  browser.runtime.onStartup.addListener(schedule);
  browser.runtime.onInstalled.addListener(({ reason }) => {
    schedule();
    if (reason === 'install') void browser.runtime.openOptionsPage();
  });
});
