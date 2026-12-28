import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  LayoutDashboard,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Share2,
  Shield,
  Trash2,
  Tv,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import {
  SAMPLE_SOCIAL_VARS,
  SOCIAL_PLATFORM_META,
  SOCIAL_SHARE_PLACEHOLDERS,
  renderSocialTemplate,
} from '../lib/socialShare';
import type {
  AdminOverview,
  Platform,
  RecommendationEmailTemplate,
  SocialPlatformConfig,
  SocialPlatformId,
  SocialShareSettings,
  User,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';

type AdminTab = 'overview' | 'users' | 'platforms' | 'emails' | 'social';

const ADMIN_TABS: AdminTab[] = ['overview', 'users', 'platforms', 'emails', 'social'];

const EMAIL_PLACEHOLDERS: Array<{ token: string; label: string }> = [
  { token: '{{recipientName}}', label: 'Recipient name' },
  { token: '{{senderName}}', label: 'Sender name' },
  { token: '{{movieTitle}}', label: 'Movie title' },
  { token: '{{movieYear}}', label: 'Release year' },
  { token: '{{movieTitleWithYear}}', label: 'Title (Year)' },
  { token: '{{messageBlock}}', label: 'Formatted note block' },
  { token: '{{message}}', label: 'Raw note text' },
  { token: '{{movieUrl}}', label: 'Link to movie on Director' },
  { token: '{{recommendationsUrl}}', label: 'Link to Picks tab' },
  { token: '{{platformBlock}}', label: 'Formatted watch line' },
  { token: '{{platformName}}', label: 'Platform name' },
  { token: '{{platformUrl}}', label: 'Streaming URL' },
  { token: '{{imdbBlock}}', label: 'Formatted IMDb line' },
  { token: '{{imdbUrl}}', label: 'IMDb link' },
];

const SAMPLE_PREVIEW_TOKENS: Record<string, string> = {
  recipientName: 'Jordan',
  senderName: 'Alex',
  movieTitle: 'Blade Runner',
  movieYear: '1982',
  movieTitleWithYear: 'Blade Runner (1982)',
  message: 'Think you will love the cinematography and score.',
  messageBlock: 'Message from Alex:\n"Think you will love the cinematography and score."\n\n',
  platformName: 'Max',
  platformUrl: 'https://www.max.com',
  platformBlock: 'Where to watch: Max (https://www.max.com)\n\n',
  imdbUrl: 'https://www.imdb.com/title/tt0083658/',
  imdbBlock: 'IMDb: https://www.imdb.com/title/tt0083658/\n\n',
  movieUrl: 'https://director.example.com/?movieId=42',
  recommendationsUrl: 'https://director.example.com/?tab=picks&recId=7',
};

function applyPreviewTokens(raw: string): string {
  return raw
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(SAMPLE_PREVIEW_TOKENS, key)
        ? SAMPLE_PREVIEW_TOKENS[key]
        : match
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getInitialAdminTab(): AdminTab {
  try {
    const raw = new URLSearchParams(window.location.search).get('tab');
    if (raw && ADMIN_TABS.includes(raw as AdminTab)) {
      return raw as AdminTab;
    }
  } catch {
    // Ignore URL parsing errors
  }
  return 'overview';
}

interface AdminPanelProps {
  currentUser: User;
  onDataChanged: () => Promise<void>;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ currentUser, onDataChanged }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>(getInitialAdminTab);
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

  // Email template editor state
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [emailDirty, setEmailDirty] = useState(false);
  const [lastFocusedField, setLastFocusedField] = useState<'subject' | 'body'>('body');
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Social & messaging share settings state
  const [socialDraft, setSocialDraft] = useState<SocialPlatformConfig[]>([]);
  const [socialDirty, setSocialDirty] = useState(false);
  const [selectedSocialId, setSelectedSocialId] = useState<SocialPlatformId>('whatsapp');
  const socialTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<
    | { kind: 'platform'; item: Platform }
    | { kind: 'user'; item: User }
    | { kind: 'reset-email-template' }
    | { kind: 'reset-social-share' }
    | null
  >(null);
  const [busy, setBusy] = useState(false);

  const selectTab = (tab: AdminTab) => {
    setActiveTab(tab);
    setError(null);
    try {
      const url = new URL(window.location.href);
      if (tab === 'overview') {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', tab);
      }
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // Ignore history errors
    }
  };

  const loadOverview = async (syncEmailTemplate = false) => {
    setLoading((prev) => (overview ? prev : true));
    setBlockedError(null);
    try {
      const data = await apiRequest<AdminOverview>('/api/admin/overview');
      setOverview(data);
      if (syncEmailTemplate || !emailDirty) {
        setEmailSubject(data.recommendationEmailTemplate.subject);
        setEmailBody(data.recommendationEmailTemplate.body);
        setEmailDirty(false);
      }
      if (syncEmailTemplate || !socialDirty) {
        setSocialDraft(data.socialShareSettings.platforms.map((p) => ({ ...p })));
        setSocialDirty(false);
      }
    } catch (err) {
      setBlockedError(err instanceof ApiError ? err.message : 'Unable to load administration panel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previewSubject = useMemo(
    () => applyPreviewTokens(emailSubject).replace(/[\r\n]+/g, ' '),
    [emailSubject]
  );
  const previewBody = useMemo(() => applyPreviewTokens(emailBody), [emailBody]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
  };

  const insertPlaceholder = (token: string) => {
    if (lastFocusedField === 'subject') {
      const el = subjectInputRef.current;
      const start = el?.selectionStart ?? emailSubject.length;
      const end = el?.selectionEnd ?? emailSubject.length;
      const next = `${emailSubject.slice(0, start)}${token}${emailSubject.slice(end)}`;
      setEmailSubject(next);
      setEmailDirty(true);
      requestAnimationFrame(() => {
        if (el) {
          el.focus();
          const pos = start + token.length;
          el.setSelectionRange(pos, pos);
        }
      });
      return;
    }

    const el = bodyTextareaRef.current;
    const start = el?.selectionStart ?? emailBody.length;
    const end = el?.selectionEnd ?? emailBody.length;
    const next = `${emailBody.slice(0, start)}${token}${emailBody.slice(end)}`;
    setEmailBody(next);
    setEmailDirty(true);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const handleSaveEmailTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ template: RecommendationEmailTemplate; message: string }>(
        '/api/admin/email-templates/recommendation',
        {
          method: 'PUT',
          body: JSON.stringify({
            subject: emailSubject.trim(),
            body: emailBody.trim(),
          }),
        }
      );
      setEmailSubject(res.template.subject);
      setEmailBody(res.template.body);
      setEmailDirty(false);
      setOverview((prev) =>
        prev ? { ...prev, recommendationEmailTemplate: res.template } : prev
      );
      showNotice(res.message || 'Recommendation email template saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save email template.');
    } finally {
      setBusy(false);
    }
  };

  const selectedSocialPlatform = useMemo(
    () => socialDraft.find((p) => p.id === selectedSocialId) || socialDraft[0] || null,
    [socialDraft, selectedSocialId]
  );

  const socialPreview = useMemo(() => {
    if (!selectedSocialPlatform) return '';
    return renderSocialTemplate(selectedSocialPlatform.template, SAMPLE_SOCIAL_VARS).text;
  }, [selectedSocialPlatform]);

  const toggleSocialPlatform = (id: SocialPlatformId) => {
    setSocialDraft((prev) =>
      prev.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p))
    );
    setSocialDirty(true);
  };

  const updateSocialTemplate = (id: SocialPlatformId, template: string) => {
    setSocialDraft((prev) =>
      prev.map((p) => (p.id === id ? { ...p, template } : p))
    );
    setSocialDirty(true);
  };

  const insertSocialPlaceholder = (token: string) => {
    if (!selectedSocialPlatform) return;
    const el = socialTextareaRef.current;
    const current = selectedSocialPlatform.template;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`;
    updateSocialTemplate(selectedSocialPlatform.id, next);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const handleSaveSocialSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ settings: SocialShareSettings; message: string }>(
        '/api/admin/social-share',
        {
          method: 'PUT',
          body: JSON.stringify({
            platforms: socialDraft.map((p) => ({
              id: p.id,
              enabled: p.enabled,
              template: p.template.trim(),
            })),
          }),
        }
      );
      setSocialDraft(res.settings.platforms.map((p) => ({ ...p })));
      setSocialDirty(false);
      setOverview((prev) =>
        prev ? { ...prev, socialShareSettings: res.settings } : prev
      );
      showNotice(res.message || 'Social & messaging share settings saved.');
      await onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save social share settings.');
    } finally {
      setBusy(false);
    }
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

  const handleConfirmAction = async () => {
    if (!confirmTarget) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (confirmTarget.kind === 'platform') {
        await apiRequest(`/api/admin/platforms/${confirmTarget.item.id}`, { method: 'DELETE' });
        showNotice(`Deleted platform "${confirmTarget.item.name}".`);
        await loadOverview();
        await onDataChanged();
      } else if (confirmTarget.kind === 'user') {
        await apiRequest(`/api/admin/users/${confirmTarget.item.id}`, { method: 'DELETE' });
        showNotice(`Deleted user "${confirmTarget.item.name}".`);
        await loadOverview();
        await onDataChanged();
      } else if (confirmTarget.kind === 'reset-social-share') {
        const res = await apiRequest<{ settings: SocialShareSettings; message: string }>(
          '/api/admin/social-share/reset',
          { method: 'POST' }
        );
        setSocialDraft(res.settings.platforms.map((p) => ({ ...p })));
        setSocialDirty(false);
        setOverview((prev) =>
          prev ? { ...prev, socialShareSettings: res.settings } : prev
        );
        showNotice(res.message || 'Social & messaging share settings reset to default.');
        await onDataChanged();
      } else {
        const res = await apiRequest<{ template: RecommendationEmailTemplate; message: string }>(
          '/api/admin/email-templates/recommendation/reset',
          { method: 'POST' }
        );
        setEmailSubject(res.template.subject);
        setEmailBody(res.template.body);
        setEmailDirty(false);
        setOverview((prev) =>
          prev ? { ...prev, recommendationEmailTemplate: res.template } : prev
        );
        showNotice(res.message || 'Recommendation email template reset to default.');
      }
      setConfirmTarget(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action failed.');
      setConfirmTarget(null);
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

  const enabledSocialCount = socialDraft.filter((p) => p.enabled).length;

  const tabs: Array<{
    id: AdminTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    badge?: string;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    {
      id: 'users',
      label: 'Users',
      icon: Users,
      badge: pendingVerificationCount > 0 ? `${pendingVerificationCount} pending` : String(overview.userCount),
    },
    { id: 'platforms', label: 'Platforms', icon: Tv, badge: String(overview.platformCount) },
    { id: 'emails', label: 'Email Templates', icon: Mail },
    {
      id: 'social',
      label: 'Social & Sharing',
      icon: Share2,
      badge: `${enabledSocialCount}/${socialDraft.length || overview.socialShareSettings.platforms.length}`,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">Administration</h2>
        <p className="text-sm text-[#b8ae9e]">
          Manage members, streaming and physical platforms, notification emails, and access settings.
        </p>
      </div>

      {/* Tab Navigation */}
      <div
        role="tablist"
        aria-label="Administration sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-[#f4efe6]/12 pb-px"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`admin-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`admin-panel-${tab.id}`}
              onClick={() => selectTab(tab.id)}
              className={`relative inline-flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 -mb-px ${
                active
                  ? 'border-[#d4943a] text-[#f4efe6]'
                  : 'border-transparent text-[#a59b8b] hover:text-[#f4efe6] hover:border-[#f4efe6]/20'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#d4943a]' : ''}`} />
              <span>{tab.label}</span>
              {tab.badge && (
                <span
                  className={`text-[11px] font-mono tabular-nums ${
                    active ? 'text-[#f0c078]' : 'text-[#8f8576]'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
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

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <section
          role="tabpanel"
          id="admin-panel-overview"
          aria-labelledby="admin-tab-overview"
          className="space-y-6"
        >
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
              <div className="text-xs text-[#a59b8b]">Email Delivery</div>
              <div className="mt-1 text-sm font-semibold text-[#f4efe6]">
                {overview.smtpConfigured ? 'SMTP ready' : 'Not configured'}
                <span className="font-normal text-[#8f8576]">
                  {' '}· {overview.emailVerificationRequired ? 'Verification required' : 'Optional'}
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => selectTab('users')}
              className="text-left rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 hover:border-[#d4943a]/50 transition-colors space-y-2"
            >
              <div className="flex items-center gap-2 text-[#f0c078]">
                <Users className="w-4 h-4" />
                <span className="text-sm font-semibold text-[#f4efe6]">Users &amp; Roles</span>
              </div>
              <p className="text-xs text-[#a59b8b] leading-relaxed">
                Create member accounts, assign admin permissions, reset passwords, and confirm email verification.
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectTab('platforms')}
              className="text-left rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 hover:border-[#d4943a]/50 transition-colors space-y-2"
            >
              <div className="flex items-center gap-2 text-[#f0c078]">
                <Tv className="w-4 h-4" />
                <span className="text-sm font-semibold text-[#f4efe6]">Platforms &amp; Formats</span>
              </div>
              <p className="text-xs text-[#a59b8b] leading-relaxed">
                Maintain the streaming services, digital stores, and physical disc formats available across shelves.
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectTab('emails')}
              className="text-left rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 hover:border-[#d4943a]/50 transition-colors space-y-2"
            >
              <div className="flex items-center gap-2 text-[#f0c078]">
                <Mail className="w-4 h-4" />
                <span className="text-sm font-semibold text-[#f4efe6]">Email Templates</span>
              </div>
              <p className="text-xs text-[#a59b8b] leading-relaxed">
                Customize the subject and message sent when one member suggests a movie to another.
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectTab('social')}
              className="text-left rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 hover:border-[#d4943a]/50 transition-colors space-y-2 md:col-span-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[#f0c078]">
                  <Share2 className="w-4 h-4" />
                  <span className="text-sm font-semibold text-[#f4efe6]">Social &amp; Messaging Sharing</span>
                </div>
                <span className="text-xs font-mono text-[#a59b8b] tabular-nums">
                  {enabledSocialCount} enabled
                </span>
              </div>
              <p className="text-xs text-[#a59b8b] leading-relaxed">
                Choose which messaging apps and social sites (WhatsApp, Messenger, X, Bluesky, Threads, Facebook, Telegram, SMS, Reddit) users can share suggestions to and edit their post templates.
              </p>
            </button>
          </div>

          <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 space-y-3">
            <div className="flex items-center gap-2 text-[#f4efe6] font-medium text-sm">
              <Shield className="w-4 h-4 text-[#d4943a]" />
              Network &amp; Environment
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[#14110f] border border-[#f4efe6]/8 px-3.5 py-2.5">
                <dt className="text-[#8f8576]">Your Client IP</dt>
                <dd className="mt-0.5 font-mono text-[#f4efe6]">{overview.clientIp || 'Unknown'}</dd>
              </div>
              <div className="rounded-lg bg-[#14110f] border border-[#f4efe6]/8 px-3.5 py-2.5">
                <dt className="text-[#8f8576]">Storage Driver</dt>
                <dd className="mt-0.5 font-mono text-[#f4efe6] uppercase">{overview.storageDriver}</dd>
              </div>
              <div className="sm:col-span-2 rounded-lg bg-[#14110f] border border-[#f4efe6]/8 px-3.5 py-2.5">
                <dt className="text-[#8f8576]">Allowed Admin CIDRs</dt>
                <dd className="mt-0.5 font-mono text-[#d8cfc0] break-all">
                  {overview.allowedCidrs.join(', ')}
                </dd>
              </div>
            </dl>
          </div>
        </section>
      )}

      {/* USERS TAB */}
      {activeTab === 'users' && (
        <section
          role="tabpanel"
          id="admin-panel-users"
          aria-labelledby="admin-tab-users"
          className="space-y-4"
        >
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
                            onClick={() => setConfirmTarget({ kind: 'user', item: u })}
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
      )}

      {/* PLATFORMS TAB */}
      {activeTab === 'platforms' && (
        <section
          role="tabpanel"
          id="admin-panel-platforms"
          aria-labelledby="admin-tab-platforms"
          className="space-y-4"
        >
          <div>
            <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Platforms &amp; Physical Formats</h3>
            <p className="text-xs text-[#a59b8b]">
              Add or edit streaming services, digital retailers, and physical disc formats.
            </p>
          </div>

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
                        onClick={() => setConfirmTarget({ kind: 'platform', item: p })}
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
      )}

      {/* EMAIL TEMPLATES TAB */}
      {activeTab === 'emails' && (
        <section
          role="tabpanel"
          id="admin-panel-emails"
          aria-labelledby="admin-tab-emails"
          className="space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">Movie Suggestion Email</h3>
              <p className="text-xs text-[#a59b8b]">
                Customize the email delivered when a member suggests a movie to someone else.
              </p>
            </div>
            <div className="text-xs text-[#b8ae9e]">
              SMTP:{' '}
              <span className={overview.smtpConfigured ? 'text-[#9dd0a7] font-medium' : 'text-[#f0c078] font-medium'}>
                {overview.smtpConfigured ? 'Configured' : 'Not configured (.env)'}
              </span>
            </div>
          </div>

          {!overview.smtpConfigured && (
            <div className="rounded-lg border border-[#d4943a]/30 bg-[#d4943a]/10 px-4 py-3 text-xs text-[#f0c888]">
              You can edit and save the template now. To send emails automatically, configure <span className="font-mono">SMTP_HOST</span> and related mail settings in <span className="font-mono">.env</span>.
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSaveEmailTemplate}
              className="lg:col-span-7 rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 space-y-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="email-tpl-subject" className="text-xs font-medium text-[#d8cfc0]">
                    Subject Line *
                  </label>
                  <span className="text-[11px] font-mono text-[#8f8576] tabular-nums">
                    {emailSubject.length}/200
                  </span>
                </div>
                <input
                  ref={subjectInputRef}
                  id="email-tpl-subject"
                  type="text"
                  required
                  maxLength={200}
                  value={emailSubject}
                  onFocus={() => setLastFocusedField('subject')}
                  onChange={(e) => {
                    setEmailSubject(e.target.value);
                    setEmailDirty(true);
                  }}
                  className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="email-tpl-body" className="text-xs font-medium text-[#d8cfc0]">
                    Message Body *
                  </label>
                  <span className="text-[11px] font-mono text-[#8f8576] tabular-nums">
                    {emailBody.length}/4000
                  </span>
                </div>
                <textarea
                  ref={bodyTextareaRef}
                  id="email-tpl-body"
                  required
                  maxLength={4000}
                  rows={11}
                  value={emailBody}
                  onFocus={() => setLastFocusedField('body')}
                  onChange={(e) => {
                    setEmailBody(e.target.value);
                    setEmailDirty(true);
                  }}
                  className="w-full rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 py-2.5 font-mono text-xs leading-relaxed text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <div className="text-xs text-[#a59b8b]">
                  Insert placeholder into <span className="text-[#f4efe6] font-medium">{lastFocusedField}</span>:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {EMAIL_PLACEHOLDERS.map((p) => (
                    <button
                      key={p.token}
                      type="button"
                      title={p.label}
                      onClick={() => insertPlaceholder(p.token)}
                      className="px-2 py-1 rounded-md bg-[#14110f] border border-[#f4efe6]/12 text-[11px] font-mono text-[#f0c078] hover:border-[#d4943a]/60 hover:text-[#f4efe6] transition-colors"
                    >
                      {p.token}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#f4efe6]/10">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmTarget({ kind: 'reset-email-template' })}
                  className="min-h-[42px] px-4 rounded-lg bg-[#2a231d] text-xs font-medium text-[#d8cfc0] hover:bg-[#3a2f26] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to Default
                </button>
                <div className="flex items-center gap-3">
                  {emailDirty && (
                    <span className="text-xs text-[#f0c078]">Unsaved changes</span>
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <Save className="w-4 h-4" />
                    {busy ? 'Saving…' : 'Save Template'}
                  </button>
                </div>
              </div>
            </form>

            {/* Live Preview */}
            <div className="lg:col-span-5 space-y-3">
              <div className="text-xs font-medium text-[#d8cfc0]">Live Preview (sample movie)</div>
              <div className="rounded-xl bg-[#f6f3ee] border border-[#f4efe6]/15 p-5 text-[#1f1a16] shadow-lg space-y-4">
                <div className="border-b border-[#e5dccf] pb-3">
                  <div className="text-[11px] uppercase tracking-wider text-[#7a6d5d] font-semibold">Subject</div>
                  <div className="mt-1 text-sm font-semibold text-[#1f1a16]">
                    {previewSubject || '(Empty subject)'}
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-[#e5dccf] p-4 space-y-3">
                  <div className="text-[11px] font-bold tracking-[0.12em] uppercase text-[#a06b20]">
                    Director
                  </div>
                  <div className="text-xs leading-relaxed whitespace-pre-line break-words text-[#2d2620]">
                    {previewBody || '(Empty message body)'}
                  </div>
                  <div className="pt-2">
                    <span className="inline-block rounded-md bg-[#d4943a] px-3.5 py-2 text-xs font-semibold text-[#14110f]">
                      Open in Director
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[#8f8576] leading-relaxed">
                Emails are sent with both plain text and formatted HTML. Links point directly to the movie if the recipient can see it on their shelves, or to their Picks tab otherwise.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* SOCIAL & SHARING TAB */}
      {activeTab === 'social' && (
        <section
          role="tabpanel"
          id="admin-panel-social"
          aria-labelledby="admin-tab-social"
          className="space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-xl tracking-wide text-[#f4efe6]">
                Social &amp; Messaging Sharing
              </h3>
              <p className="text-xs text-[#a59b8b]">
                Toggle which apps and social networks users can suggest movies through, and customize each post template.
              </p>
            </div>
            <div className="text-xs text-[#b8ae9e]">
              Enabled:{' '}
              <span className="font-mono text-[#f0c078] tabular-nums">
                {enabledSocialCount} / {socialDraft.length}
              </span>
            </div>
          </div>

          <form onSubmit={handleSaveSocialSettings} className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Platform allowlist */}
              <div className="lg:col-span-5 rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-4 space-y-4">
                {(['messaging', 'social'] as const).map((group) => {
                  const groupItems = socialDraft.filter(
                    (p) => SOCIAL_PLATFORM_META[p.id].category === group
                  );
                  return (
                    <div key={group} className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8f8576] px-1">
                        {group === 'messaging' ? 'Messaging Apps' : 'Social Media'}
                      </div>
                      <div className="space-y-1.5">
                        {groupItems.map((plat) => {
                          const selected = selectedSocialPlatform?.id === plat.id;
                          return (
                            <div
                              key={plat.id}
                              onClick={() => setSelectedSocialId(plat.id)}
                              className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors ${
                                selected
                                  ? 'bg-[#2a221b] border-[#d4943a]/50'
                                  : 'bg-[#14110f] border-[#f4efe6]/10 hover:border-[#f4efe6]/22'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={plat.enabled}
                                  aria-label={`Allow sharing via ${plat.label}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => toggleSocialPlatform(plat.id)}
                                  className="w-4 h-4 accent-[#d4943a] shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-[#f4efe6] truncate">
                                    {plat.label}
                                  </div>
                                  <div className="text-[11px] text-[#8f8576]">
                                    {plat.enabled ? 'Allowed for users' : 'Hidden from users'}
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`text-[11px] font-medium shrink-0 ${
                                  selected ? 'text-[#f0c078]' : 'text-[#8f8576]'
                                }`}
                              >
                                {selected ? 'Editing' : 'Edit'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Template editor + live preview */}
              <div className="lg:col-span-7 space-y-4">
                {selectedSocialPlatform && (
                  <div className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="font-display text-lg tracking-wide text-[#f4efe6]">
                          {selectedSocialPlatform.label} Template
                        </h4>
                        {SOCIAL_PLATFORM_META[selectedSocialPlatform.id].hint && (
                          <p className="text-[11px] text-[#a59b8b] mt-0.5">
                            {SOCIAL_PLATFORM_META[selectedSocialPlatform.id].hint}
                          </p>
                        )}
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs text-[#f4efe6] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedSocialPlatform.enabled}
                          onChange={() => toggleSocialPlatform(selectedSocialPlatform.id)}
                          className="w-4 h-4 accent-[#d4943a]"
                        />
                        <span>Enabled</span>
                      </label>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label
                          htmlFor="social-tpl-body"
                          className="text-xs font-medium text-[#d8cfc0]"
                        >
                          Post / Message Text *
                        </label>
                        <span className="text-[11px] font-mono text-[#8f8576] tabular-nums">
                          {selectedSocialPlatform.template.length}/1000
                        </span>
                      </div>
                      <textarea
                        ref={socialTextareaRef}
                        id="social-tpl-body"
                        required
                        maxLength={1000}
                        rows={6}
                        value={selectedSocialPlatform.template}
                        onChange={(e) =>
                          updateSocialTemplate(selectedSocialPlatform.id, e.target.value)
                        }
                        className="w-full rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 py-2.5 font-mono text-xs leading-relaxed text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="text-xs text-[#a59b8b]">Insert placeholder:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {SOCIAL_SHARE_PLACEHOLDERS.map((p) => (
                          <button
                            key={p.token}
                            type="button"
                            title={p.label}
                            onClick={() => insertSocialPlaceholder(p.token)}
                            className="px-2 py-1 rounded-md bg-[#14110f] border border-[#f4efe6]/12 text-[11px] font-mono text-[#f0c078] hover:border-[#d4943a]/60 hover:text-[#f4efe6] transition-colors"
                          >
                            {p.token}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[#f4efe6]/10 space-y-2">
                      <div className="text-xs font-medium text-[#d8cfc0]">
                        Live Preview (sample movie)
                      </div>
                      <div className="rounded-lg bg-[#14110f] border border-[#f4efe6]/12 p-3.5 text-xs leading-relaxed text-[#e8dfcf] whitespace-pre-line break-words">
                        {socialPreview || '(Empty template)'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#f4efe6]/10">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmTarget({ kind: 'reset-social-share' })}
                className="min-h-[42px] px-4 rounded-lg bg-[#2a231d] text-xs font-medium text-[#d8cfc0] hover:bg-[#3a2f26] inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset All to Default
              </button>
              <div className="flex items-center gap-3">
                {socialDirty && (
                  <span className="text-xs text-[#f0c078]">Unsaved changes</span>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[42px] px-5 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  {busy ? 'Saving…' : 'Save Sharing Settings'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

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
        open={Boolean(confirmTarget)}
        title={
          confirmTarget?.kind === 'platform'
            ? 'Delete Platform'
            : confirmTarget?.kind === 'user'
              ? 'Delete User Account'
              : confirmTarget?.kind === 'reset-social-share'
                ? 'Reset Social Sharing Settings'
                : 'Reset Email Template'
        }
        description={
          confirmTarget?.kind === 'platform'
            ? `Delete "${confirmTarget.item.name}" from the platform list? Movies assigned to it will stay in the library as Unassigned.`
            : confirmTarget?.kind === 'user'
              ? `Permanently delete user "${confirmTarget.item.name}" (${confirmTarget.item.email}) and their owned lists?`
              : confirmTarget?.kind === 'reset-social-share'
                ? 'Restore all social media and messaging platforms to their default allowed state and post templates?'
                : 'Replace your current subject line and email body with the default Director suggestion template?'
        }
        confirmLabel={
          confirmTarget?.kind === 'reset-email-template' ||
          confirmTarget?.kind === 'reset-social-share'
            ? 'Reset Settings'
            : 'Delete'
        }
        busy={busy}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
};
