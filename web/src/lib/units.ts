// R-UNIT-01: the units typed in the forms. The list itself comes from the API. No import alias here: tested in e2e/unit.

/** « c. à s. », « C a s » and « cas » have the same key. */
const key = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const SPOON = /^(c|cs|cuil|cuill|cuiller|cuillere)s?a?(s|soupe|c|cafe)$/;

/** The units that what is typed may mean, the exact one first. Empty text: the whole list. */
export function matching(typed: string, units: readonly string[]): string[] {
  const k = key(typed);
  if (!k) return [...units];
  const spoon = SPOON.exec(k);
  const wanted = spoon ? (spoon[2].startsWith('s') ? 'cas' : 'cac') : k;
  const exact = units.filter((u) => key(u) === wanted || `${key(u)}s` === wanted);
  return [...exact, ...units.filter((u) => !exact.includes(u) && key(u).startsWith(wanted))];
}

/** The unit a former or careless spelling means, '' when none does. */
export const rightUnit = (typed: string, units: readonly string[]): string => {
  const [first] = matching(typed, units);
  const k = key(typed);
  return first && (SPOON.test(k) || [key(first), `${key(first)}s`].includes(k)) ? first : '';
};
