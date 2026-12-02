"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import useAlert from "@/hooks/useAlert";
import {
  createTraderSuperGroup,
  deleteTraderSuperGroup,
  listTraderProfiles,
  listTraderSuperGroups,
  updateTraderSuperGroup,
} from "@/services/trader";
import type { TraderProfile, TraderSuperGroup } from "@/types/trader";

type Draft = {
  name: string;
  description: string;
  profileIds: number[];
};

const emptyDraft = (): Draft => ({
  name: "",
  description: "",
  profileIds: [],
});

export default function TraderSupergroupsView() {
  const alert = useAlert();
  const [groups, setGroups] = useState<TraderSuperGroup[]>([]);
  const [profiles, setProfiles] = useState<TraderProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [g, p] = await Promise.all([listTraderSuperGroups(), listTraderProfiles()]);
      setGroups(g);
      setProfiles(p);
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Failed to load supergroups");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const openCreate = () => {
    setEditingId(null);
    setCreating(true);
    setDraft(emptyDraft());
  };

  const openEdit = (group: TraderSuperGroup) => {
    setCreating(false);
    setEditingId(group.id);
    setDraft({
      name: group.name,
      description: group.description || "",
      profileIds: group.profiles.map((p) => p.id),
    });
  };

  const closeForm = () => {
    setCreating(false);
    setEditingId(null);
    setDraft(emptyDraft());
  };

  const toggleProfile = (profileId: number, checked: boolean) => {
    setDraft((prev) => ({
      ...prev,
      profileIds: checked
        ? [...prev.profileIds, profileId]
        : prev.profileIds.filter((id) => id !== profileId),
    }));
  };

  const save = async () => {
    const name = draft.name.trim();
    if (!name) {
      alert.error("Name is required");
      return;
    }
    setBusy(true);
    try {
      if (editingId != null) {
        await updateTraderSuperGroup(editingId, {
          name,
          description: draft.description.trim(),
          profile_ids: draft.profileIds,
        });
        alert.success("Supergroup updated");
      } else {
        await createTraderSuperGroup({
          name,
          description: draft.description.trim(),
          profile_ids: draft.profileIds,
        });
        alert.success("Supergroup created");
      }
      closeForm();
      await reload();
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (group: TraderSuperGroup) => {
    if (!confirm(`Delete supergroup "${group.name}"?`)) return;
    try {
      await deleteTraderSuperGroup(group.id);
      if (editingId === group.id) closeForm();
      setGroups((prev) => prev.filter((g) => g.id !== group.id));
      alert.success("Supergroup deleted");
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const formOpen = creating || editingId != null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Supergroups</h1>
          <p className="mt-0.5 text-sm text-base-content/50">
            Named profile lists for strategy allocation
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reload()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm gap-1.5"
            onClick={openCreate}
          >
            <Plus className="h-4 w-4" />
            New group
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <span className="loading loading-spinner loading-md text-primary" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-base-300 bg-base-100 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-base-content/60">
              Your groups
            </h2>
            {groups.length === 0 ? (
              <p className="text-sm text-base-content/50">
                No groups yet. Create one such as &quot;Imp clients&quot; and add profiles.
              </p>
            ) : (
              <ul className="space-y-2">
                {groups.map((group) => (
                  <li
                    key={group.id}
                    className={`rounded-xl border px-3 py-2 ${
                      editingId === group.id
                        ? "border-primary bg-primary/5"
                        : "border-base-300"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-medium">{group.name}</div>
                        <div className="text-xs text-base-content/50">
                          {group.profiles.length} profile
                          {group.profiles.length === 1 ? "" : "s"}
                          {group.description ? ` · ${group.description}` : ""}
                        </div>
                        {group.profiles.length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {group.profiles.map((p) => (
                              <span key={p.id} className="badge badge-ghost badge-sm">
                                {p.first_name || p.username}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => openEdit(group)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs text-error"
                          onClick={() => void remove(group)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-base-300 bg-base-100 p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-base-content/60">
              {editingId != null ? "Edit group" : creating ? "New group" : "Editor"}
            </h2>
            {!formOpen ? (
              <p className="text-sm text-base-content/50">
                Select a group to edit, or create a new one.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-base-content/60">Name</span>
                  <input
                    className="input input-bordered input-sm w-full"
                    value={draft.name}
                    onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                    placeholder="Imp clients"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-base-content/60">Description</span>
                  <input
                    className="input input-bordered input-sm w-full"
                    value={draft.description}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, description: e.target.value }))
                    }
                    placeholder="Optional"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-base-content/60">Profiles</span>
                  <div className="h-48 overflow-y-auto rounded-btn border border-base-300 bg-base-100 p-2 space-y-1">
                    {profiles.length === 0 ? (
                      <p className="px-1 text-sm text-base-content/50">
                        No managed profiles yet. Attach profiles under Profiles first.
                      </p>
                    ) : (
                      profiles.map((p) => (
                        <label
                          key={p.id}
                          className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-base-200"
                        >
                          <input
                            type="checkbox"
                            className="checkbox checkbox-xs checkbox-primary"
                            checked={draft.profileIds.includes(p.id)}
                            onChange={(e) => toggleProfile(p.id, e.target.checked)}
                          />
                          <span>
                            {p.first_name || p.username}
                            <span className="ml-1 text-xs text-base-content/45">
                              #{p.id}
                            </span>
                          </span>
                        </label>
                      ))
                    )}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={closeForm}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => void save()}
                  >
                    {busy ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : editingId != null ? (
                      "Save"
                    ) : (
                      "Create"
                    )}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
