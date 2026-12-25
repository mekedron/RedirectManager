// Loads the e2e build into a disposable Chromium and checks real navigations.
// Every site name resolves to a server inside this script; nothing leaves the machine.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const extension = resolve(import.meta.dirname, '../.output/chrome-mv3-e2e');
const temp = mkdtempSync(join(tmpdir(), 'redirect-manager-'));
const [key, cert] = [join(temp, 'key.pem'), join(temp, 'cert.pem')];
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=test'], { stdio: 'ignore' });

const handler = (request, response) => {
  if (request.url === '/sw.js') {
    response.setHeader('content-type', 'text/javascript');
    return response.end(`
      addEventListener('install', () => skipWaiting());
      addEventListener('activate', (event) => event.waitUntil(clients.claim()));
      addEventListener('fetch', (event) => event.respondWith(new Response('from service worker')));`);
  }
  response.setHeader('content-type', 'text/html');
  response.end('<!doctype html><a id="link" href="https://chatgpt.com/from-link">link</a>');
};
const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const plain = http.createServer(handler);
const secure = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, handler);
const [plainPort, securePort] = [await listen(plain), await listen(secure)];

let failures = 0;
const check = (name, actual, expected) => {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${actual}, expected ${expected}`}`);
};

const context = await chromium.launchPersistentContext(join(temp, 'profile'), {
  channel: 'chromium',
  headless: true,
  ignoreHTTPSErrors: true,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    `--host-resolver-rules=MAP *:80 127.0.0.1:${plainPort}, MAP *:443 127.0.0.1:${securePort}`,
    '--ignore-certificate-errors',
  ],
});
context.setDefaultTimeout(10_000);
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  const page = await context.newPage();
  // A page answered by a service worker starts to load before it is redirected.
  const land = async (url, expected = url) => {
    await page.goto(url).catch(() => {});
    await page.waitForURL(expected, { timeout: 5000 }).catch(() => {});
    return page.url();
  };
  // Waits until Chrome holds exactly this many rules and the form is empty again.
  const activeRules = async (count) => {
    let state;
    for (let attempt = 0; attempt < 50; attempt++) {
      state = await options.evaluate(async () => ({
        rules: (await chrome.declarativeNetRequest.getDynamicRules()).length,
        form: document.getElementById('from').value,
        error: document.getElementById('form-error').textContent,
      }));
      if (state.rules === count && !state.form) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`Expected ${count} active rules, got ${JSON.stringify(state)}`);
  };

  // Installed before the redirect exists, as on a site visited earlier.
  await page.goto('https://chatgpt.com/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  check('the test site is served by its service worker', await page.textContent('body'), 'from service worker');

  await options.getByRole('button', { name: 'Add ChatGPT → Claude' }).click();
  await activeRules(1);
  check('ready-made redirect, despite a service worker', await land('https://chatgpt.com/c/1?x=y', 'https://claude.ai/'), 'https://claude.ai/');
  await page.goto('https://other.test/');
  await page.click('#link');
  await page.waitForURL('https://claude.ai/', { timeout: 5000 }).catch(() => {});
  check('a link on a site without access', page.url(), 'https://claude.ai/');

  await options.fill('#from', 'from.test/keep/*');
  await options.fill('#to', 'https://to.test/$1');
  await options.click('#save');
  await activeRules(2);
  check('the rest of the address is kept', await land('http://from.test/keep/a/b?c=d', 'https://to.test/a/b?c=d'), 'https://to.test/a/b?c=d');
  check('other pages open as usual', await land('http://from.test/else'), 'http://from.test/else');

  await options.fill('#from', '*://from.test/up/*');
  await options.fill('#to', 'https://from.test/up/$1');
  await options.click('#save');
  await activeRules(3);
  check('http to https on the same site does not loop', await land('http://from.test/up/1', 'https://from.test/up/1'), 'https://from.test/up/1');

  await options.fill('#from', 'https://*.from.test/docs/*');
  await options.fill('#to', 'https://to.test/$1/$2');
  await options.click('#save');
  await activeRules(4);
  check('a wildcard in the site name', await land('https://fi.from.test/docs/a', 'https://to.test/fi/a'), 'https://to.test/fi/a');

  await options.fill('#from', 'claude.ai');
  await options.fill('#to', 'https://chatgpt.com/');
  await options.click('#save');
  await options.locator('#form-error:visible').waitFor();
  check('a circular redirect is refused', await options.locator('#rules li').count(), 4);

  await options.fill('#from', '');
  // Saving this rule in the form would open Chrome's own permission prompt, so it goes straight to storage.
  await options.evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    const rule = { id: 'regex', enabled: true, kind: 'regex', from: '^http://from\\.test/(\\w+)/re', to: 'https://to.test/$1' };
    await chrome.storage.local.set({ state: { ...state, rules: [...state.rules, rule] } });
  });
  await activeRules(5);
  check('a regular expression replaces the part it matches', await land('http://from.test/abc/rest', 'https://to.test/abcst'), 'https://to.test/abcst');

  await options.uncheck('#active');
  await activeRules(0);
  check('switched off', await land('https://other.test/'), 'https://other.test/');
  check('nothing is redirected while off', await land('http://from.test/keep/a'), 'http://from.test/keep/a');
} catch (error) {
  failures++;
  console.error(error);
} finally {
  await context.close();
  plain.close();
  secure.close();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
