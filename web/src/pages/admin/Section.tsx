import { Card } from '@/components/ui/card';

/** One section: title and help on the left, fields on the right (stacked on narrow screens). */
export function Section({
  id,
  title,
  help,
  note,
  children,
}: {
  id: string;
  title: string;
  help?: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="grid scroll-mt-20 gap-4 border-t border-border py-7 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8"
    >
      <div className="md:sticky md:top-20 md:self-start">
        <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
        {help && <p className="mt-1 text-sm leading-5 text-muted">{help}</p>}
        {note && <p className="mt-2 text-xs text-subtle">{note}</p>}
      </div>
      <Card className="flex min-w-0 flex-col gap-4">{children}</Card>
    </section>
  );
}
