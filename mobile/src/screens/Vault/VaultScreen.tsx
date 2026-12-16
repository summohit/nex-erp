import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import {
  View, Text, StyleSheet, StatusBar, FlatList, ScrollView, Share, RefreshControl, ActivityIndicator, TouchableOpacity, TextInput, Image, Modal, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Search, Folder, FileText, FileSpreadsheet, Presentation, Image as ImageIcon, File, Star, ChevronRight, X, Lock,
  ArrowLeft, FileCode, Pencil, Upload, History, Users, FolderInput, Pin, PinOff, Trash2, Share2, FolderPlus, FolderPen, MoreHorizontal, CheckSquare, Square, ClipboardList, ShieldCheck, FileArchive as ZipIcon, FileArchive, ArrowUp, Home, FolderOpen, Sparkles, Clock, ArrowDown, LayoutGrid, List, MoreVertical, Plus, Eye, Download, Info, EyeOff,
} from 'lucide-react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import DocumentPicker from 'react-native-document-picker';
import { UPLOAD_TIMEOUT_MS } from '../../api/apiClient';
import VaultThumb from './VaultThumb';
import { PulseSkeleton } from '../../components/SharedUI';
import AppScreen from '../../components/AppScreen';
import { apiClient, API_URL } from '../../api/apiClient';
import { vaultService, VaultDoc, VaultFolder, VaultFileType } from '../../api/vaultService';
import { useAuthStore } from '../../store/authStore';
import { useDashboardStore } from '../../store/dashboardStore';
import { theme } from '../../theme/theme';

/**
 * Document Vault on mobile, Google Drive layout in MIRA's light colours (16 Dec 2026):
 * search pill on top, My Vault / New / Recent / Starred tabs, Name sort, grid or list,
 * folders as a 2-column grid, a ⋯ menu on every item. Who sees what is decided by the server.
 */
type Tab = 'home' | 'new' | 'recent' | 'starred';
const TABS: { key: Tab; label: string }[] = [
  { key: 'home', label: 'My Vault' }, { key: 'new', label: 'New' }, { key: 'starred', label: 'Starred' }, { key: 'recent', label: 'Recent' },
];

const TAB_ICON: Record<Tab, any> = { home: FolderOpen, new: Sparkles, starred: Star, recent: Clock };

export const FILE_TONE: Record<VaultFileType, { bg: string; fg: string; label: string }> = {
  pdf: { bg: '#FEE2E2', fg: '#DC2626', label: 'PDF' },
  word: { bg: '#DBEAFE', fg: '#2563EB', label: 'Word' },
  excel: { bg: '#DCFCE7', fg: '#16A34A', label: 'Excel' },
  ppt: { bg: '#FFEDD5', fg: '#EA580C', label: 'PowerPoint' },
  image: { bg: '#F3E8FF', fg: '#9333EA', label: 'Image' },
  text: { bg: '#CFFAFE', fg: '#0E7490', label: 'Text' },
  archive: { bg: '#FEF3C7', fg: '#B45309', label: 'Archive' },
  file: { bg: '#F1F5F9', fg: '#64748B', label: 'File' },
};
const iconFor = (type: VaultFileType) =>
  type === 'pdf' || type === 'word' ? FileText : type === 'excel' ? FileSpreadsheet : type === 'ppt' ? Presentation : type === 'image' ? ImageIcon : type === 'text' ? FileCode : type === 'archive' ? FileArchive : File;
export function FileIcon({ type, size = 20 }: { type: VaultFileType; size?: number }) {
  const t = FILE_TONE[type] || FILE_TONE.file;
  const Icon = iconFor(type);
  return <View style={[s.fileIco, { backgroundColor: t.bg }]}><Icon size={size} color={t.fg} /></View>;
}
// Same folder colours as the web Vault (FOLDER_COLORS in the web vault.service).
const FOLDER_COLORS: Record<string, { bg: string; fg: string }> = {
  blue: { bg: '#e0efff', fg: '#3b82f6' }, purple: { bg: '#efe7ff', fg: '#a78bfa' }, green: { bg: '#dcfce7', fg: '#22c55e' },
  yellow: { bg: '#fef3c7', fg: '#fbbf24' }, red: { bg: '#fee2e2', fg: '#f87171' }, teal: { bg: '#ccfbf1', fg: '#14b8a6' },
};
const folderTone = (c?: string) => FOLDER_COLORS[c || ''] || FOLDER_COLORS.blue;
const when = (d?: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const ago = (d?: string) => {
  if (!d) return '';
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 30 ? `${days} days ago` : `on ${when(d)}`;
};
const size = (b?: number) => (!b ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

type Item = { kind: 'folder'; f: VaultFolder } | { kind: 'doc'; d: VaultDoc } | { kind: 'label'; text: string };

export default function VaultScreen() {
  const nav = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const folderId: number | undefined = route.params?.folderId;
  const [tab, setTab] = useState<Tab>(route.params?.view || 'home');
  useEffect(() => { const v = route.params?.view; if (v && !route.params?.folderId) setTab((cur) => { if (cur !== v) setLoading(true); return v; }); }, [route.params?.view, route.params?.folderId]);
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [docs, setDocs] = useState<VaultDoc[]>([]);
  const [newDocs, setNewDocs] = useState<VaultDoc[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<VaultDoc[] | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'updated'>('name');
  const [asc, setAsc] = useState(true);
  const [grid, setGrid] = useState(true);
  const [menu, setMenu] = useState<VaultDoc | null>(null);
  const [folderMenu, setFolderMenu] = useState<VaultFolder | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  // Move: the documents being moved, then pick a folder.
  const [moving, setMoving] = useState<number[] | null>(null);
  // Long-press selection (Super Admin and anyone who can download).
  const [selected, setSelected] = useState<number[]>([]);
  const selecting = selected.length > 0;
  const toggleSel = (id: number) => setSelected((x) => (x.includes(id) ? x.filter((i) => i !== id) : [...x, id]));
  const timer = useRef<any>(null);
  const user = useAuthStore((st: any) => st.user);
  const profile = useDashboardStore((st: any) => st.profile);
  const isSuper = ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(user?.role || '').toUpperCase());
  const initials = ((profile ? `${profile.firstName ?? ''} ${profile.lastName ?? ''}` : user?.email || 'Me').trim().split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2) || 'ME').toUpperCase();

  const load = useCallback(async () => {
    try {
      setError('');
      const view = folderId ? undefined : tab === 'recent' || tab === 'starred' ? tab : undefined;
      const [f, d, n] = await Promise.all([
        vaultService.folders(),
        vaultService.documents({ folderId, view }),
        tab === 'new' && !folderId ? vaultService.whatsNew() : Promise.resolve(null),
      ]);
      setFolders(f); setDocs(d); setNewDocs(n ? n.items.map((i) => ({
        id: i.id, title: i.title, fileType: i.fileType, updatedAt: i.at, isNew: !i.opened, starred: false,
        allowDownload: false, folder: i.folder, version: null, newKind: i.kind,
      }) as any as VaultDoc) : null);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not load the Vault. Pull down to try again.');
    } finally { setLoading(false); setRefreshing(false); }
  }, [folderId, tab]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Search titles and text inside files after a short pause in typing.
  useEffect(() => {
    clearTimeout(timer.current);
    const q = query.trim();
    if (q.length < 2) { setResults(null); setSearching(false); return; }
    setSearching(true);
    timer.current = setTimeout(async () => {
      try { setResults(await vaultService.documents({ search: q, folderId })); } catch { setResults([]); } finally { setSearching(false); }
    }, 400);
    return () => clearTimeout(timer.current);
  }, [query, folderId]);

  const here = folderId ? folders.find((f) => f.id === folderId) : undefined;
  const sorter = useCallback((a: any, b: any) => {
    const r = sortBy === 'name'
      ? String(a.name ?? a.title ?? '').localeCompare(String(b.name ?? b.title ?? ''))
      : new Date(a.updatedAt || 0).getTime() - new Date(b.updatedAt || 0).getTime();
    return asc ? r : -r;
  }, [sortBy, asc]);

  const shownFolders = useMemo(() => (results || (tab !== 'home' && !folderId) ? []
    : folders.filter((f) => (f.parentId ?? null) === (folderId ?? null)).sort(sorter)), [folders, folderId, tab, results, sorter]);
  const shownDocs = useMemo(() => {
    if (results) return results;
    if (tab === 'new' && !folderId) return newDocs || [];
    if (tab === 'home' && !folderId) return [];
    return [...docs].sort(sorter);
  }, [docs, results, tab, folderId, newDocs, sorter]);

  const cards = tab === 'new' && !folderId && !results; // Drive "Home": big preview cards
  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    if (shownFolders.length) { out.push({ kind: 'label', text: 'Folders' }); shownFolders.forEach((f) => out.push({ kind: 'folder', f })); }
    if (shownDocs.length) {
      out.push({ kind: 'label', text: results ? `${results.length} result${results.length === 1 ? '' : 's'}` : 'Files' });
      shownDocs.forEach((d) => out.push({ kind: 'doc', d }));
    }
    return out;
  }, [shownFolders, shownDocs, results]);

  // Folders (always) and files (in grid mode) sit two to a row.
  const rows = useMemo(() => {
    const out: (Item | Item[])[] = [];
    let pair: Item[] = [];
    const flush = () => { if (pair.length) { out.push(pair); pair = []; } };
    for (const it of items) {
      const twoUp = it.kind === 'folder' || (it.kind === 'doc' && grid && !cards);
      if (twoUp) { pair.push(it); if (pair.length === 2) flush(); } else { flush(); out.push(it); }
    }
    flush();
    return out;
  }, [items, grid, cards]);

  const openFolder = (f: VaultFolder) => nav.push('Vault', { folderId: f.id });
  const openDoc = (d: VaultDoc) => nav.navigate('VaultViewer', { id: d.id, title: d.title });
  const setStar = async (d: VaultDoc, on: boolean) => {
    const flip = (l: VaultDoc[]) => l.map((x) => (x.id === d.id ? { ...x, starred: on } : x));
    setDocs(flip); setResults((r) => (r ? flip(r) : r));
    try { await vaultService.star(d.id, on); } catch { /* the next load shows the truth */ }
  };
  const download = async (d: VaultDoc) => {
    try {
      const token = useAuthStore.getState().token;
      const res = await ReactNativeBlobUtil.config({ fileCache: true }).fetch('GET', `${API_URL}/vault/documents/${d.id}/file?download=1`, { Authorization: `Bearer ${token}` });
      if (res.info().status >= 400) throw new Error('download');
      const name = d.version?.fileName || d.title; const mime = d.version?.mimeType || 'application/octet-stream';
      await ReactNativeBlobUtil.MediaCollection.copyToMediaStore({ name, parentFolder: 'MIRA', mimeType: mime }, 'Download', res.path()).catch(() => {});
      await ReactNativeBlobUtil.android.actionViewIntent(res.path(), mime).catch(() => Alert.alert('Saved', `${name} is in Downloads › MIRA.`));
    } catch { Alert.alert('Download failed', 'Please try again.'); }
  };
  const unpublish = (d: VaultDoc) => Alert.alert('Unpublish this document?', 'It becomes a draft and nobody else can see it until you publish it again.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Unpublish', style: 'destructive', onPress: async () => {
      try { await apiClient.patch(`/vault/documents/${d.id}/unpublish`); load(); }
      catch (e: any) { Alert.alert('Could not unpublish', e?.response?.data?.message || 'Please try again.'); }
    } },
  ]);
  const fail = (e: any, what: string) => Alert.alert(what, e?.response?.data?.message || 'Please try again.');
  const removeDoc = (d: VaultDoc) => Alert.alert('Delete this document?', `"${d.title}" and all its versions are deleted for everyone. This can't be undone.`, [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await vaultService.remove(d.id); load(); } catch (e) { fail(e, 'Could not delete'); } } },
  ]);
  const pinDoc = async (d: VaultDoc) => { try { await vaultService.pin(d.id, !d.isPinned); load(); } catch (e) { fail(e, 'Could not pin'); } };
  const shareLink = (d: VaultDoc) => Share.share({ message: `${d.title}\nhttps://mira.ces-pl.com/vault/doc/${d.id}` }).catch(() => {});
  const newVersion = async (d: VaultDoc) => {
    try {
      const [f] = await DocumentPicker.pick({ type: [DocumentPicker.types.allFiles] });
      if (!f?.uri) return;
      const fd = new FormData();
      fd.append('file', { uri: f.uri, name: f.name || 'file', type: f.type || 'application/octet-stream' } as any);
      await apiClient.post(`/vault/documents/${d.id}/versions`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_TIMEOUT_MS, transformRequest: (x) => x });
      Alert.alert('New version added', `"${d.title}" now shows ${f.name}.`);
      load();
    } catch (e: any) { if (!DocumentPicker.isCancel(e)) fail(e, 'Could not add the version'); }
  };
  const showVersions = async (d: VaultDoc) => {
    try {
      const v = await vaultService.versions(d.id);
      Alert.alert(`Versions of "${d.title}"`, v.map((x: any) => `v${x.versionNo}${x.current ? ' (current)' : ''} · ${x.fileName}\n${when(x.uploadedAt)}${x.uploadedByName ? ` · ${x.uploadedByName}` : ''}`).join('\n\n') || 'No versions.');
    } catch (e) { fail(e, 'Could not load versions'); }
  };
  const showLog = async (d: VaultDoc) => {
    try {
      const rows = await vaultService.log(d.id);
      const people = new Map<string, { n: number; last: string }>();
      rows.forEach((r: any) => { const k = r.name; const p = people.get(k); if (!p) people.set(k, { n: 1, last: r.at }); else p.n++; });
      const list = [...people.entries()].slice(0, 25).map(([n, p]) => `${n} · ${p.n}× · last ${when(p.last)}`).join('\n');
      Alert.alert(`Opened by ${people.size} ${people.size === 1 ? 'person' : 'people'}`, list || 'Nobody has opened it yet.');
    } catch (e) { fail(e, 'Could not load the log'); }
  };
  const doMove = async (target: number) => {
    const ids = moving || [];
    setMoving(null);
    try { const r = await vaultService.move(ids, target); Alert.alert('Moved', `${r?.moved ?? ids.length} moved to ${r?.folderName || 'the folder'}.`); setSelected([]); load(); }
    catch (e) { fail(e, 'Could not move'); }
  };
  const zipSelected = async () => {
    try {
      const token = useAuthStore.getState().token;
      const res = await ReactNativeBlobUtil.config({ fileCache: true, appendExt: 'zip' }).fetch('POST', `${API_URL}/vault/documents/download-zip`,
        { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, JSON.stringify({ documentIds: selected }));
      if (res.info().status >= 400) throw new Error('zip');
      const name = `vault-documents-${new Date().toISOString().slice(0, 10)}.zip`;
      await ReactNativeBlobUtil.MediaCollection.copyToMediaStore({ name, parentFolder: 'MIRA', mimeType: 'application/zip' }, 'Download', res.path()).catch(() => {});
      Alert.alert('ZIP saved', `${name} is in Downloads › MIRA. View-only files are left out.`);
      setSelected([]);
    } catch { Alert.alert('ZIP failed', 'None of these files can be downloaded, or the connection failed.'); }
  };
  const deleteFolder = (f: VaultFolder) => Alert.alert('Delete this folder?', `"${f.name}" must be empty first. This can't be undone.`, [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await vaultService.deleteFolder(f.id); if (folderId === f.id) nav.goBack(); else load(); } catch (e) { fail(e, 'Could not delete the folder'); } } },
  ]);
  const folderPeople = async (f: VaultFolder) => {
    try {
      const m = await vaultService.folderMembers(f.id);
      Alert.alert(`${m?.count ?? 0} can see "${f.name}"`, (m?.users || []).slice(0, 30).map((u: any) => `${u.name}${u.department ? ` · ${u.department}` : ''}`).join('\n') + ((m?.count || 0) > 30 ? `\n…and ${(m.count - 30)} more` : ''));
    } catch (e) { fail(e, 'Could not load members'); }
  };
  const details = (d: VaultDoc) => Alert.alert(d.title, [
    `Type: ${FILE_TONE[d.fileType]?.label || 'File'}${d.version ? ` · v${d.version.no}` : ''}`,
    d.folder?.name ? `Folder: ${d.folder.name}` : '',
    d.version?.sizeBytes ? `Size: ${size(d.version.sizeBytes)}` : '',
    `Updated: ${when(d.updatedAt)}`,
    d.allowDownload ? 'Download allowed' : 'View only',
    d.description ? `\n${d.description}` : '',
  ].filter(Boolean).join('\n'));

  const top = (
    <View>
      {/* Drive's search pill: back · search · avatar */}
      <View style={[s.pill, { marginTop: insets.top + 10 }]}>
        {folderId && nav.canGoBack() ? (
          <TouchableOpacity onPress={() => nav.goBack()} hitSlop={10} style={s.pillBtn}><ArrowLeft size={20} color="#334155" /></TouchableOpacity>
        ) : <View style={s.pillBtn}><Search size={20} color="#64748B" /></View>}
        <TextInput
          style={s.pillInput}
          value={query}
          onChangeText={setQuery}
          placeholder={here ? `Search in ${here.name}` : 'Search in Vault'}
          placeholderTextColor="#64748B"
          returnKeyType="search"
        />
        {searching ? <ActivityIndicator size="small" color={theme.colors.primary} /> : query ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={10}><X size={18} color="#64748B" /></TouchableOpacity>
        ) : null}
        <TouchableOpacity style={s.avatar} onPress={() => nav.navigate('MainTabs', { screen: 'Profile' })}>
          {profile?.avatarUrl ? <Image source={{ uri: profile.avatarUrl }} style={s.avatarImg} /> : <Text style={s.avatarText}>{initials}</Text>}
        </TouchableOpacity>
      </View>

      {here ? (
        <View style={s.crumbs}>
          <TouchableOpacity onPress={() => nav.navigate('Vault', {})}><Text style={s.crumbLink}>My Vault</Text></TouchableOpacity>
          {(here.path || []).slice(0, -1).map((p) => (
            <React.Fragment key={p.id}>
              <ChevronRight size={14} color="#94A3B8" />
              <TouchableOpacity onPress={() => nav.push('Vault', { folderId: p.id })}><Text style={s.crumbLink} numberOfLines={1}>{p.name}</Text></TouchableOpacity>
            </React.Fragment>
          ))}
          <ChevronRight size={14} color="#94A3B8" />
          <Text style={s.crumbHere} numberOfLines={1}>{here.name}</Text>
        </View>
      ) : (
        <View>
          <Text style={s.pageTitle}>{TABS.find((t) => t.key === tab)?.label}</Text>
          {isSuper && tab === 'home' && (
            <View style={s.adminRow}>
              <TouchableOpacity style={s.adminChip} onPress={() => nav.navigate('VaultManage')}><ClipboardList size={15} color={theme.colors.primary} /><Text style={s.adminText}>Manage documents</Text></TouchableOpacity>
              <TouchableOpacity style={s.adminChip} onPress={() => nav.navigate('VaultAudit')}><ShieldCheck size={15} color={theme.colors.primary} /><Text style={s.adminText}>Audit</Text></TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {!cards && (
        <View style={s.sortRow}>
          <TouchableOpacity style={s.sortBtn} onPress={() => (sortBy === 'name' ? setAsc(!asc) : (setSortBy('name'), setAsc(true)))}>
            <Text style={[s.sortText, sortBy === 'name' && s.sortOn]}>Name</Text>
            {sortBy === 'name' && (asc ? <ArrowUp size={15} color={theme.colors.primary} /> : <ArrowDown size={15} color={theme.colors.primary} />)}
          </TouchableOpacity>
          <TouchableOpacity style={s.sortBtn} onPress={() => (sortBy === 'updated' ? setAsc(!asc) : (setSortBy('updated'), setAsc(false)))}>
            <Text style={[s.sortText, sortBy === 'updated' && s.sortOn]}>Last modified</Text>
            {sortBy === 'updated' && (asc ? <ArrowUp size={15} color={theme.colors.primary} /> : <ArrowDown size={15} color={theme.colors.primary} />)}
          </TouchableOpacity>
          <View style={s.flex} />
          <TouchableOpacity onPress={() => setGrid(!grid)} hitSlop={10}>
            {grid ? <List size={20} color="#475569" /> : <LayoutGrid size={20} color="#475569" />}
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  const emptyText = results ? 'Nothing found. Try another word.'
    : error ? error
    : tab === 'starred' ? 'No starred files. Star a document to keep it here.'
    : tab === 'recent' ? 'No recently opened files.'
    : tab === 'new' ? 'Nothing new in the last 14 days.'
    : folderId ? 'This folder is empty.' : 'Nothing has been shared with you yet.';

  const folderTile = (f: VaultFolder) => {
    const t = folderTone(f.color);
    const n = f.totalCount ?? f.count;
    return (
      <TouchableOpacity style={s.folderTile} onPress={() => openFolder(f)} onLongPress={isSuper ? () => setFolderMenu(f) : undefined} activeOpacity={0.85}>
        <View style={s.titleLine}>
          <View style={[s.folderIco, { backgroundColor: t.bg }]}><Folder size={22} color={t.fg} fill={t.fg} /></View>
          <View style={s.flex} />
          {isSuper && <TouchableOpacity onPress={() => setFolderMenu(f)} hitSlop={12}><MoreVertical size={18} color="#64748B" /></TouchableOpacity>}
        </View>
        <View>
          <Text style={s.name} numberOfLines={2}>{f.name}</Text>
          <Text style={s.meta} numberOfLines={1}>{f.subfolderCount ? `${f.subfolderCount} folder${f.subfolderCount === 1 ? '' : 's'} · ` : ''}{n} file{n === 1 ? '' : 's'}</Text>
        </View>
      </TouchableOpacity>
    );
  };
  const docGridTile = (d: VaultDoc) => {
    const t = FILE_TONE[d.fileType] || FILE_TONE.file; const Icon = iconFor(d.fileType);
    return (
      <TouchableOpacity style={[s.docTile, selected.includes(d.id) && s.selOn]} onPress={() => (selecting ? toggleSel(d.id) : openDoc(d))} onLongPress={() => toggleSel(d.id)} activeOpacity={0.85}>
        <View>
          <VaultThumb id={d.id} fileType={d.fileType} fileName={d.version?.fileName} height={130}>
            <View style={[s.docThumb, { backgroundColor: t.bg }]}><Icon size={34} color={t.fg} /></View>
          </VaultThumb>
          {d.isNew && <Text style={s.newBadge}>New</Text>}
          {d.isPinned && <View style={s.pinBadge}><Pin size={12} color="#B45309" /></View>}
          {selecting && <View style={s.selBox}>{selected.includes(d.id) ? <CheckSquare size={22} color={theme.colors.primary} /> : <Square size={22} color="#64748B" />}</View>}
        </View>
        <View style={s.tileFoot}>
          <Text style={[s.name, s.flex]} numberOfLines={1}>{d.title}</Text>
          <TouchableOpacity onPress={() => setMenu(d)} hitSlop={10}><MoreVertical size={18} color="#64748B" /></TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  };
  const docRow = (d: VaultDoc) => (
    <TouchableOpacity style={[s.docRow, selected.includes(d.id) && s.selRow]} onPress={() => (selecting ? toggleSel(d.id) : openDoc(d))} onLongPress={() => toggleSel(d.id)} activeOpacity={0.7}>
      {selecting ? (selected.includes(d.id) ? <CheckSquare size={22} color={theme.colors.primary} /> : <Square size={22} color="#94A3B8" />) : <FileIcon type={d.fileType} />}
      <View style={s.flex}>
        <View style={s.titleLine}>
          <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>{d.title}</Text>
          {d.isNew && <Text style={s.newPill}>New</Text>}
        </View>
        {d.matchIn === 'content' && d.matchSnippet ? (
          <Text style={s.snippet} numberOfLines={2}>…{d.matchSnippet}…</Text>
        ) : (
          <View style={s.titleLine}>
            {d.starred && <Star size={11} color="#64748B" fill="#64748B" />}
            {!d.allowDownload && <Lock size={11} color="#B45309" />}
            <Text style={s.meta} numberOfLines={1}>Modified {when(d.updatedAt)}{!folderId && d.folder?.name ? ` · ${d.folder.name}` : ''}</Text>
          </View>
        )}
      </View>
      <TouchableOpacity onPress={() => setMenu(d)} hitSlop={12}><MoreVertical size={18} color="#64748B" /></TouchableOpacity>
    </TouchableOpacity>
  );
  const docCard = (d: VaultDoc) => {
    const t = FILE_TONE[d.fileType] || FILE_TONE.file; const Icon = iconFor(d.fileType);
    return (
      <TouchableOpacity style={[s.card, selected.includes(d.id) && s.selOn]} onPress={() => (selecting ? toggleSel(d.id) : openDoc(d))} onLongPress={() => toggleSel(d.id)} activeOpacity={0.85}>
        <View style={s.cardHead}>
          <FileIcon type={d.fileType} size={16} />
          <Text style={[s.name, s.flex]} numberOfLines={1}>{d.title}</Text>
          <TouchableOpacity onPress={() => setMenu(d)} hitSlop={10}><MoreVertical size={18} color="#64748B" /></TouchableOpacity>
        </View>
        <View style={s.cardThumbWrap}>
          <VaultThumb id={d.id} fileType={d.fileType} fileName={d.version?.fileName} height={170}>
            <View style={[s.cardThumb, { backgroundColor: t.bg }]}><Icon size={44} color={t.fg} /></View>
          </VaultThumb>
        </View>
        <Text style={s.meta}>{(d as any).newKind === 'UPDATED' ? 'Updated' : 'Added'} {ago(d.updatedAt)}{d.isNew ? ' · not opened yet' : ''}{d.folder?.name ? ` · ${d.folder.name}` : ''}</Text>
      </TouchableOpacity>
    );
  };
  const keyOf = (x: Item, i = 0) => (x.kind === 'folder' ? `f${x.f.id}` : x.kind === 'doc' ? `d${x.d.id}` : `l${x.text}${i}`);

  return (
    <AppScreen hideHeader showBottomNav={false}>
      {focused && <StatusBar barStyle="dark-content" />}
      <View style={s.page}>
        {loading ? (
          <View style={s.pad}>
            {top}
            {/* Skeleton while the Vault loads: folder tiles, then file cards. */}
            <PulseSkeleton style={s.skLabel} />
            {[0, 1].map((r) => (
              <View key={`f${r}`} style={s.pairRow}>
                {[0, 1].map((c) => (
                  <View key={c} style={[s.half, s.skTile]}>
                    <PulseSkeleton style={s.skIco} />
                    <PulseSkeleton style={s.skLine} />
                    <PulseSkeleton style={s.skLineShort} />
                  </View>
                ))}
              </View>
            ))}
            <PulseSkeleton style={s.skLabel} />
            <View style={s.pairRow}>
              {[0, 1].map((c) => (
                <View key={c} style={[s.half, s.skCard]}>
                  <PulseSkeleton style={s.skThumb} />
                  <View style={s.skFoot}><PulseSkeleton style={s.skLine} /></View>
                </View>
              ))}
            </View>
          </View>
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(r, i) => (Array.isArray(r) ? r.map((x) => keyOf(x)).join('-') : keyOf(r, i))}
            ListHeaderComponent={top}
            contentContainerStyle={s.list}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
            ListEmptyComponent={
              <View style={s.empty}>
                <View style={s.emptyIco}>{tab === 'starred' && !folderId ? <Star size={34} color="#3b82f6" /> : <Folder size={34} color="#3b82f6" fill="#bfdbfe" />}</View>
                <Text style={s.emptyText}>{emptyText}</Text>
              </View>
            }
            renderItem={({ item: r }) => {
              if (Array.isArray(r)) {
                return (
                  <View style={s.pairRow}>
                    {r.map((x) => <View key={keyOf(x)} style={s.half}>{x.kind === 'folder' ? folderTile(x.f) : x.kind === 'doc' ? docGridTile(x.d) : null}</View>)}
                    {r.length === 1 && <View style={s.half} />}
                  </View>
                );
              }
              if (r.kind === 'label') return <Text style={s.section}>{r.text}</Text>;
              if (r.kind === 'folder') return folderTile(r.f);
              return cards ? docCard(r.d) : docRow(r.d);
            }}
          />
        )}
      </View>

      {isSuper && !selecting && (
        <TouchableOpacity style={s.fab} onPress={() => setNewMenu(true)} activeOpacity={0.9}>
          <Plus size={22} color="#FFFFFF" /><Text style={s.fabText}>New</Text>
        </TouchableOpacity>
      )}

      {/* Selection bar: long-press files to pick several. */}
      {selecting && (
        <View style={[s.selBar, { bottom: 76 + Math.max(insets.bottom, 8) }]}>
          <TouchableOpacity onPress={() => setSelected([])} hitSlop={10}><X size={20} color="#FFFFFF" /></TouchableOpacity>
          <Text style={s.selText}>{selected.length} selected</Text>
          <View style={s.flex} />
          {isSuper && <TouchableOpacity style={s.selBtn} onPress={() => setMoving(selected)}><FolderInput size={18} color="#FFFFFF" /><Text style={s.selBtnText}>Move</Text></TouchableOpacity>}
          <TouchableOpacity style={s.selBtn} onPress={zipSelected}><ZipIcon size={18} color="#FFFFFF" /><Text style={s.selBtnText}>ZIP</Text></TouchableOpacity>
        </View>
      )}

      {/* The Vault's own bottom bar, as in the Drive design: Home goes back to the main app. */}
      <View style={[s.navBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {[{ key: 'exit', label: 'Home', I: Home }, ...TABS.map((t) => ({ key: t.key, label: t.label, I: TAB_ICON[t.key] }))].map((t) => {
          const on = t.key !== 'exit' && (folderId ? t.key === 'home' : tab === t.key);
          return (
            <TouchableOpacity key={t.key} style={s.navItem} activeOpacity={0.8} onPress={() => {
              if (t.key === 'exit') { nav.navigate('MainTabs', { screen: 'Home' }); return; }
              if (folderId) { nav.navigate('Vault', { view: t.key, folderId: undefined }); return; }
              if (t.key !== tab) { setTab(t.key as Tab); setLoading(true); }
            }}>
              {on && <View style={s.navLine} />}
              <View style={[s.navPill, on && s.navPillOn]}><t.I size={21} color={on ? theme.colors.primary : '#64748B'} /></View>
              <Text style={[s.navLabel, on && { color: theme.colors.primary, fontWeight: '700' }]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ⋯ menu, as in Drive */}
      <Modal visible={!!menu} transparent animationType="slide" onRequestClose={() => setMenu(null)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setMenu(null)} />
        {menu && (
          <View style={s.sheet}>
            <View style={s.sheetHead}>
              <FileIcon type={menu.fileType} size={18} />
              <Text style={[s.name, s.flex]} numberOfLines={1}>{menu.title}</Text>
            </View>
            {[
              { l: 'Open', I: Eye, f: openDoc },
              { l: menu.starred ? 'Remove from starred' : 'Add to starred', I: Star, f: (d: VaultDoc) => setStar(d, !d.starred) },
              ...(menu.allowDownload || isSuper ? [{ l: 'Download', I: Download, f: download }] : []),
              { l: 'Share link', I: Share2, f: shareLink },
              { l: 'Details', I: Info, f: details },
              ...(isSuper ? [
                { l: 'Edit details & access', I: Pencil, f: (d: VaultDoc) => nav.navigate('VaultUpload', { editId: d.id }) },
                { l: 'Upload new version', I: Upload, f: newVersion },
                { l: 'Version history', I: History, f: showVersions },
                { l: 'Who opened it', I: Users, f: showLog },
                { l: 'Move to folder', I: FolderInput, f: (d: VaultDoc) => setMoving([d.id]) },
                { l: menu.isPinned ? 'Unpin' : 'Pin to top', I: menu.isPinned ? PinOff : Pin, f: pinDoc },
                { l: 'Unpublish', I: EyeOff, f: unpublish, danger: true },
                { l: 'Delete', I: Trash2, f: removeDoc, danger: true },
              ] : []),
            ].map((o: any) => (
              <TouchableOpacity key={o.l} style={s.sheetRow} onPress={() => { const d = menu; setMenu(null); setTimeout(() => o.f(d), 250); }}>
                <o.I size={20} color={o.danger ? '#B91C1C' : '#475569'} />
                <Text style={[s.sheetText, o.danger && { color: '#B91C1C' }]}>{o.l}</Text>
              </TouchableOpacity>
            ))}
            {!menu.allowDownload && <Text style={s.sheetNote}>View only: download is off for this document{isSuper ? ' (you can still download it as Super Admin)' : ''}.</Text>}
          </View>
        )}
      </Modal>

      {/* Folder ⋯ (Super Admin) */}
      <Modal visible={!!folderMenu} transparent animationType="slide" onRequestClose={() => setFolderMenu(null)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setFolderMenu(null)} />
        {folderMenu && (
          <View style={s.sheet}>
            <View style={s.sheetHead}>
              <View style={[s.fileIco, { backgroundColor: folderTone(folderMenu.color).bg }]}><Folder size={18} color={folderTone(folderMenu.color).fg} fill={folderTone(folderMenu.color).fg} /></View>
              <Text style={[s.name, s.flex]} numberOfLines={1}>{folderMenu.name}</Text>
            </View>
            {[
              { l: 'Open', I: FolderOpen, f: openFolder },
              ...((folderMenu.depth || 1) < 3 ? [{ l: 'New sub-folder', I: FolderPlus, f: (f: VaultFolder) => nav.navigate('VaultUpload', { folder: true, parentId: f.id }) }] : []),
              { l: 'Edit name, colour & access', I: FolderPen, f: (f: VaultFolder) => nav.navigate('VaultUpload', { folder: true, folderEditId: f.id }) },
              { l: 'Who can see it', I: Users, f: folderPeople },
              { l: 'Delete folder', I: Trash2, f: deleteFolder, danger: true },
            ].map((o: any) => (
              <TouchableOpacity key={o.l} style={s.sheetRow} onPress={() => { const f = folderMenu; setFolderMenu(null); setTimeout(() => o.f(f), 250); }}>
                <o.I size={20} color={o.danger ? '#B91C1C' : '#475569'} />
                <Text style={[s.sheetText, o.danger && { color: '#B91C1C' }]}>{o.l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </Modal>

      {/* New: file or folder */}
      <Modal visible={newMenu} transparent animationType="slide" onRequestClose={() => setNewMenu(false)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setNewMenu(false)} />
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>Create new</Text>
          <View style={s.newRow}>
            <TouchableOpacity style={s.newBtn} onPress={() => { setNewMenu(false); nav.navigate('VaultUpload', { folderId }); }}>
              <View style={[s.newIco, { backgroundColor: '#DBEAFE' }]}><Upload size={22} color="#1D4ED8" /></View><Text style={s.newText}>Upload file</Text>
            </TouchableOpacity>
            {(!here || (here.depth || 1) < 3) && (
              <TouchableOpacity style={s.newBtn} onPress={() => { setNewMenu(false); nav.navigate('VaultUpload', { folder: true, parentId: folderId ?? null }); }}>
                <View style={[s.newIco, { backgroundColor: '#DCFCE7' }]}><FolderPlus size={22} color="#15803D" /></View><Text style={s.newText}>{folderId ? 'Sub-folder' : 'Folder'}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      {/* Move: pick the folder */}
      <Modal visible={!!moving} transparent animationType="slide" onRequestClose={() => setMoving(null)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setMoving(null)} />
        <View style={[s.sheet, { maxHeight: '70%' }]}>
          <Text style={s.sheetTitle}>Move {moving?.length || 0} {moving?.length === 1 ? 'file' : 'files'} to…</Text>
          <ScrollView>
            {folders.map((f) => (
              <TouchableOpacity key={f.id} style={s.sheetRow} onPress={() => doMove(f.id)}>
                <Folder size={18} color={folderTone(f.color).fg} fill={folderTone(f.color).fg} />
                <Text style={[s.sheetText, { paddingLeft: ((f.depth || 1) - 1) * 14 }]} numberOfLines={1}>{f.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </AppScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: '#F8FAFC' },
  pad: { paddingHorizontal: 16 },
  list: { paddingHorizontal: 16, paddingBottom: 140 },
  loader: { marginTop: 40 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#E9EEF6', borderRadius: 28, height: 52, paddingLeft: 14, paddingRight: 6 },
  pillBtn: { marginRight: 2 },
  pillInput: { flex: 1, fontSize: 15, color: '#0F172A', paddingVertical: 0 },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImg: { width: 38, height: 38 },
  avatarText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  tabs: { flexDirection: 'row', marginTop: 8, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  tab: { flex: 1, alignItems: 'center', paddingTop: 12 },
  tabText: { fontSize: 14, fontWeight: '600', color: '#64748B', marginBottom: 10 },
  tabTextOn: { color: theme.colors.primary },
  tabLine: { height: 3, width: 48, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: 'transparent' },
  tabLineOn: { backgroundColor: theme.colors.primary },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 14, flexWrap: 'wrap' },
  crumbLink: { fontSize: 14, color: '#64748B', maxWidth: 120 },
  crumbHere: { fontSize: 18, fontWeight: '700', color: '#0F172A', flexShrink: 1 },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 14, paddingBottom: 4 },
  sortBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sortText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  sortOn: { color: '#0F172A' },
  section: { fontSize: 13, fontWeight: '700', color: '#475569', marginTop: 16, marginBottom: 8 },
  pairRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  half: { flex: 1, flexDirection: 'row' },
  folderTile: { flex: 1, gap: 10, backgroundColor: '#FFFFFF', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  folderIco: { width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  docTile: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden' },
  docThumb: { height: 130, alignItems: 'center', justifyContent: 'center' },
  newBadge: { position: 'absolute', top: 8, left: 8, fontSize: 10, fontWeight: '700', color: '#1D4ED8', backgroundColor: '#FFFFFF', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  tileFoot: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 10 },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  fileIco: { width: 36, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { fontSize: 15, fontWeight: '500', color: '#0F172A' },
  meta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  snippet: { fontSize: 12, color: '#475569', marginTop: 2, fontStyle: 'italic' },
  newPill: { fontSize: 10, fontWeight: '700', color: '#1D4ED8', backgroundColor: '#DBEAFE', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, marginBottom: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  cardThumb: { height: 170, alignItems: 'center', justifyContent: 'center' },
  cardThumbWrap: { borderRadius: 12, overflow: 'hidden', marginBottom: 10 },
  empty: { alignItems: 'center', paddingVertical: 56, gap: 14 },
  emptyIco: { width: 84, height: 84, borderRadius: 42, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 14, color: '#64748B', textAlign: 'center', paddingHorizontal: 24 },
  fab: { position: 'absolute', right: 16, bottom: 100, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: theme.colors.primary, borderRadius: 18, paddingHorizontal: 20, height: 56, shadowColor: '#1D4ED8', shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  fabText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  skLabel: { width: 70, height: 12, borderRadius: 6, marginTop: 18, marginBottom: 10 },
  skTile: { flexDirection: 'column', backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 10 },
  skIco: { width: 42, height: 42, borderRadius: 10 },
  skLine: { height: 12, borderRadius: 6, width: '80%' },
  skLineShort: { height: 10, borderRadius: 5, width: '45%' },
  skCard: { flexDirection: 'column', backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden' },
  skThumb: { height: 130 },
  skFoot: { padding: 10 },
  pageTitle: { fontSize: 22, fontWeight: '700', color: '#0F172A', marginTop: 16 },
  navBar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E2E8F0', paddingHorizontal: 6, elevation: 10 },
  navItem: { flex: 1, height: 64, alignItems: 'center', justifyContent: 'center', gap: 3 },
  navLine: { position: 'absolute', top: 0, width: 28, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: theme.colors.primary },
  navPill: { paddingHorizontal: 14, paddingVertical: 3, borderRadius: 14 },
  navPillOn: { backgroundColor: '#E0EFFF' },
  navLabel: { fontSize: 11, color: '#64748B', fontWeight: '500' },
  adminRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  adminChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EFF6FF', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  adminText: { fontSize: 13, fontWeight: '600', color: theme.colors.primary },
  pinBadge: { position: 'absolute', top: 8, right: 8, backgroundColor: '#FEF3C7', borderRadius: 999, padding: 4 },
  selBox: { position: 'absolute', top: 8, right: 8, backgroundColor: '#FFFFFF', borderRadius: 6 },
  selOn: { borderColor: theme.colors.primary, borderWidth: 2 },
  selRow: { backgroundColor: '#EFF6FF', borderRadius: 10 },
  selBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#0F172A', borderRadius: 16, paddingHorizontal: 16, height: 54, elevation: 8 },
  selText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  selBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: '#1E293B' },
  selBtnText: { color: '#FFFFFF', fontWeight: '600', fontSize: 13 },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginBottom: 10 },
  newRow: { flexDirection: 'row', gap: 12 },
  newBtn: { flex: 1, alignItems: 'center', gap: 8, paddingVertical: 16, borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0' },
  newIco: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  newText: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 12, marginBottom: 4, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 13 },
  sheetText: { fontSize: 15, color: '#0F172A' },
  sheetNote: { fontSize: 12, color: '#B45309', marginTop: 6 },
});
