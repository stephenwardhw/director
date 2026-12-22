import React, { useState } from 'react';
import { Globe, Lock, Pencil, Plus, Share2, Trash2, Users } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import type { MovieList, ShareScope, User, UserGroup } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface ListsAndGroupsPanelProps {
  currentUser: User;
  lists: MovieList[];
  groups: UserGroup[];
  users: User[];
  onRefresh: () => Promise<void>;
  onSelectShelf: (listId: number) => void;
}

export const ListsAndGroupsPanel: React.FC<ListsAndGroupsPanelProps> = ({
  currentUser,
  lists,
  groups,
  users,
  onRefresh,
  onSelectShelf,
}) => {
  const [listModalOpen, setListModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<MovieList | null>(null);
  const [listName, setListName] = useState('');
  const [listDesc, setListDesc] = useState('');
  const [shareScope, setShareScope] = useState<ShareScope>('private');
  const [shareUserIds, setShareUserIds] = useState<number[]>([]);
  const [shareGroupIds, setShareGroupIds] = useState<number[]>([]);

  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<UserGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupMemberIds, setGroupMemberIds] = useState<number[]>([]);

  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'list'; item: MovieList }
    | { kind: 'group'; item: UserGroup }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otherUsers = users.filter((u) => u.id !== currentUser.id);
  const myLists = lists.filter((l) => !l.isSharedWithMe);
  const sharedLists = lists.filter((l) => l.isSharedWithMe);

  const openNewList = () => {
    setEditingList(null);
    setListName('');
    setListDesc('');
    setShareScope('private');
    setShareUserIds([]);
    setShareGroupIds([]);
    setError(null);
    setListModalOpen(true);
  };

  const openEditList = (l: MovieList) => {
    setEditingList(l);
    setListName(l.name);
    setListDesc(l.description);
    setShareScope(l.shareScope);
    setShareUserIds(l.shares.filter((s) => s.targetType === 'user').map((s) => s.targetId));
    setShareGroupIds(l.shares.filter((s) => s.targetType === 'group').map((s) => s.targetId));
    setError(null);
    setListModalOpen(true);
  };

  const openNewGroup = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupMemberIds([]);
    setError(null);
    setGroupModalOpen(true);
  };

  const openEditGroup = (g: UserGroup) => {
    setEditingGroup(g);
    setGroupName(g.name);
    setGroupMemberIds(g.memberIds);
    setError(null);
    setGroupModalOpen(true);
  };

  const toggleId = (list: number[], setList: (next: number[]) => void, id: number) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const handleSaveList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!listName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const shares = [
        ...shareUserIds.map((targetId) => ({ targetType: 'user' as const, targetId })),
        ...shareGroupIds.map((targetId) => ({ targetType: 'group' as const, targetId })),
      ];
      const payload = { name: listName.trim(), description: listDesc.trim(), shareScope, shares };
      if (editingList) {
        await apiRequest(`/api/lists/${editingList.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/lists', { method: 'POST', body: JSON.stringify(payload) });
      }
      setListModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save list.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const payload = { name: groupName.trim(), memberIds: groupMemberIds };
      if (editingGroup) {
        await apiRequest(`/api/groups/${editingGroup.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/groups', { method: 'POST', body: JSON.stringify(payload) });
      }
      setGroupModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save group.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    try {
      if (deleteTarget.kind === 'list') {
        await apiRequest(`/api/lists/${deleteTarget.item.id}`, { method: 'DELETE' });
      } else {
        await apiRequest(`/api/groups/${deleteTarget.item.id}`, { method: 'DELETE' });
      }
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Delete failed.');
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-10">
      {error && (
        <div className="rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-3 text-sm text-[#f7b2b2]">
          {error}
        </div>
      )}

      {/* My Movie Lists */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">My Shelves &amp; Lists</h2>
            <p className="text-sm text-[#b8ae9e]">Manage your personal movie lists and choose who can browse them.</p>
          </div>
          <button
            type="button"
            onClick={openNewList}
            className="min-h-[42px] px-4 rounded-lg bg-[#d4943a] text-[#14110f] text-xs font-semibold hover:bg-[#e3a84f] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New List
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {myLists.map((l) => (
            <div
              key={l.id}
              className="rounded-xl bg-[#1c1815] border border-[#d4943a]/28 p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectShelf(l.id)}
                    className="font-display text-xl tracking-wide text-[#f4efe6] hover:text-[#e3a84f] text-left transition-colors"
                  >
                    {l.name}
                  </button>
                  <span className="shrink-0 text-[#d4943a]" title={l.shareScope}>
                    {l.shareScope === 'private' ? (
                      <Lock className="w-4 h-4" />
                    ) : l.shareScope === 'all' ? (
                      <Globe className="w-4 h-4" />
                    ) : (
                      <Share2 className="w-4 h-4" />
                    )}
                  </span>
                </div>
                {l.description && (
                  <p className="mt-1.5 text-sm text-[#b8ae9e] line-clamp-2">{l.description}</p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#a59b8b] font-mono tabular-nums">
                  <span>{l.movieCount} films</span>
                  <span aria-hidden="true">·</span>
                  <span>{l.watchedCount} watched</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-sans text-[#f0c078]">
                    {l.shareScope === 'private'
                      ? 'Private'
                      : l.shareScope === 'all'
                        ? 'Everyone'
                        : l.sharedReason || 'Custom share'}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-[#f4efe6]/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectShelf(l.id)}
                  className="text-xs font-medium text-[#f0c078] hover:underline"
                >
                  Open Shelf
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditList(l)}
                    aria-label={`Edit ${l.name}`}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ kind: 'list', item: l })}
                    aria-label={`Delete ${l.name}`}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Shared With Me */}
      <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#d4ecec]">Shared With Me</h2>
          <p className="text-sm text-[#9ab4b4]">Shelves shared by other users, everyone, or groups you belong to.</p>
        </div>

        {sharedLists.length === 0 ? (
          <div className="rounded-xl border border-[#5ea3a3]/25 bg-[#162021]/60 p-6 text-sm text-[#9ab4b4]">
            No other users have shared a movie list with you yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sharedLists.map((l) => (
              <div
                key={l.id}
                className="rounded-xl bg-[#162021] border border-[#5ea3a3]/35 p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <button
                    type="button"
                    onClick={() => onSelectShelf(l.id)}
                    className="font-display text-xl tracking-wide text-[#e5f5f5] hover:text-[#8fd1d1] text-left transition-colors"
                  >
                    {l.name}
                  </button>
                  <p className="mt-1 text-xs font-medium text-[#7ec2c2]">{l.sharedReason}</p>
                  {l.description && (
                    <p className="mt-2 text-sm text-[#b2c7c7] line-clamp-2">{l.description}</p>
                  )}
                </div>
                <div className="pt-3 border-t border-[#5ea3a3]/20 flex items-center justify-between text-xs text-[#9ab4b4]">
                  <span className="font-mono tabular-nums">
                    {l.movieCount} films · {l.watchedCount} watched
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectShelf(l.id)}
                    className="font-medium text-[#8fd1d1] hover:underline"
                  >
                    Browse Shelf
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* User Groups */}
      <section className="space-y-4 pt-4 border-t border-[#f4efe6]/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">Viewing Groups</h2>
            <p className="text-sm text-[#b8ae9e]">Organize friends or family into groups to share movie lists in one click.</p>
          </div>
          <button
            type="button"
            onClick={openNewGroup}
            className="min-h-[42px] px-4 rounded-lg bg-[#2b221a] border border-[#f4efe6]/15 text-[#f4efe6] text-xs font-semibold hover:bg-[#3a2e23] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Users className="w-4 h-4" />
            New Group
          </button>
        </div>

        {groups.length === 0 ? (
          <div className="rounded-xl border border-[#f4efe6]/10 bg-[#1a1613] p-6 text-sm text-[#a59b8b]">
            No viewing groups yet. Create a group like &ldquo;Friday Movie Club&rdquo; to share shelves quickly.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {groups.map((g) => (
              <div
                key={g.id}
                className="rounded-xl bg-[#1a1613] border border-[#f4efe6]/12 p-5 flex flex-col justify-between gap-3"
              >
                <div>
                  <h3 className="font-display text-xl text-[#f4efe6]">{g.name}</h3>
                  <p className="mt-1 text-xs text-[#a59b8b]">
                    Owner: {g.ownerName} · {g.members.length} {g.members.length === 1 ? 'member' : 'members'}
                  </p>
                  {g.members.length > 0 && (
                    <p className="mt-2 text-xs text-[#d8cfc0] leading-relaxed">
                      {g.members.map((m) => m.name).join(', ')}
                    </p>
                  )}
                </div>
                {g.ownerId === currentUser.id && (
                  <div className="pt-2 border-t border-[#f4efe6]/10 flex justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => openEditGroup(g)}
                      aria-label={`Edit ${g.name}`}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f4efe6] hover:bg-[#2a231d]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'group', item: g })}
                      aria-label={`Delete ${g.name}`}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#b8ae9e] hover:text-[#f49f9f] hover:bg-[#9f2b2b]/20"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* List Modal */}
      {listModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleSaveList}
            className="w-full max-w-lg rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
          >
            <h3 className="font-display text-2xl text-[#f4efe6]">
              {editingList ? 'Edit Shelf List' : 'Create Shelf List'}
            </h3>
            <div>
              <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Name *</label>
              <input
                type="text"
                required
                value={listName}
                onChange={(e) => setListName(e.target.value)}
                placeholder="Sci-Fi Favorites"
                className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Description</label>
              <input
                type="text"
                value={listDesc}
                onChange={(e) => setListDesc(e.target.value)}
                placeholder="Optional note about this shelf"
                className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#d8cfc0] mb-2">Sharing</label>
              <div className="grid grid-cols-3 gap-2">
                {(['private', 'all', 'custom'] as ShareScope[]).map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setShareScope(scope)}
                    className={`min-h-[40px] rounded-lg text-xs font-medium border transition-colors ${
                      shareScope === scope
                        ? 'bg-[#d4943a]/20 border-[#d4943a] text-[#f0c078]'
                        : 'bg-[#14110f] border-[#f4efe6]/12 text-[#b8ae9e] hover:text-[#f4efe6]'
                    }`}
                  >
                    {scope === 'private' ? 'Private' : scope === 'all' ? 'All Users' : 'Selected'}
                  </button>
                ))}
              </div>
            </div>

            {shareScope === 'custom' && (
              <div className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-3.5 space-y-3">
                {groups.length > 0 && (
                  <div>
                    <div className="text-xs font-medium text-[#f0c078] mb-2">Share with Groups</div>
                    <div className="space-y-1.5 max-h-32 overflow-y-auto">
                      {groups.map((g) => (
                        <label key={g.id} className="flex items-center gap-2.5 text-sm text-[#f4efe6] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={shareGroupIds.includes(g.id)}
                            onChange={() => toggleId(shareGroupIds, setShareGroupIds, g.id)}
                            className="w-4 h-4 accent-[#d4943a]"
                          />
                          <span>{g.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <div className="text-xs font-medium text-[#f0c078] mb-2">Share with Users</div>
                  {otherUsers.length === 0 ? (
                    <p className="text-xs text-[#8f8576]">No other users registered yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {otherUsers.map((u) => (
                        <label key={u.id} className="flex items-center gap-2.5 text-sm text-[#f4efe6] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={shareUserIds.includes(u.id)}
                            onChange={() => toggleId(shareUserIds, setShareUserIds, u.id)}
                            className="w-4 h-4 accent-[#d4943a]"
                          />
                          <span>{u.name}</span>
                          <span className="text-xs text-[#8f8576] truncate">({u.email})</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setListModalOpen(false)}
                className="min-h-[42px] px-4 rounded-lg text-sm bg-[#2a231d] text-[#d8cfc0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[42px] px-5 rounded-lg text-sm font-semibold bg-[#d4943a] text-[#14110f]"
              >
                {busy ? 'Saving…' : 'Save List'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Modal */}
      {groupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleSaveGroup}
            className="w-full max-w-md rounded-2xl bg-[#1a1613] border border-[#f4efe6]/12 p-6 space-y-4 shadow-2xl"
          >
            <h3 className="font-display text-2xl text-[#f4efe6]">
              {editingGroup ? 'Edit Viewing Group' : 'New Viewing Group'}
            </h3>
            <div>
              <label className="block text-xs font-medium text-[#d8cfc0] mb-1">Group Name *</label>
              <input
                type="text"
                required
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Friday Movie Club"
                className="w-full min-h-[42px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3 text-sm text-[#f4efe6]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#d8cfc0] mb-2">Members</label>
              {otherUsers.length === 0 ? (
                <p className="text-xs text-[#8f8576]">No other users registered yet.</p>
              ) : (
                <div className="rounded-xl bg-[#14110f] border border-[#f4efe6]/10 p-3 space-y-2 max-h-48 overflow-y-auto">
                  {otherUsers.map((u) => (
                    <label key={u.id} className="flex items-center gap-2.5 text-sm text-[#f4efe6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={groupMemberIds.includes(u.id)}
                        onChange={() => toggleId(groupMemberIds, setGroupMemberIds, u.id)}
                        className="w-4 h-4 accent-[#d4943a]"
                      />
                      <span>{u.name}</span>
                      <span className="text-xs text-[#8f8576] truncate">({u.email})</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setGroupModalOpen(false)}
                className="min-h-[42px] px-4 rounded-lg text-sm bg-[#2a231d] text-[#d8cfc0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[42px] px-5 rounded-lg text-sm font-semibold bg-[#d4943a] text-[#14110f]"
              >
                {busy ? 'Saving…' : 'Save Group'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.kind === 'list' ? 'Delete Movie List' : 'Delete Group'}
        description={
          deleteTarget?.kind === 'list'
            ? `Delete "${deleteTarget.item.name}"? Movies stored only in this list (${deleteTarget.item.movieCount} total listed) will be permanently deleted; movies also on other shelves will stay there.`
            : `Permanently delete the group "${deleteTarget?.item.name}"? Lists shared with this group will stop being shared with its members.`
        }
        busy={busy}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
