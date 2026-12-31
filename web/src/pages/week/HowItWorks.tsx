import {
  CalendarRange,
  Check,
  MousePointerClick,
  RefreshCw,
  ShoppingBasket,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { type Guide, HowTo } from '@/components/HowTo';

const GUIDE: Guide = {
  page: 'week',
  steps: [
    ['typical', CalendarRange],
    ['generate', Sparkles],
    ['choose', MousePointerClick],
    ['shop', ShoppingBasket],
  ],
  notions: [
    ['select', Check, 'bg-primary text-primary-foreground'],
    ['other', RefreshCw],
    ['reject', X, 'bg-danger-soft text-danger'],
    ['undo', Undo2],
  ],
};

/** How a week is made, and what each button of a proposal really does (what « Rejeter » changes, how to undo it). */
export const HowItWorks = ({ onClose }: { onClose: () => void }) => <HowTo guide={GUIDE} onClose={onClose} />;
