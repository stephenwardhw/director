import React, { useEffect, useState } from 'react';
import { Lock, LogOut, Sliders, User as UserIcon, X } from 'lucide-react';
import { ApiError, apiRequest, setSessionToken } from '../lib/api';
import type { InterfaceMode, User } from '../types';

interface ProfileModalProps {
  open: boolean;
  user: User;
  version: string;
  onClose: () => void;
  onUserUpdated: (user: User) => void;
  onSignOut: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  user,
  version,
  onClose,
  onUserUpdated,
  onSignOut,
}) => {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [emailConfirmPassword, setEmailConfirmPassword] = useState('');
  const [interfaceMode, setInterfaceMode] = useState<InterfaceMode>(user.interfaceMode || 'basic');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [savingMode, setSavingMode] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setEmail(user.email);
    setInterfaceMode(user.interfaceMode || 'basic');
    setEmailConfirmPassword('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setNotice(null);
    setError(null);
  }, [open, user]);

  if (!open) return null;

  const emailChanged = email.trim().toLowerCase() !== user.email.trim().toLowerCase();

  const handleModeChange = async (nextMode: InterfaceMode) => {
    if (nextMode === interfaceMode || savingMode) return;
    const previous = interfaceMode;
    setInterfaceMode(nextMode);
    setSavingMode(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ user: User; token?: string }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ interfaceMode: nextMode }),
      });
      if (res.token) setSessionToken(res.token);
      onUserUpdated(res.user);
      setNotice(
        nextMode === 'advanced'
          ? 'Switched to Advanced interface. Barcode scanner, Import CSV, Duplicates, and More Details are now enabled.'
          : 'Switched to Basic interface. Barcode scanner, Import CSV, Duplicates, and More Details are now hidden.'
      );
    } catch (err) {
      setInterfaceMode(previous);
      setError(err instanceof ApiError ? err.message : 'Unable to update interface mode.');
    } finally {
      setSavingMode(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanName.length < 2) {
      setError('Username must be at least 2 characters.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (emailChanged && !emailConfirmPassword) {
      setError('Enter your current password to change your email address.');
      return;
    }

    setSavingAccount(true);
    setError(null);
    setNotice(null);
    try {
      const payload: Record<string, string> = {
        name: cleanName,
        email: cleanEmail,
      };
      if (emailChanged) {
        payload.currentPassword = emailConfirmPassword;
      }
      const res = await apiRequest<{ user: User; token?: string; message?: string }>(
        '/api/auth/profile',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      if (res.token) setSessionToken(res.token);
      onUserUpdated(res.user);
      setEmailConfirmPassword('');
      setNotice(res.message || 'Account details updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update account details.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSavingPassword(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ message?: string }>('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setNotice(res.message || 'Password updated successfully.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to change password.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 pt-safe flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="User Profile"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#f4efe6]/10 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-2xl tracking-wide text-[#f4efe6]">
              Profile
            </h2>
            <p className="text-xs text-[#a59b8b] truncate">
              {user.name} · {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile modal"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-2.5 text-sm text-[#f7b2b2]">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-[#d4943a]/35 bg-[#d4943a]/10 px-4 py-2.5 text-sm text-[#f0c888]">
              {notice}
            </div>
          )}

          {/* Interface Mode */}
          <section className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#d4943a]" />
              <h3 className="text-sm font-semibold text-[#f4efe6]">Interface Mode</h3>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#1a1613] border border-[#f4efe6]/10">
              <button
                type="button"
                disabled={savingMode}
                onClick={() => void handleModeChange('basic')}
                className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors disabled:opacity-60 ${
                  interfaceMode === 'basic'
                    ? 'bg-[#d4943a] text-[#14110f]'
                    : 'text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#26201a]'
                }`}
              >
                Basic
              </button>
              <button
                type="button"
                disabled={savingMode}
                onClick={() => void handleModeChange('advanced')}
                className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors disabled:opacity-60 ${
                  interfaceMode === 'advanced'
                    ? 'bg-[#d4943a] text-[#14110f]'
                    : 'text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#26201a]'
                }`}
              >
                Advanced
              </button>
            </div>
            <p className="text-xs text-[#a59b8b] leading-relaxed">
              {interfaceMode === 'basic'
                ? 'Streamlined view — hides Barcode scanning, Import CSV, Duplicates, and the More Details section when adding or editing movies.'
                : 'Full view — shows Barcode scanning, Import CSV, Duplicates, and the expandable More Details section when adding or editing movies.'}
            </p>
          </section>

          {/* Username & Email */}
          <form
            onSubmit={handleSaveAccount}
            className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-4 space-y-3"
          >
            <div className="flex items-center gap-2">
              <UserIcon className="w-4 h-4 text-[#d4943a]" />
              <h3 className="text-sm font-semibold text-[#f4efe6]">Account Details</h3>
            </div>
            <div>
              <label htmlFor="profile-name" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                Username
              </label>
              <input
                id="profile-name"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="profile-email" className="block text-xs font-medium text-[#d8cfc0] mb-1">
                Email Address
              </label>
              <input
                id="profile-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
              />
            </div>
            {emailChanged && (
              <div>
                <label
                  htmlFor="profile-email-password"
                  className="block text-xs font-medium text-[#f0c078] mb-1"
                >
                  Current Password (required to change email)
                </label>
                <input
                  id="profile-email-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={emailConfirmPassword}
                  onChange={(e) => setEmailConfirmPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#d4943a]/40 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            )}
            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingAccount}
                className="min-h-[38px] px-4 rounded-lg bg-[#2b221a] border border-[#d4943a]/40 text-xs font-semibold text-[#f0c078] hover:bg-[#3b2e23] transition-colors disabled:opacity-50"
              >
                {savingAccount ? 'Saving…' : 'Save Account'}
              </button>
            </div>
          </form>

          {/* Change Password */}
          <form
            onSubmit={handleChangePassword}
            className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-4 space-y-3"
          >
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#d4943a]" />
              <h3 className="text-sm font-semibold text-[#f4efe6]">Change Password</h3>
            </div>
            <div>
              <label
                htmlFor="profile-current-password"
                className="block text-xs font-medium text-[#d8cfc0] mb-1"
              >
                Current Password
              </label>
              <input
                id="profile-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="profile-new-password"
                  className="block text-xs font-medium text-[#d8cfc0] mb-1"
                >
                  New Password
                </label>
                <input
                  id="profile-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="6+ characters"
                  className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="profile-confirm-password"
                  className="block text-xs font-medium text-[#d8cfc0] mb-1"
                >
                  Confirm Password
                </label>
                <input
                  id="profile-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full min-h-[40px] rounded-lg bg-[#1a1613] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingPassword}
                className="min-h-[38px] px-4 rounded-lg bg-[#2b221a] border border-[#d4943a]/40 text-xs font-semibold text-[#f0c078] hover:bg-[#3b2e23] transition-colors disabled:opacity-50"
              >
                {savingPassword ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>

          {/* App Version */}
          <div className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 px-4 py-3 flex items-center justify-between text-xs">
            <span className="text-[#a59b8b] font-medium">Director Version</span>
            <span className="font-mono tabular-nums text-[#f4efe6]">v{version}</span>
          </div>
        </div>

        {/* Footer with Sign Out & Done */}
        <div className="px-5 py-4 border-t border-[#f4efe6]/10 flex items-center justify-between gap-3 shrink-0 bg-[#181411]">
          <button
            type="button"
            onClick={() => {
              onClose();
              onSignOut();
            }}
            className="min-h-[42px] px-4 rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 text-sm font-medium text-[#f7b2b2] hover:bg-[#9f2b2b]/25 transition-colors inline-flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-5 rounded-lg text-sm font-semibold text-[#14110f] bg-[#d4943a] hover:bg-[#e3a84f] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
