import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView, ActivityIndicator, Image, FlatList } from 'react-native';
import { WebView } from 'react-native-webview';
import { useFocusEffect } from '@react-navigation/native';
import { Search, X, ChevronLeft, ChevronRight, MapPin, Clock, Route as RouteIcon, Timer, WifiOff, Flag, LogIn, LogOut, RefreshCw } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';

/**
 * 11 Dec 2026: Field visit live map (Finance / Super Admin), matching the web:
 * everyone's Delhi NCR journey on one map, the path each phone recorded, the
 * site with its clock-in circle; filter by day, name/site and stage; tap a
 * person for their timeline. Today refreshes every 30 s.
 */
type Stage = 'TRAVELLING' | 'ON_SITE' | 'RETURNING' | 'DONE';
interface Journey {
  attendanceId: number; stage: Stage;
  employee: { id: number; firstName: string; lastName?: string | null; avatarUrl?: string | null; employeeCode?: string | null; designation?: { name: string } | null; department?: { name: string } | null };
  request: { id: number; requestNumber: string; location: string; latitude: number; longitude: number; geofenceRadiusM: number };
  startedAt: string | null; endedAt: string | null; clockInTime: string | null; clockOutTime: string | null; trackedKm: number | null;
  start: { lat: number; lng: number } | null; end: { lat: number; lng: number } | null; position: { lat: number; lng: number } | null;
  lastSeenMinutes: number | null; toSiteKm: number | null; clockInDistanceKm?: number | null; durationMinutes?: number | null;
  gap?: { from: string; to: string; minutes: number } | null; route: number[][];
}
const STAGE: Record<Stage, { label: string; color: string; bg: string }> = {
  TRAVELLING: { label: 'Travelling', color: '#1373E5', bg: '#EFF6FF' },
  ON_SITE: { label: 'On site', color: '#047857', bg: '#ECFDF5' },
  RETURNING: { label: 'Returning', color: '#B45309', bg: '#FFFBEB' },
  DONE: { label: 'Journey ended', color: '#64748B', bg: '#F1F5F9' },
};
const REFRESH_MS = 30_000;
const QUIET_AFTER_MIN = 5;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const time = (v: string | null) => (v ? new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—');
const dur = (m?: number | null) => (m == null ? '—' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
const nameOf = (j: Journey) => `${j.employee.firstName} ${j.employee.lastName || ''}`.trim();
const initials = (j: Journey) => ((j.employee.firstName?.[0] || '') + (j.employee.lastName?.[0] || '')).toUpperCase();
const seen = (m: number | null) => (m == null ? 'no position yet' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`);

const HTML = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"/>
<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"></script>
<style>html,body,#map{margin:0;height:100%;background:#F1F5F9}.p{width:30px;height:30px;border-radius:50%;border:3px solid;background:#fff;display:flex;align-items:center;justify-content:center;font:700 11px sans-serif;color:#0F172A;overflow:hidden;box-shadow:0 2px 6px rgba(15,23,42,.3)}.p img{width:100%;height:100%;object-fit:cover}.d{width:11px;height:11px;border-radius:50%;border:2px solid #fff}.leaflet-control-attribution{font-size:9px}</style>
</head><body><div id="map"></div><script>
var map=L.map('map',{zoomControl:false}).setView([28.6139,77.2090],10);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
var layer=L.layerGroup().addTo(map),fitted=false;
window.update=function(d){layer.clearLayers();var all=[];
 d.rows.forEach(function(j){var on=d.sel==null||d.sel===j.id;var o=on?1:.25;
  if(j.route.length>1){L.polyline(j.route,{color:j.color,weight:on?5:3,opacity:.85*o}).addTo(layer);}
  L.circle([j.site[0],j.site[1]],{radius:j.r||100,color:'#0F172A',weight:1,fillColor:'#1373E5',fillOpacity:.06*o,opacity:o}).addTo(layer);
  if(j.start)L.marker(j.start,{opacity:o,icon:L.divIcon({className:'',html:'<div class="d" style="background:#10B981"></div>',iconSize:[11,11],iconAnchor:[6,6]})}).addTo(layer);
  if(j.end)L.marker(j.end,{opacity:o,icon:L.divIcon({className:'',html:'<div class="d" style="background:#EF4444"></div>',iconSize:[11,11],iconAnchor:[6,6]})}).addTo(layer);
  if(j.pos){var m=L.marker(j.pos,{opacity:o,zIndexOffset:on?1000:0,icon:L.divIcon({className:'',html:'<div class="p" style="border-color:'+j.color+'">'+(j.av?'<img src="'+j.av+'">':j.ini)+'</div>',iconSize:[30,30],iconAnchor:[15,15]})}).addTo(layer);
   m.on('click',function(){window.ReactNativeWebView.postMessage(String(j.id));});}
  if(on){all=all.concat(j.route);all.push(j.site);if(j.pos)all.push(j.pos);}
 });
 if(all.length&&(!fitted||d.refit)){map.fitBounds(L.latLngBounds(all),{padding:[40,40],maxZoom:16});fitted=true;}
};true;</script></body></html>`;

export default function LiveJourneysScreen() {
  const [rows, setRows] = useState<Journey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState(ymd(new Date()));
  const [q, setQ] = useState('');
  const [stage, setStage] = useState<Stage | 'ALL'>('ALL');
  const [sel, setSel] = useState<number | null>(null);
  const [refit, setRefit] = useState(0);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [ready, setReady] = useState(false);
  const web = useRef<React.ComponentRef<typeof WebView>>(null);
  const isToday = date === ymd(new Date());

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get(`/travel-allowance/live${isToday ? '' : `?date=${date}`}`);
      setRows(data || []); setError(null); setUpdated(new Date());
    } catch (e: any) {
      setError(e?.response?.status === 403 ? 'Only Finance and the Super Admin can see live journeys.' : e?.response?.data?.message || 'Could not load journeys.');
    } finally { setLoading(false); }
  }, [date, isToday]);
  useFocusEffect(useCallback(() => {
    load();
    if (!isToday) return undefined;
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [load, isToday]));

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((j) => (stage === 'ALL' || j.stage === stage) && (!s || `${nameOf(j)} ${j.employee.employeeCode || ''} ${j.request.location} ${j.request.requestNumber}`.toLowerCase().includes(s)));
  }, [rows, q, stage]);
  const selected = rows.find((j) => j.attendanceId === sel) || null;

  useEffect(() => {
    if (!ready) return;
    const payload = {
      sel, refit: refit > 0,
      rows: shown.map((j) => ({
        id: j.attendanceId, color: STAGE[j.stage].color, route: j.route || [], site: [j.request.latitude, j.request.longitude], r: j.request.geofenceRadiusM,
        start: j.start ? [j.start.lat, j.start.lng] : null, end: j.end ? [j.end.lat, j.end.lng] : null, pos: j.position ? [j.position.lat, j.position.lng] : null,
        av: j.employee.avatarUrl || null, ini: initials(j),
      })),
    };
    web.current?.injectJavaScript(`window.update && window.update(${JSON.stringify(payload)}); true;`);
  }, [ready, shown, sel, refit]);

  const pick = (id: number | null) => { setSel((cur) => (cur === id ? null : id)); setRefit((n) => n + 1); };
  const shift = (days: number) => {
    const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() + days);
    const v = ymd(d); if (v > ymd(new Date())) return;
    setDate(v); setSel(null); setLoading(true); setRefit((n) => n + 1);
  };
  const count = (st: Stage) => rows.filter((j) => j.stage === st).length;

  const Card = ({ j }: { j: Journey }) => {
    const t = STAGE[j.stage];
    const quiet = isToday && j.stage !== 'DONE' && (j.lastSeenMinutes ?? 0) > QUIET_AFTER_MIN;
    return (
      <TouchableOpacity style={[s.card, sel === j.attendanceId && { borderColor: t.color, borderWidth: 1.5 }]} onPress={() => pick(j.attendanceId)} activeOpacity={0.85}>
        <View style={[s.bar, { backgroundColor: t.color }]} />
        <View style={s.row}>
          {j.employee.avatarUrl ? <Image source={{ uri: j.employee.avatarUrl }} style={[s.av, { borderColor: t.color }]} /> : <View style={[s.av, { borderColor: t.color }]}><Text style={s.avText}>{initials(j)}</Text></View>}
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{nameOf(j)}</Text>
            <Text style={s.sub} numberOfLines={1}>{j.employee.designation?.name || j.employee.department?.name || j.employee.employeeCode || ''}</Text>
          </View>
          <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.color }]}>{t.label}</Text></View>
        </View>
        <View style={s.line}><MapPin size={13} color="#64748B" /><Text style={s.sub} numberOfLines={1}>{j.request.location}</Text></View>
        <View style={s.meta}>
          <View style={s.line}><Clock size={12} color="#64748B" /><Text style={s.sub}>{time(j.startedAt)}</Text></View>
          <View style={s.line}><RouteIcon size={12} color="#64748B" /><Text style={s.sub}>{j.trackedKm ?? 0} km</Text></View>
          <View style={s.line}><Timer size={12} color="#64748B" /><Text style={s.sub}>{dur(j.durationMinutes)}</Text></View>
          {j.toSiteKm != null && j.stage === 'TRAVELLING' && <Text style={[s.sub, { color: '#1373E5', fontWeight: '700' }]}>{j.toSiteKm} km to site</Text>}
        </View>
        {!!j.gap && <View style={s.line}><WifiOff size={12} color="#B45309" /><Text style={[s.sub, { color: '#B45309' }]}>Route incomplete: nothing recorded {time(j.gap.from)} – {time(j.gap.to)}</Text></View>}
        {isToday && j.stage !== 'DONE' && (
          <View style={s.line}>
            {quiet ? <WifiOff size={12} color="#B91C1C" /> : <View style={s.pulse} />}
            <Text style={[s.sub, quiet && { color: '#B91C1C', fontWeight: '600' }]}>{quiet ? `No update for ${seen(j.lastSeenMinutes)}` : `Updated ${seen(j.lastSeenMinutes)}`}</Text>
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading || error ? [] : shown}
        keyExtractor={(j) => String(j.attendanceId)}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <>
            <BlueHeader back title="Live field visits" subtitle={`${rows.length} journey${rows.length === 1 ? '' : 's'}${isToday ? ' today' : ''}${updated && isToday ? ` · updated ${updated.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''}`} bleed={16} />
            <View style={[s.box, { marginTop: -HEADER_OVERLAP }]}>
              <View style={s.dateRow}>
                <TouchableOpacity style={s.icon} onPress={() => shift(-1)}><ChevronLeft size={18} color="#0F172A" /></TouchableOpacity>
                <Text style={s.date}>{isToday ? 'Today · live' : new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</Text>
                <TouchableOpacity style={[s.icon, isToday && { opacity: 0.3 }]} disabled={isToday} onPress={() => shift(1)}><ChevronRight size={18} color="#0F172A" /></TouchableOpacity>
                {!isToday && <TouchableOpacity onPress={() => { setDate(ymd(new Date())); setLoading(true); setSel(null); }}><Text style={s.link}>Today</Text></TouchableOpacity>}
                <TouchableOpacity style={s.icon} onPress={load}><RefreshCw size={16} color="#1373E5" /></TouchableOpacity>
              </View>
              <View style={s.mapWrap}>
                <WebView ref={web} originWhitelist={['*']} source={{ html: HTML, baseUrl: 'https://mira.ces-pl.com' }} onLoadEnd={() => setReady(true)}
                  onMessage={(e: any) => pick(Number(e.nativeEvent.data))} javaScriptEnabled style={{ flex: 1, backgroundColor: 'transparent' }} nestedScrollEnabled />
              </View>
              <View style={s.legend}>
                {(['TRAVELLING', 'ON_SITE', 'RETURNING'] as Stage[]).map((k) => <View key={k} style={s.line}><View style={[s.dot, { backgroundColor: STAGE[k].color }]} /><Text style={s.legendText}>{STAGE[k].label}</Text></View>)}
                <View style={s.line}><View style={[s.dot, { backgroundColor: '#10B981' }]} /><Text style={s.legendText}>Start</Text></View>
                <View style={s.line}><View style={[s.dot, { backgroundColor: '#EF4444' }]} /><Text style={s.legendText}>End</Text></View>
              </View>
              {!!selected && (
                <View style={s.detail}>
                  <View style={s.row}>
                    <View style={{ flex: 1 }}><Text style={s.name}>{nameOf(selected)}</Text><Text style={s.sub}>{selected.request.requestNumber} · {selected.request.location}</Text></View>
                    <TouchableOpacity onPress={() => pick(null)}><X size={18} color="#475569" /></TouchableOpacity>
                  </View>
                  <View style={s.stats}>
                    <View style={s.stat}><Text style={s.statNum}>{selected.trackedKm ?? 0} km</Text><Text style={s.sub}>travelled</Text></View>
                    <View style={s.stat}><Text style={s.statNum}>{dur(selected.durationMinutes)}</Text><Text style={s.sub}>journey</Text></View>
                    <View style={s.stat}><Text style={s.statNum}>{selected.route.length}</Text><Text style={s.sub}>points</Text></View>
                  </View>
                  {!!selected.gap && <Text style={[s.sub, { color: '#B45309', marginTop: 8 }]}>No route recorded from {time(selected.gap.from)} to {time(selected.gap.to)} ({dur(selected.gap.minutes)}). The phone stopped recording, so km travelled is too low; the claim is paid on road distance.</Text>}
                  {([
                    [Flag, 'Started journey', selected.startedAt],
                    [LogIn, `Clocked in at site${selected.clockInDistanceKm != null ? ` (${Math.round(selected.clockInDistanceKm * 1000)} m away)` : ''}`, selected.clockInTime],
                    [LogOut, 'Left site', selected.clockOutTime],
                    [Flag, 'Ended journey', selected.endedAt],
                  ] as const).map(([Ico, label, at]) => (
                    <View key={label} style={s.tl}>
                      <Ico size={14} color={at ? '#047857' : '#CBD5E1'} />
                      <Text style={[s.tlText, !at && { color: '#94A3B8' }]}>{label}</Text>
                      <Text style={s.tlTime}>{time(at)}</Text>
                    </View>
                  ))}
                </View>
              )}
              <View style={s.search}>
                <Search size={16} color="#94A3B8" />
                <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search person or site" placeholderTextColor="#94A3B8" />
                {!!q && <TouchableOpacity onPress={() => setQ('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {(['ALL', 'TRAVELLING', 'ON_SITE', 'RETURNING', 'DONE'] as const).map((k) => (
                  <TouchableOpacity key={k} style={[s.chip, stage === k && s.chipOn]} onPress={() => setStage(k)}>
                    <Text style={[s.chipText, stage === k && s.chipTextOn]}>{k === 'ALL' ? `All ${rows.length}` : `${STAGE[k].label} ${count(k)}`}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
            {loading && <ActivityIndicator style={{ marginTop: 24 }} color="#1373E5" />}
            {!!error && <Text style={[s.empty, { color: '#B91C1C' }]}>{error}</Text>}
          </>
        }
        renderItem={({ item }) => <Card j={item} />}
        ListEmptyComponent={loading || error ? undefined : <Text style={s.empty}>{rows.length ? 'No one matches.' : isToday ? 'No one is on a Delhi NCR journey today.' : 'No journeys on this day.'}</Text>}
      />
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  box: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10, marginBottom: 4 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  date: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '700', color: '#0F172A' },
  icon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  link: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  mapWrap: { height: 340, borderRadius: 14, overflow: 'hidden', backgroundColor: '#F1F5F9' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  legendText: { fontSize: 11, color: '#64748B' },
  dot: { width: 9, height: 9, borderRadius: 5 },
  detail: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, padding: 12, backgroundColor: '#F8FAFC' },
  stats: { flexDirection: 'row', gap: 6, marginTop: 10 },
  stat: { flex: 1, alignItems: 'center', backgroundColor: '#FFF', borderRadius: 10, paddingVertical: 8 },
  statNum: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  tl: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  tlText: { flex: 1, fontSize: 13, color: '#0F172A' },
  tlTime: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  card: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, paddingLeft: 16, gap: 6, overflow: 'hidden' },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  av: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  avText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  pulse: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#22C55E' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingVertical: 30, paddingHorizontal: 20 },
});
