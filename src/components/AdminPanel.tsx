import React, { useEffect, useState } from 'react';
import { Pencil, Plus, Shield, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import type { AdminOverview, Platform, User } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminPanelProps {
  currentUser: User;
  onDataChanged: () => Promise<void>;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ currentUser, onDataChanged }) => {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [blockedError, setBlockedError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [platName, setPlatName] = useState('');
  const [platType, setPlatType] = useState<'streaming' | 'physical' | 'digital'>('streaming');
  const [platUrl, setPlatUrl] = useState('');
  const [editingPlat, setEditingPlat] = useState<Platform | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'platform'; item: Platform }
    | { kind: 'user'; item: User }
    | null
  >(null);
  const [busy, setBusy] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    setBlockedError(null);
    try {
      const data = await apiRequest<AdminOverview>('/api/admin/overview');
      setOverview(data);
    } catch (err) {
      setBlockedError(err instanceof ApiError ? err.message : 'Unable to load administration panel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const handleSavePlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!platName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (editingPlat) {
        await apiRequest(`/api/admin/platforms/${editingPlat.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: platName.trim(), type: platType, baseUrl: platUrl.trim() }),
        });
      } else {
        await apiRequest('/api/admin/platforms', {
          method: 'POST',
          body: JSON.stringify({ name: platName.trim(), type: platType, baseUrl: platUrl.trim() }),
        });
      }
      setPlatName('');
      setPlatType('streaming');
      setPlatUrl('');
      setEditingPlat(null);
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save platform.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRole = async (u: User) => {
    setBusy(true);
    setError(null);
    try {
      const nextRole = u.role === 'admin' ? 'user' : 'admin';
      await apiRequest(`/api/admin/users/${u.id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role: nextRole }),
      });
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to change role.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    try {
      if (deleteTarget.kind === 'platform') {
        await apiRequest(`/api/admin/platforms/${deleteTarget.item.id}`, { method: 'DELETE' });
      } else {
        await apiRequest(`/api/admin/users/${deleteTarget.item.id}`, { method: 'DELETE' });
      }
      setDeleteTarget(null);
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Delete failed.');
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-[#a59b8b]">Loading administration console…</p>;
  }

  if (blockedError || !overview) {
    return (
      <div className="rounded-xl border border-[#b94444]/40 bg-[#9f2b2b]/15 p-6 max-w-xl">
        <div className="flex items-center gap-2.5 text-[#f7b2b2] font-display text-xl">
          <Shield className="w-5 h-5" />
          Administration Restricted
        </div>
        <p className="mt-2 text-sm text-[#f4c6c6]">
          {blockedError || 'Access is restricted to authorized administrators over the configured VPN or local network.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">Administration</h2>
        <p className="text-sm text-[#b8ae9e]">
          Manage streaming and physical platforms, user access levels, and review VPN protection settings.
        </p>
      </div>

      {/* Concise summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 p-4">
          <div className="text-xs text-[#a59b8b]">Build Version</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#f4efe6] tabular-nums">
            v{overview.version}
          </div>
        </div>
        <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 p-4">
          <div className="text-xs text-[#a59b8b]">Members</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#f4efe6] tabular-nums">
            {overview.userCount}
          </div>
        </div>
        <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 p-4">
          <div className="text-xs text-[#a59b8b]">Platforms</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#f4efe6] tabular-nums">
            {overview.platformCount}
          </div>
        </div>
        <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 p-4">
          <div className="text-xs text-[#a59b8b]">Admin VPN Guard</div>
          <div className="mt-1 text-sm font-semibold text-[#f0c078]">
            {overview.adminVpnEnforced ? 'Enforced' : 'Optional (.env)'}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-3 text-sm text-[#f7b2b2]">
          {error}
        </div>
      )}

      {/* Platforms manager */}
      <section className="space-y-4">
        <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Platforms &amp; Physical Formats</h3>

        <form
          onSubmit={handleSavePlatform}
          className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Platform Name *</label>
            <input
              type="text"
              required
              value={platName}
              onChange={(e) => setPlatName(e.target.value)}
              placeholder="e.g. Criterion Channel"
              className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Type</label>
            <select
              value={platType}
              onChange={(e) => setPlatType(e.target.value as 'streaming' | 'physical' | 'digital')}
              className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2.5 text-sm text-[#f4efe6]"
            >
              <option value="streaming">Streaming</option>
              <option value="physical">Physical</option>
              <option value="digital">Digital</option>
            </select>
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Base URL (optional)</label>
            <input
              type="url"
              value={platUrl}
              onChange={(e) => setPlatUrl(e.target.value)}
              placeholder="https://..."
              className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
            />
          </div>
          <div className="md:col-span-2 flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 min-h-[42px] px-3 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {editingPlat ? 'Update' : 'Add'}
            </button>
            {editingPlat && (
              <button
                type="button"
                onClick={() => {
                  setEditingPlat(null);
                  setPlatName('');
                  setPlatType('streaming');
                  setPlatUrl('');
                }}
                className="min-h-[42px] px-3 rounded-lg bg-[#2a231d] text-xs text-[#d8cfc0]"
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        <div className="overflow-x-auto rounded-xl bg-[#1a1613] border border-[#f4efe6]/12">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-[#f4efe6]/10 text-xs text-[#a59b8b]">
              <tr>
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Type</th>
                <th className="py-3 px-4 font-medium">Base URL</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f4efe6]/8">
              {overview.platforms.map((p) => (
                <tr key={p.id} className="hover:bg-[#221c18]">
                  <td className="py-2.5 px-4 font-medium text-[#f4efe6]">{p.name}</td>
                  <td className="py-2.5 px-4 text-[#b8ae9e] capitalize">{p.type}</td>
                  <td className="py-2.5 px-4 text-xs font-mono text-[#8f8576] truncate max-w-[240px]">
                    {p.baseUrl || '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPlat(p);
                        setPlatName(p.name);
                        setPlatType(p.type);
                        setPlatUrl(p.baseUrl);
                      }}
                      aria-label={`Edit ${p.name}`}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2e2620]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'platform', item: p })}
                      aria-label={`Delete ${p.name}`}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#b8ae9e] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Users manager */}
      <section className="space-y-4">
        <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Users &amp; Roles</h3>
        <div className="overflow-x-auto rounded-xl bg-[#1a1613] border border-[#f4efe6]/12">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-[#f4efe6]/10 text-xs text-[#a59b8b]">
              <tr>
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Email</th>
                <th className="py-3 px-4 font-medium">Role</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f4efe6]/8">
              {overview.users.map((u) => (
                <tr key={u.id} className="hover:bg-[#221c18]">
                  <td className="py-2.5 px-4 font-medium text-[#f4efe6]">{u.name}</td>
                  <td className="py-2.5 px-4 text-[#b8ae9e]">{u.email}</td>
                  <td className="py-2.5 px-4 text-xs capitalize text-[#f0c078]">{u.role}</td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    {u.id !== currentUser.id && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleRole(u)}
                          className="mr-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#2a231d] text-[#f4efe6] hover:bg-[#3a2f26]"
                        >
                          {u.role === 'admin' ? 'Make User' : 'Make Admin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ kind: 'user', item: u })}
                          aria-label={`Delete ${u.name}`}
                          className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#b8ae9e] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.kind === 'platform' ? 'Delete Platform' : 'Delete User Account'}
        description={
          deleteTarget?.kind === 'platform'
            ? `Delete "${deleteTarget.item.name}" from the platform list? Movies assigned to it will stay in the library as Unassigned.`
            : `Permanently delete user "${deleteTarget?.item.name}" (${deleteTarget?.item.email}) and their owned lists?`
        }
        busy={busy}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
