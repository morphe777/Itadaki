import { setOffline } from './net';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The reason comes from Itadaki itself, not from a proxy in front of it. */
    public said = false,
    /** What a program needs to know of it (a refused invoice: its number, its day…). */
    public about: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const raw = body instanceof Blob;
  const res = await fetch(`/api${path}`, {
    method,
    signal,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': raw ? body.type : 'application/json' },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  }).catch((e) => {
    console.warn('server not reached', e); // the browser has its own words for it, in its own language
    setOffline(true);
    throw new Error('server not reached');
  });
  setOffline(res.headers.has('x-kept')); // R-OFF-01: given by the service worker, from this device
  if (!res.ok) {
    let detail = res.statusText;
    let said = false;
    let about: Record<string, unknown> | undefined;
    try {
      const data = await res.json();
      said = data.detail !== undefined;
      about = data.about;
      detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
    } catch {
      detail = res.statusText;
    }
    throw new ApiError(res.status, detail, said, about);
  }
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

export type Meal = 'lunch' | 'dinner';

export interface Ingredient {
  /** R-ING-01: what is bought (« Carotte »). */
  name: string;
  quantity: number | null;
  unit: string;
  /** R-ING-01: how it is cut or prepared (« en julienne »), empty if none. */
  detail: string;
}

export interface Recipe {
  id: number;
  name: string;
  base_servings: number;
  ingredients: Ingredient[];
  steps: string[];
  tags: string[];
  equipment: string[];
  status: Status;
  /** R-RATE-01: what to change next time, for « to improve ». */
  to_change: string;
  /** R-DESC-01: what the dish is, in a sentence or two; written by the AI when empty. */
  description: string;
  notes: string;
  source_url: string;
  origin: string;
  /** R-PHOTO-01: empty when the recipe has no photo. */
  photo_url: string;
  /** R-COUNTRY-01: ISO 3166-1 alpha-2 code, empty when unknown. */
  country: string;
  /** R-TIME-01: minutes, null when unknown. */
  prep_minutes: number | null;
  cook_minutes: number | null;
  minutes: number | null;
  effort: Effort | '';
  /** Title in its own language, empty when unknown. */
  original_name: string;
  /** R-FOOD-01: set by hand ("" = automatic, "none" = none), and the value in use. */
  main_starch: string;
  main_protein: string;
  starch: string;
  protein: string;
  /** R-DISC-03: of the page it comes from, out of 5. */
  source_rating: number | null;
  source_reviews: number;
  /** R-DISH-01: neither starch nor vegetable: the side is probably missing. */
  side_missing: boolean;
  /** R-DISC-15: of a discovery, the day it was found (or typed). */
  created_at: string;
  updated_at: string;
}

/** R-TAG-02: a tag and what has it. */
export interface TagUse {
  name: string;
  recipes: string[];
  components: string[];
}

export const STARCHES = ['rice', 'pasta', 'noodles', 'potato', 'bread', 'semolina', 'grain', 'pulses'];
export const PROTEINS = [
  'beef',
  'pork',
  'poultry',
  'lamb',
  'fish',
  'seafood',
  'egg',
  'cheese',
  'tofu',
  'pulses',
];

/** R-RATE-01: the last rating of a dish; discovery = a recipe never rated. */
export const STATUSES = ['discovery', 'again', 'improve', 'failed'] as const;
export type Status = (typeof STATUSES)[number];

/** R-PLATE-04: a plate already made and rated: known (again), or failed. */
export interface KnownPlate {
  id: number;
  name: string;
  component_ids: number[];
  status: 'again' | 'failed';
  photo_url: string;
  minutes: number | null;
  effort: Effort | '';
  equipment: string[];
  tags: string[];
  updated_at: string;
}

/** R-MENU-07: how the last menu was made. Empty before the first run. */
export interface EngineTrace {
  meals?: { slot: number; label: string }[];
  /** discoveries: a menu made before 0.8.5; plates null: as many as the AI likes. */
  share: { discoveries_max?: number; discoveries?: number; plates: number | null };
  offered: { known: number; new: number; components: number; plates?: number };
  dropped: { dish: string; reason: string }[];
  turns: {
    menu: { slot: number; dish: string }[];
    remarks: { slot: number | null; text: string; blocking: boolean; by: string }[];
  }[];
  final: string[];
}

export interface DiscoveryState {
  items: Recipe[];
  target: number;
  enabled: boolean;
  hour: string;
  per_day: number;
  /** What keeps the engine from running. */
  missing: '' | 'ai' | 'search';
  run: {
    id: number;
    status: 'running' | 'done' | 'failed' | 'cancelled';
    trigger: 'auto' | 'manual';
    started_at: string;
    requested: number;
    added: number;
    tried: number;
    step: string;
    current: string;
    /** R-DISC-12: the combination of keywords the current dish comes from. */
    current_words: string[];
    log: { title: string; name?: string; result: string; reason: string }[];
    /** R-DISC-10: the combinations of keywords tried, and what they gave. */
    combos: { words: string[]; tried: number; found: number }[];
    error: string;
  } | null;
}

/** R-RATE-01: Raté / À améliorer / À refaire; "" = not rated. */
export type Rating = '' | 'failed' | 'improve' | 'again';

/** R-VERSION-01 */
export interface RecipeVersion {
  id: number;
  number: number;
  created_at: string;
  base_servings: number;
  ingredients: Ingredient[];
  steps: string[];
  rating: Rating;
  comment: string;
  /** R-VERSION-03: proposed by the AI, not opened yet. */
  unread: boolean;
  changes: { name: string; change: Exclude<Change, ''>; main: string; version: string }[];
  step_changes: { number: number; change: Exclude<Change, ''> }[];
}

export type Change = '' | 'added' | 'removed' | 'changed';

/** R-VERSION-02: a version being typed, against the main recipe: one line per ingredient and per step sent. */
export interface VersionCompare {
  base_servings: number;
  ingredients: { name: string; change: Change; main: string; version: string }[];
  ingredients_removed: Ingredient[];
  steps: { change: Change; parts: { text: string; change: Change }[] }[];
  steps_removed: { position: number; text: string }[];
}

/** R-EQUIP-05: an appliance absent from the kitchen, and the dishes left out because of it. */
export interface MissingEquipment {
  name: string;
  count: number;
  dishes: string[];
}

export interface ComponentIngredient {
  name: string;
  quantity_per_person: number | null;
  unit: string;
  /** R-ING-01 */
  detail: string;
}

export interface Component {
  id: number;
  name: string;
  category: 'protein' | 'starch' | 'vegetable' | 'sauce';
  preparation: string;
  tags: string[];
  equipment: string[];
  /** R-TIME-02: preparation + cooking, null when unknown. */
  minutes: number | null;
  /** R-SEASON-01: frozen, canned…: no season. */
  year_round: boolean;
  ingredients: ComponentIngredient[];
}

export interface Idea {
  id: number;
  name: string;
  note: string;
  /** R-IDEA-01: empty when it has no photo. */
  photo_url: string;
  recipe_id: number | null;
}

/** R-WEEK-12: start_date = the week to plan, going_on = the one being eaten, meal = the next one of today. */
export interface CurrentWeek {
  start_date: string;
  today: string;
  going_on: string;
  meal: Meal;
}

/** R-EFFORT-01, from the least to the most work; '' = unknown. */
export const EFFORTS = ['simple', 'normal', 'elaborate'] as const;
export type Effort = (typeof EFFORTS)[number];

/** R-WEEK-07: a kind of meal, with what the menu AI is told about it. */
export interface Profile {
  id: string;
  name: string;
  icon: string;
  instruction: string;
}

/** R-PLACE-02: a dish fits under the time and the effort of a meal; what is unknown does not fit under a limit. */
export const fitsMeal = (
  dish: { minutes: number | null; effort: Effort | '' },
  meal: { max_minutes: number | null; max_effort: Effort },
) =>
  (meal.max_minutes === null || (dish.minutes !== null && dish.minutes <= meal.max_minutes)) &&
  (meal.max_effort === 'elaborate' ||
    (dish.effort !== '' && EFFORTS.indexOf(dish.effort) <= EFFORTS.indexOf(meal.max_effort)));
export const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;

export interface Slot {
  id: number;
  position: number;
  day: string;
  meal: Meal;
  covered: boolean;
  /** Effective number of guests (R-WEEK-05). */
  guests: number;
  /** true: follows Administration (people present); false: set by hand. */
  guests_auto: boolean;
  event: string;
  fixed: string;
  /** R-WEEK-10: the fixed meal of the typical week there, even when freed this week. */
  typical_fixed: string;
  fixed_recipe_id: number | null;
  proposal_id: number | null;
  off_track: string;
  /** R-WEEK-07 */
  profile: string;
  /** R-LEFT-01: people more to cook for. */
  leftovers: number;
  /** The same, with the lunches taken to work the day after. */
  leftovers_for: number;
  /** R-LEFT-02: a lunch only: people who take it to work. */
  lunchboxes: number;
  /** The dinner it is cooked with; null = nothing is cooked the evening before. */
  lunchbox_from: number | null;
  /** R-PLACE-02: what the typical week allows. */
  max_minutes: number | null;
  max_effort: Effort;
  /** R-PHOTO-01: photo of the recipe placed (or fixed) on this slot, empty when none. */
  photo_url: string;
  /** R-COUNTRY-01: country of the dish on this slot (placed or fixed), empty when unknown. */
  country: string;
  /** R-DESC-01 */
  description: string;
  /** R-RATE-01; skipped = not made (R-RATE-03). */
  rating: Rating | 'skipped';
}

export interface Proposal {
  id: number;
  kind: 'recipe' | 'plate';
  recipe_id: number | null;
  recipe_status: Status | null;
  /** R-PLATE-04 */
  known_plate: boolean;
  component_ids: number[];
  label: string;
  /** R-COUNTRY-01: country of the recipe, empty when unknown. */
  country: string;
  /** R-TIME-01: preparation + cooking, null when unknown. */
  minutes: number | null;
  effort: Effort | '';
  source: 'known' | 'plate' | 'new' | 'manual';
  status: 'proposed' | 'kept' | 'rejected';
  reason: string;
  /** R-PLACE-01: slots[].position of the meal planned by the engine; null for a dish added by hand. */
  planned_position: number | null;
  /** R-PHOTO-01: photo of the recipe or of the known plate, empty when none. */
  photo_url: string;
  /** R-DESC-01: empty for a plate, whose name says it all. */
  description: string;
  original_name: string;
}

/** R-MENU-09: a few words for its line, the whole sentence behind it. */
export interface EngineRemark {
  position: number | null;
  /** Empty for a menu made before 0.7. */
  short: string;
  text: string;
  /** The explanation alone, read beside its day: neither the meal nor the dish, what matters between ** **. */
  detail: string;
}

export interface Week {
  id: number;
  start_date: string;
  checked_habits: string[];
  engine_remarks: EngineRemark[];
  /** R-MENU-12: the menu read again by the AI, when asked. */
  engine_review: {
    /** Of the last reading, null when there is none. */
    id: number | null;
    /** There is a dish to read. */
    possible: boolean;
    /** The menu changed since the AI last read it. */
    stale: boolean;
    status: 'running' | 'done' | 'failed' | 'cancelled' | null;
    error: string;
  };
  counter: { covered: number; fixed: number; to_find: number; placed: number; kept: number };
  shopping_generated_at: string | null;
  slots: Slot[];
  proposals: Proposal[];
  last_run: {
    id: number;
    status: 'running' | 'done' | 'failed' | 'cancelled';
    iterations: number;
    error: string;
    /** R-ENG-02: progress while it runs. */
    step: '' | 'prepare' | 'compose' | 'check' | 'critique' | 'save';
    turn: number;
    max_turns: number;
    step_started_at: string | null;
    started_at: string;
    finished_at: string | null;
    /** One meal is redone: the other proposals stay on screen. */
    one_meal: boolean;
  } | null;
}

export interface ShoppingItem {
  id: number;
  name: string;
  quantity: number | null;
  unit: string;
  category: string;
  origin: 'menu' | 'habit' | 'consumable' | 'notepad';
  detail: string;
  /** R-SHOP-08 */
  bought: boolean;
}

export interface ShoppingList {
  week_id: number;
  generated_at: string | null;
  /** R-SHOP-09: when the order of the week was received. */
  received_at: string | null;
  categories: string[];
  items: ShoppingItem[];
  products: ShoppingProducts;
}

export interface Person {
  name: string;
  dislikes: string[];
  presence: string[];
}

export interface TypicalSlot {
  key: string;
  covered: boolean;
  fixed: string;
  fixed_recipe_id: number | null;
  /** R-PLACE-02: most minutes (preparation + cooking) for this meal, null = no limit. */
  max_minutes: number | null;
  max_effort: Effort;
  /** R-LEFT-01 */
  leftovers: number;
  /** R-LEFT-02 */
  lunchboxes: number;
  /** R-WEEK-07: id of a profile, '' = normal. */
  profile: string;
  /** R-WEEK-08: seasons of the fixed meal, empty = all year. */
  fixed_seasons: (typeof SEASONS)[number][];
}

export interface ListItem {
  name: string;
  category: string;
}

/** R-STORE-01 */
export interface Store {
  id: string;
  name: string;
  domain: string;
  search_url: string;
  enabled: boolean;
  min_order: number;
  fee: number;
}

export type Grade = '' | 'a' | 'b' | 'c' | 'd' | 'e';
export interface PerUnit {
  price: number;
  unit: string;
}

/** R-FOOD-01, R-SCORE-01 */
export interface Scores {
  nutriscore: Grade;
  nova: number | null;
  green: Grade;
  health: Grade;
  additives: string[];
  composition: string;
  nutriments: Record<string, number>;
  image: string;
}

/** R-PROD-02: a product at a store. */
export interface Offer {
  store_id: string;
  ref: string;
  url: string;
  price: number | null;
  day: string | null;
  per_unit: PerUnit | null;
  prices: { day: string; price: number; source: 'invoice' | 'user' | 'page'; bought: number }[];
}

/** R-PROD-01 */
export interface Product extends Scores {
  id: number;
  ean: string | null;
  name: string;
  brand: string;
  section: string;
  amount: number | null;
  amount_unit: string;
  status: '' | 'approved' | 'rejected';
  reject_reason: string;
  remarks: string;
  source: 'user' | 'invoice' | 'ai';
  bio: boolean;
  /** R-PHOTO-05: its own photo, before `image`, the one of Open Food Facts. */
  photo_url: string;
  /** Open Food Facts knows it. */
  known: boolean;
  facts_at: string | null;
  bought: number;
  last_bought: string | null;
  offers: Offer[];
  ingredients: string[];
  audit: '' | 'keep' | 'replace';
  review: ProductReview | null;
  /** R-CLEAN-02: its card is to be checked on the internet, for the first or the second time. */
  to_review: boolean;
  /** The last one first. */
  checks: ProductCheck[];
  /** R-LAST-07: the products bought for the same need; '' = none. */
  group: string;
  /** Out of its group: its own frequency, never replaced without asking. */
  alone: boolean;
  /** Days between two purchases: written by hand, and as the invoices say; null = not known. */
  every: number | null;
  rhythm: number | null;
  created_at: string;
}

/** R-CLEAN-02 */
export interface ProductCheck {
  created_at: string;
  result: 'ok' | 'changes' | 'doubt';
  reason: string;
  changes: Partial<ProductReview['new']>;
  sources: string[];
  decision: '' | 'accepted' | 'refused';
}

/** R-CLEAN-01: the card as the AI would write it; not `changed` = a problem to look at by hand. */
export interface ProductReview {
  new: Pick<Product, 'name' | 'brand' | 'section' | 'amount' | 'amount_unit'>;
  changed: boolean;
  reason: string;
}

export interface FoundProduct extends Scores {
  ean: string;
  name: string;
  brand: string;
  amount: number | null;
  amount_unit: string;
  bio: boolean;
  stores: string[];
  product_id: number | null;
}

/** R-LINK-01 */
export interface IngredientLinks {
  key: string;
  name: string;
  units: string[];
  count: number;
  kind: string;
  ignored: boolean;
  weights: Record<string, number>;
  /** R-LAST-01: null = by its aisle. */
  lasting: boolean | null;
  /** Lasts for weeks, by its aisle or by hand. */
  keeps: boolean;
  /** R-LAST-05: said to be at home, until this day. */
  home_until: string | null;
  products: { id: number; chosen_by: 'user' | 'ai' }[];
}

/** R-LAST-05: bought when needed, at home already, never bought here. */
export type Home = 'need' | 'have' | 'never';

/** R-AUDIT-01 */
export interface Audit {
  id: number;
  product_id: number;
  verdict: 'keep' | 'replace';
  summary: string;
  points: { good: boolean; text: string }[];
  candidates: (FoundProduct & {
    reason: string;
    price: { price: number; day: string; store_id: string; seen: boolean } | null;
    per_unit: PerUnit | null;
  })[];
  decision: '' | 'kept' | 'replaced';
  created_at: string;
}

export interface ProductRunState {
  run: {
    id: number;
    kind: 'link' | 'audit' | 'review';
    status: 'running' | 'done' | 'failed' | 'cancelled';
    total: number;
    done: number;
    found: number;
    current: string;
    note: '' | 'food_busy';
    error: string;
    cancelling: boolean;
  } | null;
  to_read: number;
}

export interface Order {
  stores: string[];
  total: number;
  lines: Record<string, string>;
  subtotals: Record<string, number>;
  below: string[];
}

export interface ProductChoice {
  product_id: number;
  name: string;
  brand: string;
  amount: number | null;
  amount_unit: string;
  status: Product['status'];
  chosen_by: 'user' | 'ai';
  health: Grade;
  green: Grade;
  packs: number;
  sure: boolean;
  /** R-PACK-02: the size on its card cannot be right. */
  doubtful: boolean;
  alone: boolean;
  stores: Record<string, { price: number; day: string; cost: number }>;
}

/** R-LAST-03: what is known of what is left at home; « ask » = bought until it is answered. */
export interface Stock {
  state: 'home' | 'buy' | 'ask';
  why: 'answer' | 'big' | 'recent' | 'rhythm' | 'unknown';
  last: string | null;
  until: string | null;
}

/** R-PACK-01, R-ORDER-01: the shopping list in products. ignored: not to be bought. */
export interface ShoppingProducts {
  lines: Record<string, { key: string; ignored: boolean; choices: ProductChoice[]; stock: Stock | null }>;
  missing: number;
  unpriced: number;
  plan: { best: Order; two: Order | null; more: number; saving: number } | null;
  restock: RestockProduct[];
}

/** R-LAST-04: a product no recipe uses, that runs out this week. */
export interface RestockProduct {
  product_id: number;
  name: string;
  brand: string;
  photo_url: string;
  last: string;
  until: string;
}

/** R-SPEND */
export interface AnalysisProduct {
  id: number;
  name: string;
  brand: string;
  section: string;
  bought: number;
  spent: number;
  /** From the first purchase to the last one; by the kilo for what is weighed. null = not comparable. */
  price: { first: number; last: number; unit: string; percent: number } | null;
  last: { price: number; unit: string };
}
/** What was paid at once: a week, a month or the whole period. */
export interface Spending {
  paid: number;
  orders: { id: number; day: string; paid: number }[];
  aisles: { name: string; spent: number }[];
  /** Paid, less the products: bags and fees, less the discounts. */
  rest: number;
}
export interface SpendingOf extends Spending {
  start: string;
  bought: { id: number; bought: number; spent: number }[];
}
/** R-SPEND-07: a week that is over; food and cost in euros, served: people, meal after meal. */
export interface MealCost {
  start: string;
  food: number;
  meals: number;
  served: number;
  cost: number;
}
export interface CheaperSide {
  id: number;
  name: string;
  brand: string;
  /** By `unit`: kg, l or pièce. */
  price: number;
  unit: string;
  nutriscore: Grade;
}
export interface Cheaper {
  needs: { name: string; product_ids: number[] }[];
  now: CheaperSide;
  best: CheaperSide;
  percent: number;
}
export interface Analysis extends Spending {
  since: string | null;
  weeks: SpendingOf[];
  /** whole: over, and known from its first day; the others are out of the average. */
  months: (SpendingOf & { whole: boolean })[];
  /** null: too few of them to compare (R-SPEND-04). */
  average: { week: number | null; month: number | null };
  meals: { weeks: MealCost[]; average: number | null };
  /** R-SPEND-05: products, the rises first. */
  movers: number[];
  quality: { shares: Record<'a' | 'b' | 'c' | 'd' | 'e', number>; products: number } | null;
  cheaper: Cheaper[];
  inflation: { percent: number; products: number } | null;
  products: AnalysisProduct[];
}

export type RefusedWhy = 'total' | 'format' | 'pdf' | 'size' | 'other';
/** R-INV-03: an invoice nothing was taken from. read, printed: the lines added up, and the total written on it. */
export interface RefusedInvoice {
  reason: RefusedWhy;
  name: string;
  number: string;
  day: string | null;
  read: number | null;
  printed: number | null;
}
export interface Invoice {
  id: number;
  number: string;
  day: string;
  store_id: string;
  store: string;
  paid: number;
  read_at: string;
}
export interface InvoiceLines extends Invoice {
  lines: {
    product_id: number;
    name: string;
    brand: string;
    section: string;
    bought: number;
    price: number;
    grams: number | null;
    spent: number;
  }[];
  rest: number;
}
export interface Invoices {
  invoices: Invoice[];
  last: { at: string; source: 'extension' | 'file'; added: number; known: number; refused: number } | null;
  refused: (RefusedInvoice & { at: string })[];
}

export interface AppConfig {
  language: 'fr' | 'en';
  city: string;
  week_start_day: number;
  week_start_meal: Meal;
  slot_count: number;
  typical_week: TypicalSlot[];
  profiles: Profile[];
  people: Person[];
  equipment: string[];
  allergies: string[];
  diet: string;
  budget_per_week: number | null;
  max_kcal_per_portion: number | null;
  new_per_week: number;
  /** R-MENU-02: share of the plates, in %; null = the AI chooses. */
  plates_percent: number | null;
  new_plates_per_week: number;
  /** R-MENU-04: 0 or off = no rule. */
  starch_per_week: number;
  protein_per_week: number;
  component_per_week: number;
  no_starch_in_a_row: boolean;
  in_season: boolean;
  recent_weeks: number;
  shortlist_size: number;
  max_iterations: number;
  prompts: Record<string, string>;
  ai_providers: AiProvider[];
  ai_model: { provider_id: string; model: string };
  claude_web_search: boolean;
  search_providers: SearchProvider[];
  /** R-SEARCH-04 */
  search_mode: SearchMode;
  shopping_categories: string[];
  habits: ListItem[];
  consumables: ListItem[];
  /** R-STORE-01, R-ORDER-01 */
  stores: Store[];
  second_order_saving: number;
  /** R-PACK-01, % */
  pack_missing: number;
  /** R-AUDIT-01 */
  audit_products: number;
  review_products: number;
  /** R-PUSH-01: hour of the morning rating reminder (« 09:00 »), "" = none. */
  rating_reminder: string;
  /** R-DISC-01..05 */
  discovery_enabled: boolean;
  discovery_stock: number;
  discovery_per_day: number;
  discovery_hour: string;
  discovery_countries: string[];
  discovery_pages: number;
  discovery_min_rating: number;
  discovery_min_reviews: number;
  discovery_ideas_share: number;
  /** R-DISC-08, R-DISC-09 */
  discovery_keywords: string[];
  discovery_excluded: string[];
}

export interface Meta {
  name: string;
  language: 'fr' | 'en';
  version?: string;
  commit?: string;
  state?: {
    ai_ready: boolean;
    last_run: {
      status: 'running' | 'done' | 'failed' | 'cancelled';
      at: string;
      week_start: string | null;
    } | null;
    /** R-PUSH-01: hour of the morning reminder ("" when off or no device), and its failure. */
    reminder?: { hour: string; error: string };
    review?: { error: string };
    /** R-DISC-04: the nightly search, and its failure until it succeeds. */
    discovery?: { hour: string; error: string };
  };
}

export interface ApiToken {
  id: number;
  name: string;
  scope: 'read' | 'write';
  created_at: string;
  token?: string;
}

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const MEALS: Meal[] = ['lunch', 'dinner'];
export const SLOT_KEYS = DAY_KEYS.flatMap((d) => MEALS.map((m) => `${d}-${m}`));

/** R-SEC-01: whether an API key is stored, and its last 4 characters; never the key itself. */
/** R-AI-01: an AI provider; its key is the secret « ai:<id> ». */
export type AiKind = 'anthropic' | 'openai' | 'openrouter' | 'openai_compatible';
export interface AiProvider {
  id: string;
  kind: AiKind;
  name: string;
  base_url: string;
  model: string;
}
/** R-SEARCH-01: an internet search provider; its key (if any) is the secret « search:<id> ». */
export type SearchKind = 'tavily' | 'brave' | 'searxng';
export type SearchMode = 'all' | 'rotate' | 'first';
export interface SearchProvider {
  id: string;
  kind: SearchKind;
  name: string;
  url: string;
  enabled: boolean;
}
/** Key name (« ai:<id> », « search:<id> ») → whether it is set and its last 4 characters. */
export type SecretsStatus = Record<string, { set: boolean; hint: string }>;
