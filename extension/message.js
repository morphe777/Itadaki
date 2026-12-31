// R-EXT-05: one message at a time, just above the foot of the panel. R-EXT-06: the last incidents, kept in this browser.
import { button, icon, node, round, t } from './dom.js';

const STAYS = 8000; // ms a success stays, unless it is being read
const KEPT = 10;
const box = document.getElementById('message');
let timer = 0;

export function hush() {
  clearTimeout(timer);
  box.hidden = true;
  box.replaceChildren();
}

/** bad: nothing came of it, or it stopped. acts: what can be done about it, as [text, action]. */
export function say(title, detail = '', { bad = false, acts = [] } = {}) {
  hush();
  box.className = bad ? 'bad' : 'good';
  box.setAttribute('role', bad ? 'alert' : 'status');
  box.append(
    icon(bad ? 'alert' : 'check'),
    node(
      'div',
      { className: 'grow' },
      node('b', { textContent: title }),
      detail && node('p', { textContent: detail }),
      acts.length > 0 &&
        node(
          'div',
          { className: 'links' },
          ...acts.map(([text, act]) =>
            button(
              text,
              () => {
                hush();
                act();
              },
              { className: 'link' },
            ),
          ),
        ),
    ),
    round('close', t('closeMessage'), hush),
  );
  box.hidden = false;
  if (!bad) wait();
}

const wait = () => {
  clearTimeout(timer);
  if (box.className === 'good' && !box.hidden) timer = setTimeout(hush, STAYS);
};
for (const [starts, ends] of [
  ['mouseenter', 'mouseleave'],
  ['focusin', 'focusout'],
]) {
  box.addEventListener(starts, () => clearTimeout(timer));
  box.addEventListener(ends, wait);
}

export const incidents = async () => (await chrome.storage.local.get('incidents')).incidents ?? [];
/** data: the shape of the page that failed, to repair the extension. Nothing of the account of the store. */
export async function note(title, text, data) {
  const all = [{ at: new Date().toISOString(), title, text, data }, ...(await incidents())];
  await chrome.storage.local.set({ incidents: all.slice(0, KEPT) });
}
export const forget = () => chrome.storage.local.remove('incidents');
