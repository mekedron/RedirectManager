import { defineConfig } from 'wxt';

// https://wxt.dev/api/config.html
export default defineConfig({
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}{{modeSuffix}}',
  manifest: ({ mode }) => ({
    name: 'Redirect Manager',
    description: 'Redirect any address to any other address, by your own rules.',
    // Public half of the CRX signing key. It pins the extension id, so an
    // unpacked folder and a CRX share one id and one set of saved rules.
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlBEB1PZnpAq7dJZiy1m0vd6VaYRsrXurx8rRLErSl7TVry4kTIyWlGFpuV7WL54hAz4wH1wcG1hSpGBVL/+rgGkt5cad+x2PVOnF4qKGPPGqG+ZPmtrgIKx+07i+RBe0X99BgoYsmze1hcVENmMOdKRmbCYL1KkhEiS2/tS95g8vizI/N206I2gQJasC8HGI/b47o7/93Pyy5dD5lE1kKrV7m2MnWlR8+GFWxnARUUGQrxs0Aw+5nRiUm0e63/Np/sbI62u427sc5zWrPy1ccwV/EYsY4yPEcJ/ACcDQajLARhDTmBnhHcHp9OBWCD8FJ4UWPJ9pMObVU8carH0pYwIDAQAB',
    // activeTab: the toolbar window reads the address of the current tab to
    // offer a rule for it, only when the person opens that window.
    permissions: ['declarativeNetRequestWithHostAccess', 'scripting', 'storage', 'activeTab'],
    // Granted site by site, when a rule for that site is saved.
    optional_host_permissions: ['*://*/*'],
    // A test cannot press "Allow" in Chrome's own prompt, so the e2e build
    // starts with access to its test sites. Release builds never ship this.
    ...(mode === 'e2e' ? { host_permissions: ['https://chatgpt.com/*', '*://*.from.test/*'] } : {}),
    action: { default_title: 'Redirect Manager' },
    minimum_chrome_version: '120',
  }),
});
