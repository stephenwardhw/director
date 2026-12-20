import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Mail,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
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
  const [notice, setNotice] = useState<string | null>(null);

  const [platName, setPlatName] = useState('');
  const [platType, setPlatType] = useState<'streaming' | 'physical' | 'digital'>('streaming');
  const [platUrl, setPlatUrl] = useState('');
  const [editingPlat, setEditingPlat] = useState<Platform | null>(null);

  // User create/edit modal state
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [userName, setUserName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userRole, setUserRole] = useState<'user' | 'admin'>('user');
  const [userPassword, setUserPassword] = useState('');
  const [userVerified, setUserVerified] = useState(true);
  const [sendVerification, setSendVerification] = useState(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);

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

  const showNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
  };

  const openCreateUserModal = () => {
    setEditingUser(null);
    setUserName('');
    setUserEmail('');
    setUserRole('user');
    setUserPassword('');
    setUserVerified(true);
    setSendVerification(false);
    setUserFormError(null);
    setUserModalOpen(true);
  };

  const openEditUserModal = (u: User) => {
    setEditingUser(u);
    setUserName(u.name);
    setUserEmail(u.email);
    setUserRole(u.role);
    setUserPassword('');
    setUserVerified(u.emailVerified);
    setSendVerification(false);
    setUserFormError(null);
    setUserModalOpen(true);
  };

  const closeUserModal = () => {
    setUserModalOpen(false);
    setEditingUser(null);
    setUserPassword('');
    setUserFormError(null);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFormError(null);
    setBusy(true);
    try {
      if (editingUser) {
        const payload: {
          name: string;
          email: string;
          role: 'user' | 'admin';
          emailVerified: boolean;
          password?: string;
        } = {
          name: userName.trim(),
          email: userEmail.trim(),
          role: userRole,
          emailVerified: userVerified,
        };
        if (userPassword.length > 0) {
          payload.password = userPassword;
        }
        const res = await apiRequest<{ user: User; message?: string }>(
          `/api/admin/users/${editingUser.id}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        );
        closeUserModal();
        showNotice(res.message || `Updated account for ${res.user.name}.`);
      } else {
        const res = await apiRequest<{ user: User; message?: string }>('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            name: userName.trim(),
            email: userEmail.trim(),
            role: userRole,
            password: userPassword,
            emailVerified: userVerified,
            sendVerification: !userVerified && sendVerification,
          }),
        });
        closeUserModal();
        showNotice(res.message || `Created account for ${res.user.name}.`);
      }
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setUserFormError(err instanceof ApiError ? err.message : 'Unable to save user account.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVerified = async (u: User) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextVerified = !u.emailVerified;
      await apiRequest(`/api/admin/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ emailVerified: nextVerified }),
      });
      showNotice(
        nextVerified
          ? `Marked ${u.name}'s email as verified.`
          : `Marked ${u.name}'s email as pending verification.`
      );
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update verification status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendVerification = async (u: User) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/users/${u.id}/send-verification`,
        { method: 'POST' }
      );
      showNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send verification email.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!platName.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (editingPlat) {
        await apiRequest(`/api/admin/platforms/${editingPlat.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: platName.trim(), type: platType, baseUrl: platUrl.trim() }),
        });
        showNotice(`Updated platform "${platName.trim()}".`);
      } else {
        await apiRequest('/api/admin/platforms', {
          method: 'POST',
          body: JSON.stringify({ name: platName.trim(), type: platType, baseUrl: platUrl.trim() }),
        });
        showNotice(`Added platform "${platName.trim()}".`);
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
    setNotice(null);
    try {
      const nextRole = u.role === 'admin' ? 'user' : 'admin';
      await apiRequest(`/api/admin/users/${u.id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role: nextRole }),
      });
      showNotice(`Changed ${u.name}'s role to ${nextRole === 'admin' ? 'Admin' : 'User'}.`);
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
    setNotice(null);
    try {
      if (deleteTarget.kind === 'platform') {
        await apiRequest(`/api/admin/platforms/${deleteTarget.item.id}`, { method: 'DELETE' });
        showNotice(`Deleted platform "${deleteTarget.item.name}".`);
      } else {
        await apiRequest(`/api/admin/users/${deleteTarget.item.id}`, { method: 'DELETE' });
        showNotice(`Deleted user "${deleteTarget.item.name}".`);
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

  const pendingVerificationCount = overview.users.filter((u) => !u.emailVerified).length;

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">Administration</h2>
        <p className="text-sm text-[#b8ae9e]">
          Manage streaming and physical platforms, member accounts, email verification, and VPN protection settings.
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
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold text-[#f4efe6] tabular-nums">
              {overview.userCount}
            </span>
            {pendingVerificationCount > 0 && (
              <span className="text-xs text-[#f0c078]">
                · {pendingVerificationCount} pending
              </span>
            )}
          </div>
        </div>
        <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/10 p-4">
          <div className="text-xs text-[#a59b8b]">Email Verification</div>
          <div className="mt-1 text-sm font-semibold text-[#f4efe6]">
            {overview.emailVerificationRequired ? 'Required' : 'Optional'}
            <span className="font-normal text-[#8f8576]">
              {' '}· {overview.smtpConfigured ? 'SMTP ready' : 'No SMTP'}
            </span>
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

      {notice && (
        <div className="rounded-lg border border-[#d4943a]/35 bg-[#d4943a]/12 px-4 py-3 text-sm text-[#f0c888] flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setNotice(null)}
            className="text-[#f0c888]/70 hover:text-[#f4efe6]"
          >
            <X className="w-4 h-4" />
          </button>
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
                      className="inline-flex items-center justify-center min-w-[38px] min-h-[38px] rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2e2620]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'platform', item: p })}
                      aria-label={`Delete ${p.name}`}
                      className="inline-flex items-center justify-center min-w-[38px] min-h-[38px] rounded-lg text-[#b8ae9e] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Users &amp; Roles</h3>
            <p className="text-xs text-[#a59b8b]">
              Create member accounts, update details or reset passwords, and manage email verification status.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateUserModal}
            className="min-h-[42px] px-4 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            New User
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl bg-[#1a1613] border border-[#f4efe6]/12">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-[#f4efe6]/10 text-xs text-[#a59b8b]">
              <tr>
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Email</th>
                <th className="py-3 px-4 font-medium">Role</th>
                <th className="py-3 px-4 font-medium">Email Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f4efe6]/8">
              {overview.users.map((u) => {
                const isSelf = u.id === currentUser.id;
                return (
                  <tr key={u.id} className="hover:bg-[#221c18]">
                    <td className="py-2.5 px-4 font-medium text-[#f4efe6] whitespace-nowrap">
                      {u.name}
                      {isSelf && (
                        <span className="ml-2 text-xs font-normal text-[#8f8576]">(You)</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-[#b8ae9e]">{u.email}</td>
                    <td className="py-2.5 px-4 text-xs capitalize text-[#f0c078] whitespace-nowrap">
                      {u.role}
                    </td>
                    <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                      {u.emailVerified ? (
                        <span className="inline-flex items-center gap-1.5 text-[#9dd0a7]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#f0c078]">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          Pending
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {!u.emailVerified && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleVerified(u)}
                            className="mr-1 min-h-[36px] px-2.5 rounded-lg text-xs font-medium bg-[#26422c]/60 text-[#cdebd3] hover:bg-[#315538] disabled:opacity-50"
                          >
                            Verify
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            title={
                              overview.smtpConfigured
                                ? 'Send verification email'
                                : 'Configure SMTP in .env to send email'
                            }
                            aria-label={`Send verification email to ${u.name}`}
                            onClick={() => void handleSendVerification(u)}
                            className="mr-1 inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#f0c078] hover:text-[#f4efe6] hover:bg-[#2e2620] disabled:opacity-50"
                          >
                            <Mail className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      {!isSelf && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleRole(u)}
                          className="mr-1 min-h-[36px] px-2.5 rounded-lg text-xs font-medium bg-[#2a231d] text-[#f4efe6] hover:bg-[#3a2f26] disabled:opacity-50"
                        >
                          {u.role === 'admin' ? 'Make User' : 'Make Admin'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditUserModal(u)}
                        aria-label={`Edit ${u.name}`}
                        className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2e2620]"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ kind: 'user', item: u })}
                          aria-label={`Delete ${u.name}`}
                          className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-[#b8ae9e] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create / Edit User modal */}
      {userModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#1a1613] border border-[#f4efe6]/14 p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 id="user-modal-title" className="font-display text-2xl tracking-wide text-[#f4efe6]">
                  {editingUser ? 'Edit User Account' : 'Create User Account'}
                </h4>
                <p className="mt-1 text-xs text-[#a59b8b]">
                  {editingUser
                    ? 'Update profile details, role, verification status, or set a new password.'
                    : 'Add a member directly to Director with their own starter watchlist.'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={closeUserModal}
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[#a59b8b] hover:text-[#f4efe6] hover:bg-[#2a231d]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {userFormError && (
              <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-3.5 py-2.5 text-xs text-[#f7b2b2]">
                {userFormError}
              </div>
            )}

            <form onSubmit={handleSaveUser} className="space-y-4">
              <div>
                <label htmlFor="admin-user-name" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                  Display name *
                </label>
                <input
                  id="admin-user-name"
                  type="text"
                  required
                  minLength={2}
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Jordan Rivera"
                  className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="admin-user-email" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                  Email address *
                </label>
                <input
                  id="admin-user-email"
                  type="email"
                  required
                  value={userEmail}
                  onChange={(e) => setUserEmail(e.target.value)}
                  placeholder="jordan@example.com"
                  className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="admin-user-role" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                    Role
                  </label>
                  <select
                    id="admin-user-role"
                    value={userRole}
                    disabled={editingUser?.id === currentUser.id}
                    onChange={(e) => setUserRole(e.target.value as 'user' | 'admin')}
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-2.5 text-sm text-[#f4efe6] disabled:opacity-60 focus:border-[#d4943a] focus:outline-none"
                  >
                    <option value="user">Regular User</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="admin-user-password" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                    {editingUser ? 'New password (optional)' : 'Password *'}
                  </label>
                  <input
                    id="admin-user-password"
                    type="password"
                    required={!editingUser}
                    minLength={6}
                    value={userPassword}
                    onChange={(e) => setUserPassword(e.target.value)}
                    placeholder={editingUser ? 'Leave blank to keep' : '6+ characters'}
                    className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg bg-[#14110f] border border-[#f4efe6]/10 p-3.5">
                <label className="flex items-start gap-2.5 text-xs text-[#e8dfcf] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={userVerified}
                    disabled={editingUser?.id === currentUser.id && overview.emailVerificationRequired}
                    onChange={(e) => setUserVerified(e.target.checked)}
                    className="mt-0.5 accent-[#d4943a] w-4 h-4"
                  />
                  <span>
                    <span className="font-medium text-[#f4efe6]">Email verified</span>
                    <span className="block text-[#8f8576] mt-0.5">
                      {userVerified
                        ? 'This member can sign in right away.'
                        : 'Account is marked pending verification until confirmed.'}
                    </span>
                  </span>
                </label>

                {!editingUser && !userVerified && (
                  <label className="flex items-start gap-2.5 text-xs text-[#e8dfcf] cursor-pointer pt-2 border-t border-[#f4efe6]/8">
                    <input
                      type="checkbox"
                      checked={sendVerification}
                      disabled={!overview.smtpConfigured}
                      onChange={(e) => setSendVerification(e.target.checked)}
                      className="mt-0.5 accent-[#d4943a] w-4 h-4"
                    />
                    <span>
                      <span className="font-medium text-[#f4efe6]">Send verification email link</span>
                      <span className="block text-[#8f8576] mt-0.5">
                        {overview.smtpConfigured
                          ? 'Emails a 24-hour verification link via the configured SMTP server.'
                          : 'Configure SMTP_HOST in .env to deliver verification emails automatically.'}
                      </span>
                    </span>
                  </label>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={closeUserModal}
                  className="min-h-[42px] px-4 rounded-lg bg-[#2a231d] text-xs font-medium text-[#d8cfc0] hover:bg-[#3a2f26]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] disabled:opacity-60"
                >
                  {busy ? 'Saving…' : editingUser ? 'Save Changes' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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
