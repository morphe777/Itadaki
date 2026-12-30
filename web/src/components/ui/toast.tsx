import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { Button } from './button';

type Tone = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  tone: Tone;
  text: string;
  action?: { label: string; run: () => void };
}
type Show = (text: string, options?: { tone?: Tone; action?: ToastItem['action'] }) => void;

const ToastContext = createContext<Show>(() => undefined);

/** Feedback after an action: bottom right, 4 s (8 s with an action); errors stay until closed. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const close = useCallback((id: number) => setItems((all) => all.filter((x) => x.id !== id)), []);
  const show = useCallback<Show>(
    (text, options) => {
      next.current += 1;
      const item: ToastItem = {
        id: next.current,
        tone: options?.tone ?? 'success',
        text,
        action: options?.action,
      };
      setItems((all) => [...all.slice(-3), item]);
      if (item.tone !== 'error') setTimeout(() => close(item.id), item.action ? 8000 : 4000);
    },
    [close],
  );
  const icons = useMemo(
    () => ({
      success: <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />,
      error: <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger" />,
      info: <Info className="mt-0.5 size-4 shrink-0 text-primary" />,
    }),
    [],
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="fixed right-4 bottom-[calc(16px+var(--bottom-bar,0px))] z-50 flex w-[min(380px,calc(100vw-32px))] flex-col gap-2 print:hidden">
        {items.map((item) => (
          <div
            key={item.id}
            role={item.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'flex animate-[toast-in_180ms_ease-out] items-start gap-3 rounded-lg border border-border bg-surface-raised px-4 py-3 text-sm shadow-lg',
              item.tone === 'error' && 'border-danger-border bg-danger-soft',
            )}
          >
            {icons[item.tone]}
            <p className="flex-1">{item.text}</p>
            {item.action && (
              <Button
                variant="ghost"
                size="sm"
                className="-my-1 text-primary"
                onClick={() => {
                  item.action?.run();
                  close(item.id);
                }}
              >
                {item.action.label}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className="-my-1"
              aria-label={t('common.close')}
              onClick={() => close(item.id)}
            >
              <X />
            </Button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): Show {
  return useContext(ToastContext);
}
