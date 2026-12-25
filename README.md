<p align="center">
  <img src="public/icon/128.png" alt="Redirect Manager icon" width="128" height="128" />
</p>

# Redirect Manager

A small Chrome extension that redirects any address to any other address, by your own rules. For example, every page of `https://chatgpt.com/` can open `https://claude.ai/` instead.

It has no runtime dependencies, sends nothing anywhere, and can reach only the sites your rules name.

## Install

1. Download [redirect-manager.zip](https://github.com/mekedron/RedirectManager/releases/latest/download/redirect-manager.zip) and unpack it into a folder you will keep.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and pick the folder.

The settings page opens by itself. Click **Add** next to **ChatGPT → Claude**, then **Allow** when Chrome asks for access to that site.

To update, replace the files in the folder and click the reload arrow on `chrome://extensions`. Your rules stay.

### About the CRX file

Every release also has a signed `redirect-manager.crx`. Regular Chrome on macOS and Windows blocks CRX files that do not come from the Chrome Web Store, so use the zip there. The CRX suits Chrome on Linux, some other Chromium browsers, and computers where a company policy allows the extension. Both files hold the same extension with the same id.

## Rules

| From | To | Result |
| --- | --- | --- |
| `https://chatgpt.com/*` | `https://claude.ai/` | Every page of the site opens Claude. |
| `https://old.com/*` | `https://new.com/$1` | The site changes, the rest of the address stays. |
| `https://*.old.com/*` | `https://new.com/$1/$2` | `fi.old.com/page` opens `new.com/fi/page`. |
| `example.com` | `example.org` | The whole site, on http and https. |

- `*` stands for any text. `$1` to `$9` insert what each `*` matched.
- "From" can also be a regular expression in [RE2 syntax](https://github.com/google/re2/wiki/Syntax). Chrome replaces only the part it matches, so add `^` and `.*$` to replace the whole address.
- When several rules match, the highest one in the list wins.
- A rule that would redirect in a circle is refused.
- Rules act when a page is loaded. They do not touch requests that pages make in the background, or moves inside a page that is already open.

The toolbar window switches single rules or all redirects off, and offers a rule for the current site. The settings page can check where an address leads, and export or import the rules as a file.

## Permissions

| Permission | Why |
| --- | --- |
| `declarativeNetRequestWithHostAccess` | Hands the rules to Chrome, which does the redirecting itself. |
| `scripting` | Runs a small script on the sites named in your rules, and nowhere else. It redirects the pages that Chrome's own rules miss, which happens when a site has a service worker. It reads the address, not the page. |
| `storage` | Keeps the rules in this browser. |
| `activeTab` | Reads the address of the current tab when you open the toolbar window. |
| Access to a site | Asked for when you add a rule for that site, and given back when no rule needs it. A regular expression needs access to all sites. |

## Development

Requirements: Node 22 and pnpm 11.

```bash
pnpm install
pnpm dev                            # Chrome with the extension loaded
pnpm compile && pnpm test           # type check and unit tests
pnpm build:e2e && pnpm test:e2e     # real redirects in a disposable Chromium
pnpm build                          # → .output/chrome-mv3/
```

The end-to-end test needs Chromium once: `pnpm exec playwright-core install chromium`.

## Releasing

Every push to `main` is tested and built into a zip and a signed CRX, kept as workflow artifacts. To publish a release, set `version` in `package.json`, commit, and push a matching tag:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

The signing key is the repository secret `CRX_PRIVATE_KEY`. Its public half is `key` in `wxt.config.ts` and fixes the extension id. With a different key the extension gets a new id and starts with no rules.

## License

[MIT](LICENSE)
