import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Loader2, ReceiptText } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { SortableTable } from '@/components/ui/sortable-table';
import { useToast } from '@/components/ui/toast';
import { errorText, useLang, useT } from '@/i18n';
import {
  ApiError,
  api,
  type Invoice,
  type InvoiceLines,
  type Invoices as InvoicesView,
  type RefusedInvoice,
} from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { PRODUCTS, useMoney } from '../products/shared';

const STORE = 'carrefour'; // the only one whose invoices are read
const INVOICES = [...PRODUCTS, 'invoices'];

/** R-INV-01: read one by one; what came of it is kept, like the ones the extension sends (R-INV-03). */
function useImport() {
  const t = useT();
  const lang = useLang();
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (files: File[]) => {
      const out = { added: 0, known: 0, created: 0 };
      const refused: (Partial<RefusedInvoice> & { reason: RefusedInvoice['reason'] })[] = [];
      for (const f of files) {
        try {
          const pdf = new Blob([f], { type: 'application/pdf' });
          const r = await api.post<{ known: boolean; created: number }>(`/invoices?store=${STORE}`, pdf);
          if (r.known) out.known += 1;
          else out.added += 1;
          out.created += r.created;
        } catch (e) {
          if (!(e instanceof ApiError) || !e.about.reason) throw e; // not the invoice: the network, the server
          refused.push({ ...(e.about as unknown as RefusedInvoice), name: f.name });
        }
      }
      await api.post('/invoices/retrievals', {
        store: STORE,
        source: 'file',
        added: out.added,
        known: out.known,
        refused,
      });
      return { ...out, refused: refused.length };
    },
    onSuccess: (r) => {
      if (r.added + r.known > 0) toast(t('prod.invoicesRead', { ...r }));
      if (r.refused > 0) toast(t('inv.refusedToast', { n: r.refused }), { tone: 'error' });
    },
    onError: (e: Error) => toast(errorText(lang, e), { tone: 'error' }),
    onSettled: async () => {
      // A first list still on its way was read before the import: given up, or it would be kept.
      await qc.cancelQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: PRODUCTS });
      qc.invalidateQueries({ queryKey: ['product-run'] });
    },
  });
}

export function Invoices({ open, onOpen }: { open?: number; onOpen: (invoice: number | undefined) => void }) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const view = useQuery({ queryKey: INVOICES, queryFn: () => api.get<InvoicesView>('/invoices') }).data;
  if (!view) return <p className="text-muted">{t('common.loading')}</p>;
  const day = (iso: string) => formatDate(iso, lang);
  return (
    <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <SortableTable<Invoice>
        rows={view.invoices}
        rowKey={(x) => x.id}
        initialSort="day"
        initialDir={-1}
        onRowClick={(x) => onOpen(x.id)}
        empty={<EmptyState icon={<ReceiptText />}>{t('spend.none')}</EmptyState>}
        columns={[
          {
            key: 'day',
            label: t('inv.day'),
            value: (x) => x.day,
            className: 'w-32',
            render: (x) => (
              <button
                type="button"
                className="font-semibold tabular hover:text-primary"
                aria-label={t('inv.openOf', { day: day(x.day), number: x.number })}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(x.id);
                }}
              >
                {day(x.day)}
              </button>
            ),
          },
          {
            key: 'number',
            label: t('inv.number'),
            value: (x) => x.number,
            className: 'tabular max-sm:hidden',
          },
          { key: 'store', label: t('inv.store'), value: (x) => x.store, className: 'max-sm:hidden' },
          {
            key: 'paid',
            label: t('inv.paid'),
            value: (x) => x.paid,
            className: 'w-28 text-right font-semibold tabular',
            render: (x) => money(x.paid),
          },
          {
            key: 'read',
            label: t('inv.readOn'),
            value: (x) => x.read_at,
            className: 'w-40 text-right text-muted tabular',
            render: (x) => day(x.read_at),
          },
        ]}
      />
      <div className="flex flex-col gap-4">
        {view.last && (
          <Card className="flex flex-col gap-3 p-4.5" data-testid="last-retrieval">
            <div>
              <h3 className="text-lg font-semibold">{t('inv.last')}</h3>
              <p className="text-xs text-muted">
                {t(`inv.by.${view.last.source}`, { day: day(view.last.at) })}
              </p>
            </div>
            <dl className="grid grid-cols-3">
              {(['added', 'known', 'refused'] as const).map((k) => {
                const n = view.last?.[k] ?? 0;
                return (
                  <div key={k} className="flex flex-col-reverse">
                    <dt className="text-xs text-muted">{t(`inv.${k}${n > 1 ? 's' : ''}`)}</dt>
                    <dd
                      className={cn(
                        'font-display text-2xl font-bold tabular',
                        k === 'added' && n > 0 && 'text-success',
                        k === 'refused' && n > 0 && 'text-primary',
                      )}
                    >
                      {n}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </Card>
        )}
        {view.refused.map((x) => (
          <Refused key={`${x.number}${x.name}${x.at}`} of={x} />
        ))}
        <Add />
      </div>
      {open !== undefined && <Lines id={open} onClose={() => onOpen(undefined)} />}
    </div>
  );
}

function Refused({ of: x }: { of: RefusedInvoice }) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  return (
    <div
      className="flex flex-col gap-1 rounded-[20px] border border-primary-border bg-primary-softer p-4.5 text-sm"
      data-testid="refused-invoice"
    >
      <h3 className="font-semibold text-primary">
        {x.day
          ? t('inv.refusedOf', { day: formatDate(x.day, lang) })
          : t('inv.refusedName', { name: x.name })}
      </h3>
      {x.number && <p className="text-xs text-muted">{t('inv.numberIs', { number: x.number })}</p>}
      <p>
        {t(`inv.why.${x.reason}`)}{' '}
        {x.read !== null &&
          x.printed !== null &&
          t('inv.readPrinted', { read: money(x.read), printed: money(x.printed) })}
      </p>
      <p>{t('inv.missing')}</p>
    </div>
  );
}

function Add() {
  const t = useT();
  const read = useImport();
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const send = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (files.length && !read.isPending) read.mutate(files);
  };
  const drag = (on: boolean) => (e: DragEvent) => {
    e.preventDefault();
    setOver(on);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is a shortcut of the button inside
    <div
      className={cn(
        'flex flex-col items-start gap-3 rounded-[20px] border border-border bg-surface p-4.5 shadow-sm',
        over && 'border-dashed border-primary bg-primary-softer',
      )}
      data-testid="invoice-drop"
      onDragOver={drag(true)}
      onDragLeave={drag(false)}
      onDrop={(e) => {
        drag(false)(e);
        send(e.dataTransfer.files);
      }}
    >
      <div>
        <h3 className="text-lg font-semibold">{t('inv.add')}</h3>
        <p className="text-sm text-muted">{t('inv.addText')}</p>
      </div>
      <input
        ref={file}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        data-testid="invoice-file"
        onChange={(e) => {
          send(e.target.files);
          e.target.value = '';
        }}
      />
      <Button variant="primary" disabled={read.isPending} onClick={() => file.current?.click()}>
        {read.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <FileUp />}
        {t('inv.import')}
      </Button>
    </div>
  );
}

function Lines({ id, onClose }: { id: number; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const money = useMoney();
  const x = useQuery({
    queryKey: [...INVOICES, id],
    queryFn: () => api.get<InvoiceLines>(`/invoices/${id}`),
  }).data;
  return (
    <Dialog
      open
      onClose={onClose}
      title={x ? t('inv.title', { store: x.store, day: formatDate(x.day, lang) }) : t('common.loading')}
    >
      {x && (
        <>
          <p className="mb-3 text-sm text-muted">{t('inv.numberIs', { number: x.number })}</p>
          <SortableTable<InvoiceLines['lines'][number] & { n: number }>
            rows={x.lines.map((l, n) => ({ ...l, n }))}
            rowKey={(l) => l.n}
            initialSort="section"
            columns={[
              {
                key: 'name',
                label: t('prod.product'),
                value: (l) => l.name,
                render: (l) => (
                  <div className="min-w-0 py-1">
                    <span className="block truncate font-medium">{l.name}</span>
                    <span className="block truncate text-xs text-muted">{l.brand}</span>
                  </div>
                ),
              },
              {
                key: 'section',
                label: t('inv.aisle'),
                value: (l) => l.section || t('prod.toClassify'),
                className: 'w-40 max-sm:hidden',
              },
              {
                key: 'bought',
                label: t('spend.bought'),
                value: (l) => l.bought,
                className: 'w-24 text-right tabular',
              },
              {
                key: 'spent',
                label: t('inv.price'),
                value: (l) => l.spent,
                className: 'w-24 text-right font-semibold tabular',
                render: (l) => money(l.spent),
              },
            ]}
          />
          <dl className="mt-3 flex flex-col gap-1 px-3 text-sm">
            <div className="flex justify-between text-muted">
              <dt>{t('spend.rest')}</dt>
              <dd className="tabular">{money(x.rest).replace('-', '−')}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>{t('inv.paid')}</dt>
              <dd className="tabular">{money(x.paid)}</dd>
            </div>
          </dl>
        </>
      )}
    </Dialog>
  );
}
