import { buildModelOptions, shortBadge, toSessionChoice } from "./models";

const catalog = {
  models: [
    { id: "auto", name: "Auto" },
    { id: "gpt-6-luna", name: "GPT-6 Luna", vendor: "OpenAI" },
    { id: "blocked", name: "Blocked", policy: { state: "disabled" } },
  ],
  auto: {
    tiers: [
      { id: "hydrafusion-max", displayName: "Max", fusionTier: "max", billing: { promo: { message: "50% off", endsAt: "2099-01-01" } } },
      { id: "balance", displayName: "Standard", fusionTier: "standard" },
      { id: "hydrafusion", displayName: "High", fusionTier: "high", billing: { promo: { message: "expired", endsAt: "2000-01-01" } } },
      { id: "fast", fusionTier: "none", status: { pickerVisible: false } },
    ],
  },
};

describe("buildModelOptions", () => {
  it("lists Fusion tiers first in tier order, then Auto, then enabled models", () => {
    const options = buildModelOptions(catalog, new Date("2026-01-01"));
    expect(options.map((o) => o.value)).toEqual(["fusion:standard", "fusion:high", "fusion:max", "auto", "gpt-6-luna"]);
    expect(options[2]).toMatchObject({ label: "Copilot Fusion · Max", badge: "50% off" });
    expect(options[1].badge).toBeUndefined();
  });
});

describe("toSessionChoice", () => {
  it("maps Fusion selections to the auto model with a tier", () => {
    expect(toSessionChoice("fusion:high")).toEqual({ model: "auto", fusionTier: "high" });
    expect(toSessionChoice("gpt-6-luna")).toEqual({ model: "gpt-6-luna" });
    expect(toSessionChoice("")).toEqual({});
  });

  it("shortens promo badges for the narrow picker", () => {
    expect(shortBadge("Get 30% off Copilot Fusion until Jan 1")).toBe("30% off");
    expect(shortBadge("Limited-time preview pricing")).toBe("Limited-time…");
    expect(shortBadge("New")).toBe("New");
  });
});
