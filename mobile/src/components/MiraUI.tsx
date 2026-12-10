/**
 * MIRA UI kit, matching the Figma "MIRA mobile" design (Dec 2026).
 *
 * Screen pattern:
 *   <MiraScreen>
 *     <HeroHeader title="Casual leave" subtitle="15 – 17 Dec" onBack={...} pill="Pending" />
 *     <HeroOverlap>            ← pulls the first card up over the blue header
 *       <FloatCard>...</FloatCard>
 *     </HeroOverlap>
 *     ...more cards
 *   </MiraScreen>
 */
import React from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, ViewStyle, StyleProp, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Check, Info, LucideIcon } from 'lucide-react-native';
import GradientBg from './GradientBg';
import { colors, status as statusTones } from '../theme/ds';

export type Tone = keyof typeof statusTones;

const OVERLAP = 56;

/* ---------- Screen shell ---------- */

export function MiraScreen({ children, scroll = true, footer, contentStyle }: {
  children: React.ReactNode;
  scroll?: boolean;
  /** Sticky bottom area, e.g. action buttons. */
  footer?: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  const body = scroll ? (
    <ScrollView
      style={s.page}
      contentContainerStyle={[{ paddingBottom: footer ? 24 : 110 }, contentStyle]}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : <View style={[s.page, contentStyle]}>{children}</View>;
  return (
    <View style={s.page}>
      {body}
      {!!footer && <View style={[s.footer, { paddingBottom: 12 + insets.bottom }]}>{footer}</View>}
    </View>
  );
}

/* ---------- Blue header ---------- */

export function HeroHeader({
  title, subtitle, onBack, backLabel = 'Back', pill, pillIcon: PillIcon, onPillPress, pillSolid,
  right, colorsOverride, overlap = true, children,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  pill?: string;
  pillIcon?: LucideIcon;
  onPillPress?: () => void;
  /** White pill with blue text, for actions like "+ New ticket". */
  pillSolid?: boolean;
  right?: React.ReactNode;
  /** e.g. ['#7C3AED', '#6D28D9', '#4C1D95'] for kudos, slate for offline. */
  colorsOverride?: [string, string, string];
  /** Leave room at the bottom for a HeroOverlap card. */
  overlap?: boolean;
  children?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const PillWrap: any = onPillPress ? TouchableOpacity : View;
  return (
    <View style={[s.hero, { paddingTop: insets.top + 16, paddingBottom: overlap ? OVERLAP + 24 : 24 }]}>
      <GradientBg
        from={colorsOverride?.[0]} via={colorsOverride?.[1]} to={colorsOverride?.[2]}
      />
      <View style={s.heroTop}>
        {onBack ? (
          <TouchableOpacity onPress={onBack} style={s.back} hitSlop={12}>
            <ChevronLeft size={18} color="#DBEAFE" />
            <Text style={s.backText}>{backLabel}</Text>
          </TouchableOpacity>
        ) : <View />}
        {right ?? (!!pill && (
          <PillWrap onPress={onPillPress} style={[s.pill, pillSolid && s.pillSolid]}>
            {!!PillIcon && <PillIcon size={12} color={pillSolid ? colors.primary : '#FFFFFF'} />}
            <Text style={[s.pillText, pillSolid && { color: colors.primary }]}>{pill}</Text>
          </PillWrap>
        ))}
      </View>
      <Text style={s.heroTitle}>{title}</Text>
      {!!subtitle && <Text style={s.heroSub}>{subtitle}</Text>}
      {children}
    </View>
  );
}

/** Pulls its children up over the bottom of a HeroHeader. */
export function HeroOverlap({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.overlap, style]}>{children}</View>;
}

/** Page padding for content under the header. */
export function Section({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.section, style]}>{children}</View>;
}

/* ---------- Cards ---------- */

export function FloatCard({ children, style, raised = true, onPress }: {
  children: React.ReactNode; style?: StyleProp<ViewStyle>; raised?: boolean; onPress?: () => void;
}) {
  const Wrap: any = onPress ? TouchableOpacity : View;
  return <Wrap activeOpacity={0.85} onPress={onPress} style={[s.card, raised && s.cardRaised, style]}>{children}</Wrap>;
}

export function CardTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={s.rowBetween}>
      <Text style={s.cardTitle}>{children}</Text>
      {right}
    </View>
  );
}

export function IconTile({ icon: Icon, tone = 'info', size = 40, color, bg }: {
  icon: LucideIcon; tone?: Tone | 'primary'; size?: number; color?: string; bg?: string;
}) {
  const t = tone === 'primary' ? { fg: colors.primary, bg: colors.primarySoft } : statusTones[tone];
  return (
    <View style={[s.tile, { width: size, height: size, borderRadius: size * 0.32, backgroundColor: bg ?? t.bg }]}>
      <Icon size={Math.round(size * 0.5)} color={color ?? t.fg} />
    </View>
  );
}

/** Icon tile + title + subtitle + optional right element. */
export function ListRow({ icon, tone, title, subtitle, right, onPress, divider }: {
  icon?: LucideIcon; tone?: Tone | 'primary'; title: string; subtitle?: string;
  right?: React.ReactNode; onPress?: () => void; divider?: boolean;
}) {
  const Wrap: any = onPress ? TouchableOpacity : View;
  return (
    <Wrap onPress={onPress} style={[s.listRow, divider && s.divider]}>
      {!!icon && <IconTile icon={icon} tone={tone} size={36} />}
      <View style={s.flex}>
        <Text style={s.rowTitle}>{title}</Text>
        {!!subtitle && <Text style={s.rowSub}>{subtitle}</Text>}
      </View>
      {right}
    </Wrap>
  );
}

/* ---------- Status ---------- */

export function StatusChip({ label, tone = 'neutral', icon: Icon }: { label: string; tone?: Tone; icon?: LucideIcon }) {
  const t = statusTones[tone];
  return (
    <View style={[s.chip, { backgroundColor: t.bg, borderColor: t.border }]}>
      {!!Icon && <Icon size={12} color={t.strong} />}
      <Text style={[s.chipText, { color: t.strong }]}>{label}</Text>
    </View>
  );
}

export function StatRow({ items }: { items: { value: string | number; label: string; color?: string }[] }) {
  return (
    <View style={s.statRow}>
      {items.map((it, i) => (
        <View key={it.label} style={[s.statCol, i > 0 && s.statDivider]}>
          <Text style={[s.statValue, it.color ? { color: it.color } : null]}>{it.value}</Text>
          <Text style={s.statLabel}>{it.label}</Text>
        </View>
      ))}
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange, floating }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void;
  /** White bar with shadow (sits on the page or over the hero). */
  floating?: boolean;
}) {
  return (
    <View style={[s.seg, floating && s.segFloating]}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <TouchableOpacity key={o.value} onPress={() => onChange(o.value)} style={[s.segItem, on && s.segOn]}>
            <Text style={[s.segText, on && s.segTextOn]}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function ProgressBar({ value, color = colors.primary, track = colors.borderSoft, height = 6 }: {
  value: number; color?: string; track?: string; height?: number;
}) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View style={{ height, borderRadius: height, backgroundColor: track, overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height, borderRadius: height, backgroundColor: color }} />
    </View>
  );
}

export type TimelineStep = { title: string; subtitle?: string; state: 'done' | 'current' | 'next' };

export function Timeline({ steps, doneColor = statusTones.success.fg }: { steps: TimelineStep[]; doneColor?: string }) {
  return (
    <View>
      {steps.map((st, i) => {
        const last = i === steps.length - 1;
        return (
          <View key={st.title + i} style={s.tlRow}>
            <View style={s.tlRail}>
              <View style={[
                s.tlDot,
                st.state === 'done' && { backgroundColor: doneColor },
                st.state === 'current' && s.tlDotCurrent,
              ]}>
                {st.state === 'done' && <Check size={13} color="#FFFFFF" strokeWidth={3} />}
              </View>
              {!last && <View style={[s.tlLine, st.state === 'done' && { backgroundColor: doneColor, opacity: 0.45 }]} />}
            </View>
            <View style={[s.flex, !last && { paddingBottom: 16 }]}>
              <Text style={[s.rowTitle, st.state === 'next' && { color: colors.textFaint }]}>{st.title}</Text>
              {!!st.subtitle && <Text style={s.rowSub}>{st.subtitle}</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/* ---------- Notes, empty, buttons ---------- */

export function Note({ text, title, tone = 'info', icon: Icon = Info }: {
  text: string; title?: string; tone?: Tone | 'primary'; icon?: LucideIcon;
}) {
  const t = tone === 'primary'
    ? { fg: colors.primary, strong: '#1E3A8A', bg: colors.primarySoft }
    : statusTones[tone];
  return (
    <View style={[s.note, { backgroundColor: t.bg }]}>
      <Icon size={18} color={t.fg} />
      <View style={s.flex}>
        {!!title && <Text style={s.rowTitle}>{title}</Text>}
        <Text style={[s.noteText, { color: t.strong }]}>{text}</Text>
      </View>
    </View>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: {
  icon: LucideIcon; title: string; text?: string; action?: React.ReactNode;
}) {
  return (
    <View style={s.empty}>
      <View style={s.emptyHalo}>
        <View style={s.emptyInner}><Icon size={40} color={colors.primary} /></View>
        <View style={[s.confetti, { left: 6, top: 20, width: 14, height: 14, backgroundColor: '#A78BFA' }]} />
        <View style={[s.confetti, { right: 10, top: 14, width: 10, height: 10, backgroundColor: '#34D399' }]} />
        <View style={[s.confetti, { right: 4, bottom: 18, width: 16, height: 16, backgroundColor: '#FBBF24' }]} />
      </View>
      <Text style={s.emptyTitle}>{title}</Text>
      {!!text && <Text style={s.emptyText}>{text}</Text>}
      {action}
    </View>
  );
}

export function MiraButton({ label, onPress, kind = 'primary', icon: Icon, loading, disabled, style }: {
  label: string; onPress?: () => void; kind?: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon?: LucideIcon; loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const k = BTN[kind];
  return (
    <TouchableOpacity
      onPress={onPress} disabled={disabled || loading} activeOpacity={0.85}
      style={[s.btn, { backgroundColor: k.bg, borderColor: k.border }, (disabled || loading) && { opacity: 0.6 }, style]}
    >
      {loading ? <ActivityIndicator color={k.fg} /> : (
        <>
          {!!Icon && <Icon size={18} color={k.fg} />}
          <Text style={[s.btnText, { color: k.fg }]}>{label}</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

const BTN = {
  primary: { bg: colors.primary, fg: '#FFFFFF', border: colors.primary },
  secondary: { bg: colors.primarySoft, fg: colors.primary, border: colors.primarySoft },
  danger: { bg: '#DC2626', fg: '#FFFFFF', border: '#DC2626' },
  ghost: { bg: '#FFFFFF', fg: colors.textBody, border: colors.border },
};

const s = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.bg },
  footer: {
    flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 12,
    backgroundColor: colors.bg, borderTopWidth: 1, borderTopColor: colors.borderSoft,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },

  hero: {
    paddingHorizontal: 24, borderBottomLeftRadius: 28, borderBottomRightRadius: 28,
    overflow: 'hidden', backgroundColor: colors.heroVia,
  },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 28, marginBottom: 12 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  backText: { color: '#DBEAFE', fontSize: 14, fontWeight: '600' },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.16)',
  },
  pillSolid: { backgroundColor: '#FFFFFF' },
  pillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  heroTitle: { color: '#FFFFFF', fontSize: 27, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { color: '#DBEAFE', fontSize: 15, fontWeight: '500', marginTop: 6, lineHeight: 21 },

  overlap: { marginTop: -OVERLAP, paddingHorizontal: 20, gap: 14 },
  section: { paddingHorizontal: 20, gap: 14, marginTop: 14 },

  card: {
    backgroundColor: colors.card, borderRadius: 20, padding: 20, gap: 14,
    borderWidth: 1, borderColor: colors.border,
  },
  cardRaised: {
    shadowColor: colors.shadow, shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.08,
    shadowRadius: 24, elevation: 6,
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  tile: { alignItems: 'center', justifyContent: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.borderSoft },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.text },
  rowSub: { fontSize: 12, color: colors.textMuted, marginTop: 2, lineHeight: 16 },

  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 999, borderWidth: 1, alignSelf: 'flex-start',
  },
  chipText: { fontSize: 11, fontWeight: '700' },

  statRow: { flexDirection: 'row' },
  statCol: { flex: 1, alignItems: 'center' },
  statDivider: { borderLeftWidth: 1, borderLeftColor: colors.borderSoft },
  statValue: { fontSize: 20, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 12, color: colors.textMuted, marginTop: 2 },

  seg: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: colors.track },
  segFloating: {
    backgroundColor: '#FFFFFF', shadowColor: colors.shadow, shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08, shadowRadius: 20, elevation: 4,
  },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10 },
  segOn: { backgroundColor: colors.primary },
  segText: { fontSize: 12.5, fontWeight: '600', color: colors.textSecondary },
  segTextOn: { color: '#FFFFFF', fontWeight: '700' },

  tlRow: { flexDirection: 'row', gap: 12 },
  tlRail: { alignItems: 'center', width: 24 },
  tlDot: {
    width: 24, height: 24, borderRadius: 12, backgroundColor: colors.borderSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  tlDotCurrent: { backgroundColor: '#FEF3C7', borderWidth: 2, borderColor: '#F59E0B' },
  tlLine: { flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 2 },

  note: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: 14, alignItems: 'flex-start' },
  noteText: { fontSize: 12, lineHeight: 17, flex: 1 },

  empty: { alignItems: 'center', paddingTop: 40, paddingBottom: 16, paddingHorizontal: 12, gap: 10 },
  emptyHalo: {
    width: 136, height: 136, borderRadius: 68, backgroundColor: colors.primarySoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: 8,
  },
  emptyInner: {
    width: 88, height: 88, borderRadius: 44, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center',
    shadowColor: colors.shadow, shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.08, shadowRadius: 16, elevation: 4,
  },
  confetti: { position: 'absolute', borderRadius: 99 },
  emptyTitle: { fontSize: 20, fontWeight: '800', color: colors.text, textAlign: 'center' },
  emptyText: { fontSize: 15, color: colors.textMuted, textAlign: 'center', lineHeight: 21, marginBottom: 6 },

  btn: {
    flex: 1, minHeight: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  btnText: { fontSize: 15, fontWeight: '700' },
});
