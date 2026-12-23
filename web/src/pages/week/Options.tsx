import { CalendarRange, MoreHorizontal, Trash2, Users } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import type { Week } from '@/lib/api';
import { Stepper } from './Guests';
import { weekGuests } from './stats';

/** ⋯ menu of the week, for what is not used every day: guests of the week (R-WEEK-09), typical week (R-WEEK-04),
 * clear the menu (R-WEEK-11). */
export function WeekOptions({
  week,
  busy,
  onGuests,
  onTypical,
  onClear,
}: {
  week: Week;
  /** The engine works on the week. */
  busy: boolean;
  onGuests: (guests: number | null) => void;
  onTypical: () => void;
  onClear: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const [guests, setGuests] = useState(false);
  const toGuests = useRef(false); // the small window opens: the focus goes to it, not back to the menu button
  const { value, varies, auto } = weekGuests(week.slots);
  const filled =
    week.slots.some((s) => !s.rating && (s.proposal_id !== null || s.off_track)) ||
    week.proposals.some(
      (p) => p.status !== 'rejected' && !week.slots.some((s) => s.rating && s.proposal_id === p.id),
    );
  const typical = async () => {
    const yes = await confirm({
      title: t('week.confirmTypicalTitle'),
      text: t('week.confirmTypical'),
      confirm: t('week.loadTypical'),
    });
    if (yes) onTypical();
  };
  const clear = async () => {
    const yes = await confirm({
      title: t('week.confirmClearTitle'),
      text: t('week.confirmClear'),
      confirm: t('week.clear'),
      danger: true,
    });
    if (yes) onClear();
  };
  return (
    <Popover open={guests} onOpenChange={setGuests}>
      <DropdownMenu>
        <PopoverAnchor asChild>
          <span>
            <Tip title={t('week.options')} label={t('tip.weekOptions')}>
              <DropdownMenuTrigger asChild>
                <Button size="icon" aria-label={t('week.options')} data-testid="week-options">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
            </Tip>
          </span>
        </PopoverAnchor>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(e) => {
            if (toGuests.current) e.preventDefault();
            toGuests.current = false;
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              toGuests.current = true;
              setGuests(true);
            }}
          >
            <Users />
            {t('week.guestsWeek')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={typical}>
            <CalendarRange />
            {t('week.loadTypical')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-danger" disabled={busy || !filled} onSelect={clear}>
            <Trash2 />
            {t('week.clear')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent className="w-72">
        <h2 className="mb-1 text-sm font-semibold">{t('week.guestsWeek')}</h2>
        <Stepper
          testId="week-guests"
          value={value}
          auto={auto}
          help={t(varies ? 'week.guestsWeekVaries' : 'week.guestsWeekHelp')}
          onChange={onGuests}
        />
      </PopoverContent>
    </Popover>
  );
}
