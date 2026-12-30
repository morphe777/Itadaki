import type { Idea } from '@/lib/api';
import { enqueue } from '@/lib/queue';

/** The AI writes the recipe of an idea, from its photo when it has one (R-IMPORT-03): one call, never sent twice. */
export const readPhoto = (idea: Pick<Idea, 'id' | 'name'>) =>
  enqueue({
    slow: true,
    method: 'POST',
    path: `/ideas/${idea.id}/recipe`,
    tag: { kind: 'recipe', name: idea.name },
  });
