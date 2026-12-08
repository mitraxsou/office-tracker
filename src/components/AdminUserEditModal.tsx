"use client";

import { useEffect, useState } from "react";
import { BaseOfficePicker } from "@/components/BaseOfficePicker";
import {
  formatLocationPointsLabel,
  type OfficeLocationGroup,
} from "@/lib/planner/office-validation";

type Props = {
  userId: string;
  email: string;
  name: string | null;
  onClose: () => void;
  onSaved: () => void;
};

export function AdminUserEditModal({ userId, email, name, onClose, onSaved }: Props) {
  const [requestedName, setRequestedName] = useState("");
  const [requestedEmail, setRequestedEmail] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const [officeGroups, setOfficeGroups] = useState<OfficeLocationGroup[]>([]);
  const [officeId, setOfficeId] = useState("");
  const [savedOfficeId, setSavedOfficeId] = useState("");
  const [officeLabel, setOfficeLabel] = useState<string | null>(null);
  const [officeSaving, setOfficeSaving] = useState(false);
  const [officeError, setOfficeError] = useState<string | null>(null);
  const [officeMessage, setOfficeMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/users/${userId}/base-office`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setOfficeGroups(data.locations ?? []);
        if (data.current) {
          setOfficeId(data.current.officeId);
          setSavedOfficeId(data.current.officeId);
          setOfficeLabel(
            `${data.current.officeName}, ${formatLocationPointsLabel(
              data.current.locationName,
              data.current.pointsPerDay,
            )}`,
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  async function saveBaseOffice() {
    if (!officeId) return;
    setOfficeSaving(true);
    setOfficeError(null);
    setOfficeMessage(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}/base-office`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ officeId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOfficeError(data.error ?? "Could not save the base office");
        return;
      }
      setSavedOfficeId(officeId);
      if (data.current) {
        setOfficeLabel(
          `${data.current.officeName}, ${formatLocationPointsLabel(
            data.current.locationName,
            data.current.pointsPerDay,
          )}`,
        );
      }
      setOfficeMessage(
        data.changed ? "Base office saved. It applies from today." : "No change. Already set.",
      );
      onSaved();
    } finally {
      setOfficeSaving(false);
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccess(false);

    const body: { requestedName?: string; requestedEmail?: string; message?: string } = {};
    const nameTrimmed = requestedName.trim();
    const emailTrimmed = requestedEmail.trim();
    if (nameTrimmed) body.requestedName = nameTrimmed;
    if (emailTrimmed) body.requestedEmail = emailTrimmed;
    if (message.trim()) body.message = message.trim();

    const res = await fetch(`/api/admin/users/${userId}/profile-change-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    setLoading(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Failed to submit profile change request");
      return;
    }

    setSuccess(true);
    onSaved();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="card max-h-[90vh] w-full max-w-md overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="edit-user-title"
      >
        {officeGroups.length > 0 && (
          <section className="mb-5 border-b border-[var(--border)] pb-5">
            <h3 className="mb-1 text-lg font-medium">Base office</h3>
            <p className="mb-3 text-sm text-muted">
              {officeLabel
                ? `Current for ${email}: ${officeLabel}.`
                : `${email} has no base office yet.`}{" "}
              A change applies from today and is audit-logged.
            </p>
            <BaseOfficePicker
              groups={officeGroups}
              value={officeId}
              onChange={setOfficeId}
              id="admin-base-office"
              label="Set base office"
              showHelp={false}
              allowRequest={false}
            />
            <button
              type="button"
              onClick={() => void saveBaseOffice()}
              disabled={officeSaving || !officeId || officeId === savedOfficeId}
              className="btn-primary mt-3 px-4 py-2 text-sm disabled:opacity-50"
            >
              {officeSaving ? "Saving..." : "Save base office"}
            </button>
            {officeError && <p className="mt-2 text-sm text-red-400">{officeError}</p>}
            {officeMessage && <p className="mt-2 text-sm text-green-400">{officeMessage}</p>}
          </section>
        )}

        <h3 id="edit-user-title" className="mb-1 text-lg font-medium">
          Request profile change
        </h3>
        <p className="mb-4 text-sm text-muted">
          Submit a name or PwC email change for {email}. An admin must approve it under User
          requests before it applies.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block text-sm">
            <span className="text-muted">New display name (optional)</span>
            <input
              type="text"
              value={requestedName}
              onChange={(e) => setRequestedName(e.target.value)}
              placeholder={name ?? "(not set)"}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">New PwC email (optional)</span>
            <input
              type="email"
              value={requestedEmail}
              onChange={(e) => setRequestedEmail(e.target.value)}
              placeholder={email}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">Note (optional)</span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={2}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>

          {error && <p className="text-sm text-red-400">{error}</p>}
          {success && (
            <p className="text-sm text-green-400">
              Profile change request submitted for admin review.
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="btn-secondary px-4 py-2 text-sm">
              {success ? "Close" : "Cancel"}
            </button>
            {!success && (
              <button
                type="submit"
                disabled={loading || (!requestedName.trim() && !requestedEmail.trim())}
                className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
              >
                {loading ? "Submitting..." : "Submit request"}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
