import React, { useEffect, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity, Image, Alert, Platform, ScrollView } from 'react-native';
import { WebView } from 'react-native-webview';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { Download, Lock, Star, EyeOff, Sparkles, X } from 'lucide-react-native';
import { Modal } from 'react-native';
import { apiClient } from '../../api/apiClient';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import { API_URL } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';
import { vaultService, VaultDoc, VaultAiSummary } from '../../api/vaultService';
import { FileIcon, FILE_TONE } from './VaultScreen';
import { theme } from '../../theme/theme';

/**
 * Opens one Vault document (16 Dec 2026). The server sends view-only PDFs and images with the reader's
 * name and date stamped on them, and logs every open, exactly as on the web.
 * Download is offered only when the document allows it.
 */
type Shown =
  | { kind: 'pdf'; base64: string }
  | { kind: 'image'; uri: string }
  | { kind: 'html'; html: string }
  | { kind: 'none' };

const esc = (v: any) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
const page = (body: string) =>
  `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4">
<style>body{font-family:-apple-system,Roboto,sans-serif;color:#0f172a;margin:0;padding:16px;background:#fff;font-size:15px;line-height:1.55}
img{max-width:100%}table{border-collapse:collapse;font-size:13px}td,th{border:1px solid #e2e8f0;padding:6px 8px;white-space:nowrap}
th{background:#f1f5f9}h3{margin:18px 0 8px;font-size:15px}
.txt{margin:0;white-space:pre-wrap;word-break:break-word;font:12.5px/1.55 ui-monospace,Menlo,monospace;color:#1f2937}
.slide{border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-bottom:12px;box-shadow:0 1px 3px rgba(0,0,0,.06)}.slide h3{margin:4px 0 6px}.slide p{margin:4px 0;font-size:14px}.sn{font-size:11px;color:#64748b;font-weight:700}
.wm{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;transform:rotate(-30deg);font-size:22px;font-weight:700;color:rgba(15,23,42,.12);text-align:center}.wrap{overflow-x:auto}.note{color:#64748b;font-size:12px;margin-top:6px}</style></head><body>${body}</body></html>`;

const pdfPage = (b64: string) =>
  `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">
<style>body{margin:0;background:#e2e8f0}canvas{display:block;width:100%;margin:0 0 8px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.12)}
#m{font:14px sans-serif;color:#64748b;text-align:center;padding:40px}</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script></head>
<body><div id="m">Opening…</div><script>
(async function(){try{
pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
var raw=atob('${b64}');var u=new Uint8Array(raw.length);for(var i=0;i<raw.length;i++)u[i]=raw.charCodeAt(i);
var pdf=await pdfjsLib.getDocument({data:u}).promise;document.getElementById('m').remove();
for(var p=1;p<=pdf.numPages;p++){var pg=await pdf.getPage(p);var vp=pg.getViewport({scale:2});
var c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;document.body.appendChild(c);
await pg.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;}
}catch(e){document.getElementById('m').textContent='Could not show this PDF.';}})();
</script></body></html>`;

export default function VaultViewerScreen() {
  const { id, title } = useRoute<any>().params || {};
  const [doc, setDoc] = useState<VaultDoc | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // AI summary sheet (16 Dec 2026)
  const [aiOpen, setAiOpen] = useState(false);
  const [ai, setAi] = useState<{ summary: VaultAiSummary; versionNo: number } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState('');
  const openAi = async () => {
    setAiOpen(true);
    if (ai || !doc) return;
    setAiBusy(true); setAiErr('');
    try {
      const saved = await vaultService.aiSummary(doc.id).catch(() => null);
      setAi(saved?.summary ? (saved as any) : await vaultService.summarize(doc.id));
    } catch (e: any) { setAiErr(e?.response?.data?.message || 'Could not make a summary. Please try again.'); }
    finally { setAiBusy(false); }
  };
  const refreshAi = async () => {
    if (!doc) return;
    setAiBusy(true); setAiErr('');
    try { setAi(await vaultService.summarize(doc.id, true)); }
    catch (e: any) { setAiErr(e?.response?.data?.message || 'Could not make a summary. Please try again.'); }
    finally { setAiBusy(false); }
  };
  const nav = useNavigation<any>();
  const isSuper = ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(useAuthStore((st: any) => st.user?.role) || '').toUpperCase());
  // Super Admin (16 Dec 2026): take a published document down from the phone; it goes back to Draft.
  const unpublish = () => Alert.alert('Unpublish this document?', 'It becomes a draft and nobody else can see it until you publish it again.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Unpublish', style: 'destructive', onPress: async () => {
      try { await apiClient.patch(`/vault/documents/${id}/unpublish`); nav.goBack(); }
      catch (e: any) { Alert.alert('Could not unpublish', e?.response?.data?.message || 'Please try again.'); }
    } },
  ]);

  // Fetch the file with the signed-in token (the detail call first refreshes it if it has aged out).
  const fetchFile = (download: boolean) => {
    const token = useAuthStore.getState().token;
    return ReactNativeBlobUtil.config({ fileCache: true }).fetch(
      'GET',
      `${API_URL}/vault/documents/${id}/file${download ? '?download=1' : ''}`,
      { Authorization: `Bearer ${token}`, 'X-Client-Platform': 'mobile' },
    );
  };

  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const d = await vaultService.detail(id);
        if (gone) return;
        setDoc(d);
        if (d.fileType === 'word' || d.fileType === 'excel' || d.fileType === 'ppt' || d.fileType === 'text') {
          const p = await vaultService.officePreview(id).catch(() => null);
          if (p?.kind === 'text') {
            const mark = p.stamp ? `<div class="wm">${esc(p.stamp)}</div>` : '';
            return setShown({ kind: 'html', html: page(`${p.truncated ? '<div class="note">Showing the first part of a large file.</div>' : ''}<pre class="txt">${esc(p.text)}</pre>${mark}`) });
          }
          if (p?.kind === 'pptx') {
            const body = (p.slides || []).map((sl: any) =>
              `<div class="slide"><div class="sn">Slide ${sl.index}</div><h3>${esc(sl.title)}</h3>${(sl.lines || []).map((l: string) => `<p>${esc(l)}</p>`).join('')}</div>`).join('');
            return setShown({ kind: 'html', html: page(body || '<p>This presentation has no text.</p>') });
          }
          if (p?.kind === 'docx') return setShown({ kind: 'html', html: page(p.html || '') });
          if (p?.kind === 'xlsx') {
            const body = (p.sheets || []).map((sh: any) =>
              `<h3>${esc(sh.name)}</h3><div class="wrap"><table>${(sh.rows || []).map((r: any[], i: number) =>
                `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</table></div>${
                sh.truncated ? `<div class="note">Showing the first rows of ${sh.totalRows}.</div>` : ''}`).join('');
            return setShown({ kind: 'html', html: page(body || '<p>This sheet is empty.</p>') });
          }
          return setShown({ kind: 'none' });
        }
        if (d.fileType === 'pdf' || d.fileType === 'image') {
          const res = await fetchFile(false);
          if (gone) return;
          if (res.info().status >= 400) throw new Error('file');
          const path = res.path();
          const type = String(res.info().headers['Content-Type'] || res.info().headers['content-type'] || '');
          if (type.includes('pdf')) {
            // View-only images come back as a stamped PDF, so go by what the server sent.
            const b64 = await ReactNativeBlobUtil.fs.readFile(path, 'base64');
            ReactNativeBlobUtil.fs.unlink(path).catch(() => {});
            return setShown({ kind: 'pdf', base64: b64 });
          }
          return setShown({ kind: 'image', uri: `file://${path}` });
        }
        setShown({ kind: 'none' });
      } catch (e: any) {
        setError(e?.response?.data?.message || 'Could not open this document.');
      }
    })();
    return () => { gone = true; };
  }, [id]);

  const save = async () => {
    if (!doc) return;
    setSaving(true);
    try {
      const res = await fetchFile(true);
      if (res.info().status >= 400) throw new Error('download');
      const name = doc.version?.fileName || `${doc.title}`;
      const mime = doc.version?.mimeType || 'application/octet-stream';
      if (Platform.OS === 'android') {
        await ReactNativeBlobUtil.MediaCollection.copyToMediaStore({ name, parentFolder: 'MIRA', mimeType: mime }, 'Download', res.path()).catch(() => {});
        await ReactNativeBlobUtil.android.actionViewIntent(res.path(), mime).catch(() => Alert.alert('Saved', `${name} is in Downloads › MIRA.`));
      } else {
        ReactNativeBlobUtil.ios.openDocument(res.path());
      }
    } catch {
      Alert.alert('Download failed', 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStar = async () => {
    if (!doc) return;
    const on = !doc.starred;
    setDoc({ ...doc, starred: on });
    vaultService.star(doc.id, on).catch(() => setDoc({ ...doc, starred: !on }));
  };

  const tone = doc ? FILE_TONE[doc.fileType] || FILE_TONE.file : null;
  return (
    <AppScreen hideHeader showBottomNav={false}>
      <BlueHeader title={doc?.title || title || 'Document'} crumb={doc?.folder?.name || 'Vault'} back bleed={0} overlap={false} longTitle />
      {doc && (
        <View style={s.bar}>
          <FileIcon type={doc.fileType} size={16} />
          <Text style={s.barText} numberOfLines={1}>
            {tone?.label}{doc.version ? ` · v${doc.version.no}` : ''}{doc.updatedAt ? ` · ${new Date(doc.updatedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}
          </Text>
          <TouchableOpacity onPress={openAi} hitSlop={10} style={s.aiChip} activeOpacity={0.8}>
            <Sparkles size={15} color="#6D28D9" /><Text style={s.aiChipText}>Summary</Text>
          </TouchableOpacity>
          {isSuper && (
            <TouchableOpacity onPress={unpublish} hitSlop={10} style={s.barBtn}>
              <EyeOff size={20} color="#94A3B8" />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={toggleStar} hitSlop={10} style={s.barBtn}>
            <Star size={20} color={doc.starred ? '#F59E0B' : '#94A3B8'} fill={doc.starred ? '#F59E0B' : 'transparent'} />
          </TouchableOpacity>
          {doc.allowDownload ? (
            <TouchableOpacity onPress={save} disabled={saving} style={s.dl}>
              {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Download size={16} color="#FFFFFF" />}
              <Text style={s.dlText}>Download</Text>
            </TouchableOpacity>
          ) : (
            <View style={s.viewOnly}><Lock size={12} color="#B45309" /><Text style={s.viewOnlyText}>View only</Text></View>
          )}
        </View>
      )}
      <View style={s.body}>
        {error ? <Text style={s.msg}>{error}</Text>
          : !shown ? <ActivityIndicator style={s.loader} color={theme.colors.primary} />
          : shown.kind === 'pdf' ? <WebView originWhitelist={['*']} source={{ html: pdfPage(shown.base64) }} style={s.flex} />
          : shown.kind === 'html' ? <WebView originWhitelist={['*']} source={{ html: shown.html }} style={s.flex} />
          : shown.kind === 'image' ? (
            <ScrollView contentContainerStyle={s.imgWrap} maximumZoomScale={4} minimumZoomScale={1} centerContent>
              <Image source={{ uri: shown.uri }} style={s.img} resizeMode="contain" />
            </ScrollView>
          ) : (
            <View style={s.none}>
              {doc && <FileIcon type={doc.fileType} size={28} />}
              <Text style={s.msg}>This file can't be previewed on the phone.</Text>
              <Text style={s.sub}>{doc?.allowDownload ? 'Tap Download to open it in another app.' : 'Open it on MIRA on a computer.'}</Text>
              {doc?.allowDownload && (
                <TouchableOpacity onPress={save} disabled={saving} style={s.dlBig} activeOpacity={0.85}>
                  {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Download size={18} color="#FFFFFF" />}
                  <Text style={s.dlBigText}>{saving ? 'Downloading…' : `Download${doc.version?.fileName?.includes('.') ? ` .${doc.version.fileName.split('.').pop()!.toUpperCase()}` : ''}`}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
      </View>
      {doc?.description ? <Text style={s.desc} numberOfLines={3}>{doc.description}</Text> : null}

      <Modal visible={aiOpen} transparent animationType="slide" onRequestClose={() => setAiOpen(false)}>
        <TouchableOpacity style={s.aiBackdrop} activeOpacity={1} onPress={() => setAiOpen(false)} />
        <View style={s.aiSheet}>
          <View style={s.aiHead}>
            <Sparkles size={18} color="#6D28D9" />
            <Text style={s.aiTitle}>AI summary</Text>
            {ai && !aiBusy && <TouchableOpacity onPress={refreshAi} hitSlop={8}><Text style={s.aiRe}>Refresh</Text></TouchableOpacity>}
            <TouchableOpacity onPress={() => setAiOpen(false)} hitSlop={10}><X size={20} color="#64748B" /></TouchableOpacity>
          </View>
          <ScrollView style={{ maxHeight: 460 }}>
            {aiBusy ? (
              <View style={{ gap: 10 }}>
                {[100, 88, 70].map((w) => <View key={w} style={[s.aiSk, { width: `${w}%` }]} />)}
                <Text style={s.aiNote}>Reading the file…</Text>
              </View>
            ) : aiErr ? <Text style={s.aiErr}>{aiErr}</Text> : ai ? (
              <>
                {ai.summary.points.map((p, i) => (
                  <View key={i} style={s.aiRow}><View style={s.aiDot} /><Text style={s.aiText}>{p}</Text></View>
                ))}
                {ai.summary.actions?.length ? <Text style={s.aiSub}>Action items</Text> : null}
                {ai.summary.actions?.map((a, i) => (
                  <View key={`a${i}`} style={s.aiRow}><View style={s.aiBox} /><Text style={s.aiText}>{a}</Text></View>
                ))}
                <Text style={s.aiNote}>Made by AI from {ai.summary.fromImage ? 'the picture in ' : ''}version {ai.versionNo}{ai.summary.partial ? ' (first part of a long file)' : ''}. Check the file for anything important.</Text>
              </>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
    </AppScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  barText: { flex: 1, fontSize: 13, color: '#475569' },
  barBtn: { padding: 4 },
  dl: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: theme.colors.primary, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  dlText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  viewOnly: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FEF3C7', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  viewOnlyText: { fontSize: 12, color: '#B45309', fontWeight: '600' },
  body: { flex: 1, backgroundColor: '#E2E8F0' },
  loader: { marginTop: 60 },
  imgWrap: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  img: { width: '100%', height: 600 },
  none: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  msg: { fontSize: 15, color: '#334155', textAlign: 'center', marginTop: 40, fontWeight: '600' },
  sub: { fontSize: 13, color: '#64748B', textAlign: 'center' },
  aiChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#F5F3FF', borderRadius: 999, paddingHorizontal: 10, height: 30, marginLeft: 4 },
  aiChipText: { fontSize: 13, fontWeight: '600', color: '#6D28D9' },
  aiBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  aiSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  aiHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  aiTitle: { flex: 1, fontSize: 16, fontWeight: '700', color: '#0F172A' },
  aiRe: { fontSize: 13, fontWeight: '600', color: '#1D6FE0', marginRight: 8 },
  aiSk: { height: 12, borderRadius: 6, backgroundColor: '#EDE9FE' },
  aiRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  aiDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#7C3AED', marginTop: 8 },
  aiBox: { width: 12, height: 12, borderRadius: 3, borderWidth: 1.5, borderColor: '#7C3AED', marginTop: 4 },
  aiText: { flex: 1, fontSize: 14, lineHeight: 21, color: '#1E293B' },
  aiSub: { fontSize: 13, fontWeight: '700', color: '#475569', marginTop: 6, marginBottom: 8 },
  aiNote: { fontSize: 12, color: '#94A3B8', marginTop: 8 },
  aiErr: { fontSize: 14, color: '#B91C1C' },
  dlBig: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#1D6FE0', borderRadius: 14, paddingHorizontal: 22, height: 48, marginTop: 16 },
  dlBigText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  desc: { fontSize: 13, color: '#475569', padding: 16, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E2E8F0' },
});
