import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const FILES = ['../../src/i18n/fr.json', '../../../extension/_locales/fr/messages.json'];

// Words of the familiar form, and the orders that were written with it (« Réessaie », « ajoutes-en un »).
const word = (list: string) => new RegExp(`(?<![\\p{L}'’])(?:${list})(?![\\p{L}])`, 'iu');
const PRONOUNS = word("tu|toi|te|ton|ta|tes|tiens|tiennes|t['’]\\p{L}+");
const ORDERS = word(
  'réessaie|essaie|saisis|choisis-l[ae]|sélectionne-l[ae]|vérifie-l[ae]|renseigne-l[ae]|mets|colle|clique|importe|attends|\\p{L}+s-en',
);

test('the French interface never uses the familiar form', () => {
  const found: string[] = [];
  for (const file of FILES) {
    const texts = Object.entries(JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')));
    for (const [key, value] of texts) {
      const text = typeof value === 'string' ? value : (value as { message: string }).message;
      const hit = text.match(PRONOUNS) ?? text.match(ORDERS);
      if (hit) found.push(`${key}: ${hit[0]}`);
    }
  }
  expect(found).toEqual([]);
});
