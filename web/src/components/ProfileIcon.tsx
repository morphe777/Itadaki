import {
  Baby,
  BriefcaseBusiness,
  Dumbbell,
  Feather,
  Fish,
  Flame,
  Heart,
  IceCreamCone,
  Leaf,
  type LucideIcon,
  PartyPopper,
} from 'lucide-react';

/** R-WEEK-07: the icons a profile may have, by the name kept in the settings (same list as the server). */
export const PROFILE_ICONS: Record<string, LucideIcon> = {
  dumbbell: Dumbbell,
  'ice-cream': IceCreamCone,
  feather: Feather,
  heart: Heart,
  flame: Flame,
  leaf: Leaf,
  fish: Fish,
  baby: Baby,
  party: PartyPopper,
  briefcase: BriefcaseBusiness,
};

export function ProfileIcon({ icon, className }: { icon: string; className?: string }) {
  const Icon = PROFILE_ICONS[icon] ?? Heart;
  return <Icon className={className} aria-hidden="true" />;
}
