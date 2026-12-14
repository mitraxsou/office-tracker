import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  wasAlertDispatchedToday: vi.fn(),
  getQuickMetTarget: vi.fn(),
  maybeClearOutOfOfficeOnOfficePresence: vi.fn(),
  dispatchUserAlerts: vi.fn(),
  fanOutArrival: vi.fn(),
}));

vi.mock("@/lib/alert-dispatch", () => ({ wasAlertDispatchedToday: mocks.wasAlertDispatchedToday }));
vi.mock("@/lib/heartbeat-service", () => ({ getQuickMetTarget: mocks.getQuickMetTarget }));
vi.mock("@/lib/out-of-office", () => ({
  maybeClearOutOfOfficeOnOfficePresence: mocks.maybeClearOutOfOfficeOnOfficePresence,
}));
vi.mock("@/lib/power-automate-notify", () => ({ dispatchUserAlerts: mocks.dispatchUserAlerts }));
vi.mock("@/lib/planner/arrival-fanout", () => ({ fanOutArrival: mocks.fanOutArrival }));

import { maybeDispatchHeartbeatAlerts } from "@/lib/heartbeat-alerts";

const base = {
  userId: "u1",
  timezone: "Asia/Kolkata",
  recordedAt: new Date("2026-12-08T10:00:00.000Z"),
  hoursTarget: 5,
  metTarget: false,
};

describe("maybeDispatchHeartbeatAlerts arrival hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.maybeClearOutOfOfficeOnOfficePresence.mockResolvedValue({ cleared: false });
    mocks.dispatchUserAlerts.mockResolvedValue({});
    mocks.fanOutArrival.mockResolvedValue({ ok: true });
    // hours_started not sent yet, the others already sent.
    mocks.wasAlertDispatchedToday.mockImplementation(async (_user: string, type: string) => type !== "hours_started");
  });

  it("fans out once on the first office sighting of the day", async () => {
    await maybeDispatchHeartbeatAlerts({ ...base, inOffice: true });
    expect(mocks.fanOutArrival).toHaveBeenCalledWith("u1", "2026-12-08", "Asia/Kolkata");
  });

  it("does not fan out when the user is not in the office", async () => {
    await maybeDispatchHeartbeatAlerts({ ...base, inOffice: false });
    expect(mocks.fanOutArrival).not.toHaveBeenCalled();
  });

  it("does not fan out on a later beat once hours_started was sent", async () => {
    mocks.wasAlertDispatchedToday.mockResolvedValue(true);
    await maybeDispatchHeartbeatAlerts({ ...base, inOffice: true });
    expect(mocks.fanOutArrival).not.toHaveBeenCalled();
  });

  it("never breaks the heartbeat when the planner fails", async () => {
    mocks.fanOutArrival.mockRejectedValue(new Error("planner down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(maybeDispatchHeartbeatAlerts({ ...base, inOffice: true })).resolves.toBeUndefined();
    spy.mockRestore();
    expect(mocks.dispatchUserAlerts).toHaveBeenCalled();
  });
});
