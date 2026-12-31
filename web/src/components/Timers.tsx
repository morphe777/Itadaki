import { useNavigate, useRouterState } from '@tanstack/react-router';
import { BellRing, Minus, Plus, Timer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import {
  type CookTimer,
  clock,
  extendTimer,
  prepareSound,
  ring,
  secondsLeft,
  stopTimer,
  useTimers,
} from '@/lib/timers';
import { cn } from '@/lib/utils';
import { durationText, Runs } from './Steps';
import { Button } from './ui/button';

/** Goes on twice a second while there is something to count. */
export function useNow(timers: CookTimer[]): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!timers.length) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 500);
    document.addEventListener('visibilitychange', tick); // back from another app: at once
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [timers]);
  return now;
}

/** R-COOK-01, R-COOK-05: the screen stays on in the kitchen, and on every page while a timer runs. */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let lock: WakeLockSentinel | null = null;
    let left = false;
    const release = (l: WakeLockSentinel | null) =>
      l?.release().catch((e) => console.warn('screen wake lock release', e));
    const take = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (left) release(l);
          else lock = l;
        })
        .catch((e) => console.warn('screen wake lock refused', e));
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', take);
      release(lock);
    };
  }, [on]);
}

/** The page is a dish being cooked: its timers are on it. */
export const useCooking = () =>
  useRouterState({
    select: (s) => {
      const q = s.location.search as { slot?: number; recipe?: number };
      return s.location.pathname === '/cuisine' && !!(q.slot || q.recipe);
    },
  });

/** Opens the step a timer comes from. */
export function useShowStep() {
  const navigate = useNavigate();
  const cooking = useCooking(); // from a dish to another: « × » still goes back to where the first one was opened from
  return (t: CookTimer) =>
    navigate({ to: '/cuisine', search: { ...t.dish, step: t.step + 1 }, replace: cooking });
}

/** R-COOK-05: on every page: the first timer to end, and the alarm of those that have ended. */
export function TimerLayer() {
  const t = useT();
  const timers = useTimers();
  const cooking = useCooking();
  const show = useShowStep();
  const now = useNow(timers);
  useWakeLock(timers.length > 0 || cooking);
  // Opened again with timers going on: the first touch makes the sound possible.
  useEffect(() => {
    if (!timers.length) return;
    window.addEventListener('pointerdown', prepareSound, { once: true });
    return () => window.removeEventListener('pointerdown', prepareSound);
  }, [timers.length]);
  const over = timers.filter((x) => secondsLeft(x, now) <= 0);
  const [first] = timers.filter((x) => secondsLeft(x, now) > 0);
  const others = timers.length - over.length - 1;
  return (
    <>
      {first && !cooking && (
        <button
          type="button"
          data-testid="timer-pill"
          aria-label={t('timer.show', { name: first.name, left: clock(secondsLeft(first, now)) })}
          className="fixed bottom-[calc(16px+var(--bottom-bar,0px))] left-[calc(16px+env(safe-area-inset-left))] z-50 flex h-[48px] max-w-[min(340px,calc(100vw-32px))] items-center gap-2.5 rounded-full bg-primary px-[18px] text-[15px] text-primary-foreground shadow-lg print:hidden"
          onClick={() => show(first)}
        >
          <Timer className="size-5 shrink-0" aria-hidden="true" />
          <b className="text-[18px] tabular">{clock(secondsLeft(first, now))}</b>
          <span className="truncate">{first.name}</span>
          {others > 0 && <span className="shrink-0 tabular">+{others}</span>}
        </button>
      )}
      {over.length > 0 && <Alarm timers={over} now={now} onShow={show} />}
    </>
  );
}

/** Above everything, until each one is answered: which timer has ended, and what is to be done. */
function Alarm({
  timers,
  now,
  onShow,
}: {
  timers: CookTimer[];
  now: number;
  onShow: (t: CookTimer) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    // Only an answer closes it: neither Escape, nor Escape twice.
    const again = () => d.isConnected && d.showModal();
    d.addEventListener('close', again);
    ring();
    const id = window.setInterval(ring, 2000);
    return () => {
      window.clearInterval(id);
      d.removeEventListener('close', again);
    };
  }, []);
  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-label={t('timer.over')}
      onCancel={(e) => e.preventDefault()}
      className="m-auto max-h-[calc(100dvh-48px)] w-[min(860px,calc(100vw-32px))] max-w-none overflow-y-auto bg-transparent p-0 text-foreground backdrop:bg-alarm"
    >
      <div className="flex flex-col gap-3.5">
        {timers.map((x) => (
          <AlarmCard key={x.id} timer={x} now={now} onShow={onShow} />
        ))}
      </div>
    </dialog>
  );
}

const BIG =
  'inline-flex h-[68px] items-center justify-center rounded-[34px] px-5 text-[19px] font-semibold max-sm:h-[56px] max-sm:w-full max-sm:flex-none';

function AlarmCard({
  timer: x,
  now,
  onShow,
}: {
  timer: CookTimer;
  now: number;
  onShow: (t: CookTimer) => void;
}) {
  const t = useT();
  const [more, setMore] = useState(2); // for this alarm only
  return (
    <section data-testid="alarm" className="overflow-hidden rounded-[24px] bg-surface-raised">
      <p className="flex items-center gap-3 bg-primary px-8 py-3.5 text-[21px] font-semibold text-primary-foreground max-sm:px-5 max-sm:text-[17px]">
        <BellRing className="size-[26px] shrink-0" aria-hidden="true" />
        <span className="flex-1">{t('timer.ended', { time: durationText(x.minutes) })}</span>
        <span className="font-medium tabular">{t('timer.since', { time: clock(-secondsLeft(x, now)) })}</span>
      </p>
      <div className="px-8 pt-[18px] pb-[26px] max-sm:px-5">
        <h2 className="text-[42px] leading-[1.2] font-bold tracking-[-0.01em] break-words max-sm:text-[28px]">
          {x.name}
        </h2>
        <div className="mt-4 rounded-2xl border border-border bg-surface px-[18px] py-3.5">
          <p className="text-[15px] text-muted">{x.where}</p>
          {x.lines.map((l, n) => {
            const key = `${n}-${l.kind}`;
            return (
              <p key={key} className="mt-1 text-[22px] leading-[1.45] max-sm:text-[17px]">
                {l.kind === 'tip' && <b>{t('steps.tip')}</b>}
                {l.kind === 'bullet' && '• '}
                <Runs runs={l.runs} />
              </p>
            );
          })}
        </div>
        <div className="mt-5 flex gap-3 max-sm:flex-col">
          <button
            type="button"
            className={cn(BIG, 'flex-[1.3] bg-primary text-primary-foreground active:bg-primary-active')}
            onClick={() => stopTimer(x.id)}
          >
            {t('timer.stop')}
          </button>
          <button
            type="button"
            className={cn(BIG, 'flex-1 border border-border-strong bg-surface-raised')}
            onClick={() => {
              stopTimer(x.id);
              onShow(x);
            }}
          >
            {t('timer.step')}
          </button>
          <fieldset
            aria-label={t('timer.moreTime')}
            className={cn(
              BIG,
              'flex-[1.5] overflow-hidden border border-border-strong bg-surface-raised px-0!',
            )}
          >
            <Button
              variant="ghost"
              className="h-full! w-[62px]! rounded-none px-0! text-primary [&_svg]:size-[22px]!"
              aria-label={t('timer.lessMinute')}
              disabled={more <= 1}
              onClick={() => setMore(more - 1)}
            >
              <Minus />
            </Button>
            <button
              type="button"
              className="h-full min-w-0 flex-1 border-x border-border-strong tabular"
              onClick={() => extendTimer(x.id, more)}
            >
              {t('timer.more', { n: more })}
            </button>
            <Button
              variant="ghost"
              className="h-full! w-[62px]! rounded-none px-0! text-primary [&_svg]:size-[22px]!"
              aria-label={t('timer.moreMinute')}
              disabled={more >= 60}
              onClick={() => setMore(more + 1)}
            >
              <Plus />
            </Button>
          </fieldset>
        </div>
      </div>
    </section>
  );
}
