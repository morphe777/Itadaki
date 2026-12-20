import { api } from './api';

/** R-DISC-11: one question to the AI per word, the answer kept until the page is reloaded. */
const answers = new Map<string, Promise<string>>();

/** The word with its spelling corrected; as typed when nobody answers. */
export function correctSpelling(word: string): Promise<string> {
  const known = answers.get(word);
  if (known) return known;
  const asked = api
    .post<{ word: string; checked: boolean }>('/discoveries/spelling', { word })
    .then((r) => {
      if (!r.checked)
        answers.delete(word); // asked again next time
      else if (r.word !== word) answers.set(r.word, Promise.resolve(r.word));
      return r.word;
    })
    .catch((e) => {
      console.warn('spelling not checked, the word stays as typed', e);
      answers.delete(word);
      return word;
    });
  answers.set(word, asked);
  return asked;
}

/** The correction was undone: this word is right. */
export const keepSpelling = (word: string) => answers.set(word, Promise.resolve(word));
