import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const buildRowsMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/presence-backfill-export", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/presence-backfill-export")>();
  return { ...original, buildPresenceBackfillRows: buildRowsMock };
});

import { GET } from "@/app/api/cron/presence-backfill/route";

const URL_ = "https://office.example/api/cron/presence-backfill";

describe("presence-backfill cron route", () => {
  const original = process.env.PRESENCE_SYNC_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PRESENCE_SYNC_SECRET = "sync-secret";
    buildRowsMock.mockResolvedValue([
      {
        email: "a@pwc.com",
        name: "A",
        preferredName: "",
        timezone: "Asia/Kolkata",
        role: "user",
        dayKey: "2026-12-01",
        firstIn: "2026-12-01T04:00:00.000Z",
        lastOut: "2026-12-01T08:00:00.000Z",
        hours: "4.00",
      },
    ]);
  });

  afterEach(() => {
    if (original === undefined) delete process.env.PRESENCE_SYNC_SECRET;
    else process.env.PRESENCE_SYNC_SECRET = original;
  });

  it("returns 503 when the secret is not configured", async () => {
    delete process.env.PRESENCE_SYNC_SECRET;
    const response = await GET(new Request(URL_));
    expect(response.status).toBe(503);
    expect(buildRowsMock).not.toHaveBeenCalled();
  });

  it("returns 401 without or with a wrong bearer token", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const wrong = await GET(
      new Request(URL_, { headers: { authorization: "Bearer nope" } }),
    );
    expect(wrong.status).toBe(401);
    expect(buildRowsMock).not.toHaveBeenCalled();
  });

  it("does not accept CRON_SECRET style query secrets", async () => {
    const response = await GET(new Request(`${URL_}?secret=sync-secret`));
    expect(response.status).toBe(401);
  });

  it("returns the CSV with the right bearer token", async () => {
    const response = await GET(
      new Request(URL_, { headers: { authorization: "Bearer sync-secret" } }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).toContain("email,name,preferredName,timezone,role,dayKey,firstIn,lastOut,hours");
    expect(body).toContain("a@pwc.com");
    expect(body).toContain("2026-12-01");
  });
});
