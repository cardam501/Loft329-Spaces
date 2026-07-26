import { describe, it, expect, beforeAll } from "vitest";
import { execSync } from "node:child_process";

// These tests verify database-level invariants between pricing_rules and
// spaces.base_hourly_rate. They run against the live DB via psql (available
// in the sandbox env). Tests are skipped automatically if PGHOST is not set.

const hasDb = !!process.env.PGHOST;

function psqlJson<T>(query: string): T {
  const wrapped = `SELECT COALESCE(json_agg(t)::text, '[]') FROM (${query}) t`;
  const out = execSync(`psql -At -c "${wrapped.replace(/"/g, '\\"')}"`, {
    encoding: "utf8",
  }).trim();
  return JSON.parse(out || "[]") as T;
}

interface RuleRow {
  space_id: string;
  membership_name: string;
  hourly_rate: number;
  base_hourly_rate: number;
  is_active: boolean;
}

describe.skipIf(!hasDb)("pricing_rules invariants", () => {
  let rules: RuleRow[] = [];

  beforeAll(() => {
    rules = psqlJson<RuleRow[]>(`
      SELECT pr.space_id,
             mt.name AS membership_name,
             pr.hourly_rate::float AS hourly_rate,
             s.base_hourly_rate::float AS base_hourly_rate,
             pr.is_active
      FROM public.pricing_rules pr
      JOIN public.membership_types mt ON mt.id = pr.membership_type_id
      JOIN public.spaces s ON s.id = pr.space_id
      WHERE pr.is_active = true
    `) ?? [];
  });

  it("loads pricing rules from the database", () => {
    expect(rules.length).toBeGreaterThan(0);
  });

  it("Non-Member rate equals the space base rate when base > 0", () => {
    const violations = rules.filter(
      (r) =>
        r.membership_name.toLowerCase() === "non-member" &&
        r.base_hourly_rate > 0 &&
        r.hourly_rate !== r.base_hourly_rate,
    );
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });

  it("Member-tier rates never exceed the space base rate when base > 0", () => {
    const violations = rules.filter(
      (r) =>
        r.membership_name.toLowerCase() !== "non-member" &&
        r.base_hourly_rate > 0 &&
        r.hourly_rate > r.base_hourly_rate,
    );
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });

  it("rejects inserting a Non-Member rule that conflicts with the base rate", () => {
    const target = rules.find(
      (r) => r.base_hourly_rate > 0 && r.membership_name.toLowerCase() === "non-member",
    );
    expect(target, "expected at least one Non-Member rule with base>0").toBeDefined();

    const bogus = target!.base_hourly_rate + 17;
    let threw = false;
    try {
      execSync(
        `psql -v ON_ERROR_STOP=1 -c "BEGIN; INSERT INTO public.pricing_rules (space_id, membership_type_id, hourly_rate, privacy_addon, overage_rate, cleaning_fee, is_active) VALUES ('${target!.space_id}', (SELECT id FROM public.membership_types WHERE lower(name)='non-member'), ${bogus}, 0, 0, 0, true); ROLLBACK;"`,
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (err) {
      threw = true;
      const msg = (err as { stderr?: Buffer | string }).stderr?.toString() ?? "";
      expect(msg).toMatch(/Non-Member pricing rule/i);
    }
    expect(threw, "validation trigger should reject mismatched Non-Member rate").toBe(true);
  });

  it("rejects inserting a member-tier rule above the base rate", () => {
    const target = rules.find(
      (r) =>
        r.base_hourly_rate > 0 && r.membership_name.toLowerCase() !== "non-member",
    );
    if (!target) return;

    const bogus = target.base_hourly_rate + 999;
    let threw = false;
    try {
      execSync(
        `psql -v ON_ERROR_STOP=1 -c "BEGIN; INSERT INTO public.pricing_rules (space_id, membership_type_id, hourly_rate, privacy_addon, overage_rate, cleaning_fee, is_active) VALUES ('${target.space_id}', (SELECT id FROM public.membership_types WHERE name='${target.membership_name}'), ${bogus}, 0, 0, 0, true); ROLLBACK;"`,
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (err) {
      threw = true;
      const msg = (err as { stderr?: Buffer | string }).stderr?.toString() ?? "";
      expect(msg).toMatch(/cannot exceed/i);
    }
    expect(threw, "validation trigger should reject above-base member rate").toBe(true);
  });
});
