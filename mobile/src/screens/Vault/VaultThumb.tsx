import React, { useEffect, useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { apiClient, API_URL } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';
import type { VaultFileType } from '../../api/vaultService';
import { PulseSkeleton } from '../../components/SharedUI';

/**
 * Card preview, like the web Vault's grid cards: the picture itself, the first
 * lines of a Word file, the top of a sheet, or page 1 of a PDF. Uses the same
 * passive endpoints as the web (they do not count as an open). View-only files
 * come back with the reader's name stamped on them.
 */
type Thumb =
  | { kind: 'icon' }
  | { kind: 'image'; dataUrl: string }
  | { kind: 'stamped-pdf'; dataUrl: string }
  | { kind: 'docx'; lines: string[] }
  | { kind: 'xlsx'; sheetName?: string; rows: string[][] }
  | { kind: 'pdf'; b64: string };

const cache = new Map<number, Thumb>();

const pdfHtml = (b64: string) => `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;background:#fff;overflow:hidden}canvas{width:100%;display:block}</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script></head><body><canvas id="c"></canvas>
<script>(async function(){try{pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
var r=atob('${b64}'),u=new Uint8Array(r.length);for(var i=0;i<r.length;i++)u[i]=r.charCodeAt(i);
var pdf=await pdfjsLib.getDocument({data:u}).promise;var p=await pdf.getPage(1);var vp=p.getViewport({scale:1});
var sc=(window.innerWidth*2)/vp.width;var v=p.getViewport({scale:sc});var c=document.getElementById('c');c.width=v.width;c.height=v.height;
await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;}catch(e){}})();</script></body></html>`;

export default function VaultThumb({ id, fileType, fileName, height, children }: { id: number; fileType: VaultFileType; fileName?: string; height: number; children?: React.ReactNode }) {
  const [t, setT] = useState<Thumb | null>(cache.get(id) || null);

  useEffect(() => {
    if (cache.has(id)) return;
    let live = true;
    (async () => {
      let out: Thumb = { kind: 'icon' };
      try {
        if (fileType === 'pdf') {
          const token = useAuthStore.getState().token;
          const res = await ReactNativeBlobUtil.fetch('GET', `${API_URL}/vault/documents/${id}/pdf-thumb`, { Authorization: `Bearer ${token}` });
          if (res.info().status < 400) out = { kind: 'pdf', b64: res.base64() };
        } else {
          const r = await apiClient.get(`/vault/documents/${id}/thumbnail`);
          if (r.data?.kind) out = r.data;
        }
      } catch { /* falls back to the icon */ }
      cache.set(id, out);
      if (live) setT(out);
    })();
    return () => { live = false; };
  }, [id, fileType]);

  let body: React.ReactNode = null;
  if (!t) body = <PulseSkeleton style={StyleSheet.absoluteFill} />;
  else if (t.kind === 'image') body = <Image source={{ uri: t.dataUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />;
  else if (t.kind === 'pdf' || t.kind === 'stamped-pdf') {
    const b64 = t.kind === 'pdf' ? t.b64 : t.dataUrl.split(',')[1];
    body = (
      <View style={s.sheet} pointerEvents="none">
        <WebView originWhitelist={['*']} source={{ html: pdfHtml(b64) }} style={s.web} scrollEnabled={false} javaScriptEnabled />
      </View>
    );
  } else if (t.kind === 'docx') {
    body = (
      <View style={[s.sheet, s.page]}>
        {t.lines.slice(0, 9).map((l, i) => <Text key={i} style={[s.line, i === 0 && s.lineHead]} numberOfLines={1}>{l}</Text>)}
      </View>
    );
  } else if (t.kind === 'xlsx') {
    body = (
      <View style={[s.sheet, { padding: 0 }]}>
        {t.rows.slice(0, 7).map((row, i) => (
          <View key={i} style={[s.row, i === 0 && s.rowHead]}>
            {row.slice(0, 4).map((c, j) => <Text key={j} style={s.cell} numberOfLines={1}>{c}</Text>)}
          </View>
        ))}
      </View>
    );
  }

  if (t && t.kind === 'icon') {
    // No picture of this file: show its icon with the extension, as on the web.
    const ext = fileName && fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
    const dl = fileType === 'archive' || ext === 'pcap' || ext === 'pcapng';
    return (
      <View>
        {children}
        {!!ext && (
          <View style={s.extWrap} pointerEvents="none">
            <Text style={s.ext}>.{ext.toUpperCase()}</Text>
            <Text style={s.extNote}>{dl ? 'Download to open' : 'No preview'}</Text>
          </View>
        )}
      </View>
    );
  }
  return <View style={[s.box, { height }]}>{body}</View>;
}

const s = StyleSheet.create({
  extWrap: { position: 'absolute', left: 0, right: 0, bottom: 10, alignItems: 'center', gap: 3 },
  ext: { fontSize: 12, fontWeight: '800', color: '#334155', backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden', letterSpacing: 0.3 },
  extNote: { fontSize: 10, color: '#64748B' },
  box: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEF2F7' },
  sheet: { position: 'absolute', top: 10, left: 12, right: 12, bottom: 0, backgroundColor: '#FFFFFF', borderTopLeftRadius: 6, borderTopRightRadius: 6, overflow: 'hidden', elevation: 1 },
  web: { flex: 1, backgroundColor: '#FFFFFF' },
  page: { paddingHorizontal: 10, paddingTop: 8 },
  line: { fontSize: 7.5, color: '#475569', lineHeight: 11 },
  lineHead: { fontSize: 9, fontWeight: '700', color: '#0F172A', marginBottom: 2 },
  row: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E2E8F0' },
  rowHead: { backgroundColor: '#DCFCE7' },
  cell: { flex: 1, fontSize: 7.5, color: '#334155', paddingHorizontal: 4, paddingVertical: 3, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: '#E2E8F0' },
});
