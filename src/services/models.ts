export type FusionTier = "standard" | "high" | "max";

export interface ModelOption {
  /** Value stored in settings: a model id, or `fusion:<tier>`. */
  value: string;
  label: string;
  description?: string;
  group: "fusion" | "auto" | "model";
  vendor?: string;
  badge?: string;
}

export interface SessionModelChoice {
  model?: string;
  fusionTier?: FusionTier;
}

type Promo = { message?: string; endsAt?: string } | undefined;

interface RawModel {
  id: string;
  name?: string;
  vendor?: string;
  modelPickerCategory?: string;
  billing?: { promo?: Promo };
  policy?: { state?: string };
}

interface RawTier {
  id: string;
  displayName?: string;
  description?: string;
  type?: string;
  fusionTier?: string;
  status?: { enabled?: boolean; pickerVisible?: boolean };
  billing?: { promo?: Promo };
}

export interface RawCatalog {
  models?: RawModel[];
  auto?: { defaultTier?: string; tiers?: RawTier[] };
}

const FUSION_TIERS: FusionTier[] = ["standard", "high", "max"];

export function isFusionTier(value: unknown): value is FusionTier {
  return typeof value === "string" && (FUSION_TIERS as string[]).includes(value);
}

function promoMessage(promo: Promo, now: Date): string | undefined {
  if (!promo?.message) return undefined;
  if (promo.endsAt && new Date(promo.endsAt) <= now) return undefined;
  return promo.message;
}

/**
 * Build picker options. Copilot Fusion is not a model in `models.list`; it is the
 * `auto` model plus a `fusionTier`, advertised through the `auto.tiers` catalog.
 */
export function buildModelOptions(catalog: RawCatalog, now = new Date()): ModelOption[] {
  const options: ModelOption[] = [];
  const tiers = (catalog.auto?.tiers ?? [])
    .filter((t) => isFusionTier(t.fusionTier) && t.status?.enabled !== false && t.status?.pickerVisible !== false)
    .sort((a, b) => FUSION_TIERS.indexOf(a.fusionTier as FusionTier) - FUSION_TIERS.indexOf(b.fusionTier as FusionTier));
  for (const tier of tiers) {
    options.push({
      value: `fusion:${tier.fusionTier}`,
      label: `Copilot Fusion · ${tier.displayName ?? tier.fusionTier}`,
      description: tier.description,
      group: "fusion",
      badge: promoMessage(tier.billing?.promo, now),
    });
  }

  const models = (catalog.models ?? []).filter((m) => m.policy?.state !== "disabled");
  if (models.some((m) => m.id === "auto")) {
    options.push({ value: "auto", label: "Auto", description: "Copilot picks a model for each request", group: "auto" });
  }
  for (const model of models) {
    if (model.id === "auto") continue;
    options.push({
      value: model.id,
      label: model.name ?? model.id,
      group: "model",
      vendor: model.vendor,
      badge: promoMessage(model.billing?.promo, now),
    });
  }
  return options;
}

/** Options shown before the live catalog has loaded, so Fusion is always selectable. */
export const FALLBACK_MODEL_OPTIONS: ModelOption[] = [
  { value: "fusion:standard", label: "Copilot Fusion · Standard", group: "fusion" },
  { value: "fusion:high", label: "Copilot Fusion · High", group: "fusion" },
  { value: "fusion:max", label: "Copilot Fusion · Max", group: "fusion" },
  { value: "auto", label: "Auto", group: "auto" },
];

/** Compact promo text for narrow pickers, e.g. "Get 30% off Copilot Fusion until…" → "30% off". */
export function shortBadge(badge: string): string {
  const pct = /(\d+%)\s*off/i.exec(badge);
  if (pct) return `${pct[1]} off`;
  return badge.length > 14 ? `${badge.slice(0, 13).trimEnd()}…` : badge;
}

export function toSessionChoice(value: string): SessionModelChoice {
  if (!value) return {};
  if (value.startsWith("fusion:")) {
    const tier = value.slice("fusion:".length);
    return isFusionTier(tier) ? { model: "auto", fusionTier: tier } : { model: "auto" };
  }
  return { model: value };
}

export function labelFor(value: string, options: ModelOption[]): string {
  if (!value) return "Default model";
  return options.find((o) => o.value === value)?.label ?? value;
}
