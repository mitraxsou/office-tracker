/**
 * Additive, idempotent schema step for the Office Planner feature.
 *
 * Runs ONLY: CREATE TABLE IF NOT EXISTS, CREATE [UNIQUE] INDEX IF NOT EXISTS,
 * ALTER TABLE ... ADD COLUMN IF NOT EXISTS (new AppConfig columns), and
 * idempotent foreign keys (DO block that checks pg_constraint first).
 * It never runs prisma db push, never drops or rewrites anything, and never
 * touches existing tables beyond adding the three new AppConfig columns and the
 * nullable Office Presence sync columns on Office.
 *
 * Object names match what Prisma generates, so a later `prisma db push` sees
 * no drift: table = model name, index = Table_col1_col2_idx, unique index =
 * Table_col1_col2_key, primary key = Table_pkey, FK = Table_col_fkey.
 *
 * Wired into the build behind PLANNER_SCHEMA_ON_DEPLOY=true. When that env var
 * is not "true" this script exits 0 immediately and opens no DB connection.
 *
 * Usage:
 *   node scripts/apply-planner-schema.mjs          (needs PLANNER_SCHEMA_ON_DEPLOY=true)
 *   node scripts/apply-planner-schema.mjs --print  (prints the SQL, never connects)
 */

import { pathToFileURL } from "url";

const TS = "TIMESTAMP(3)";

/** Columns shared by most tables. */
const ID = '"id" TEXT NOT NULL';
const CREATED = `"createdAt" ${TS} NOT NULL DEFAULT CURRENT_TIMESTAMP`;
const UPDATED = `"updatedAt" ${TS} NOT NULL`;

/** Nullable Office Presence sync columns on Office (also added with ALTER for existing databases). */
const OFFICE_SYNC_COLUMNS = [
  '"externalSource" TEXT',
  '"externalId" TEXT',
  '"pointsPerDay" INTEGER',
  '"latitude" DOUBLE PRECISION',
  '"longitude" DOUBLE PRECISION',
  '"radiusMeters" INTEGER',
  '"addressLabel" TEXT',
  `"syncedAt" ${TS}`,
];

/**
 * Table definitions. `columns` excludes the primary key constraint (added
 * automatically as Table_pkey on "id").
 */
const TABLES = [
  {
    name: "Location",
    columns: [
      ID,
      '"name" TEXT NOT NULL',
      '"pointsPerDay" INTEGER NOT NULL DEFAULT 1',
      '"active" BOOLEAN NOT NULL DEFAULT true',
      CREATED,
      UPDATED,
    ],
    unique: [["name"]],
    indexes: [],
  },
  {
    name: "Office",
    columns: [
      ID,
      '"name" TEXT NOT NULL',
      '"locationId" TEXT NOT NULL',
      '"active" BOOLEAN NOT NULL DEFAULT true',
      CREATED,
      UPDATED,
      ...OFFICE_SYNC_COLUMNS,
    ],
    // Plain unique index: Postgres treats NULLs as distinct, so manual offices (both NULL)
    // never collide.
    unique: [["externalSource", "externalId"]],
    indexes: [["locationId"]],
  },
  {
    name: "OfficeRequest",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"name" TEXT NOT NULL',
      '"locationName" TEXT NOT NULL',
      `"status" TEXT NOT NULL DEFAULT 'open'`,
      '"adminNote" TEXT',
      `"reviewedAt" ${TS}`,
      '"reviewedById" TEXT',
      CREATED,
      UPDATED,
    ],
    unique: [],
    indexes: [["status", "createdAt"], ["userId"]],
  },
  {
    name: "UserBaseOffice",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"officeId" TEXT NOT NULL',
      '"effectiveFrom" TEXT NOT NULL',
      `"setBy" TEXT NOT NULL DEFAULT 'user'`,
      CREATED,
      UPDATED,
    ],
    unique: [],
    indexes: [["userId", "effectiveFrom"], ["officeId"]],
  },
  {
    name: "DayOfficeTag",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"dayKey" TEXT NOT NULL',
      '"officeId" TEXT NOT NULL',
      CREATED,
      UPDATED,
    ],
    unique: [["userId", "dayKey"]],
    indexes: [["dayKey"], ["officeId"]],
  },
  {
    name: "OfficePlan",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"dayKey" TEXT NOT NULL',
      '"officeId" TEXT NOT NULL',
      `"slot" TEXT NOT NULL DEFAULT 'any'`,
      '"startTime" TEXT',
      '"endTime" TEXT',
      '"note" TEXT',
      '"skip" BOOLEAN NOT NULL DEFAULT false',
      CREATED,
      UPDATED,
    ],
    unique: [["userId", "dayKey", "officeId"]],
    indexes: [["dayKey", "officeId"], ["officeId"]],
  },
  {
    name: "RecurringPlanRule",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"weekday" INTEGER NOT NULL',
      '"officeId" TEXT NOT NULL',
      `"slot" TEXT NOT NULL DEFAULT 'any'`,
      '"startTime" TEXT',
      '"endTime" TEXT',
      CREATED,
      UPDATED,
    ],
    unique: [["userId", "weekday", "officeId"]],
    indexes: [["weekday"], ["officeId"]],
  },
  {
    name: "PresenceSubscription",
    columns: [
      ID,
      '"subscriberId" TEXT NOT NULL',
      '"targetUserId" TEXT NOT NULL',
      CREATED,
    ],
    unique: [["subscriberId", "targetUserId"]],
    indexes: [["targetUserId"]],
  },
  {
    name: "LocationSubscription",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"locationId" TEXT NOT NULL',
      CREATED,
    ],
    unique: [["userId", "locationId"]],
    indexes: [["locationId"]],
  },
  {
    name: "PlannerPrefs",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"shareMyPlans" BOOLEAN NOT NULL DEFAULT true',
      '"allowFollowers" BOOLEAN NOT NULL DEFAULT true',
      '"digestEnabled" BOOLEAN NOT NULL DEFAULT true',
      '"arrivalAlerts" BOOLEAN NOT NULL DEFAULT true',
      `"digestChannel" TEXT NOT NULL DEFAULT 'app'`,
      CREATED,
      UPDATED,
    ],
    unique: [["userId"]],
    indexes: [],
  },
  {
    name: "PlannerPilotUser",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"addedById" TEXT',
      `"addedAt" ${TS} NOT NULL DEFAULT CURRENT_TIMESTAMP`,
      CREATED,
      UPDATED,
    ],
    unique: [["userId"]],
    indexes: [],
  },
  {
    name: "PlanDigest",
    columns: [
      ID,
      '"userId" TEXT NOT NULL',
      '"targetDayKey" TEXT NOT NULL',
      '"summaryJson" TEXT NOT NULL',
      `"provider" TEXT NOT NULL DEFAULT 'rules'`,
      CREATED,
      UPDATED,
    ],
    unique: [["userId", "targetDayKey"]],
    indexes: [["targetDayKey"]],
  },
  {
    name: "ArrivalDispatch",
    columns: [
      ID,
      '"subscriberId" TEXT NOT NULL',
      '"targetUserId" TEXT NOT NULL',
      '"dayKey" TEXT NOT NULL',
      CREATED,
    ],
    unique: [["subscriberId", "targetUserId", "dayKey"]],
    indexes: [["targetUserId", "dayKey"]],
  },
];

/** [table, column, referenced table, onDelete]. All reference "id" and use ON UPDATE CASCADE. */
const FOREIGN_KEYS = [
  ["Office", "locationId", "Location", "RESTRICT"],
  ["OfficeRequest", "userId", "User", "CASCADE"],
  ["OfficeRequest", "reviewedById", "User", "SET NULL"],
  ["UserBaseOffice", "userId", "User", "CASCADE"],
  ["UserBaseOffice", "officeId", "Office", "RESTRICT"],
  ["DayOfficeTag", "userId", "User", "CASCADE"],
  ["DayOfficeTag", "officeId", "Office", "RESTRICT"],
  ["OfficePlan", "userId", "User", "CASCADE"],
  ["OfficePlan", "officeId", "Office", "RESTRICT"],
  ["RecurringPlanRule", "userId", "User", "CASCADE"],
  ["RecurringPlanRule", "officeId", "Office", "RESTRICT"],
  ["PresenceSubscription", "subscriberId", "User", "CASCADE"],
  ["PresenceSubscription", "targetUserId", "User", "CASCADE"],
  ["LocationSubscription", "userId", "User", "CASCADE"],
  ["LocationSubscription", "locationId", "Location", "CASCADE"],
  ["PlannerPrefs", "userId", "User", "CASCADE"],
  ["PlannerPilotUser", "userId", "User", "CASCADE"],
  ["PlannerPilotUser", "addedById", "User", "SET NULL"],
  ["PlanDigest", "userId", "User", "CASCADE"],
  ["ArrivalDispatch", "subscriberId", "User", "CASCADE"],
  ["ArrivalDispatch", "targetUserId", "User", "CASCADE"],
];

/** The only existing table we touch: three additive columns with defaults. */
const APP_CONFIG_COLUMNS = [
  '"monthlyPointsTarget" INTEGER NOT NULL DEFAULT 8',
  `"pointsStartMonthKey" TEXT NOT NULL DEFAULT ''`,
  '"plannerReleasedToAll" BOOLEAN NOT NULL DEFAULT false',
];

function createTable(table) {
  const body = [
    ...table.columns,
    `CONSTRAINT "${table.name}_pkey" PRIMARY KEY ("id")`,
  ].join(",\n  ");
  return `CREATE TABLE IF NOT EXISTS "${table.name}" (\n  ${body}\n)`;
}

function quoteList(cols) {
  return cols.map((c) => `"${c}"`).join(", ");
}

function createIndex(tableName, cols) {
  return `CREATE INDEX IF NOT EXISTS "${tableName}_${cols.join("_")}_idx" ON "${tableName}"(${quoteList(cols)})`;
}

function createUniqueIndex(tableName, cols) {
  return `CREATE UNIQUE INDEX IF NOT EXISTS "${tableName}_${cols.join("_")}_key" ON "${tableName}"(${quoteList(cols)})`;
}

function addForeignKey([table, column, refTable, onDelete]) {
  const name = `${table}_${column}_fkey`;
  return (
    `DO $$ BEGIN\n` +
    `  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${name}') THEN\n` +
    `    ALTER TABLE "${table}" ADD CONSTRAINT "${name}" FOREIGN KEY ("${column}") ` +
    `REFERENCES "${refTable}"("id") ON DELETE ${onDelete} ON UPDATE CASCADE;\n` +
    `  END IF;\n` +
    `END $$`
  );
}

/** Ordered list of SQL statements (no trailing semicolons). Pure, no DB access. */
export function buildPlannerSchemaStatements() {
  const statements = [];
  for (const table of TABLES) statements.push(createTable(table));
  // Office may already exist from an earlier planner schema run, so add the sync columns
  // before the unique index that uses them.
  for (const col of OFFICE_SYNC_COLUMNS) {
    statements.push(`ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS ${col}`);
  }
  for (const table of TABLES) {
    for (const cols of table.unique) statements.push(createUniqueIndex(table.name, cols));
    for (const cols of table.indexes) statements.push(createIndex(table.name, cols));
  }
  for (const fk of FOREIGN_KEYS) statements.push(addForeignKey(fk));
  for (const col of APP_CONFIG_COLUMNS) {
    statements.push(`ALTER TABLE "AppConfig" ADD COLUMN IF NOT EXISTS ${col}`);
  }
  return statements;
}

const ALLOWED_STATEMENT_PATTERNS = [
  /^CREATE TABLE IF NOT EXISTS "[A-Za-z]+" \(/,
  /^CREATE INDEX IF NOT EXISTS "[A-Za-z_]+" ON "[A-Za-z]+"\(/,
  /^CREATE UNIQUE INDEX IF NOT EXISTS "[A-Za-z_]+" ON "[A-Za-z]+"\(/,
  /^ALTER TABLE "AppConfig" ADD COLUMN IF NOT EXISTS "(monthlyPointsTarget|pointsStartMonthKey|plannerReleasedToAll)" /,
  /^ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "(externalSource|externalId|pointsPerDay|latitude|longitude|radiusMeters|addressLabel|syncedAt)" [A-Z0-9 ()]+$/,
  /^DO \$\$ BEGIN\n {2}IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = '[A-Za-z_]+_fkey'\) THEN\n {4}ALTER TABLE "[A-Za-z]+" ADD CONSTRAINT "[A-Za-z_]+_fkey" FOREIGN KEY /,
];

const FORBIDDEN_WORDS = /\b(DROP|DELETE|TRUNCATE|UPDATE\s+"|INSERT|RENAME|ALTER\s+COLUMN)\b/i;

/** Throws if any statement is outside the additive allowlist. */
export function assertStatementsAreAdditive(statements) {
  for (const sql of statements) {
    if (!ALLOWED_STATEMENT_PATTERNS.some((re) => re.test(sql))) {
      throw new Error(`Refusing non-allowlisted statement: ${sql.slice(0, 80)}`);
    }
    // ON UPDATE CASCADE / ON DELETE ... are FK actions, not statements; strip before scanning.
    const scan = sql.replace(/ON DELETE (RESTRICT|CASCADE|SET NULL) ON UPDATE CASCADE/g, "");
    if (FORBIDDEN_WORDS.test(scan)) {
      throw new Error(`Refusing statement with forbidden keyword: ${sql.slice(0, 80)}`);
    }
  }
}

function isPlannerSchemaEnabled() {
  return process.env.PLANNER_SCHEMA_ON_DEPLOY?.trim().toLowerCase() === "true";
}

async function main() {
  const printOnly = process.argv.includes("--print");

  // Flag unset: do nothing at all (no DB connection, no output).
  if (!printOnly && !isPlannerSchemaEnabled()) {
    return;
  }

  const statements = buildPlannerSchemaStatements();
  assertStatementsAreAdditive(statements);

  if (printOnly) {
    console.log(statements.map((s) => `${s};`).join("\n\n"));
    return;
  }

  // Same env resolution as ensure-postgres-env.mjs / setup-db-on-deploy.mjs.
  const { loadEnvFiles } = await import("./load-env-files.mjs");
  const { formatMissingPostgresEnvError, preparePostgresEnvForPush } = await import(
    "./resolve-postgres-env.mjs"
  );
  loadEnvFiles();

  console.log("");
  console.log("PLANNER_SCHEMA_ON_DEPLOY=true - applying additive planner schema (idempotent)...");

  const prepared = preparePostgresEnvForPush();
  if (!prepared.ok) {
    console.error(formatMissingPostgresEnvError());
    process.exit(1);
  }

  const { default: pg } = await import("pg");
  const url = new URL(prepared.directUrl);
  // Prisma-only query params are not valid for pg.
  url.searchParams.delete("schema");
  url.searchParams.delete("pgbouncer");
  url.searchParams.delete("connection_limit");

  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const sql of statements) {
      await client.query(sql);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }

  console.log(`Planner schema applied (${statements.length} idempotent statements).`);
  console.log("");
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error) => {
    console.error("apply-planner-schema failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
