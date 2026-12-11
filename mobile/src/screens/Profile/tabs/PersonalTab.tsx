import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  LayoutAnimation,
  Platform,
  UIManager,
  Modal,
  Alert,
  Switch,
  ActivityIndicator,
} from 'react-native';
import {
  User,
  Phone,
  Briefcase,
  MapPin,
  Users,
  BookOpen,
  Heart,
  ChevronDown,
  ChevronUp,
  Calendar,
  Lock,
  X,
  CheckCircle2,
  Search,
} from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';
import { useAuthStore } from '../../../store/authStore';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// ─── Static option lists matching the CRM web ──────────────────────────────

const SALUTATIONS = [
  { label: 'Mr.', value: 'Mr' },
  { label: 'Mrs.', value: 'Mrs' },
  { label: 'Ms.', value: 'Ms' },
  { label: 'Dr.', value: 'Dr' },
];

const GENDERS = [
  { label: 'Male', value: 'Male' },
  { label: 'Female', value: 'Female' },
  { label: 'Other', value: 'Other' },
];

const MARITAL_STATUSES = [
  { label: 'Single', value: 'Single' },
  { label: 'Married', value: 'Married' },
  { label: 'Divorced', value: 'Divorced' },
  { label: 'Widowed', value: 'Widowed' },
];

const EDUCATION_LEVELS = [
  { label: 'High School', value: 'High School' },
  { label: 'Diploma', value: 'Diploma' },
  { label: "Bachelor's Degree", value: 'Bachelor' },
  { label: "Master's Degree", value: 'Master' },
  { label: 'Doctorate / PhD', value: 'Doctorate' },
  { label: 'Other', value: 'Other' },
];

const LANGUAGES = [
  { label: 'English', value: 'English' },
  { label: 'Hindi', value: 'Hindi' },
  { label: 'Spanish', value: 'Spanish' },
  { label: 'French', value: 'French' },
  { label: 'German', value: 'German' },
  { label: 'Arabic', value: 'Arabic' },
  { label: 'Chinese', value: 'Chinese' },
  { label: 'Portuguese', value: 'Portuguese' },
  { label: 'Russian', value: 'Russian' },
  { label: 'Japanese', value: 'Japanese' },
  { label: 'Korean', value: 'Korean' },
  { label: 'Italian', value: 'Italian' },
];

const COUNTRIES = [
  'Afghanistan','Albania','Algeria','Argentina','Australia','Austria','Azerbaijan',
  'Bangladesh','Belgium','Brazil','Cambodia','Canada','Chile','China','Colombia',
  'Croatia','Czech Republic','Denmark','Egypt','Ethiopia','Finland','France',
  'Germany','Ghana','Greece','Hungary','India','Indonesia','Iran','Iraq','Ireland',
  'Israel','Italy','Japan','Jordan','Kazakhstan','Kenya','South Korea','Kuwait',
  'Lebanon','Malaysia','Mexico','Morocco','Myanmar','Nepal','Netherlands',
  'New Zealand','Nigeria','Norway','Pakistan','Philippines','Poland','Portugal',
  'Qatar','Romania','Russia','Saudi Arabia','Singapore','South Africa','Spain',
  'Sri Lanka','Sweden','Switzerland','Tanzania','Thailand','Turkey','Uganda',
  'Ukraine','United Arab Emirates','United Kingdom','United States','Vietnam',
  'Zimbabwe',
].map(c => ({ label: c, value: c }));

// ─── DropdownPicker ─────────────────────────────────────────────────────────

interface DropdownPickerProps {
  label: string;
  value: string;
  options: { label: string; value: string }[];
  onSelect: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
}

const DropdownPicker: React.FC<DropdownPickerProps> = ({
  label,
  value,
  options,
  onSelect,
  placeholder = 'Select...',
  disabled = false,
  searchable = false,
}) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [query, setQuery] = useState('');

  const selectedOption = options.find(o => o.value === value);

  const filtered = useMemo(() => {
    if (!searchable || !query.trim()) return options;
    const q = query.toLowerCase();
    return options.filter(o => o.label.toLowerCase().includes(q));
  }, [options, query, searchable]);

  const handleOpen = () => {
    if (!disabled) {
      setQuery('');
      setModalVisible(true);
    }
  };

  return (
    <View style={styles.inputContainer}>
      <Text style={styles.label}>{label}</Text>
      <TouchableOpacity
        activeOpacity={0.7}
        style={[
          styles.dropdownButton,
          selectedOption && styles.dropdownButtonSelected,
          disabled && styles.dropdownDisabled,
        ]}
        onPress={handleOpen}
        disabled={disabled}
      >
        <Text
          style={[
            styles.dropdownText,
            !selectedOption && styles.dropdownPlaceholder,
            disabled && styles.dropdownDisabledText,
          ]}
          numberOfLines={1}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </Text>
        <ChevronDown size={17} color={selectedOption ? '#1373e5' : '#94A3B8'} />
      </TouchableOpacity>

      {modalVisible && (
        <Modal visible={modalVisible} transparent animationType="slide" onRequestClose={() => setModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableOpacity style={styles.modalDismissArea} activeOpacity={1} onPress={() => setModalVisible(false)} />
            <View style={styles.modalContent}>
              <View style={styles.modalDragHandle} />
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Select {label}</Text>
                <TouchableOpacity style={styles.closeBtn} onPress={() => setModalVisible(false)}>
                  <X size={20} color="#64748B" />
                </TouchableOpacity>
              </View>

              {searchable && (
                <View style={styles.searchRow}>
                  <Search size={16} color="#94A3B8" />
                  <TextInput
                    style={styles.searchInput}
                    value={query}
                    onChangeText={setQuery}
                    placeholder={`Search ${label.toLowerCase()}...`}
                    placeholderTextColor="#94A3B8"
                    autoFocus
                  />
                  {query.length > 0 && (
                    <TouchableOpacity onPress={() => setQuery('')}>
                      <X size={15} color="#94A3B8" />
                    </TouchableOpacity>
                  )}
                </View>
              )}

              <ScrollView
                contentContainerStyle={styles.optionsList}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {filtered.length === 0 ? (
                  <Text style={styles.emptyText}>No results for "{query}"</Text>
                ) : (
                  filtered.map((item, i) => {
                    const isSelected = item.value === value;
                    return (
                      <TouchableOpacity
                        key={`${item.value}-${i}`}
                        activeOpacity={0.7}
                        style={[styles.optionItem, isSelected && styles.optionItemSelected]}
                        onPress={() => {
                          onSelect(item.value);
                          setModalVisible(false);
                        }}
                      >
                        <Text style={[styles.optionText, isSelected && styles.selectedOptionText]}>
                          {item.label}
                        </Text>
                        {isSelected && <CheckCircle2 size={18} color="#1373e5" strokeWidth={2.5} />}
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
};

// ─── CollapsibleSection ─────────────────────────────────────────────────────

const CollapsibleSection = ({
  title,
  subtitle,
  icon: Icon,
  iconBg,
  iconColor,
  children,
  initiallyExpanded = false,
}: any) => {
  const [expanded, setExpanded] = useState(initiallyExpanded);

  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((v: boolean) => !v);
  };

  return (
    <View style={styles.card}>
      <TouchableOpacity activeOpacity={0.7} style={styles.cardHeader} onPress={toggle}>
        <View style={styles.headerLeft}>
          <View style={[styles.iconBox, { backgroundColor: iconBg || '#eff6ff' }]}>
            <Icon size={18} color={iconColor || '#1373e5'} />
          </View>
          <View style={styles.headerTitles}>
            <Text style={styles.cardTitle}>{title}</Text>
            {subtitle ? <Text style={styles.cardSubtitle}>{subtitle}</Text> : null}
          </View>
        </View>
        <View style={styles.chevronBox}>
          {expanded ? <ChevronUp size={18} color="#64748B" /> : <ChevronDown size={18} color="#64748B" />}
        </View>
      </TouchableOpacity>
      {expanded && <View style={styles.cardContent}>{children}</View>}
    </View>
  );
};

// ─── Field (generic text input) ─────────────────────────────────────────────
// Hoisted to module scope: if this were declared inside PersonalTab, every
// keystroke would re-create the function and React would remount the
// TextInput (new component identity), dropping focus and hiding the keyboard.

interface FieldProps {
  label: string;
  field: string;
  value: string;
  isOwner: boolean;
  onChangeValue: (field: string, value: string) => void;
  readOnly?: boolean;
  multiline?: boolean;
  placeholder?: string;
  keyboardType?: any;
}

const Field: React.FC<FieldProps> = ({
  label,
  field,
  value,
  isOwner,
  onChangeValue,
  readOnly = false,
  multiline = false,
  placeholder = '',
  keyboardType = 'default',
}) => {
  const { employeeId, canReveal } = React.useContext(RevealCtx);
  const [full, setFull] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setFull(null); }, [value, employeeId]);
  const masked = looksMasked(value);
  const reveal = async () => {
    if (!employeeId || busy) return;
    setBusy(true);
    try {
      const { data } = await apiClient.get('/privacy/unmask', { params: { employeeId, field } });
      setFull(data?.value || '');
    } catch (e: any) {
      Alert.alert('Could not show the number', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };
  return (
    <View style={styles.inputContainer}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        {masked && canReveal && (
          <TouchableOpacity onPress={() => (full != null ? setFull(null) : reveal())} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            {busy ? <ActivityIndicator size="small" color="#1373E5" /> : <Text style={styles.revealText}>{full != null ? 'Hide' : 'Show'}</Text>}
          </TouchableOpacity>
        )}
        {readOnly && !masked && (
          <View style={styles.lockedBadge}>
            <Lock size={10} color="#94A3B8" />
            <Text style={styles.lockedText}>Read only</Text>
          </View>
        )}
      </View>
      <TextInput
        style={[
          styles.input,
          (!isOwner || readOnly || masked) && styles.readOnlyInput,
          multiline && styles.textArea,
        ]}
        value={full ?? value}
        onChangeText={(v) => onChangeValue(field, v)}
        editable={isOwner && !readOnly && !masked}
        multiline={multiline}
        placeholder={placeholder || `Enter ${label.toLowerCase()}`}
        placeholderTextColor="#94A3B8"
        textAlignVertical={multiline ? 'top' : 'center'}
        keyboardType={keyboardType}
      />
    </View>
  );
};

// ─── Reveal masked numbers (11 Dec 2026) ─────────────────────────────────────
// PAN, bank account, UAN and similar arrive masked (XXXXXX1234) for anyone but
// the person. The Super Admin (and the person, if ever masked) can tap "Show":
// the server returns the full number and records who looked (Privacy → Access log).
const RevealCtx = React.createContext<{ employeeId?: number; canReveal: boolean }>({ canReveal: false });
const looksMasked = (v?: string) => typeof v === 'string' && /^X{3,}/.test(v);

// ─── DateField ───────────────────────────────────────────────────────────────

interface DateFieldProps {
  label: string;
  field: string;
  currentValue: string;
  placeholderText: string;
  isOwner: boolean;
  onPress: (field: string) => void;
}

const DateField: React.FC<DateFieldProps> = ({
  label,
  field,
  currentValue,
  placeholderText,
  isOwner,
  onPress,
}) => (
  <View style={styles.inputContainer}>
    <Text style={styles.label}>{label}</Text>
    <TouchableOpacity
      activeOpacity={0.7}
      style={[styles.datePickerBtn, !isOwner && styles.readOnlyInput]}
      onPress={() => onPress(field)}
      disabled={!isOwner}
    >
      <Text style={[styles.dateText, !currentValue && styles.placeholderText]}>
        {currentValue || placeholderText}
      </Text>
      <Calendar size={18} color="#94A3B8" />
    </TouchableOpacity>
  </View>
);

// ─── PersonalTab ─────────────────────────────────────────────────────────────

interface PersonalTabProps {
  profileData: any;
  onFormChange: (data: any) => void;
  isOwner: boolean;
  refreshVersion?: number;
}

export default function PersonalTab({ profileData, onFormChange, isOwner, refreshVersion }: PersonalTabProps) {
  const [formData, setFormData] = useState(profileData || {});
  const lastSyncedVersion = useRef<number | undefined>(undefined);
  const [isDatePickerVisible, setDatePickerVisibility] = useState(false);
  // 10 Dec 2026: name and bank details change only through a request the Super Admin verifies.
  const isSuper = String(useAuthStore(st => st.user)?.role || '').toUpperCase() === 'SUPERADMIN';
  const lockBank = !isSuper;
  const [bankReqs, setBankReqs] = useState<any[]>([]);
  const [bankReq, setBankReq] = useState<any | null>(null);
  const [bankSending, setBankSending] = useState(false);
  const bankPending = bankReqs.find(r => r.status === 'PENDING');
  const bankLast = bankReqs[0];
  const loadBankReqs = () => {
    if (!profileData?.id || !lockBank) return;
    apiClient.get('/account-controls/bank-changes/mine', { params: { employeeId: profileData.id } })
      .then(r => setBankReqs(r.data || [])).catch(() => setBankReqs([]));
  };
  useEffect(loadBankReqs, [profileData?.id, refreshVersion]);
  const sendBankReq = async () => {
    if (!bankReq?.confirmed) return;
    const body: any = { ...bankReq, employeeId: profileData?.id };
    if (!String(body.accountNumber || '').trim()) delete body.accountNumber;
    setBankSending(true);
    try {
      await apiClient.post('/account-controls/bank-changes', body);
      setBankReq(null);
      Alert.alert('Sent', 'The Super Admin will verify the change. Your current details stay in use until then.');
      loadBankReqs();
    } catch (e: any) {
      Alert.alert('Could not send', e?.response?.data?.message || 'Please try again.');
    } finally { setBankSending(false); }
  };
  const cancelBankReq = (id: number) => Alert.alert('Cancel request?', 'Your change request will be withdrawn.', [
    { text: 'No', style: 'cancel' },
    { text: 'Cancel request', style: 'destructive', onPress: () => apiClient.patch(`/account-controls/bank-changes/${id}/cancel`).then(loadBankReqs).catch((e: any) => Alert.alert('Could not cancel', e?.response?.data?.message || 'Please try again.')) },
  ]);
  const [currentDateField, setCurrentDateField] = useState('');

  useEffect(() => {
    if (profileData && profileData.id && refreshVersion !== lastSyncedVersion.current) {
      setFormData(profileData);
      lastSyncedVersion.current = refreshVersion;
    }
  }, [profileData, refreshVersion]);

  useEffect(() => {
    onFormChange(formData);
  }, [formData]);

  const updateField = (field: string, value: any) => {
    if (isOwner) {
      setFormData((prev: any) => ({ ...prev, [field]: value }));
    }
  };

  const showDatePicker = (field: string) => {
    if (isOwner) {
      setCurrentDateField(field);
      setDatePickerVisibility(true);
    }
  };

  const handleConfirmDate = (date: Date) => {
    updateField(currentDateField, date.toISOString().split('T')[0]);
    setDatePickerVisibility(false);
  };

  const officialEmail =
    formData.email || formData.user?.email || profileData?.user?.email || profileData?.email || '';
  const dobValue = formData.dateOfBirth
    ? typeof formData.dateOfBirth === 'string'
      ? formData.dateOfBirth.split('T')[0]
      : ''
    : formData.dob || '';
  const spouseDobValue = formData.spouseBirthdate
    ? typeof formData.spouseBirthdate === 'string'
      ? formData.spouseBirthdate.split('T')[0]
      : ''
    : formData.spouseDob || '';

  const getVal = (field: string) =>
    formData[field] !== undefined && formData[field] !== null ? String(formData[field]) : '';

  const meId = useAuthStore(st => st.user)?.id;
  const canReveal = isSuper || (!!profileData?.userId && profileData.userId === meId);
  return (
    <RevealCtx.Provider value={{ employeeId: profileData?.id, canReveal }}>
    <ScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.contentContainer}
      keyboardShouldPersistTaps="handled"
    >
      {/* 1. Contact & Banking */}
      <CollapsibleSection
        title="CONTACT & BANKING"
        subtitle="Primary phone, email, and salary payout account"
        icon={Phone}
        iconBg="#eff6ff"
        iconColor="#1373e5"
        initiallyExpanded
      >
        <Field label="Official Email" field="email" value={officialEmail} isOwner={isOwner} onChangeValue={updateField} readOnly />
        <Field label="Mobile Phone" field="phone" value={getVal('phone')} isOwner={isOwner} onChangeValue={updateField} placeholder="+1 234 567 890" keyboardType="phone-pad" />
        <Field label="Bank Name" field="bankName" value={getVal('bankName')} isOwner={isOwner} readOnly={lockBank} onChangeValue={updateField} placeholder="e.g. Chase, HDFC Bank" />
        <Field label="Account Number" field="bankAccountNumber" value={getVal('bankAccountNumber')} isOwner={isOwner} readOnly={lockBank} onChangeValue={updateField} placeholder="XXXX-XXXX-XXXX" keyboardType="numeric" />
        <Field label="IFSC / Routing Code" field="ifscCode" value={getVal('ifscCode')} isOwner={isOwner} readOnly={lockBank} onChangeValue={updateField} placeholder="e.g. HDFC0001234" />
        {lockBank && (
          <View style={styles.bankNote}>
            <Text style={styles.bankNoteTitle}>Used for your salary transfer</Text>
            <Text style={styles.bankNoteText}>Name, bank, account number and IFSC must match your bank passbook / cheque exactly (no dots or extra symbols in the name). Changes are verified by the Super Admin before they are saved.</Text>
            {bankPending ? (
              <View style={{ marginTop: 8, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#1373E5' }}>Change requested · waiting for the Super Admin</Text>
                <TouchableOpacity onPress={() => cancelBankReq(bankPending.id)}><Text style={{ fontSize: 12, fontWeight: '600', color: '#B91C1C' }}>Cancel request</Text></TouchableOpacity>
              </View>
            ) : (
              <>
                {bankLast?.status === 'REJECTED' && <Text style={{ marginTop: 6, fontSize: 12, color: '#B91C1C' }}>Last request rejected: {bankLast.rejectReason}</Text>}
                {isOwner && (
                  <TouchableOpacity style={styles.bankBtn} onPress={() => setBankReq({ firstName: getVal('firstName') || '', lastName: getVal('lastName') || '', bankName: getVal('bankName') || '', accountNumber: '', ifsc: getVal('ifscCode') || '', note: '', confirmed: false })}>
                    <Text style={styles.bankBtnText}>Request change</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        )}
      </CollapsibleSection>

      {/* 2. Personal Details */}
      <CollapsibleSection
        title="PERSONAL DETAILS"
        subtitle="Identity, gender, and birth information"
        icon={User}
        iconBg="#EFF6FF"
        iconColor="#2563EB"
      >
        {/* Salutation → dropdown */}
        <DropdownPicker
          label="Salutation"
          value={formData.salutation || ''}
          options={SALUTATIONS}
          onSelect={(v) => updateField('salutation', v)}
          placeholder="Select salutation"
          disabled={!isOwner}
        />

        <Field label="First Name" field="firstName" value={getVal('firstName')} isOwner={isOwner} readOnly={lockBank} onChangeValue={updateField} />
        <Field label="Last Name" field="lastName" value={getVal('lastName')} isOwner={isOwner} readOnly={lockBank} onChangeValue={updateField} />

        {/* Gender → dropdown */}
        <DropdownPicker
          label="Gender"
          value={formData.gender || ''}
          options={GENDERS}
          onSelect={(v) => updateField('gender', v)}
          placeholder="Select gender"
          disabled={!isOwner}
        />

        <DateField
          label="Date of Birth"
          field="dateOfBirth"
          currentValue={dobValue}
          placeholderText="Select birth date"
          isOwner={isOwner}
          onPress={showDatePicker}
        />

        <Field label="Place of Birth (City)" field="placeOfBirthCity" value={getVal('placeOfBirthCity')} isOwner={isOwner} onChangeValue={updateField} placeholder="e.g. Mumbai, New York" />

        {/* Place of Birth Country → searchable dropdown */}
        <DropdownPicker
          label="Place of Birth (Country)"
          value={formData.placeOfBirthCountry || ''}
          options={COUNTRIES}
          onSelect={(v) => updateField('placeOfBirthCountry', v)}
          placeholder="Select country"
          disabled={!isOwner}
          searchable
        />
      </CollapsibleSection>

      {/* 3. Citizenship & Visa */}
      <CollapsibleSection
        title="CITIZENSHIP & VISA"
        subtitle="Nationality, passport, and work eligibility"
        icon={Briefcase}
        iconBg="#F0FDF4"
        iconColor="#16A34A"
      >
        {/* Nationality → searchable dropdown */}
        <DropdownPicker
          label="Nationality"
          value={formData.nationality || ''}
          options={COUNTRIES}
          onSelect={(v) => updateField('nationality', v)}
          placeholder="Select nationality"
          disabled={!isOwner}
          searchable
        />

        <Field label="National ID Number" field="identificationNo" value={getVal('identificationNo')} isOwner={isOwner} onChangeValue={updateField} placeholder="SSN / Aadhaar / PAN" />
        <Field label="Passport Number" field="passportNo" value={getVal('passportNo')} isOwner={isOwner} onChangeValue={updateField} placeholder="Passport #" />
        <Field label="Visa Type / Number" field="visaNo" value={getVal('visaNo')} isOwner={isOwner} onChangeValue={updateField} placeholder="Visa status" />
        <Field label="Work Permit Number" field="workPermitNo" value={getVal('workPermitNo')} isOwner={isOwner} onChangeValue={updateField} placeholder="Permit #" />
      </CollapsibleSection>

      {/* 4. Residential Address */}
      <CollapsibleSection
        title="RESIDENTIAL ADDRESS"
        subtitle="Home address and daily commute details"
        icon={MapPin}
        iconBg="#eff6ff"
        iconColor="#1373e5"
      >
        {/* Country → searchable dropdown */}
        <DropdownPicker
          label="Country"
          value={formData.country || ''}
          options={COUNTRIES}
          onSelect={(v) => updateField('country', v)}
          placeholder="Select country"
          disabled={!isOwner}
          searchable
        />

        {/* State — keep as text; cascades are region-specific */}
        <Field label="State / Province" field="state" value={getVal('state')} isOwner={isOwner} onChangeValue={updateField} placeholder="e.g. California, Maharashtra" />
        <Field label="City" field="city" value={getVal('city')} isOwner={isOwner} onChangeValue={updateField} placeholder="e.g. Los Angeles, Pune" />
        <Field label="Postal / Zip Code" field="zipCode" value={getVal('zipCode')} isOwner={isOwner} onChangeValue={updateField} placeholder="e.g. 400001" keyboardType="numeric" />
        <Field label="Commute Distance (km/miles)" field="homeWorkDistanceKm" value={getVal('homeWorkDistanceKm')} isOwner={isOwner} onChangeValue={updateField} placeholder="e.g. 15 km" keyboardType="numeric" />
        <Field label="Full Residential Address" field="address" value={getVal('address')} isOwner={isOwner} onChangeValue={updateField} multiline placeholder="Street, building, area..." />
      </CollapsibleSection>

      {/* 5. Family & Dependents */}
      <CollapsibleSection
        title="FAMILY & DEPENDENTS"
        subtitle="Marital status and spouse/children details"
        icon={Users}
        iconBg="#FAF5FF"
        iconColor="#9333EA"
      >
        {/* Marital Status → dropdown */}
        <DropdownPicker
          label="Marital Status"
          value={formData.maritalStatus || ''}
          options={MARITAL_STATUSES}
          onSelect={(v) => updateField('maritalStatus', v)}
          placeholder="Select marital status"
          disabled={!isOwner}
        />

        <Field label="Spouse Name" field="spouseName" value={getVal('spouseName')} isOwner={isOwner} onChangeValue={updateField} placeholder="Full name" />

        <DateField
          label="Spouse Date of Birth"
          field="spouseBirthdate"
          currentValue={spouseDobValue}
          placeholderText="Select spouse birth date"
          isOwner={isOwner}
          onPress={showDatePicker}
        />

        <Field label="Children Count" field="childrenCount" value={getVal('childrenCount')} isOwner={isOwner} onChangeValue={updateField} placeholder="0" keyboardType="numeric" />
      </CollapsibleSection>

      {/* 6. Academic Background */}
      <CollapsibleSection
        title="ACADEMIC BACKGROUND"
        subtitle="Highest degree and field of study"
        icon={BookOpen}
        iconBg="#f3efff"
        iconColor="#6b3fd6"
      >
        {/* Education Level → dropdown */}
        <DropdownPicker
          label="Education Level"
          value={formData.educationLevel || ''}
          options={EDUCATION_LEVELS}
          onSelect={(v) => updateField('educationLevel', v)}
          placeholder="Select education level"
          disabled={!isOwner}
        />

        <Field label="Field of Study" field="fieldOfStudy" value={getVal('fieldOfStudy')} isOwner={isOwner} onChangeValue={updateField} placeholder="Computer Science / Business" />
      </CollapsibleSection>

      {/* 7. Preferences & Bio */}
      <CollapsibleSection
        title="PREFERENCES & BIO"
        subtitle="Slack handle, language, and personal summary"
        icon={Heart}
        iconBg="#ECFDF5"
        iconColor="#059669"
      >
        {/* Preferred Language → dropdown */}
        <DropdownPicker
          label="Preferred Language"
          value={formData.language || ''}
          options={LANGUAGES}
          onSelect={(v) => updateField('language', v)}
          placeholder="Select language"
          disabled={!isOwner}
        />

        <Field label="Slack / Team Handle" field="slackId" value={getVal('slackId')} isOwner={isOwner} onChangeValue={updateField} placeholder="@username" />
        <Field label="About Me / Bio" field="about" value={getVal('about')} isOwner={isOwner} onChangeValue={updateField} multiline placeholder="A short bio..." />
      </CollapsibleSection>

      <Modal visible={!!bankReq} transparent animationType="slide" onRequestClose={() => setBankReq(null)}>
        <View style={styles.bankSheetWrap}>
          <ScrollView style={styles.bankSheet} keyboardShouldPersistTaps="handled">
            <Text style={styles.bankSheetTitle}>Request a bank / name change</Text>
            <View style={styles.bankWarn}><Text style={styles.bankWarnText}>These details are used to pay your salary. Enter them exactly as printed on your bank passbook or cancelled cheque. A wrong name or number can make the bank reject your salary.</Text></View>
            {([['firstName', 'First name'], ['lastName', 'Last name'], ['bankName', 'Bank name'], ['accountNumber', 'Account number (leave blank to keep)'], ['ifsc', 'IFSC'], ['note', 'Reason / note']] as const).map(([k, l]) => (
              <View key={k} style={{ marginBottom: 10 }}>
                <Text style={styles.label}>{l}</Text>
                <TextInput style={styles.input} value={bankReq?.[k] ?? ''} placeholderTextColor="#94A3B8"
                  keyboardType={k === 'accountNumber' ? 'number-pad' : 'default'} autoCapitalize={k === 'ifsc' ? 'characters' : 'words'}
                  onChangeText={v => setBankReq((b: any) => ({ ...b, [k]: k === 'ifsc' ? v.toUpperCase() : v }))} />
              </View>
            ))}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 8 }}>
              <Switch value={!!bankReq?.confirmed} onValueChange={v => setBankReq((b: any) => ({ ...b, confirmed: v }))} />
              <Text style={{ flex: 1, fontSize: 13, color: '#0F172A' }}>I confirm these details match my bank records exactly.</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8, marginBottom: 24 }}>
              <TouchableOpacity style={[styles.bankBtn, { flex: 1, backgroundColor: '#F1F5F9' }]} onPress={() => setBankReq(null)}><Text style={[styles.bankBtnText, { color: '#475569' }]}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.bankBtn, { flex: 1, backgroundColor: '#1373E5', opacity: bankReq?.confirmed && !bankSending ? 1 : 0.5 }]} disabled={!bankReq?.confirmed || bankSending} onPress={sendBankReq}>
                {bankSending ? <ActivityIndicator color="#fff" /> : <Text style={[styles.bankBtnText, { color: '#fff' }]}>Send for approval</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      <DateTimePickerModal
        isVisible={isDatePickerVisible}
        mode="date"
        onConfirm={handleConfirmDate}
        onCancel={() => setDatePickerVisibility(false)}
      />
    </ScrollView>
    </RevealCtx.Provider>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  bankNote: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 10, padding: 12, marginTop: 4 },
  bankNoteTitle: { fontSize: 13, fontWeight: '700', color: '#92400E' },
  bankNoteText: { fontSize: 12, color: '#92400E', marginTop: 3, lineHeight: 17 },
  bankBtn: { marginTop: 10, borderRadius: 10, paddingVertical: 10, alignItems: 'center', backgroundColor: '#EAF2FE' },
  bankBtnText: { fontSize: 14, fontWeight: '600', color: '#1373E5' },
  bankSheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.45)' },
  bankSheet: { maxHeight: '90%', backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  bankSheetTitle: { fontSize: 17, fontWeight: '700', color: '#0F172A', marginBottom: 10 },
  bankWarn: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', borderRadius: 10, padding: 10, marginBottom: 14 },
  bankWarnText: { fontSize: 12, color: '#991B1B', lineHeight: 17 },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  contentContainer: { paddingBottom: 40, gap: 14 },

  // Card / collapsible
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    backgroundColor: '#FFFFFF',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  iconBox: { width: 38, height: 38, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  headerTitles: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', letterSpacing: 0.4 },
  cardSubtitle: { fontSize: 11, fontWeight: '500', color: '#94A3B8', marginTop: 2 },
  chevronBox: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardContent: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#F8FAFC',
  },

  // Input container & label
  inputContainer: { marginBottom: 12 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  label: { fontSize: 13, fontWeight: '700', color: '#334155', marginBottom: 4 },
  lockedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  revealText: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  lockedText: { fontSize: 10, color: '#94A3B8', fontWeight: '600' },

  // Text input
  input: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
    fontWeight: '500',
  },
  readOnlyInput: { backgroundColor: '#F1F5F9', color: '#64748B', borderColor: '#E2E8F0' },
  textArea: { minHeight: 88, borderRadius: 14, paddingTop: 12 },

  // Date picker
  datePickerBtn: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#F8FAFC',
  },
  dateText: { fontSize: 14, color: '#0F172A', fontWeight: '600' },
  placeholderText: { color: '#94A3B8', fontWeight: '500' },

  // Dropdown button
  dropdownButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  dropdownButtonSelected: { borderColor: '#CBD5E1', backgroundColor: '#FFFFFF' },
  dropdownDisabled: { backgroundColor: '#F1F5F9', borderColor: '#E2E8F0' },
  dropdownText: { fontSize: 14, color: '#0F172A', fontWeight: '600', flex: 1, marginRight: 8 },
  dropdownPlaceholder: { color: '#94A3B8', fontWeight: '500' },
  dropdownDisabledText: { color: '#64748B' },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'flex-end' },
  modalDismissArea: { flex: 1 },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '78%',
    paddingBottom: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
  },
  modalDragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E2E8F0',
    alignSelf: 'center',
    marginTop: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Search bar inside modal
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', fontWeight: '500', padding: 0 },

  // Option list
  optionsList: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  optionItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginVertical: 2,
  },
  optionItemSelected: { backgroundColor: '#eff6ff' },
  optionText: { fontSize: 15, color: '#334155', fontWeight: '600' },
  selectedOptionText: { color: '#1373e5', fontWeight: '800' },
  emptyText: { textAlign: 'center', color: '#94A3B8', fontSize: 14, paddingVertical: 24 },
});
