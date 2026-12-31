// Small helpers for what is drawn in the panel, and its words.
export const t = (key, ...values) => chrome.i18n.getMessage(key, values.map(String));
const plural = new Intl.PluralRules(t('locale'));
/** The sentence for this number: `key_one` or `key_other`, the number first. */
export const tn = (key, n, ...values) =>
  t(`${key}_${plural.select(n) === 'one' ? 'one' : 'other'}`, n, ...values);
export const euros = (price) => price.toLocaleString(t('locale'), { style: 'currency', currency: 'EUR' });
export const date = (iso) => new Date(iso).toLocaleDateString(t('locale'));

/** key: to find the same control again once redrawn, for the focus to stay. */
export function node(tag, { key, role, ...props } = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  if (key) e.dataset.key = key;
  if (role) e.setAttribute('role', role);
  e.append(...children.filter((c) => c || c === 0));
  return e;
}

const ICONS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  alert: 'M12 7v6M12 17h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  again: 'M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6',
  picture: 'M9 3h6v4l2 3v11H7V10l2-3zM7 13h10',
};
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export const button = (text, onclick, props = {}) =>
  node('button', { type: 'button', className: 'small', textContent: text, onclick, ...props });
export const round = (name, label, onclick, props = {}) =>
  node(
    'button',
    { type: 'button', className: 'round', ariaLabel: label, title: label, onclick, ...props },
    icon(name),
  );

/** Draws again what is inside, without losing the place in the list nor the control in use. */
export function redraw(box, children) {
  const at = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const top = box.scrollTop;
  box.replaceChildren(...children.filter(Boolean));
  box.scrollTop = top;
  if (at)
    [...box.querySelectorAll('[data-key]')].find((e) => e.dataset.key === at)?.focus({ preventScroll: true });
}
