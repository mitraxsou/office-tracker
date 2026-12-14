"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi } from "@/components/admin-locations-api";
import {
  describeOfficeCounts,
  describeSyncedOffice,
  isOfficeReadOnly,
  parsePointsInput,
  sortLocationsForAdmin,
  type AdminLocationRow,
  type AdminOfficeRow,
} from "@/lib/planner/admin-ui-helpers";
import {
  MAX_POINTS_PER_DAY,
  validateLocationName,
  validateOfficeName,
} from "@/lib/planner/office-validation";

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs ${active ? "badge-met" : "bg-[var(--border)] text-muted"}`}>
      {active ? "Active" : "Inactive"}
    </span>
  );
}

function LocationPointsEditor({
  location,
  onSaved,
  onError,
}: {
  location: AdminLocationRow;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [draft, setDraft] = useState(String(location.pointsPerDay));
  const [saving, setSaving] = useState(false);
  const changed = draft.trim() !== String(location.pointsPerDay);

  async function save() {
    const parsed = parsePointsInput(draft);
    if (!parsed.ok) {
      onError(parsed.error);
      return;
    }
    setSaving(true);
    const result = await adminApi(`/api/admin/locations/${location.id}`, "PATCH", {
      pointsPerDay: parsed.value,
    });
    setSaving(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onSaved();
  }

  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_POINTS_PER_DAY}
        step={1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={`Points per day for ${location.name}`}
        className="w-20 rounded-lg border px-2 py-1.5 text-sm"
      />
      {changed && (
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save points"}
        </button>
      )}
    </div>
  );
}

function OfficeRow({
  office,
  onChanged,
  onError,
  onNotice,
}: {
  office: AdminOfficeRow;
  onChanged: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(office.name);
  const [busy, setBusy] = useState(false);

  async function rename() {
    const parsed = validateOfficeName(name);
    if (!parsed.ok) {
      onError(parsed.error);
      return;
    }
    setBusy(true);
    const result = await adminApi(`/api/admin/offices/${office.id}`, "PATCH", { name: parsed.value });
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function setActive(active: boolean) {
    if (
      !active &&
      !confirm(`Deactivate ${office.name}? People can no longer pick it. Existing history is kept.`)
    ) {
      return;
    }
    setBusy(true);
    const result = active
      ? await adminApi(`/api/admin/offices/${office.id}`, "PATCH", { active: true })
      : await adminApi(`/api/admin/offices/${office.id}`, "DELETE");
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onChanged();
  }

  async function hardDelete() {
    if (
      !confirm(
        `Delete ${office.name} permanently? This only works when no one has used it. If it has history, it is deactivated instead.`,
      )
    ) {
      return;
    }
    setBusy(true);
    const result = await adminApi<{ deleted?: boolean }>(
      `/api/admin/offices/${office.id}?hardDeleteIfUnused=true`,
      "DELETE",
    );
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onNotice(
      result.data.deleted
        ? `${office.name} was deleted.`
        : `${office.name} has history, so it was deactivated instead.`,
    );
    onChanged();
  }

  if (isOfficeReadOnly(office)) {
    // Synced from Office Presence: name, points and active are read-only here.
    return (
      <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={office.active ? "font-medium" : "font-medium text-muted"}>{office.name}</span>
          <StatusBadge active={office.active} />
          <span className="badge-pending rounded px-2 py-0.5 text-xs">Synced from Office Presence</span>
          <span className="text-xs text-muted">{describeSyncedOffice(office)}</span>
        </div>
        <span className="text-xs text-muted">Managed in Office Presence</span>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {editing ? (
          <>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label={`New name for ${office.name}`}
              className="w-56 max-w-full rounded-lg border px-2 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={rename}
              disabled={busy}
              className="btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
            >
              Save name
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setName(office.name);
              }}
              className="text-xs text-muted hover:underline"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <span className={office.active ? "font-medium" : "font-medium text-muted"}>{office.name}</span>
            <StatusBadge active={office.active} />
          </>
        )}
      </div>
      {!editing && (
        <div className="flex flex-wrap gap-3 text-xs">
          <button type="button" onClick={() => setEditing(true)} className="text-accent hover:underline">
            Rename office
          </button>
          {office.active ? (
            <button
              type="button"
              onClick={() => setActive(false)}
              disabled={busy}
              className="text-accent hover:underline disabled:opacity-50"
            >
              Deactivate office
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActive(true)}
              disabled={busy}
              className="text-accent hover:underline disabled:opacity-50"
            >
              Reactivate office
            </button>
          )}
          <button
            type="button"
            onClick={hardDelete}
            disabled={busy}
            className="text-red-400 hover:underline disabled:opacity-50"
          >
            Delete unused office
          </button>
        </div>
      )}
    </li>
  );
}

function AddOfficeForm({
  locationId,
  onAdded,
  onError,
}: {
  locationId: string;
  onAdded: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = validateOfficeName(name);
    if (!parsed.ok) {
      onError(parsed.error);
      return;
    }
    setSaving(true);
    const result = await adminApi("/api/admin/offices", "POST", { locationId, name: parsed.value });
    setSaving(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    setName("");
    onAdded();
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-2">
      <label className="block min-w-[12rem] flex-1 text-sm">
        <span className="text-muted">New office name</span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Office name"
          className="mt-1 w-full rounded-lg border px-3 py-2"
        />
      </label>
      <button type="submit" disabled={saving} className="btn-secondary px-3 py-2 text-sm disabled:opacity-50">
        {saving ? "Adding..." : "Add office"}
      </button>
    </form>
  );
}

export function AdminLocationsManager({ locations }: { locations: AdminLocationRow[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newPoints, setNewPoints] = useState("1");
  const [adding, setAdding] = useState(false);
  const [busyLocationId, setBusyLocationId] = useState<string | null>(null);

  const sorted = sortLocationsForAdmin(locations);

  function refresh() {
    setError(null);
    router.refresh();
  }

  function showError(message: string) {
    setNotice(null);
    setError(message);
  }

  function showNotice(message: string) {
    setError(null);
    setNotice(message);
  }

  async function addLocation(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const name = validateLocationName(newName);
    if (!name.ok) return showError(name.error);
    const points = parsePointsInput(newPoints);
    if (!points.ok) return showError(points.error);

    setAdding(true);
    const result = await adminApi("/api/admin/locations", "POST", {
      name: name.value,
      pointsPerDay: points.value,
    });
    setAdding(false);
    if (!result.ok) return showError(result.error);
    setNewName("");
    setNewPoints("1");
    showNotice(`${name.value} was added.`);
    router.refresh();
  }

  async function setLocationActive(location: AdminLocationRow, active: boolean) {
    if (
      !active &&
      !confirm(
        `Deactivate ${location.name}? People can no longer pick its offices. Base office history keeps its points.`,
      )
    ) {
      return;
    }
    setBusyLocationId(location.id);
    const result = active
      ? await adminApi(`/api/admin/locations/${location.id}`, "PATCH", { active: true })
      : await adminApi(`/api/admin/locations/${location.id}`, "DELETE");
    setBusyLocationId(null);
    if (!result.ok) return showError(result.error);
    refresh();
  }

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-lg border border-green-500/40 bg-green-500/10 px-4 py-2 text-sm text-green-300">
          {notice}
        </p>
      )}

      <section id="locations" className="card scroll-mt-header p-6">
        <h2 className="text-lg font-medium">Locations</h2>
        <p className="mb-4 mt-1 text-sm text-muted">
          A location is a city. Every office in it earns the same points per day, from 1 to{" "}
          {MAX_POINTS_PER_DAY}. Deactivating keeps history, so past months do not change. These
          points only apply to offices without their own points. Offices synced from Office
          Presence use the points set there.
        </p>

        <form onSubmit={addLocation} className="mb-5 flex flex-wrap items-end gap-3">
          <label className="block min-w-[12rem] flex-1 text-sm">
            <span className="text-muted">Location name</span>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="City name"
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">Points per day</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_POINTS_PER_DAY}
              step={1}
              value={newPoints}
              onChange={(e) => setNewPoints(e.target.value)}
              className="mt-1 w-28 rounded-lg border px-3 py-2"
            />
          </label>
          <button type="submit" disabled={adding} className="btn-primary px-4 py-2 disabled:opacity-50">
            {adding ? "Adding..." : "Add location"}
          </button>
        </form>

        {sorted.length === 0 ? (
          <p className="text-sm text-muted">No locations yet. Add one above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs uppercase tracking-wide text-muted">
                  <th className="py-2 pr-4 font-medium">Location</th>
                  <th className="py-2 pr-4 font-medium">Points per day</th>
                  <th className="py-2 pr-4 font-medium">Offices</th>
                  <th className="py-2 pr-4 font-medium">State</th>
                  <th className="py-2 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((location) => (
                  <tr key={location.id} className="border-b border-[var(--border)] last:border-0">
                    <td className={`py-3 pr-4 font-medium ${location.active ? "" : "text-muted"}`}>
                      {location.name}
                    </td>
                    <td className="py-3 pr-4">
                      <LocationPointsEditor
                        key={`${location.id}:${location.pointsPerDay}`}
                        location={location}
                        onSaved={refresh}
                        onError={showError}
                      />
                    </td>
                    <td className="py-3 pr-4 text-muted">{describeOfficeCounts(location.offices)}</td>
                    <td className="py-3 pr-4">
                      <StatusBadge active={location.active} />
                    </td>
                    <td className="py-3">
                      {location.active ? (
                        <button
                          type="button"
                          onClick={() => setLocationActive(location, false)}
                          disabled={busyLocationId === location.id}
                          className="btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
                        >
                          Deactivate location
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLocationActive(location, true)}
                          disabled={busyLocationId === location.id}
                          className="btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
                        >
                          Reactivate location
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="offices" className="card scroll-mt-header p-6">
        <h2 className="text-lg font-medium">Offices</h2>
        <p className="mb-4 mt-1 text-sm text-muted">
          Offices sit under a location. Deactivate an office to hide it. Delete works only for an
          office nobody has used.
        </p>
        {sorted.length === 0 ? (
          <p className="text-sm text-muted">Add a location first.</p>
        ) : (
          <div className="space-y-4">
            {sorted.map((location) => (
              <div key={location.id} className="rounded-lg border border-[var(--border)] p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className={`font-medium ${location.active ? "" : "text-muted"}`}>{location.name}</h3>
                  <span className="text-xs text-muted">
                    {location.pointsPerDay} {location.pointsPerDay === 1 ? "point" : "points"} per day
                  </span>
                  {!location.active && <StatusBadge active={false} />}
                </div>
                {location.offices.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">No offices in this location.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-[var(--border)]">
                    {location.offices.map((office) => (
                      <OfficeRow
                        key={`${office.id}:${office.name}:${office.active}`}
                        office={office}
                        onChanged={refresh}
                        onError={showError}
                        onNotice={showNotice}
                      />
                    ))}
                  </ul>
                )}
                <AddOfficeForm locationId={location.id} onAdded={refresh} onError={showError} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
