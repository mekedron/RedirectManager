import type { Rule } from './rules';

export interface State {
  paused: boolean;
  /** In order of precedence: the first matching rule wins. */
  rules: Rule[];
}

export const STATE_KEY = 'state';

export async function getState(): Promise<State> {
  const stored = await browser.storage.local.get(STATE_KEY);
  return { paused: false, rules: [], ...(stored[STATE_KEY] as Partial<State> | undefined) };
}

export async function updateState(change: (state: State) => State): Promise<State> {
  const next = change(await getState());
  await browser.storage.local.set({ [STATE_KEY]: next });
  return next;
}
