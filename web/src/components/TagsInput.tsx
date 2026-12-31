import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n';
import { api, type TagUse } from '@/lib/api';
import { tidyWord, WordListEditor } from './WordListEditor';

/** R-TAG-01: the tags of a recipe or a component, those already in use offered while typing. */
export function TagsInput(props: {
  id?: string;
  'aria-describedby'?: string;
  items: string[];
  onChange: (tags: string[]) => void;
  plain?: false | string;
}) {
  const t = useT();
  const known = useQuery({ queryKey: ['tags'], queryFn: () => api.get<TagUse[]>('/tags') }).data ?? [];
  return (
    <WordListEditor
      {...props}
      label={t('tags.new')}
      tidy={tidyWord}
      suggestions={known.map((x) => x.name)}
      keepTyped
    />
  );
}
