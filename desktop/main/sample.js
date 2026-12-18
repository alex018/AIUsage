// Made-up numbers for `npm run smoke` only: never real accounts. Two Claude accounts show the several-accounts layout.
export function sampleData(now) {
  const hour = 3_600_000, day = 24 * hour;
  const snap = (provider, plan, short, weekly) => ({ provider, plan, fetchedAtMs: now, notes: [], meters: [
    { label: "5-hour", percent: short, resetsAtMs: now + 2 * hour, windowMs: 5 * hour },
    { label: "Weekly", percent: weekly, resetsAtMs: now + 3 * day, windowMs: 7 * day },
  ] });
  const on = (snapshot, who) => ({ enabled: true, generation: "sample", lastAttemptMs: now, snapshot, who });
  return {
    look: "big",
    accounts: [{ id: "claude~1", provider: "claude" }],
    readings: {
      claude: on(snap("claude", "Max", 38, 46), "Sample personal"),
      "claude~1": on(snap("claude", "Pro", 72, 55), "Sample work"),
      codex: on(snap("codex", "Plus", 21, 64), "sample@example.com"),
    },
  };
}
