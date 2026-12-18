export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const data = await res.json();
      detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
    } catch {
      detail = res.statusText;
    }
    throw new ApiError(res.status, detail);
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
  name: string;
  quantity: number | null;
  unit: string;
}

export interface Recipe {
  id: number;
  name: string;
  base_servings: number;
  ingredients: Ingredient[];
  steps: string[];
  tags: string[];
  equipment: string[];
  status: 'validated' | 'to_test' | 'failed';
  notes: string;
  source_url: string;
  origin: string;
  updated_at: string;
}

export interface ComponentIngredient {
  name: string;
  quantity_per_person: number | null;
  unit: string;
}

export interface Component {
  id: number;
  name: string;
  category: 'protein' | 'starch' | 'vegetable' | 'sauce';
  preparation: string;
  tags: string[];
  equipment: string[];
  ingredients: ComponentIngredient[];
}

export interface Idea {
  id: number;
  name: string;
  note: string;
  recipe_id: number | null;
}

export interface Slot {
  id: number;
  position: number;
  day: string;
  meal: Meal;
  covered: boolean;
  guests: number;
  event: string;
  fixed: string;
  fixed_recipe_id: number | null;
  proposal_id: number | null;
  off_track: string;
}

export interface Proposal {
  id: number;
  kind: 'recipe' | 'plate';
  recipe_id: number | null;
  recipe_status: Recipe['status'] | null;
  /** A discovery not kept yet: the AI recipe, outside the base (R-PROP-01). */
  draft: { name: string } | null;
  component_ids: number[];
  label: string;
  source: 'known' | 'plate' | 'new' | 'manual';
  bonus: boolean;
  status: 'proposed' | 'kept' | 'rejected';
  reason: string;
}

export interface Week {
  id: number;
  start_date: string;
  needs: string;
  checked_habits: string[];
  engine_remarks: string[];
  counter: { covered: number; fixed: number; to_find: number; placed: number; kept: number };
  shopping_generated_at: string | null;
  slots: Slot[];
  proposals: Proposal[];
  last_run: {
    id: number;
    status: 'running' | 'done' | 'failed';
    iterations: number;
    error: string;
    started_at: string;
    finished_at: string | null;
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
}

export interface ShoppingList {
  week_id: number;
  generated_at: string | null;
  categories: string[];
  items: ShoppingItem[];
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
}

export interface ListItem {
  name: string;
  category: string;
}

export interface AppConfig {
  language: 'fr' | 'en';
  city: string;
  week_start_day: number;
  week_start_meal: Meal;
  slot_count: number;
  typical_week: TypicalSlot[];
  people: Person[];
  equipment: string[];
  allergies: string[];
  diet: string;
  budget_per_week: number | null;
  max_kcal_per_portion: number | null;
  known_ratio: number;
  new_per_week: number;
  bonus_count: number;
  max_iterations: number;
  prompts: Record<string, string>;
  llm_model: string;
  web_search: 'claude' | 'tavily' | 'searxng' | 'none';
  searxng_url: string;
  shopping_categories: string[];
  habits: ListItem[];
  consumables: ListItem[];
}

export interface Meta {
  name: string;
  language: 'fr' | 'en';
  version?: string;
  commit?: string;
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
export type SecretName = 'anthropic_api_key' | 'tavily_api_key';
export type SecretsStatus = Record<SecretName, { set: boolean; hint: string }>;
