import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, GroupField, Input, Select } from '@/components/ui/input';
import { errorText, useLang, useT } from '@/i18n';
import { api, type Home, type IngredientLinks, type Product } from '@/lib/api';
import { useChanged } from '@/lib/hooks';
import { FindProduct } from './FindProduct';
import { cheapest, StatusBadge } from './ProductList';
import { GradePair, HOMES, homeOf, PRODUCTS, pack, useIngredients, useMoney, useProducts } from './shared';

const MEASURED = ['g', 'kg', 'ml', 'cl', 'l'];

/** The products of an ingredient, given by its name: from the shopping list too, whose words are the same. */
export function IngredientDialog({
  name,
  itemKey,
  onClose,
}: {
  name: string;
  itemKey: string;
  onClose: () => void;
}) {
  const t = useT();
  const ingredients = useIngredients();
  const products = useProducts();
  if (!ingredients.data || !products.data) return null;
  const same = ingredients.data.find((i) => i.key === itemKey);
  const blank: IngredientLinks = {
    key: itemKey,
    name,
    units: [],
    count: 0,
    kind: 'notepad',
    ignored: false,
    weights: {},
    lasting: null,
    keeps: false,
    home_until: null,
    products: [],
  };
  return (
    <Editor
      key={itemKey}
      title={t('prod.ingredientTitle', { name })}
      ingredient={same ?? blank}
      products={products.data}
      onClose={onClose}
    />
  );
}

/** R-LINK-01: the first product is the preferred one; the next ones are taken when a store does not sell it. */
function Editor({
  title,
  ingredient: i,
  products,
  onClose,
}: {
  title: string;
  ingredient: IngredientLinks;
  products: Product[];
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const qc = useQueryClient();
  const [ids, setIds] = useState(i.products.map((p) => p.id));
  const [home, setHome] = useState<Home>(homeOf(i));
  const [lasting, setLasting] = useState(i.lasting);
  const units = i.units.filter((u) => !MEASURED.includes(u));
  const [weights, setWeights] = useState<Record<string, string>>(
    Object.fromEntries(units.map((u) => [u, i.weights[u] ? String(i.weights[u]) : ''])),
  );
  const [q, setQ] = useState('');
  const [finding, setFinding] = useState(false);
  const linked = useChanged(ids);
  const said = useChanged(home);
  const changed = useChanged([ids, home, lasting, weights]);
  const save = useMutation({
    mutationFn: () =>
      api.put('/ingredients', {
        name: i.name,
        // Not touched: what the AI chose stays its choice.
        ...(linked ? { product_ids: ids } : {}),
        // Said again only when changed: the four weeks do not start over.
        ...(said ? { home } : {}),
        lasting,
        weights: {
          ...i.weights,
          ...Object.fromEntries(
            Object.entries(weights)
              .map(([u, w]) => [u, Number(w.replace(',', '.'))] as const)
              .filter(([, w]) => w > 0),
          ),
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['shopping'] });
      onClose();
    },
  });
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length
    ? products
        .filter(
          (p) =>
            p.status !== 'rejected' &&
            !ids.includes(p.id) &&
            words.every((w) => `${p.name} ${p.brand}`.toLowerCase().includes(w)),
        )
        .slice(0, 8)
    : [];
  const chosen = ids.map((id) => products.find((p) => p.id === id)).filter((p) => p !== undefined);
  const line = (p: Product) =>
    [p.brand, pack(p), cheapest(p) && money(cheapest(p)?.price ?? 0)].filter(Boolean).join(' · ');
  if (finding)
    return (
      <FindProduct
        words={i.name}
        onClose={() => setFinding(false)}
        onPick={(p) => {
          setIds([...ids.filter((x) => x !== p.id), p.id]);
          setFinding(false);
        }}
      />
    );
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      onOutside={() => {
        if (save.isPending) return;
        if (changed) save.mutate();
        else onClose();
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <GroupField label={t('prod.chosen')} hint={t('prod.chosenHint')}>
          {chosen.length === 0 && <p className="text-sm text-muted">{t('prod.noneChosen')}</p>}
          <ol className="flex flex-col divide-y divide-border">
            {chosen.map((p, n) => (
              <li key={p.id} className="flex items-center gap-3 py-2.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {p.name}
                    {n === 0 && <Badge tone="primary">{t('prod.preferred')}</Badge>}
                    <StatusBadge status={p.status} />
                    {!linked && i.products.find((x) => x.id === p.id)?.chosen_by === 'ai' && (
                      <Badge>{t('prod.byAi')}</Badge>
                    )}
                  </span>
                  <span className="text-xs text-muted">{line(p)}</span>
                  <GradePair health={p.health} green={p.green} />
                </div>
                {n > 0 && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('prod.prefer', { name: p.name })}
                    onClick={() => setIds([p.id, ...ids.filter((x) => x !== p.id)])}
                  >
                    <ArrowUp />
                  </Button>
                )}
                <Button
                  size="icon-sm"
                  variant="danger-ghost"
                  aria-label={t('prod.unlink', { name: p.name })}
                  onClick={() => setIds(ids.filter((x) => x !== p.id))}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ol>
        </GroupField>
        <div className="flex flex-col gap-1">
          <div className="flex gap-2">
            <Input
              aria-label={t('prod.addMine')}
              placeholder={t('prod.addMine')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button onClick={() => setFinding(true)}>
              <Plus />
              {t('prod.addOther')}
            </Button>
          </div>
          {matches.length > 0 && (
            <ul className="flex flex-col" aria-label={t('prod.results')}>
              {matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-primary-softer"
                    onClick={() => {
                      setIds([...ids, p.id]);
                      setQ('');
                    }}
                  >
                    {p.name}
                    <span className="text-xs text-muted">{line(p)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {units.length > 0 && (
          <GroupField label={t('prod.weights')} hint={t('prod.weightsHint')}>
            <div className="grid gap-3 sm:grid-cols-3">
              {units.map((u) => (
                <Field key={u} label={t('prod.weightOf', { unit: u })}>
                  <Input
                    inputMode="decimal"
                    value={weights[u]}
                    onChange={(e) => setWeights({ ...weights, [u]: e.target.value })}
                  />
                </Field>
              ))}
            </div>
          </GroupField>
        )}
        <Field label={t('home.label')} hint={t('home.hint')}>
          <Select value={home} onChange={(e) => setHome(e.target.value as Home)}>
            {HOMES.map((h) => (
              <option key={h} value={h}>
                {t(`home.${h}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('stock.lasting')} hint={t('stock.lastingHint')}>
          <Select
            value={lasting === null ? '' : lasting ? 'yes' : 'no'}
            onChange={(e) => setLasting(e.target.value === '' ? null : e.target.value === 'yes')}
          >
            <option value="">{t('stock.byAisle')}</option>
            <option value="yes">{t('stock.yes')}</option>
            <option value="no">{t('stock.no')}</option>
          </Select>
        </Field>
        {save.error && <p className="text-sm text-danger">{errorText(lang, save.error)}</p>}
      </div>
    </Dialog>
  );
}
