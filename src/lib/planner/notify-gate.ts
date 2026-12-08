/**
 * Master switch for planner notifications (arrival alerts and the daily digest). It follows
 * the planner feature flag (PLANNER_ENABLED), so prod sends nothing until the planner is
 * released. The pilot gate (canNotifyPlannerUser) still applies on top of this.
 */
import { isPlannerEnabled } from "./feature-flags";

export function plannerNotificationsEnabled(): boolean {
  return isPlannerEnabled();
}
