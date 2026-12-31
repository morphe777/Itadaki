import { Plus, Trash2, Undo2 } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { useT } from '@/i18n';
import type { VersionCompare } from '@/lib/api';
import { useRowKeys } from '@/lib/rowKeys';
import { cn } from '@/lib/utils';
import { CHANGE_BOX } from './IngredientRows';

/** R-STEPS-02: a title goes with the step below, a bullet or a tip with the step above; any other line is a step. */
export function splitSteps(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const last = out.at(-1);
    if (last !== undefined && (/^[->] /.test(line) || /^## [^\n]*$/.test(last)))
      out[out.length - 1] += `\n${line}`;
    else out.push(line);
  }
  return out;
}

/** R-VERSION-02: one field per step. Enter starts the next step; several lines pasted make several steps. What differs
 * from the main recipe is coloured: the whole step when added, its words when changed, struck through when removed. */
export function StepRows({
  value,
  onChange,
  compare,
}: {
  value: string[];
  onChange: (steps: string[]) => void;
  compare?: VersionCompare;
}) {
  const t = useT();
  const rows = useRowKeys(value.length);
  const box = useRef<HTMLFieldSetElement>(null);
  const diff = compare?.steps.length === value.length ? compare.steps : undefined;
  const set = (n: number, text: string) => {
    const parts = splitSteps(text);
    onChange([...value.slice(0, n), ...parts, ...value.slice(n + 1)]);
    if (parts.length > 1)
      requestAnimationFrame(() => {
        const next = box.current?.querySelectorAll('textarea')[n + parts.length - 1];
        next?.focus();
        next?.setSelectionRange(0, 0);
      });
  };
  return (
    <fieldset ref={box} className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-muted">{t('versions.steps')}</legend>
      {value.map((step, n) => {
        const d = diff?.[n];
        return (
          <div
            key={rows.keys[n]}
            data-change={d?.change || undefined}
            className={cn('flex flex-col gap-1', d?.change && CHANGE_BOX[d.change])}
          >
            <div className="flex items-start gap-2">
              <span className="w-5 pt-1.5 text-right text-sm text-muted tabular">{n + 1}</span>
              <Textarea
                rows={1}
                aria-label={t('versions.step', { n: n + 1 })}
                className="field-sizing-content min-h-9"
                value={step}
                onChange={(e) => set(n, e.target.value)}
              />
              <Button
                size="icon-sm"
                variant="danger-ghost"
                aria-label={t('versions.deleteStep', { n: n + 1 })}
                onClick={() => {
                  rows.remove(n);
                  onChange(value.filter((_, i) => i !== n));
                }}
              >
                <Trash2 />
              </Button>
            </div>
            {d?.change === 'added' && (
              <p className="pl-7 text-xs font-medium text-success">+ {t('versions.added')}</p>
            )}
            {d?.change === 'changed' && (
              <p className="pl-7 text-xs leading-5 text-muted">
                {d.parts.map((p, i) => {
                  const key = i;
                  if (p.change === 'removed')
                    return (
                      <del key={key} className="rounded-sm bg-danger-soft text-danger">
                        {p.text}
                      </del>
                    );
                  if (p.change === 'added')
                    return (
                      <ins key={key} className="rounded-sm bg-success-soft text-success no-underline">
                        {p.text}
                      </ins>
                    );
                  return <span key={key}>{p.text}</span>;
                })}
              </p>
            )}
          </div>
        );
      })}
      {compare?.steps_removed.map((s) => (
        <div
          key={`${s.position}-${s.text}`}
          data-change="removed"
          className={cn('flex items-start gap-2 text-sm', CHANGE_BOX.removed)}
        >
          <span className="w-5 text-right">−</span>
          <del className="min-w-0 flex-1 break-words">{s.text}</del>
          <Button
            size="sm"
            onClick={() => onChange([...value.slice(0, s.position), s.text, ...value.slice(s.position)])}
          >
            <Undo2 />
            {t('versions.restore')}
          </Button>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        className="self-start text-primary"
        onClick={() => onChange([...value, ''])}
      >
        <Plus />
        {t('versions.addStep')}
      </Button>
    </fieldset>
  );
}
