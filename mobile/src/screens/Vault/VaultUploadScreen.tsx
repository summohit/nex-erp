import React, { useEffect, useMemo, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Alert, ActivityIndicator, Switch, Modal, FlatList } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import { Camera, Image as ImageIcon, FileUp, Lock, Users, Building2, Briefcase, User, Check, X, Search, ChevronDown, FolderUp } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import { apiClient, UPLOAD_TIMEOUT_MS } from '../../api/apiClient';
import { vaultService, VaultFolder } from '../../api/vaultService';
import { theme } from '../../theme/theme';

/**
 * Add a document to the Vault from the phone (Phase 2, 16 Dec 2026), Super Admin only:
 * take a photo, pick an image or a file, choose the folder and who can see it ("Only me" by default),
 * then publish or save as a draft. Same rules and limits as the web upload.
 */
type Mode = 'onlyMe' | 'inherit' | 'everyone' | 'departments' | 'pms' | 'people';
const MODES: { key: Mode; label: string; desc: string; Icon: any; tone: [string, string] }[] = [
  { key: 'onlyMe', label: 'Only me', desc: 'Private. Nobody else can see it', Icon: Lock, tone: ['#FEF3C7', '#B45309'] },
  { key: 'inherit', label: 'Same as parent folder', desc: 'Whoever can see the folder above', Icon: FolderUp, tone: ['#E0F2FE', '#0369A1'] },
  { key: 'everyone', label: 'Everyone', desc: 'All active employees', Icon: Users, tone: ['#DBEAFE', '#1D4ED8'] },
  { key: 'departments', label: 'Departments', desc: 'Everyone in the departments you pick', Icon: Building2, tone: ['#EDE9FE', '#6D28D9'] },
  { key: 'pms', label: 'Project Managers', desc: 'All PMs', Icon: Briefcase, tone: ['#DCFCE7', '#15803D'] },
  { key: 'people', label: 'Named people', desc: 'Only the people you pick', Icon: User, tone: ['#FCE7F3', '#BE185D'] },
];
type Picked = { uri: string; name: string; type: string; size?: number };
const MAX = 25 * 1024 * 1024;
const MAX_BIG = 100 * 1024 * 1024;
// Same list as the server's VAULT_EXTENSIONS (16 Dec 2026).
const ACCEPT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic',
  'txt', 'md', 'rtf', 'log', 'cfg', 'conf', 'ini', 'json', 'xml', 'yaml', 'yml', 'csv',
  'zip', 'rar', '7z', 'tar', 'gz', 'vsdx', 'vsd', 'drawio', 'pkt', 'pcap', 'pcapng', 'eml', 'msg'];
const BIG = ['zip', 'rar', '7z', 'tar', 'gz', 'pcap', 'pcapng'];
/** Can't be shown in the Vault, so download must stay on. */
const DOWNLOAD_ONLY = ['svg', 'heic', 'zip', 'rar', '7z', 'tar', 'gz', 'vsdx', 'vsd', 'drawio', 'pkt', 'pcap', 'pcapng', 'eml', 'msg'];
const extOf = (n: string) => (n.toLowerCase().split('.').pop() || '');

// Folder colours, same as the web.
const COLORS: Record<string, string> = { blue: '#3b82f6', purple: '#a78bfa', green: '#22c55e', yellow: '#fbbf24', red: '#f87171', teal: '#14b8a6' };

/** Audience object → the picker's mode and picked ids. */
const modeOf = (a: any, folder: boolean): { mode: Mode; ids: number[] } => {
  if (a == null) return { mode: folder ? 'inherit' : 'everyone', ids: [] };
  if (a.onlyMe) return { mode: 'onlyMe', ids: [] };
  if (a.everyone) return { mode: 'everyone', ids: [] };
  if (a.allPMs) return { mode: 'pms', ids: [] };
  if (a.departmentIds?.length) return { mode: 'departments', ids: a.departmentIds };
  if (a.employeeIds?.length) return { mode: 'people', ids: a.employeeIds };
  return { mode: 'everyone', ids: [] };
};

/**
 * One screen, four jobs (Super Admin): add a document, edit a document (editId),
 * new folder (folder: true, parentId), edit a folder (folder: true, folderEditId).
 */
export default function VaultUploadScreen() {
  const nav = useNavigation<any>();
  const params = useRoute<any>().params || {};
  const startFolder: number | undefined = params.folderId;
  const editId: number | undefined = params.editId;
  const isFolder = !!params.folder;
  const folderEditId: number | undefined = params.folderEditId;
  const [color, setColor] = useState('blue');
  const [parentId, setParentId] = useState<number | null>(params.parentId ?? null);
  const [loadingEdit, setLoadingEdit] = useState(!!editId || !!folderEditId);
  const [file, setFile] = useState<Picked | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [folderId, setFolderId] = useState<number | undefined>(startFolder);
  const [mode, setMode] = useState<Mode>('onlyMe');
  const modes = MODES.filter((m) => (m.key === 'inherit' ? isFolder && parentId != null : true));
  const [options, setOptions] = useState<{ departments: any[]; people: any[] } | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [allowDownload, setAllowDownload] = useState(false);
  const [sheet, setSheet] = useState<'folder' | 'audience' | 'pick' | null>(null);
  const [q, setQ] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Edit modes: fill the form from what is saved.
  useEffect(() => {
    if (editId) {
      vaultService.manage().then((m) => {
        const d = (m?.rows || []).find((r: any) => r.id === editId);
        if (!d) return;
        setTitle(d.title || ''); setDescription(d.description || ''); setFolderId(d.folderId); setAllowDownload(!!d.allowDownload);
        const x = modeOf(d.audience, false); setMode(x.mode); setPicked(x.ids);
        setEditName(d.version?.fileName || '');
      }).catch(() => {}).finally(() => setLoadingEdit(false));
    }
    if (folderEditId) {
      vaultService.folders().then((all) => {
        const f: any = all.find((x) => x.id === folderEditId);
        if (!f) return;
        setTitle(f.name); setColor(f.color || 'blue'); setParentId(f.parentId ?? null);
        const x = modeOf(f.audience, true); setMode(x.mode); setPicked(x.ids);
      }).catch(() => {}).finally(() => setLoadingEdit(false));
    }
  }, [editId, folderEditId]);
  const [editName, setEditName] = useState('');

  useEffect(() => {
    vaultService.folders().then((f) => { setFolders(f); if (!startFolder && !editId && f[0]) setFolderId(f[0].id); }).catch(() => {});
    apiClient.get('/vault/audience-options').then((r) => setOptions(r.data)).catch(() => {});
  }, [startFolder]);

  const audience = useMemo(() => {
    if (mode === 'onlyMe') return { onlyMe: true };
    if (mode === 'inherit') return null;
    if (mode === 'everyone') return { everyone: true };
    if (mode === 'pms') return { allPMs: true };
    if (mode === 'departments') return { departmentIds: picked };
    return { employeeIds: picked };
  }, [mode, picked]);

  // Live "who will see it", through the folder's own audience, as on the web.
  useEffect(() => {
    if (mode === 'onlyMe') { setCount(1); return; }
    if (mode === 'inherit') { setCount(null); return; }
    let gone = false;
    apiClient.post('/vault/audience-count', { audience, folderId: isFolder ? parentId || undefined : folderId }).then((r) => { if (!gone) setCount(r.data?.count ?? null); }).catch(() => setCount(null));
    return () => { gone = true; };
  }, [audience, folderId, mode]);

  const take = (f: Picked) => {
    const ext = extOf(f.name);
    if (!ACCEPT.includes(ext)) { Alert.alert('File type not allowed', `.${ext} files can't be added to the Vault.`); return; }
    const big = BIG.includes(ext);
    if (f.size && f.size > (big ? MAX_BIG : MAX)) { Alert.alert('File too large', `The Vault takes ${big ? 'ZIP and capture files up to 100 MB' : 'files up to 25 MB'}.`); return; }
    setFile(f);
    if (DOWNLOAD_ONLY.includes(ext)) setAllowDownload(true);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim());
  };
  const fromCamera = async () => {
    const r = await launchCamera({ mediaType: 'photo', quality: 0.8 });
    const a = r.assets?.[0];
    if (a?.uri) take({ uri: a.uri, name: a.fileName || `Scan ${new Date().toISOString().slice(0, 10)}.jpg`, type: a.type || 'image/jpeg', size: a.fileSize });
  };
  const fromGallery = async () => {
    const r = await launchImageLibrary({ mediaType: 'photo', selectionLimit: 1, quality: 0.9 });
    const a = r.assets?.[0];
    if (a?.uri) take({ uri: a.uri, name: a.fileName || 'Photo.jpg', type: a.type || 'image/jpeg', size: a.fileSize });
  };
  const fromFiles = async () => {
    try {
      const [d] = await DocumentPicker.pick({ type: [DocumentPicker.types.allFiles] });
      if (d?.uri) take({ uri: d.uri, name: d.name || 'Document', type: d.type || 'application/octet-stream', size: d.size || undefined });
    } catch (e) { if (!DocumentPicker.isCancel(e)) Alert.alert('Could not open files', 'Please try again.'); }
  };

  const lockDl = !!file && DOWNLOAD_ONLY.includes(extOf(file.name));
  const folderName = (f?: VaultFolder) => (f ? (f.path?.length ? f.path.map((p) => p.name).join(' › ') : f.name) : 'Choose a folder');
  const cur = MODES.find((m) => m.key === mode)!;
  const list = mode === 'departments' ? options?.departments || [] : options?.people || [];
  const shownList = list.filter((x: any) => !q.trim() || `${x.name} ${x.code || ''} ${x.department || ''}`.toLowerCase().includes(q.trim().toLowerCase()));

  const pickedOk = () => (mode === 'departments' || mode === 'people') && !picked.length
    ? (Alert.alert('Choose who can see it', `Pick at least one ${mode === 'departments' ? 'department' : 'person'}.`), false) : true;

  const saveFolder = async () => {
    if (!title.trim()) return Alert.alert('Add a name', 'Give the folder a name.');
    if (!pickedOk()) return;
    setBusy(true);
    try {
      const body: any = { name: title.trim(), color, audience: mode === 'inherit' ? 'inherit' : audience };
      if (folderEditId) await vaultService.updateFolder(folderEditId, { ...body, parentId });
      else await vaultService.createFolder({ ...body, parentId, audience: mode === 'inherit' ? null : audience });
      Alert.alert(folderEditId ? 'Folder saved' : 'Folder created', `"${title.trim()}" is ready.`);
      nav.goBack();
    } catch (e: any) {
      Alert.alert('Could not save the folder', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  const saveEdit = async () => {
    if (!title.trim()) return Alert.alert('Add a title', 'Give the document a title.');
    if (!pickedOk()) return;
    setBusy(true);
    try {
      await vaultService.update(editId!, { title: title.trim(), description: description.trim() || null, folderId, audience, allowDownload });
      Alert.alert('Saved', 'Your changes are saved.');
      nav.goBack();
    } catch (e: any) {
      Alert.alert('Could not save', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  const save = async (publish: boolean) => {
    if (editId) return saveEdit();
    if (isFolder) return saveFolder();
    if (!file) return Alert.alert('Add a file', 'Take a photo or choose a file first.');
    if (!title.trim()) return Alert.alert('Add a title', 'Give the document a title.');
    if (!folderId) return Alert.alert('Choose a folder', 'Pick the folder it goes in.');
    if ((mode === 'departments' || mode === 'people') && !picked.length) return Alert.alert('Choose who can see it', `Pick at least one ${mode === 'departments' ? 'department' : 'person'}.`);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', { uri: file.uri, name: file.name, type: file.type } as any);
      fd.append('title', title.trim());
      if (description.trim()) fd.append('description', description.trim());
      fd.append('folderId', String(folderId));
      fd.append('audience', JSON.stringify(audience));
      fd.append('allowDownload', String(allowDownload));
      fd.append('publish', String(publish));
      await apiClient.post('/vault/documents', fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_TIMEOUT_MS, transformRequest: (d) => d });
      Alert.alert(publish ? 'Published' : 'Saved as draft', publish ? `"${title.trim()}" is in the Vault.` : 'Publish it from Manage Documents when ready.');
      nav.goBack();
    } catch (e: any) {
      Alert.alert('Upload failed', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <AppScreen hideHeader showBottomNav={false}>
      <BlueHeader
        title={isFolder ? (folderEditId ? 'Edit folder' : parentId ? 'New sub-folder' : 'New folder') : editId ? 'Edit document' : 'Add document'}
        subtitle={isFolder ? 'Name, colour and who can see it' : editId ? 'Title, folder and who can see it' : 'Upload to the Vault'}
        crumb="Vault" back bleed={0} overlap={false} />
      {loadingEdit ? <ActivityIndicator style={{ marginTop: 40 }} color={theme.colors.primary} /> : (
      <ScrollView style={s.page} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {isFolder ? (
          <>
            <Text style={s.label}>Folder name *</Text>
            <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="e.g. IT Policy" placeholderTextColor="#94A3B8" maxLength={80} />
            <Text style={s.label}>Inside folder</Text>
            <TouchableOpacity style={s.select} onPress={() => setSheet('folder')}>
              <Text style={s.selectText} numberOfLines={1}>{parentId ? folderName(folders.find((f) => f.id === parentId)) : 'Top level (no parent)'}</Text>
              <ChevronDown size={18} color="#64748B" />
            </TouchableOpacity>
            <Text style={s.label}>Colour</Text>
            <View style={s.colors}>
              {Object.entries(COLORS).map(([k, c]) => (
                <TouchableOpacity key={k} onPress={() => setColor(k)} style={[s.color, { backgroundColor: c }, color === k && s.colorOn]}>
                  {color === k && <Check size={16} color="#FFFFFF" />}
                </TouchableOpacity>
              ))}
            </View>
          </>
        ) : null}
        {!isFolder && <Text style={s.label}>{editId ? 'File' : 'File'}</Text>}
        {isFolder ? null : editId ? (
          <View style={s.fileBox}>
            <FileUp size={20} color={theme.colors.primary} />
            <View style={s.flex}><Text style={s.fileName} numberOfLines={1}>{editName || 'Current file'}</Text><Text style={s.meta}>To replace the file, use "New version"</Text></View>
          </View>
        ) : file ? (
          <View style={s.fileBox}>
            <FileUp size={20} color={theme.colors.primary} />
            <View style={s.flex}>
              <Text style={s.fileName} numberOfLines={1}>{file.name}</Text>
              {file.size ? <Text style={s.meta}>{(file.size / 1024 / 1024).toFixed(1)} MB</Text> : null}
            </View>
            <TouchableOpacity onPress={() => setFile(null)} hitSlop={10}><X size={18} color="#64748B" /></TouchableOpacity>
          </View>
        ) : (
          <View style={s.pickRow}>
            {[{ l: 'Scan / photo', I: Camera, f: fromCamera }, { l: 'Gallery', I: ImageIcon, f: fromGallery }, { l: 'Files', I: FileUp, f: fromFiles }].map(({ l, I, f }) => (
              <TouchableOpacity key={l} style={s.pickBtn} onPress={f}>
                <I size={22} color={theme.colors.primary} /><Text style={s.pickText}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        {!isFolder && !editId && <Text style={s.hint}>Office files, PDFs, images, text and configs, ZIP, Visio, captures. 25 MB, or 100 MB for ZIP and captures.</Text>}

        {!isFolder && <>
        <Text style={s.label}>Title *</Text>
        <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="Enter document title" placeholderTextColor="#94A3B8" maxLength={200} />

        <Text style={s.label}>Folder *</Text>
        <TouchableOpacity style={s.select} onPress={() => setSheet('folder')}>
          <Text style={s.selectText} numberOfLines={1}>{folderName(folders.find((f) => f.id === folderId))}</Text>
          <ChevronDown size={18} color="#64748B" />
        </TouchableOpacity>

        <Text style={s.label}>Description</Text>
        <TextInput style={[s.input, s.area]} value={description} onChangeText={setDescription} placeholder="A short summary (optional)" placeholderTextColor="#94A3B8" multiline maxLength={500} />
        </>}

        <View style={s.rowBetween}>
          <Text style={s.label}>Who can see it</Text>
          {count != null && <Text style={s.count}>{count} {count === 1 ? 'person' : 'people'}</Text>}
        </View>
        <TouchableOpacity style={s.aud} onPress={() => setSheet('audience')}>
          <View style={[s.audIco, { backgroundColor: cur.tone[0] }]}><cur.Icon size={17} color={cur.tone[1]} /></View>
          <View style={s.flex}>
            <Text style={s.audTitle}>{cur.label}{picked.length && (mode === 'departments' || mode === 'people') ? ` (${picked.length})` : ''}</Text>
            <Text style={s.meta}>{cur.desc}</Text>
          </View>
          <ChevronDown size={18} color="#64748B" />
        </TouchableOpacity>
        {(mode === 'departments' || mode === 'people') && (
          <TouchableOpacity onPress={() => { setQ(''); setSheet('pick'); }}><Text style={s.link}>{picked.length ? 'Change selection' : `Choose ${mode === 'departments' ? 'departments' : 'people'}`}</Text></TouchableOpacity>
        )}

        {!isFolder && <View style={[s.rowBetween, s.switchRow]}>
          <View style={s.flex}>
            <Text style={s.audTitle}>Allow download</Text>
            <Text style={s.meta}>{lockDl ? 'Always on: this type of file can only be opened by downloading it' : "Off: view only, with each reader's name stamped on it"}</Text>
          </View>
          <Switch value={allowDownload || lockDl} disabled={lockDl} onValueChange={setAllowDownload} />
        </View>}
      </ScrollView>
      )}

      <View style={s.footer}>
        {isFolder || editId ? (
          <TouchableOpacity style={s.ghost} disabled={busy} onPress={() => nav.goBack()}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
        ) : (
          <TouchableOpacity style={s.ghost} disabled={busy} onPress={() => save(false)}><Text style={s.ghostText}>Save as draft</Text></TouchableOpacity>
        )}
        <TouchableOpacity style={s.primary} disabled={busy} onPress={() => save(true)}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.primaryText}>{isFolder ? (folderEditId ? 'Save folder' : 'Create folder') : editId ? 'Save changes' : 'Publish'}</Text>}
        </TouchableOpacity>
      </View>

      <Modal visible={!!sheet} transparent animationType="slide" onRequestClose={() => setSheet(null)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setSheet(null)} />
        <View style={s.sheet}>
          {sheet === 'folder' && (
            <>
              <Text style={s.sheetTitle}>{isFolder ? 'Inside folder' : 'Choose a folder'}</Text>
              {isFolder && (
                <TouchableOpacity style={s.opt} onPress={() => { setParentId(null); if (mode === 'inherit') setMode('onlyMe'); setSheet(null); }}>
                  <Text style={s.optText}>Top level (no parent)</Text>
                  {parentId == null && <Check size={18} color={theme.colors.primary} />}
                </TouchableOpacity>
              )}
              <FlatList data={isFolder ? folders.filter((f) => f.id !== folderEditId && (f.depth || 1) < 3) : folders} keyExtractor={(f) => String(f.id)} renderItem={({ item: f }) => (
                <TouchableOpacity style={s.opt} onPress={() => { if (isFolder) setParentId(f.id); else setFolderId(f.id); setSheet(null); }}>
                  <Text style={[s.optText, { paddingLeft: ((f.depth || 1) - 1) * 16 }]} numberOfLines={1}>{f.name}</Text>
                  {(isFolder ? parentId : folderId) === f.id && <Check size={18} color={theme.colors.primary} />}
                </TouchableOpacity>
              )} />
            </>
          )}
          {sheet === 'audience' && (
            <>
              <Text style={s.sheetTitle}>Who can see it</Text>
              {modes.map((m) => (
                <TouchableOpacity key={m.key} style={[s.opt, mode === m.key && s.optOn]} onPress={() => {
                  if (m.key !== mode) setPicked([]);
                  setMode(m.key); setSheet(m.key === 'departments' || m.key === 'people' ? 'pick' : null); setQ('');
                }}>
                  <View style={[s.audIco, { backgroundColor: m.tone[0] }]}><m.Icon size={17} color={m.tone[1]} /></View>
                  <View style={s.flex}><Text style={s.audTitle}>{m.label}</Text><Text style={s.meta}>{m.desc}</Text></View>
                  {mode === m.key && <Check size={18} color={theme.colors.primary} />}
                </TouchableOpacity>
              ))}
            </>
          )}
          {sheet === 'pick' && (
            <>
              <View style={s.rowBetween}>
                <Text style={s.sheetTitle}>{mode === 'departments' ? 'Departments' : 'People'}</Text>
                <TouchableOpacity onPress={() => setSheet(null)}><Text style={s.link}>Done ({picked.length})</Text></TouchableOpacity>
              </View>
              <View style={s.search}><Search size={16} color="#64748B" /><TextInput style={s.flex} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor="#94A3B8" /></View>
              <FlatList data={shownList} keyExtractor={(x: any) => String(x.id)} keyboardShouldPersistTaps="handled" renderItem={({ item: x }: any) => {
                const on = picked.includes(x.id);
                return (
                  <TouchableOpacity style={s.opt} onPress={() => setPicked((p) => (on ? p.filter((i) => i !== x.id) : [...p, x.id]))}>
                    <View style={[s.box, on && s.boxOn]}>{on && <Check size={14} color="#FFFFFF" />}</View>
                    <View style={s.flex}>
                      <Text style={s.optText} numberOfLines={1}>{x.name}</Text>
                      {mode === 'people' && (x.department || x.code) ? <Text style={s.meta}>{[x.code, x.department].filter(Boolean).join(' · ')}</Text> : null}
                    </View>
                  </TouchableOpacity>
                );
              }} />
            </>
          )}
        </View>
      </Modal>
    </AppScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  page: { backgroundColor: '#F4F7FB' },
  body: { padding: 16, paddingBottom: 40 },
  colors: { flexDirection: 'row', gap: 12 },
  color: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  colorOn: { borderWidth: 3, borderColor: '#0F172A22' },
  label: { fontSize: 13, fontWeight: '700', color: '#334155', marginTop: 16, marginBottom: 8 },
  hint: { fontSize: 12, color: '#64748B', marginTop: 6 },
  pickRow: { flexDirection: 'row', gap: 10 },
  pickBtn: { flex: 1, alignItems: 'center', gap: 6, backgroundColor: '#FFFFFF', borderRadius: 14, paddingVertical: 16, borderWidth: 1, borderColor: '#BFDBFE', borderStyle: 'dashed' },
  pickText: { fontSize: 12, fontWeight: '600', color: '#1D4ED8' },
  fileBox: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  fileName: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  meta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  input: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 46, fontSize: 14, color: '#0F172A' },
  area: { height: 80, paddingTop: 10, textAlignVertical: 'top' },
  select: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 46 },
  selectText: { flex: 1, fontSize: 14, color: '#0F172A' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  count: { fontSize: 12, fontWeight: '700', color: '#1D4ED8', backgroundColor: '#EFF6FF', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, marginTop: 8, overflow: 'hidden' },
  aud: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', padding: 10 },
  audIco: { width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  audTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  link: { color: theme.colors.primary, fontWeight: '600', fontSize: 13, marginTop: 8 },
  switchRow: { marginTop: 20, backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10 },
  footer: { flexDirection: 'row', gap: 10, padding: 16, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  ghost: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, borderColor: '#BFDBFE', alignItems: 'center', justifyContent: 'center' },
  ghostText: { color: '#1D4ED8', fontWeight: '600', fontSize: 14 },
  primary: { flex: 1, height: 46, borderRadius: 12, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)' },
  sheet: { maxHeight: '75%', backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: 28 },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginBottom: 10 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 10 },
  optOn: { backgroundColor: '#EFF6FF' },
  optText: { fontSize: 14, color: '#0F172A' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 10, height: 40, marginBottom: 6 },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
});
