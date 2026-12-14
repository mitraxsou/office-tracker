import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import * as script from "../scripts/apply-planner-schema.mjs";

const statements: string[] = script.buildPlannerSchemaStatements();
const schema = readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");

const NEW_MODELS = [
  "Location",
  "Office",
  "OfficeRequest",
  "UserBaseOffice",
  "DayOfficeTag",
  "OfficePlan",
  "RecurringPlanRule",
  "PresenceSubscription",
  "LocationSubscription",
  "PlannerPrefs",
  "PlannerPilotUser",
  "PlanDigest",
  "ArrivalDispatch",
];

function modelBlock(name: string): string {
  const match = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\r?\\n\\}`));
  if (!match) throw new Error(`model ${name} not found`);
  return match[0];
}

describe("apply-planner-schema statements", () => {
  it("are all additive and pass the allowlist", () => {
    expect(() => script.assertStatementsAreAdditive(statements)).not.toThrow();
    for (const sql of statements) {
      expect(sql.replace(/ON DELETE (RESTRICT|CASCADE|SET NULL)/g, "")).not.toMatch(
        /\b(DROP|DELETE|TRUNCATE|INSERT)\b/i,
      );
    }
    expect(() => script.assertStatementsAreAdditive(['DROP TABLE "User"'])).toThrow();
    expect(() =>
      script.assertStatementsAreAdditive(['ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "x" TEXT']),
    ).toThrow();
  });

  it("creates every new model table with a Prisma-style primary key", () => {
    for (const model of NEW_MODELS) {
      expect(statements.some((s) => s.startsWith(`CREATE TABLE IF NOT EXISTS "${model}" (`))).toBe(true);
      expect(statements.join("\n")).toContain(`CONSTRAINT "${model}_pkey" PRIMARY KEY ("id")`);
    }
  });

  it("matches every @@index, @@unique and field @unique in schema.prisma by Prisma name", () => {
    const expectedIdx: string[] = [];
    const expectedKey: string[] = [];
    for (const model of NEW_MODELS) {
      const block = modelBlock(model);
      for (const m of block.matchAll(/@@index\(\[([^\]]+)\]\)/g)) {
        const cols = m[1].split(",").map((c) => c.trim());
        expectedIdx.push(`${model}_${cols.join("_")}_idx`);
      }
      for (const m of block.matchAll(/@@unique\(\[([^\]]+)\]\)/g)) {
        const cols = m[1].split(",").map((c) => c.trim());
        expectedKey.push(`${model}_${cols.join("_")}_key`);
      }
      for (const m of block.matchAll(/^\s+(\w+)\s+String\s+@unique/gm)) {
        expectedKey.push(`${model}_${m[1]}_key`);
      }
    }
    const idx = statements
      .filter((s) => s.startsWith("CREATE INDEX IF NOT EXISTS"))
      .map((s) => s.match(/"([^"]+)"/)![1]);
    const key = statements
      .filter((s) => s.startsWith("CREATE UNIQUE INDEX IF NOT EXISTS"))
      .map((s) => s.match(/"([^"]+)"/)![1]);
    expect(idx.sort()).toEqual(expectedIdx.sort());
    expect(key.sort()).toEqual(expectedKey.sort());
  });

  it("creates one idempotent foreign key per relation field in the new models", () => {
    const expected: string[] = [];
    for (const model of NEW_MODELS) {
      for (const m of modelBlock(model).matchAll(/@relation\([^)]*fields: \[(\w+)\]/g)) {
        expected.push(`${model}_${m[1]}_fkey`);
      }
    }
    const fks = statements
      .filter((s) => s.startsWith("DO $$"))
      .map((s) => s.match(/ADD CONSTRAINT "([^"]+)"/)![1]);
    expect(fks.sort()).toEqual(expected.sort());
    for (const sql of statements.filter((s) => s.startsWith("DO $$"))) {
      expect(sql).toContain("pg_constraint");
    }
  });

  it("adds the eight nullable Office sync columns idempotently, before the unique index", () => {
    const officeAlters = statements.filter((s) => s.startsWith('ALTER TABLE "Office"'));
    expect(officeAlters).toEqual([
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "externalSource" TEXT',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "externalId" TEXT',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "pointsPerDay" INTEGER',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "latitude" DOUBLE PRECISION',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "longitude" DOUBLE PRECISION',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "radiusMeters" INTEGER',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "addressLabel" TEXT',
      'ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "syncedAt" TIMESTAMP(3)',
    ]);
    const uniqueAt = statements.findIndex((s) =>
      s.startsWith('CREATE UNIQUE INDEX IF NOT EXISTS "Office_externalSource_externalId_key"'),
    );
    expect(uniqueAt).toBeGreaterThan(-1);
    for (const sql of officeAlters) {
      expect(statements.indexOf(sql)).toBeLessThan(uniqueAt);
      expect(sql).not.toMatch(/NOT NULL|DEFAULT/);
    }
    const block = modelBlock("Office");
    for (const field of ["externalSource", "externalId", "pointsPerDay", "latitude", "longitude", "radiusMeters", "addressLabel", "syncedAt"]) {
      expect(block).toMatch(new RegExp(`\\n\\s+${field}\\s+\\w+\\?`));
    }
    expect(block).toContain("@@unique([externalSource, externalId])");
  });

  it("adds only the three AppConfig columns to AppConfig", () => {
    const alters = statements.filter((s) => s.startsWith('ALTER TABLE "AppConfig"'));
    expect(alters).toEqual([
      'ALTER TABLE "AppConfig" ADD COLUMN IF NOT EXISTS "monthlyPointsTarget" INTEGER NOT NULL DEFAULT 8',
      `ALTER TABLE "AppConfig" ADD COLUMN IF NOT EXISTS "pointsStartMonthKey" TEXT NOT NULL DEFAULT ''`,
      'ALTER TABLE "AppConfig" ADD COLUMN IF NOT EXISTS "plannerReleasedToAll" BOOLEAN NOT NULL DEFAULT false',
    ]);
  });

  it("every column of each new model exists in its CREATE TABLE", () => {
    for (const model of NEW_MODELS) {
      const create = statements.find((s) => s.startsWith(`CREATE TABLE IF NOT EXISTS "${model}" (`))!;
      const scalarFields = [...modelBlock(model).matchAll(/^\s+(\w+)\s+(String|Int|Boolean|DateTime)\??\s/gm)].map(
        (m) => m[1],
      );
      for (const field of scalarFields) {
        expect(create, `${model}.${field}`).toContain(`"${field}" `);
      }
    }
  });
});
