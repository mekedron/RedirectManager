import { resolve } from '@/lib/rules';
import { getState } from '@/lib/store';

// Chrome does not apply redirect rules to a page that the site's own service
// worker answers. This script runs on the sites named in the rules, as the page
// starts to load, and redirects the pages that got through that way.
export default defineUnlistedScript(async () => {
  const { paused, rules } = await getState();
  const hit = paused ? undefined : resolve(location.href.replace(/#.*$/, ''), rules);
  if (hit) location.replace(hit.url);
});
