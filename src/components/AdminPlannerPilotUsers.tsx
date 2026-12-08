"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi } from "@/components/admin-locations-api";

export type PilotUserRow = {
  userId: string;
  email: string;
  name: string | null;
  addedAt: string;
  addedByEmail: string | null;
};

export function AdminPlannerPilotUsers({
  users,
  releasedToAll,
}: {
  users: PilotUserRow[];
  releasedToAll: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function addUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const text = value.trim();
    if (!text) {
      setError("Enter an email address or a user id");
      return;
    }
    setAdding(true);
    const result = await adminApi<{ alreadyPilot?: boolean }>(
      "/api/admin/planner-pilot-users",
      "POST",
      text.includes("@") ? { email: text } : { userId: text },
    );
    setAdding(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setValue("");
    setNotice(result.data.alreadyPilot ? "That user is already on the pilot list." : "User added to the pilot list.");
    router.refresh();
  }

  async function removeUser(user: PilotUserRow) {
    if (!confirm(`Remove ${user.email} from the pilot list? They stop getting planner digests and arrival alerts.`)) {
      return;
    }
    setError(null);
    setNotice(null);
    setRemovingId(user.userId);
    const result = await adminApi(`/api/admin/planner-pilot-users/${user.userId}`, "DELETE");
    setRemovingId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <section id="pilot-users" className="card scroll-mt-header p-6">
      <h2 className="text-lg font-medium">Pilot users</h2>
      <p className="mb-4 mt-1 text-sm text-muted">
        {releasedToAll
          ? "The planner is released to all users, so this list no longer limits digests and arrival alerts."
          : "Digests and arrival alerts go only to these users until the planner is released to all users in Global settings."}
      </p>

      <form onSubmit={addUser} className="mb-5 flex flex-wrap items-end gap-3">
        <label className="block min-w-[14rem] flex-1 text-sm">
          <span className="text-muted">Email or user id</span>
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="name@pwc.com"
            className="mt-1 w-full rounded-lg border px-3 py-2"
          />
        </label>
        <button type="submit" disabled={adding} className="btn-primary px-4 py-2 disabled:opacity-50">
          {adding ? "Adding..." : "Add to pilot"}
        </button>
      </form>

      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-400">{notice}</p>}

      {users.length === 0 ? (
        <p className="text-sm text-muted">No pilot users yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-4 font-medium">User</th>
                <th className="py-2 pr-4 font-medium">Added</th>
                <th className="py-2 pr-4 font-medium">Added by</th>
                <th className="py-2 font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.userId} className="border-b border-[var(--border)] last:border-0">
                  <td className="py-3 pr-4">
                    <span className="font-medium">{user.name ?? user.email}</span>
                    {user.name && <span className="block text-xs text-muted">{user.email}</span>}
                  </td>
                  <td className="py-3 pr-4 text-muted">{new Date(user.addedAt).toLocaleDateString("en-IN")}</td>
                  <td className="py-3 pr-4 text-muted">{user.addedByEmail ?? "-"}</td>
                  <td className="py-3">
                    <button
                      type="button"
                      onClick={() => removeUser(user)}
                      disabled={removingId === user.userId}
                      className="btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
                    >
                      Remove from pilot
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
