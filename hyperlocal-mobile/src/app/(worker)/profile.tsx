import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import Header from '../../components/Header';
import ProfileAvatar from '../../components/ProfileAvatar';
import { useAuth } from '../../context/AuthContext';
import api, { API_BASE_URL } from '../../config/api';
import { storage } from '../../utils/storage';
import {
  clearUploadedSideSelection,
  getKycDocumentSideActions,
  getKycExpiryDaysRemaining,
  isValidCalendarDate,
  mergeUploadedDocument,
  validateKycDocumentDates,
} from '../../utils/kycDocumentSideActions.mjs';
import {
  haveSameServiceIds,
  isValidServiceSelection,
  normalizeServiceId,
  parseServiceCategories,
  parseServiceSubcategories,
  toggleServiceCategorySelection,
} from '../../utils/workerServiceSelections';
import type {
  ServiceCategoryOption as ServiceCategory,
  ServiceSubcategoryOption as ServiceSubcategory,
} from '../../utils/workerServiceSelections';

type AvailabilitySlot = { day: number; start: string; end: string; isWorking: boolean };
type WorkerDocument = {
  id: string;
  documentType: string;
  documentNumberLast4?: string;
  verificationStatus: string;
  reviewComment?: string;
  reviewReasonCode?: string;
  expiryDate?: string;
  issueDate?: string;
  hasFront?: boolean;
  hasBack?: boolean;
  fileMimeType?: string;
  backFileMimeType?: string;
  frontFileName?: string;
  backFileName?: string;
  uploadedAt?: string;
  vehicleCategories?: string[];
  version?: number;
};
type WorkerProfile = {
  fullName?: string;
  dateOfBirth?: string;
  phone?: string;
  alternatePhone?: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  profilePhotoId?: string;
  bio?: string;
  yearsOfExperience?: number;
  primaryServiceCategoryId?: string | { _id?: string; id?: string };
  serviceCategoryIds?: Array<string | { _id?: string; id?: string }>;
  serviceSubcategoryIds?: Array<string | { _id?: string; id?: string }>;
  skills?: string[];
  languages?: string[];
  hourlyRate?: number;
  dailyRate?: number;
  serviceRadiusKm?: number;
  availability?: AvailabilitySlot[];
  averageRating?: number | null;
  ratingCount?: number;
  verificationStatus?: string;
  driverType?: 'AGENCY' | 'SOLO';
  agencyVerificationStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | null;
  superAdminVerificationStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  agencyRejectionReason?: string;
  superAdminRejectionReason?: string;
  verificationBadge?: boolean;
  onboardingProgressPercent?: number;
  rejectionReason?: string;
};
type ProfileDraft = {
  fullName: string;
  phone: string;
  dateOfBirth: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  categoryIds: string[];
  subcategoryIds: string[];
  skills: string;
  yearsOfExperience: string;
  hourlyRate: string;
  bio: string;
  languages: string;
  serviceRadiusKm: string;
  availability: AvailabilitySlot[];
};
type PayoutAccount = {
  id: string;
  accountType: string;
  displayName: string;
  accountNumberLast4?: string;
  ifscMasked?: string;
  vpaMasked?: string;
  verificationStatus: string;
  isDefault: boolean;
};
type UploadAsset = { uri: string; name: string; mimeType?: string; size?: number; file?: Blob };
type UploadTarget = { kind: 'photo' } | { kind: 'document'; documentType: string; side: 'front' | 'back' };
type Preview = { uri: string; mimeType: string; token?: string; temporary: boolean };
type LoadedVerification = { profile: WorkerProfile | null; documents: WorkerDocument[] };

const getDocumentFileError = (asset: UploadAsset) => {
  if (asset.size !== undefined && asset.size > 10 * 1024 * 1024) return 'Choose a document smaller than 10 MB.';
  const extension = asset.name.toLowerCase().match(/\.(jpg|jpeg|png|webp|pdf)$/)?.[1];
  if (!extension) return 'Choose a JPG, PNG, WebP, or PDF file.';
  const allowedMimeTypes: Record<string, string[]> = {
    jpg: ['image/jpeg'],
    jpeg: ['image/jpeg'],
    png: ['image/png'],
    webp: ['image/webp'],
    pdf: ['application/pdf'],
  };
  const mimeType = asset.mimeType?.toLowerCase();
  if (mimeType && mimeType !== 'application/octet-stream' && !allowedMimeTypes[extension].includes(mimeType)) {
    return 'The selected file type does not match its filename. Choose a JPG, PNG, WebP, or PDF file.';
  }
  return null;
};

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DEFAULT_AVAILABILITY: AvailabilitySlot[] = DAYS.map((_, day) => ({
  day,
  start: '09:00',
  end: '18:00',
  isWorking: day < 6,
}));

const DOCUMENT_CARDS = [
  { type: 'AADHAAR', title: 'Aadhaar Card', icon: 'card-outline' as const, sides: ['front', 'back'] as const, number: true, required: true },
  { type: 'PAN', title: 'PAN Card', icon: 'document-text-outline' as const, sides: ['front'] as const, number: true, required: true },
  { type: 'DRIVING_LICENSE', title: 'Driving Licence', icon: 'car-outline' as const, sides: ['front', 'back'] as const, number: true, required: false },
  { type: 'POLICE_VERIFICATION', title: 'Police Verification', icon: 'shield-checkmark-outline' as const, sides: ['front'] as const, number: true, required: false },
  { type: 'ADDRESS_PROOF', title: 'Address Proof', icon: 'home-outline' as const, sides: ['front'] as const, number: false, required: false },
  { type: 'EXPERIENCE_CERTIFICATE', title: 'Skill Certificate', icon: 'ribbon-outline' as const, sides: ['front'] as const, number: false, required: false },
];

const statusLabel = (status?: string) => {
  const labels: Record<string, string> = {
    APPROVED: 'VERIFIED',
    PENDING_APPROVAL: 'IN REVIEW',
    UNDER_REVIEW: 'IN REVIEW',
    PENDING_REVIEW: 'IN REVIEW',
    CHANGES_REQUIRED: 'ACTION REQUIRED',
    REJECTED: 'REJECTED',
    UPLOADED: 'UPLOADED',
    EXPIRED: 'EXPIRED',
    NOT_SUBMITTED: 'NOT SUBMITTED',
  };
  return labels[status || ''] || status?.replace(/_/g, ' ') || 'NOT SUBMITTED';
};

const statusColor = (status?: string) => {
  if (status === 'APPROVED') return { bg: '#E8F7EF', text: '#087443' };
  if (['PENDING_APPROVAL', 'UNDER_REVIEW', 'PENDING_REVIEW', 'UPLOADED'].includes(status || '')) return { bg: '#FFF5E8', text: '#A85A00' };
  if (['CHANGES_REQUIRED', 'REJECTED', 'EXPIRED'].includes(status || '')) return { bg: '#FFF0EF', text: '#B42318' };
  return { bg: '#F1F4F7', text: '#5D6878' };
};

const makeDraft = (profile: WorkerProfile | null, user: { name?: string; phone?: string } | null): ProfileDraft => ({
  fullName: profile?.fullName || user?.name || '',
  phone: profile?.phone || user?.phone || '',
  dateOfBirth: profile?.dateOfBirth ? profile.dateOfBirth.slice(0, 10) : '',
  address: profile?.address || '',
  city: profile?.city || '',
  state: profile?.state || '',
  postalCode: profile?.postalCode || '',
  categoryIds: [...new Set([
    ...(profile?.serviceCategoryIds || []).map(normalizeServiceId).filter(Boolean),
    ...(profile?.primaryServiceCategoryId ? [normalizeServiceId(profile.primaryServiceCategoryId)] : []),
  ].filter(Boolean))],
  subcategoryIds: [...new Set((profile?.serviceSubcategoryIds || []).map(normalizeServiceId).filter(Boolean))],
  skills: (profile?.skills || []).join(', '),
  yearsOfExperience: String(profile?.yearsOfExperience ?? ''),
  hourlyRate: profile?.hourlyRate ? String(Math.round(profile.hourlyRate / 100)) : '',
  bio: profile?.bio || '',
  languages: (profile?.languages || []).join(', '),
  serviceRadiusKm: String(profile?.serviceRadiusKm ?? 10),
  availability: profile?.availability?.length === 7 ? profile.availability : DEFAULT_AVAILABILITY,
});

const dateOnly = (value?: string) => value ? value.slice(0, 10) : '';

const hasUnsavedDocumentDates = (
  document: WorkerDocument,
  input: { issueDate: string; expiryDate: string }
) => dateOnly(document.issueDate) !== input.issueDate.trim()
  || dateOnly(document.expiryDate) !== input.expiryDate.trim();

const hasUnsavedDocumentMetadata = (
  document: WorkerDocument,
  input: { number: string; issueDate: string; expiryDate: string }
) => hasUnsavedDocumentDates(document, input) || Boolean(input.number.trim());

type ServiceCategoryPickerProps = {
  categories: ServiceCategory[];
  selectedCategoryIds: string[];
  editable: boolean;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onToggle: (categoryId: string) => void;
};

const ServiceCategoryPicker = ({
  categories,
  selectedCategoryIds,
  editable,
  loading,
  error,
  onRetry,
  onToggle,
}: ServiceCategoryPickerProps) => (
  <View style={styles.categoryGrid}>
    {loading ? (
      <View style={{ width: '100%', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ActivityIndicator size="small" color="#EA5800" />
        <Text style={styles.helperText}>Loading service categories...</Text>
      </View>
    ) : null}
    {error ? (
      <View style={{ width: '100%' }}>
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity onPress={onRetry}>
          <Text style={styles.retryText}>Retry loading categories</Text>
        </TouchableOpacity>
      </View>
    ) : null}
    {categories.map(category => {
      const selected = selectedCategoryIds.includes(category.id);
      return (
        <TouchableOpacity
          key={category.id}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected, disabled: !editable || loading || Boolean(error) }}
          disabled={!editable || loading || Boolean(error)}
          style={[styles.categoryChip, selected && styles.categoryChipSelected]}
          onPress={() => onToggle(category.id)}
        >
          <Ionicons
            name={selected ? 'checkbox' : 'square-outline'}
            size={14}
            color={selected ? '#FFFFFF' : '#64748B'}
            style={{ marginRight: 4 }}
          />
          <Text style={[styles.categoryChipText, selected && styles.categoryChipTextSelected]}>
            {category.name}
          </Text>
        </TouchableOpacity>
      );
    })}
    {!loading && !error && categories.length === 0 ? (
      <Text style={styles.helperText}>No active service categories are available right now.</Text>
    ) : null}
  </View>
);

const getApiErrorMessage = (error: unknown, fallback: string) => {
  const apiError = error as { response?: { data?: { message?: string; errorCode?: string } }; userMessage?: string; message?: string };
  const message = apiError.response?.data?.message || apiError.userMessage || apiError.message || fallback;
  const errorCode = apiError.response?.data?.errorCode;
  return errorCode && !message.includes(errorCode) ? `${message} (${errorCode})` : message;
};

const splitList = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean);

export default function WorkerProfileScreen() {
  const { user, updateUser, logout } = useAuth();
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [draft, setDraft] = useState<ProfileDraft>(() => makeDraft(null, user));
  const [documents, setDocuments] = useState<WorkerDocument[]>([]);
  const [categories, setCategories] = useState<ServiceCategory[]>([]);
  const [availableSubcategories, setAvailableSubcategories] = useState<ServiceSubcategory[]>([]);
  const [subcategoryLoadError, setSubcategoryLoadError] = useState('');
  const [subcategoriesLoading, setSubcategoriesLoading] = useState(false);
  const [subcategoryReloadKey, setSubcategoryReloadKey] = useState(0);
  const [payoutAccounts, setPayoutAccounts] = useState<PayoutAccount[]>([]);
  const [categoryLoadError, setCategoryLoadError] = useState('');
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [payoutLoadError, setPayoutLoadError] = useState('');
  const [requiredDocumentTypes, setRequiredDocumentTypes] = useState<string[]>(['AADHAAR', 'PAN']);
  const [documentInputs, setDocumentInputs] = useState<Record<string, { number: string; issueDate: string; expiryDate: string; vehicleCategories: string }>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingServices, setEditingServices] = useState(false);
  const [savingServices, setSavingServices] = useState(false);
  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [savingDocumentDates, setSavingDocumentDates] = useState<string | null>(null);
  const submissionInFlight = useRef(false);
  const [declarationAccepted, setDeclarationAccepted] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [uploadTarget, setUploadTarget] = useState<UploadTarget | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [selectedDocuments, setSelectedDocuments] = useState<Record<string, UploadAsset>>({});
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [removingDocumentId, setRemovingDocumentId] = useState<string | null>(null);
  const [documentToRemove, setDocumentToRemove] = useState<WorkerDocument | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [submitFeedback, setSubmitFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);

  const loadProfile = useCallback(async (options: { silent?: boolean } = {}): Promise<LoadedVerification | null> => {
    if (!options.silent) {
      setLoading(true);
    }
    setCategoriesLoading(true);
    setErrorMessage('');
    try {
      const [verificationResult, categoryResult, payoutResult] = await Promise.allSettled([
        api.get('/worker/verification', {
          params: { _t: Date.now() },
        }),
        api.get('/categories'),
        api.get('/worker/payout-accounts'),
      ]);

      if (categoryResult.status === 'fulfilled') {
        try {
          setCategories(parseServiceCategories(categoryResult.value.data));
          setCategoryLoadError('');
        } catch (error) {
          setCategoryLoadError(getApiErrorMessage(error, 'Worker categories could not be loaded.'));
        }
      } else {
        setCategoryLoadError(getApiErrorMessage(categoryResult.reason, 'Worker categories could not be loaded.'));
      }

      if (verificationResult.status === 'rejected') throw verificationResult.reason;
      const verification = verificationResult.value.data as {
        data?: {
          profile?: WorkerProfile;
          uploadedDocuments?: WorkerDocument[];
          requiredDocumentTypes?: string[];
        };
      };
      const nextProfile = verification.data?.profile || null;
      const nextDocuments = verification.data?.uploadedDocuments || [];
      setProfile(nextProfile);
      setDraft(makeDraft(nextProfile, user));
      setDocuments(nextDocuments);
      setRequiredDocumentTypes(verification.data?.requiredDocumentTypes || ['AADHAAR', 'PAN']);
      setDocumentInputs((current) => {
        const next = { ...current };
        (verification.data?.uploadedDocuments || []).forEach((doc) => {
          const existing = next[doc.documentType] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
          next[doc.documentType] = {
            ...existing,
            issueDate: dateOnly(doc.issueDate),
            expiryDate: dateOnly(doc.expiryDate),
            vehicleCategories: doc.vehicleCategories?.join(', ') || existing.vehicleCategories,
          };
        });
        return next;
      });

      if (payoutResult.status === 'fulfilled') {
        const payoutData = payoutResult.value.data as { data?: PayoutAccount[] };
        setPayoutAccounts(payoutData.data || []);
        setPayoutLoadError('');
      } else {
        setPayoutAccounts([]);
        setPayoutLoadError(getApiErrorMessage(payoutResult.reason, 'Payout details could not be loaded.'));
      }
      return { profile: nextProfile, documents: nextDocuments };
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Could not load your saved worker profile.'));
      return null;
    } finally {
      setCategoriesLoading(false);
      if (!options.silent) {
        setLoading(false);
      }
    }
  }, [user]);

  useFocusEffect(useCallback(() => {
    void loadProfile();
  }, [loadProfile]));

  const retryCategories = async () => {
    setCategoriesLoading(true);
    try {
      const response = await api.get('/categories');
      setCategories(parseServiceCategories(response.data));
      setCategoryLoadError('');
    } catch (error) {
      setCategoryLoadError(getApiErrorMessage(error, 'Worker categories could not be loaded.'));
    } finally {
      setCategoriesLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (draft.categoryIds.length === 0) {
      setAvailableSubcategories([]);
      setSubcategoryLoadError('');
      setSubcategoriesLoading(false);
      return () => { active = false; };
    }

    setSubcategoriesLoading(true);
    setSubcategoryLoadError('');
    const loadSubcategories = async () => {
      const results = await Promise.allSettled(draft.categoryIds.map(async categoryId => {
        const response = await api.get(`/categories/${categoryId}/subcategories`);
        return parseServiceSubcategories(response.data, categoryId);
      }));
      if (!active) return;

      const available = new Map<string, ServiceSubcategory>();
      const errors: string[] = [];
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          errors.push(...result.value.errors);
          result.value.subcategories.forEach(subcategory => {
            const existing = available.get(subcategory.id);
            if (existing && (existing.categoryId !== subcategory.categoryId || existing.name !== subcategory.name)) {
              errors.push(`Subcategory ${subcategory.name} was returned with conflicting details.`);
            } else if (!existing) {
              available.set(subcategory.id, subcategory);
            }
          });
        } else {
          errors.push(getApiErrorMessage(result.reason, `Services for ${draft.categoryIds[index]} could not be loaded.`));
        }
      });
      setAvailableSubcategories([...available.values()]);
      setSubcategoryLoadError(errors.join(' '));
      setSubcategoriesLoading(false);
    };
    void loadSubcategories();

    return () => { active = false; };
  }, [draft.categoryIds, subcategoryReloadKey]);

  const lockedForReview = ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile?.verificationStatus || '');
  const documentMap = useMemo(() => new Map(documents.map(doc => [doc.documentType, doc])), [documents]);
  const selectedCategories = categories.filter(category => draft.categoryIds.includes(category.id));
  const categoryNames = categories
    .filter(category => draft.categoryIds.includes(category.id))
    .map(category => category.name)
    .join(', ') || 'Choose one or more service categories';
  const availableCategoryIds = useMemo(
    () => new Set(categories.map(category => category.id)),
    [categories]
  );
  const hasUnavailableSelectedCategories = !categoriesLoading && draft.categoryIds.some(
    categoryId => !availableCategoryIds.has(categoryId)
  );
  const subcategorySelectionsValid = isValidServiceSelection(
    draft.categoryIds,
    draft.subcategoryIds,
    availableSubcategories
  );
  const hasUnavailableSelectedSubcategories = draft.subcategoryIds.some(
    subcategoryId => !availableSubcategories.some(option => option.id === subcategoryId)
  );
  const canEditServiceSelections = (editing || editingServices)
    && !lockedForReview
    && !saving
    && !savingServices;
  const canPersistServiceSelections = !categoriesLoading
    && !categoryLoadError
    && !subcategoriesLoading
    && !subcategoryLoadError
    && !(categories.length === 0 && draft.categoryIds.length > 0)
    && !hasUnavailableSelectedCategories
    && !hasUnavailableSelectedSubcategories
    && subcategorySelectionsValid;
  const completion = Math.min(100, Math.max(0, profile?.onboardingProgressPercent || 0));
  const profileStatus = profile?.verificationStatus || user?.verificationStatus || 'NOT_SUBMITTED';

  const updateDraft = <K extends keyof Omit<ProfileDraft, 'availability'>>(key: K, value: ProfileDraft[K]) => {
    setDraft(current => ({ ...current, [key]: value }));
  };

  const toggleDraftCategory = (categoryId: string) => {
    setDraft(current => ({
      ...current,
      ...toggleServiceCategorySelection(
        current.categoryIds,
        current.subcategoryIds,
        categoryId,
        availableSubcategories
      ),
    }));
  };

  const toggleDraftSubcategory = (subcategoryId: string) => {
    const subcategory = availableSubcategories.find(option => option.id === subcategoryId);
    if (!subcategory || !draft.categoryIds.includes(subcategory.categoryId)) return;
    setDraft(current => {
      if (!current.categoryIds.includes(subcategory.categoryId)) return current;
      return {
        ...current,
        subcategoryIds: current.subcategoryIds.includes(subcategoryId)
          ? current.subcategoryIds.filter(id => id !== subcategoryId)
          : [...new Set([...current.subcategoryIds, subcategoryId])],
      };
    });
  };

  const updateDocumentInput = (type: string, key: 'number' | 'issueDate' | 'expiryDate' | 'vehicleCategories', value: string) => {
    setDocumentInputs(current => {
      const currentInput = current[type] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
      return { ...current, [type]: { ...currentInput, [key]: value } };
    });
    if (key === 'issueDate' || key === 'expiryDate' || key === 'number') {
      setUploadErrors(current => {
        const frontKey = `${type}-front`;
        const backKey = `${type}-back`;
        if (!(frontKey in current) && !(backKey in current)) return current;
        const next = { ...current };
        delete next[frontKey];
        delete next[backKey];
        return next;
      });
    }
  };

  const saveDocumentDates = async (
    documentType: string,
    options: { silent?: boolean; refresh?: boolean } = {}
  ): Promise<boolean> => {
    const document = documentMap.get(documentType);
    if (!document) return true;
    const input = documentInputs[documentType] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
    if (!hasUnsavedDocumentMetadata(document, input)) return true;

    const dateValidation = validateKycDocumentDates({
      documentType,
      issueDate: input.issueDate,
      expiryDate: input.expiryDate,
      hasSavedIssueDate: Boolean(document.issueDate),
    });
    if (!dateValidation.valid) {
      const message = dateValidation.firstError || 'Enter valid document dates.';
      if (options.silent) throw new Error(message);
      setSubmitFeedback({ type: 'error', message });
      return false;
    }

    const changes: { issueDate?: string; expiryDate?: string; documentNumber?: string } = {};
    if (dateOnly(document.issueDate) !== input.issueDate.trim()) changes.issueDate = input.issueDate.trim();
    if (dateOnly(document.expiryDate) !== input.expiryDate.trim()) changes.expiryDate = input.expiryDate.trim();
    if (input.number.trim()) changes.documentNumber = input.number.trim();
    if (Object.keys(changes).length === 0) return true;

    setSavingDocumentDates(documentType);
    try {
      const response = await api.patch(`/worker/verification/documents/${document.id}`, changes);
      if (response.data?.success !== true || String(response.data?.document?.id) !== String(document.id)) {
        throw new Error('The server did not confirm the document metadata update.');
      }
      if (changes.documentNumber
        && response.data?.document?.documentNumberLast4 !== changes.documentNumber.slice(-4)) {
        throw new Error('The server did not confirm the saved document number.');
      }

      if (options.refresh !== false) {
        const refreshed = await loadProfile({ silent: true });
        const savedDocument = refreshed?.documents.find(item => String(item.id) === String(document.id));
        const expectedIssueDate = changes.issueDate === undefined ? dateOnly(document.issueDate) : changes.issueDate;
        const expectedExpiryDate = changes.expiryDate === undefined ? dateOnly(document.expiryDate) : changes.expiryDate;
        if (!savedDocument
          || dateOnly(savedDocument.issueDate) !== expectedIssueDate
          || dateOnly(savedDocument.expiryDate) !== expectedExpiryDate) {
          throw new Error('The document dates were updated, but could not be confirmed from your refreshed profile.');
        }
      }

      if (changes.documentNumber) {
        setDocumentInputs(current => ({
          ...current,
          [documentType]: { ...input, number: '' },
        }));
      }
      if (!options.silent) setSubmitFeedback({ type: 'success', message: `${documentType.replace(/_/g, ' ')} details saved from your worker profile.` });
      return true;
    } catch (error) {
      const axiosStatus = (error as { response?: { status?: number } })?.response?.status;
      const fallbackMessage = axiosStatus === 404
        ? 'Standalone date update endpoint (PATCH) is not deployed on the server yet. Replace a document side to save updated dates, or deploy the latest backend.'
        : 'Document dates could not be saved.';
      if (options.silent) {
        throw axiosStatus === 404 ? new Error(fallbackMessage) : error;
      }
      const message = axiosStatus === 404 ? fallbackMessage : getApiErrorMessage(error, fallbackMessage);
      setSubmitFeedback({ type: 'error', message });
      Alert.alert('Date update failed', message);
      return false;
    } finally {
      setSavingDocumentDates(null);
    }
  };

  const validateDraft = (requireComplete = false) => {
    if (requireComplete && draft.fullName.trim().length < 2) return 'Enter your full name.';
    if (!requireComplete && draft.fullName.trim() && draft.fullName.trim().length < 2) return 'Enter a valid full name.';
    const phone = draft.phone.replace(/\D/g, '');
    if (draft.phone.trim() && (phone.length < 10 || phone.length > 13)) return 'Enter a valid phone number.';
    if (requireComplete && !draft.phone.trim()) return 'Enter your phone number.';
    const birthDate = draft.dateOfBirth ? new Date(draft.dateOfBirth) : null;
    if (draft.dateOfBirth && (Number.isNaN(birthDate?.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(draft.dateOfBirth))) return 'Enter your date of birth as YYYY-MM-DD.';
    if (birthDate) {
      const age = new Date().getFullYear() - birthDate.getFullYear();
      if (age < 18 || age > 100) return 'Workers must be at least 18 years old.';
    } else if (requireComplete) return 'Enter your date of birth.';
    if (requireComplete && (!draft.address.trim() || !draft.city.trim() || !draft.state.trim())) return 'Complete your address, city, and state.';
    if (draft.postalCode.trim() && !/^\d{6}$/.test(draft.postalCode.trim())) return 'Enter a valid 6-digit PIN code.';
    if (requireComplete && !draft.postalCode.trim()) return 'Enter your 6-digit PIN code.';
    if (requireComplete && !profile?.profilePhotoId) return 'Add a professional profile photo before submitting your verification.';
    if (requireComplete && draft.categoryIds.length === 0) return 'Choose at least one service category.';
    if (requireComplete && draft.bio.trim().length < 10) return 'Add a professional bio with at least 10 characters.';
    if (draft.hourlyRate.trim() && (!Number.isFinite(Number(draft.hourlyRate)) || Number(draft.hourlyRate) <= 0)) return 'Enter a valid hourly rate.';
    if (requireComplete && !draft.hourlyRate.trim()) return 'Enter your hourly rate.';
    if (draft.yearsOfExperience.trim() && (!Number.isFinite(Number(draft.yearsOfExperience)) || Number(draft.yearsOfExperience) < 0)) return 'Enter valid years of experience.';
    if (requireComplete && !draft.yearsOfExperience.trim()) return 'Enter your years of experience.';
    if (!Number.isFinite(Number(draft.serviceRadiusKm)) || Number(draft.serviceRadiusKm) < 1 || Number(draft.serviceRadiusKm) > 200) return 'Service area must be between 1 and 200 km.';
    return '';
  };

  const saveProfile = async (showSuccess = true, options: { silentRefresh?: boolean } = {}) => {
    const validationError = validateDraft();
    if (validationError) {
      setSubmitFeedback({ type: 'error', message: validationError });
      Alert.alert('Check your profile', validationError);
      return false;
    }
    setSaving(true);
    try {
      await api.put('/worker/verification/profile', {
        fullName: draft.fullName.trim(),
        dateOfBirth: draft.dateOfBirth,
        phone: draft.phone.trim(),
        address: draft.address.trim(),
        city: draft.city.trim(),
        state: draft.state.trim(),
        postalCode: draft.postalCode.trim(),
        profilePhotoId: profile?.profilePhotoId,
      });
      const authProfile: { name: string; phone?: string } = { name: draft.fullName.trim() };
      if (draft.phone.trim()) authProfile.phone = draft.phone.trim();
      await api.put('/auth/profile', authProfile);
      const professionalDetails: Record<string, unknown> = {
        skills: splitList(draft.skills),
        languages: splitList(draft.languages),
        hourlyRate: draft.hourlyRate.trim() ? Math.round(Number(draft.hourlyRate) * 100) : undefined,
        dailyRate: draft.hourlyRate.trim() ? Math.round(Number(draft.hourlyRate) * 8 * 100) : undefined,
        yearsOfExperience: draft.yearsOfExperience.trim() ? Number(draft.yearsOfExperience) : undefined,
        bio: draft.bio.trim(),
        serviceRadiusKm: Number(draft.serviceRadiusKm),
        availability: draft.availability,
      };
      if (canPersistServiceSelections) {
        professionalDetails.primaryServiceCategoryId = draft.categoryIds[0] || undefined;
        professionalDetails.serviceCategoryIds = draft.categoryIds;
        professionalDetails.serviceSubcategoryIds = draft.subcategoryIds;
      }
      await api.put('/worker/verification/professional-details', professionalDetails);
      updateUser({
        ...(draft.fullName.trim() ? { name: draft.fullName.trim() } : {}),
        ...(draft.phone.trim() ? { phone: draft.phone.trim() } : {}),
      });
      const reloaded = await loadProfile({ silent: options.silentRefresh });
      if (canPersistServiceSelections) {
        if (!reloaded) {
          throw new Error('Your profile was saved, but its service selections could not be reloaded for verification.');
        }
        const persistedDraft = makeDraft(reloaded.profile, user);
        if (
          !haveSameServiceIds(draft.categoryIds, persistedDraft.categoryIds)
          || !haveSameServiceIds(draft.subcategoryIds, persistedDraft.subcategoryIds)
        ) {
          throw new Error('The saved service selections do not match the selections returned by your profile.');
        }
      }
      setEditing(false);
      if (showSuccess) {
        Alert.alert(
          'Saved',
          canPersistServiceSelections
            ? 'Your worker profile has been updated.'
            : 'Your profile has been updated. Service selections were left unchanged because the active service lists could not be confirmed.'
        );
      }
      return true;
    } catch (error) {
      const msg = getApiErrorMessage(error, 'Your profile could not be saved.');
      setErrorMessage(msg);
      setSubmitFeedback({ type: 'error', message: msg });
      Alert.alert('Save failed', msg);
      await loadProfile({ silent: options.silentRefresh });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const commitSubcategorySelections = async () => {
    if (!canPersistServiceSelections) {
      const message = 'Service selections were not saved because some active categories or subcategories could not be confirmed. Retry loading them before saving.';
      setSubmitFeedback({ type: 'error', message });
      return;
    }
    setSavingServices(true);
    try {
      await api.put('/worker/verification/professional-details', {
        primaryServiceCategoryId: draft.categoryIds[0] || undefined,
        serviceCategoryIds: draft.categoryIds,
        serviceSubcategoryIds: draft.subcategoryIds,
      });
      const reloaded = await loadProfile({ silent: true });
      if (!reloaded) {
        throw new Error('Your services were submitted, but the saved selections could not be reloaded for verification.');
      }
      const persistedDraft = makeDraft(reloaded.profile, user);
      if (
        !haveSameServiceIds(draft.categoryIds, persistedDraft.categoryIds)
        || !haveSameServiceIds(draft.subcategoryIds, persistedDraft.subcategoryIds)
      ) {
        throw new Error('The saved service selections do not match the selections returned by your profile.');
      }
      setEditingServices(false);
      Alert.alert('Services updated', 'Your service subcategories have been saved.');
    } catch (error) {
      const msg = getApiErrorMessage(error, 'Could not update your service subcategories.');
      setSubmitFeedback({ type: 'error', message: msg });
      Alert.alert('Save failed', msg);
    } finally {
      setSavingServices(false);
    }
  };

  const saveSubcategorySelections = async () => {
    if (savingServices || lockedForReview || !canPersistServiceSelections) return;
    const savedIds = new Set(
      (profile?.serviceSubcategoryIds || [])
        .map(normalizeServiceId)
        .filter(Boolean)
    );
    const removedIds = [...savedIds].filter(id => !draft.subcategoryIds.includes(id));

    if (removedIds.length > 0) {
      try {
        const bookingsRes = await api.get('/bookings/worker');
        const bookingsList: any[] = Array.isArray(bookingsRes.data)
          ? bookingsRes.data
          : bookingsRes.data?.bookings || bookingsRes.data?.data || [];
        const hasLinkedBookings = bookingsList.some(b =>
          removedIds.includes(String(b?.subcategoryId || b?.serviceSubcategoryId || ''))
        );
        if (hasLinkedBookings) {
          Alert.alert(
            'Subcategory has existing bookings',
            'One or more removed subcategories have existing bookings. Existing bookings will remain intact, but new customers will not be able to book them. Save changes?',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Save Changes', onPress: () => void commitSubcategorySelections() },
            ]
          );
          return;
        }
      } catch {
        // Proceed if booking check is unavailable
      }
    }
    await commitSubcategorySelections();
  };

  const setAvailability = (day: number, patch: Partial<AvailabilitySlot>) => {
    setDraft(current => ({
      ...current,
      availability: current.availability.map(slot => slot.day === day ? { ...slot, ...patch } : slot),
    }));
  };

  const chooseUpload = (target: UploadTarget) => setUploadTarget(target);

  const chooseDocumentSide = (documentType: string, side: 'front' | 'back') => {
    chooseUpload({ kind: 'document', documentType, side });
  };

  const uploadSelectedDocumentSide = (documentType: string, side: 'front' | 'back') => {
    const key = `${documentType}-${side}`;
    const asset = selectedDocuments[key];
    if (asset) void uploadDocument(asset, { kind: 'document', documentType, side });
  };

  const discardSelectedDocumentSide = (documentType: string, side: 'front' | 'back') => {
    const key = `${documentType}-${side}`;
    setSelectedDocuments(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setUploadErrors(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const uploadPhoto = async (asset: UploadAsset) => {
    const extension = asset.name.toLowerCase().match(/\.(jpg|jpeg|png|webp)$/)?.[1];
    if (!extension || (asset.size !== undefined && asset.size > 5 * 1024 * 1024)) {
      Alert.alert('Photo not supported', 'Choose a JPG, PNG, or WebP image smaller than 5 MB.');
      return;
    }
    if (Platform.OS === 'web' && !asset.file) {
      Alert.alert('Upload failed', 'The selected image could not be read. Choose it again.');
      return;
    }
    setUploading('photo');
    setUploadProgress(0);
    try {
      const formData = new FormData();
      if (Platform.OS === 'web' && asset.file) {
        formData.append('file', asset.file, asset.name);
      } else {
        // React Native FormData accepts URI-backed file parts.
        // @ts-expect-error React Native extends the FormData file-part shape.
        formData.append('file', { uri: asset.uri, name: asset.name, type: asset.mimeType || `image/${extension}` });
      }
      const response = await api.post('/worker/verification/profile-photo', formData, {
        headers: Platform.OS === 'web' ? undefined : { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: event => setUploadProgress(event.total ? Math.round((event.loaded / event.total) * 100) : 0),
      });
      const photoUrl = response.data?.photoUrl;
      if (typeof photoUrl !== 'string' || !photoUrl) throw new Error('The server did not return the saved photo.');
      updateUser({ profileImage: photoUrl });
      await loadProfile();
    } catch (error) {
      Alert.alert('Photo upload failed', getApiErrorMessage(error, 'Try uploading your photo again.'));
    } finally {
      setUploading(null);
    }
  };

  const uploadDocument = async (asset: UploadAsset, target: UploadTarget & { kind: 'document' }) => {
    const progressKey = `${target.documentType}-${target.side}`;
    const document = documentMap.get(target.documentType);
    if (target.side === 'back' && (!document || !document.hasFront)) {
      const msg = 'Add and upload the front of this document before uploading its reverse side.';
      setUploadErrors(current => ({ ...current, [progressKey]: msg }));
      Alert.alert('Upload the front first', msg);
      return;
    }
    const fileError = getDocumentFileError(asset);
    if (fileError) {
      setUploadErrors(current => ({ ...current, [progressKey]: fileError }));
      Alert.alert('File not supported', fileError);
      return;
    }
    if (Platform.OS === 'web' && !asset.file) {
      const message = 'The selected file could not be read. Choose it again.';
      setUploadErrors(current => ({ ...current, [progressKey]: message }));
      Alert.alert('Upload failed', message);
      return;
    }
    const extension = asset.name.toLowerCase().match(/\.(jpg|jpeg|png|webp|pdf)$/)?.[1] || 'jpg';
    const input = documentInputs[target.documentType] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
    if (['AADHAAR', 'PAN', 'DRIVING_LICENSE', 'POLICE_VERIFICATION'].includes(target.documentType) && !input.number.trim() && !document?.documentNumberLast4) {
      const msg = `Enter the ${target.documentType === 'POLICE_VERIFICATION' ? 'police reference number' : 'number shown on your document'}.`;
      setUploadErrors(current => ({ ...current, [progressKey]: msg }));
      Alert.alert('Document number required', msg);
      return;
    }
    if (target.documentType === 'AADHAAR' && input.number.trim() && !/^\d{12}$/.test(input.number.trim())) {
      const msg = 'Enter the 12-digit Aadhaar number.';
      setUploadErrors(current => ({ ...current, [progressKey]: msg }));
      Alert.alert('Invalid Aadhaar number', msg);
      return;
    }
    if (target.documentType === 'PAN' && input.number.trim() && !/^[A-Z]{5}\d{4}[A-Z]$/.test(input.number.trim().toUpperCase())) {
      const msg = 'Enter a valid PAN number, for example ABCDE1234F.';
      setUploadErrors(current => ({ ...current, [progressKey]: msg }));
      Alert.alert('Invalid PAN number', msg);
      return;
    }
    const isPermanentIdentityDoc = target.documentType === 'AADHAAR' || target.documentType === 'PAN';
    const dateValidation = validateKycDocumentDates({
      documentType: target.documentType,
      issueDate: input.issueDate,
      expiryDate: isPermanentIdentityDoc ? '' : input.expiryDate,
      hasSavedIssueDate: Boolean(document?.issueDate),
      requireIssueDateOnMissing: true,
    });
    if (!dateValidation.valid && dateValidation.firstError) {
      setUploadErrors(current => ({ ...current, [progressKey]: dateValidation.firstError! }));
      Alert.alert(dateValidation.issueDateError ? 'Issue date required' : 'Invalid expiry date', dateValidation.firstError);
      return;
    }
    setUploading(progressKey);
    setUploadProgress(0);
    setUploadErrors(current => {
      const next = { ...current };
      delete next[progressKey];
      return next;
    });
    try {
      const formData = new FormData();
      if (Platform.OS === 'web' && asset.file) {
        formData.append('file', asset.file, asset.name);
      } else {
        // React Native FormData accepts URI-backed file parts.
        // @ts-expect-error React Native extends the FormData file-part shape.
        formData.append('file', { uri: asset.uri, name: asset.name, type: asset.mimeType || (extension === 'pdf' ? 'application/pdf' : `image/${extension}`) });
      }
      formData.append('documentType', target.documentType);
      if (input.number.trim()) formData.append('documentNumber', input.number.trim());
      if (input.issueDate) formData.append('issueDate', input.issueDate);
      if (input.expiryDate && !isPermanentIdentityDoc) formData.append('expiryDate', input.expiryDate);
      if (input.vehicleCategories) formData.append('vehicleCategories', input.vehicleCategories);

      const endpoint = document
        ? `/worker/verification/documents/${document.id}/sides/${target.side}`
        : '/worker/verification/documents';
      const requestHeaders: Record<string, string | undefined> = {
        'Idempotency-Key': `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      if (Platform.OS !== 'web') {
        requestHeaders['Content-Type'] = 'multipart/form-data';
      } else {
        requestHeaders['Content-Type'] = undefined;
      }
      const requestConfig = {
        headers: requestHeaders as Record<string, string>,
        onUploadProgress: (event: { loaded: number; total?: number }) =>
          setUploadProgress(event.total ? Math.round((event.loaded / event.total) * 100) : 0),
      };
      let response;
      try {
        response = await api.post(endpoint, formData, requestConfig);
      } catch (postError: any) {
        if (document && target.side === 'front' && postError?.response?.status === 404) {
          response = await api.put(`/worker/verification/documents/${document.id}`, formData, requestConfig);
        } else {
          throw postError;
        }
      }
      const serverDoc = response.data?.document as WorkerDocument | undefined;
      const savedId = serverDoc?.id ? String(serverDoc.id) : '';
      if (response.data?.success !== true || !savedId) {
        throw new Error('The server did not confirm that this document was saved.');
      }
      const sideConfirmedInResponse = target.side === 'front'
        ? serverDoc?.hasFront !== false
        : serverDoc?.hasBack !== false;
      if (!sideConfirmedInResponse) {
        throw new Error('The server did not confirm that this document side was saved.');
      }

      setDocuments(current => mergeUploadedDocument(current, serverDoc!) as WorkerDocument[]);
      setSelectedDocuments(current => clearUploadedSideSelection(current, target.documentType, target.side, asset));

      const refreshed = await loadProfile({ silent: true });
      const savedDocument = refreshed?.documents.find(item => String(item.id) === savedId);
      if (!savedDocument || (target.side === 'front' ? !savedDocument.hasFront : !savedDocument.hasBack)) {
        throw new Error('The upload was accepted, but the saved document could not be confirmed in your refreshed profile. Refresh your profile before retrying.');
      }
      if (input.number.trim()) {
        setDocumentInputs(current => ({
          ...current,
          [target.documentType]: { ...input, number: '' },
        }));
      }
      Alert.alert('Document uploaded', 'Your document is saved and waiting for admin review. Uploading never approves it automatically.');
    } catch (error) {
      const message = getApiErrorMessage(error, 'Try uploading this document again.');
      setUploadErrors(current => ({ ...current, [progressKey]: message }));
      Alert.alert('Document upload failed', message);
    } finally {
      setUploading(null);
    }
  };

  const removeDocument = async (document: WorkerDocument) => {
    setRemovingDocumentId(document.id);
    try {
      const response = await api.delete(`/worker/verification/documents/${document.id}`);
      if (response.data?.success !== true) throw new Error('The server did not confirm document removal.');
      const refreshed = await loadProfile();
      if (!refreshed || refreshed.documents.some(item => item.id === document.id)) {
        throw new Error('The server accepted removal, but the refreshed profile still lists this document. Refresh your profile before continuing.');
      }
      setDocumentToRemove(null);
      Alert.alert('Document removed', 'The document was removed from your current KYC profile.');
    } catch (error) {
      const message = getApiErrorMessage(error, 'This document could not be removed.');
      setErrorMessage(message);
      Alert.alert('Remove failed', message);
    } finally {
      setRemovingDocumentId(null);
    }
  };

  const openPicker = async (source: 'camera' | 'gallery' | 'files') => {
    const target = uploadTarget;
    setUploadTarget(null);
    if (!target) return;
    try {
      let asset: UploadAsset | undefined;
      if (source === 'files') {
        const result = await DocumentPicker.getDocumentAsync({
          type: target.kind === 'photo' ? ['image/jpeg', 'image/png', 'image/webp'] : ['image/*', 'application/pdf'],
          copyToCacheDirectory: true,
          multiple: false,
        });
        if (!result.canceled && result.assets[0]) {
          const file = result.assets[0];
          asset = { uri: file.uri, name: file.name, mimeType: file.mimeType || undefined, size: file.size || undefined, file: file.file };
        }
      } else {
        if (source === 'camera') {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!permission.granted) {
            Alert.alert('Camera permission required', 'Allow camera access to capture a document image.');
            return;
          }
        } else {
          const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!permission.granted) {
            Alert.alert('Photo access required', 'Allow gallery access to choose a document image.');
            return;
          }
        }
        const result = source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
        if (!result.canceled && result.assets[0]) {
          const image = result.assets[0];
          asset = {
            uri: image.uri,
            name: image.fileName || image.uri.split(/[\\/]/).pop() || 'worker-document.jpg',
            mimeType: image.mimeType || undefined,
            size: image.fileSize || undefined,
            file: image.file || undefined,
          };
        }
      }
      if (!asset) return;
      if (target.kind === 'photo') await uploadPhoto(asset);
      else {
        const key = `${target.documentType}-${target.side}`;
        if (Platform.OS === 'web' && !asset.file) {
          const message = 'The selected file could not be read. Choose it again.';
          setUploadErrors(current => ({ ...current, [key]: message }));
          Alert.alert('Upload failed', message);
          return;
        }
        const fileError = getDocumentFileError(asset);
        if (fileError) {
          setUploadErrors(current => ({ ...current, [key]: fileError }));
          Alert.alert('File not supported', fileError);
          return;
        }
        setSelectedDocuments(current => ({ ...current, [key]: asset }));
        setUploadErrors(current => {
          const next = { ...current };
          delete next[key];
          return next;
        });
      }
    } catch (error) {
      Alert.alert('Selection failed', getApiErrorMessage(error, 'Unable to open the selected picker.'));
    }
  };

  const openPreview = async (document: WorkerDocument, side: 'front' | 'back') => {
    const path = `/worker/verification/documents/${document.id}/access`;
    const fileType = side === 'back' ? 'back' : 'front';
    try {
      if (Platform.OS === 'web') {
        const response = await api.get(path, { params: { side: fileType }, responseType: 'blob' });
        setPreview({
          uri: URL.createObjectURL(response.data as Blob),
          mimeType: response.data.type || 'application/octet-stream',
          temporary: true,
        });
      } else {
        await api.get(path, { params: { side: fileType }, responseType: 'arraybuffer' });
        const token = await storage.getItem('accessToken');
        if (!token) throw new Error('Your secure session expired. Sign in again to preview this document.');
        setPreview({
          uri: `${API_BASE_URL}${path}?side=${fileType}`,
          mimeType: side === 'back' ? document.backFileMimeType || 'image/*' : document.fileMimeType || 'image/*',
          token: token || undefined,
          temporary: false,
        });
      }
    } catch (error) {
      Alert.alert('Preview unavailable', getApiErrorMessage(error, 'This document could not be opened.'));
    }
  };

  const closePreview = () => {
    if (preview?.temporary) URL.revokeObjectURL(preview.uri);
    setPreview(null);
  };

  const submitVerification = async () => {
    if (submissionInFlight.current) return;
    setSubmitFeedback(null);

    if (!declarationAccepted || !consentAccepted) {
      const msg = 'Confirm the declaration and identity-verification consent before submitting.';
      setSubmitFeedback({ type: 'error', message: msg });
      Alert.alert('Consent required', msg);
      return;
    }
    if (Object.keys(selectedDocuments).length) {
      const msg = 'Selected local files are not part of your saved KYC record. Upload or discard each selected file before submitting.';
      setSubmitFeedback({ type: 'error', message: msg });
      Alert.alert('Upload selected files first', msg);
      return;
    }
    const validationError = validateDraft(true);
    if (validationError) {
      setSubmitFeedback({ type: 'error', message: validationError });
      Alert.alert('Complete your profile first', validationError);
      return;
    }
    const missingSides: string[] = [];
    requiredDocumentTypes.forEach(type => {
      const doc = documentMap.get(type);
      const cardDef = DOCUMENT_CARDS.find(c => c.type === type);
      const requiresBack = Boolean((cardDef?.sides as readonly string[] | undefined)?.includes('back'));
      if (!doc?.hasFront) {
        missingSides.push(`${type.replace(/_/g, ' ')} (Front)`);
      } else if (requiresBack && !doc?.hasBack) {
        missingSides.push(`${type.replace(/_/g, ' ')} (Back)`);
      }
    });
    if (missingSides.length) {
      const msg = `Upload required document sides before submitting: ${missingSides.join(', ')}.`;
      setSubmitFeedback({ type: 'error', message: msg });
      Alert.alert('Documents required', msg);
      return;
    }

    submissionInFlight.current = true;
    setSubmitting(true);
    const endpoint = ['CHANGES_REQUIRED', 'REJECTED'].includes(profileStatus)
      ? '/worker/verification/resubmit'
      : '/worker/verification/submit';
    try {
      const documentsWithDateChanges = documents.filter(document => {
        const input = documentInputs[document.documentType] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
        return hasUnsavedDocumentMetadata(document, input);
      });
      for (const document of documentsWithDateChanges) {
        await saveDocumentDates(document.documentType, { silent: true, refresh: false });
      }
      if (documentsWithDateChanges.length) {
        const refreshedDates = await loadProfile({ silent: true });
        if (!refreshedDates) throw new Error('Could not confirm your saved document dates. Retry before submitting.');
        for (const document of documentsWithDateChanges) {
          const input = documentInputs[document.documentType] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
          const savedDocument = refreshedDates.documents.find(item => String(item.id) === String(document.id));
          if (!savedDocument
            || dateOnly(savedDocument.issueDate) !== input.issueDate.trim()
            || dateOnly(savedDocument.expiryDate) !== input.expiryDate.trim()
            || (input.number.trim() && savedDocument.documentNumberLast4 !== input.number.trim().slice(-4))) {
            throw new Error(`Could not confirm the saved dates for ${document.documentType.replace(/_/g, ' ')}. Retry before submitting.`);
          }
        }
      }
      if (editing) {
        const saved = await saveProfile(false, { silentRefresh: true });
        if (!saved) return;
      }
      console.log('[KYC_SUBMIT_REQUEST]', { method: 'POST', endpoint });
      const response = await api.post(endpoint, { declarationAccepted, consentAccepted });
      console.log('[KYC_SUBMIT_RESPONSE]', {
        method: 'POST',
        endpoint,
        status: response.status,
        success: response.data?.success,
        verificationStatus: response.data?.data?.status,
      });
      if (response.data?.success !== true) throw new Error('The server did not confirm KYC submission.');
      const refreshed = await loadProfile({ silent: true });
      setDeclarationAccepted(false);
      setConsentAccepted(false);
      const currentStatus = refreshed?.profile?.verificationStatus || response.data?.data?.status || 'SUBMITTED';
      if (refreshed && !['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(currentStatus)) {
        const msg = `The server accepted the submission, but the refreshed status is ${statusLabel(currentStatus)}.`;
        setSubmitFeedback({ type: 'error', message: msg });
        Alert.alert('Submission status needs attention', msg);
        return;
      }
      const successMsg = refreshed
        ? 'Your saved KYC documents are now pending admin review. They will not be approved automatically.'
        : `The server accepted your submission (${statusLabel(currentStatus)}), but your profile could not be refreshed. Use Retry to confirm the saved documents.`;
      setSubmitFeedback({ type: 'success', message: successMsg });
      Alert.alert('Submitted for review', successMsg);
    } catch (error: any) {
      console.error('[KYC_SUBMIT_ERROR]', {
        method: 'POST',
        endpoint,
        status: error?.response?.status || 0,
        errorCode: error?.response?.data?.errorCode,
        message: error?.response?.data?.message || error?.userMessage || error?.message,
      });
      const refreshed = await loadProfile({ silent: true });
      if (['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(refreshed?.profile?.verificationStatus || '')) {
        setDeclarationAccepted(false);
        setConsentAccepted(false);
        const msg = 'The server has your KYC submission. Your profile was refreshed to confirm its status.';
        setSubmitFeedback({ type: 'success', message: msg });
        Alert.alert('Submitted for review', msg);
      } else {
        const msg = getApiErrorMessage(error, 'Your profile could not be submitted for review.');
        setSubmitFeedback({ type: 'error', message: msg });
        Alert.alert('Submission failed', msg);
      }
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  };

  const field = (
    label: string,
    key: keyof Omit<ProfileDraft, 'availability'>,
    options: { placeholder?: string; keyboardType?: 'default' | 'numeric' | 'phone-pad'; multiline?: boolean } = {},
  ) => (
    <View style={styles.field} key={key}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={draft[key] as string}
        onChangeText={value => updateDraft(key, value)}
        editable={editing && !lockedForReview}
        placeholder={options.placeholder}
        placeholderTextColor="#9AA5B4"
        keyboardType={options.keyboardType || 'default'}
        multiline={options.multiline}
        style={[styles.input, options.multiline && styles.multiline, !editing && styles.readOnlyInput]}
      />
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header title="Worker Profile" />
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#C85A18" />
          <Text style={styles.loadingText}>Loading your secure profile…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header title="Worker Profile" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={styles.avatarArea}>
              <ProfileAvatar user={{ ...user, profileImage: profile?.profilePhotoId || user?.profileImage }} size="2xl" showBadge />
              <TouchableOpacity style={styles.photoButton} onPress={() => chooseUpload({ kind: 'photo' })} disabled={uploading === 'photo' || lockedForReview}>
                {uploading === 'photo' ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="camera-outline" size={18} color="#fff" />}
              </TouchableOpacity>
            </View>
            <View style={styles.heroIdentity}>
              <View style={styles.brandLine}><View style={styles.brandMark} /><Text style={styles.brand}>SHADOWMEN <Text style={styles.brandLight}>PRO</Text></Text></View>
              <Text style={styles.heroName}>{profile?.fullName || user?.name || 'Worker profile'}</Text>
              <Text style={styles.heroCategory}>{categoryNames === 'Choose one or more service categories' ? 'Professional service provider' : categoryNames}</Text>
              <View style={styles.ratingRow}>
                <Ionicons name="star" size={14} color="#E99A23" />
                <Text style={styles.ratingText}>{profile?.averageRating ? profile.averageRating.toFixed(1) : 'New'}{profile?.ratingCount ? ` · ${profile.ratingCount} reviews` : ''}</Text>
                {profile?.verificationBadge && <View style={styles.verifiedTag}><Ionicons name="checkmark-circle" size={14} color="#138454" /><Text style={styles.verifiedText}>Verified</Text></View>}
              </View>
            </View>
          </View>
          <View style={styles.completionRow}>
            <View style={styles.completionTitleRow}><Text style={styles.completionTitle}>Profile completion</Text><Text style={styles.completionValue}>{completion}%</Text></View>
            <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${completion}%` }]} /></View>
          </View>
          <View style={styles.heroFooter}>
            <View style={[styles.statusPill, { backgroundColor: statusColor(profileStatus).bg }]}>
              <Text style={[styles.statusPillText, { color: statusColor(profileStatus).text }]}>{statusLabel(profileStatus)}</Text>
            </View>
            {editing ? (
              <View style={styles.editActions}>
                <TouchableOpacity style={styles.cancelButton} onPress={() => { setDraft(makeDraft(profile, user)); setEditing(false); }} disabled={saving}>
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.primaryButton} onPress={() => void saveProfile()} disabled={saving || lockedForReview}>
                  {saving ? <ActivityIndicator color="#fff" size="small" /> :                   <Text style={styles.primaryButtonText}>Save draft</Text>}
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity style={styles.editButton} onPress={() => setEditing(true)} disabled={lockedForReview}>
                <Ionicons name="create-outline" size={16} color="#A84A16" />
                <Text style={styles.editButtonText}>Edit profile</Text>
              </TouchableOpacity>
            )}
          </View>
          {uploading === 'photo' && (
            <View style={styles.photoProgress}><View style={[styles.progressFill, { width: `${uploadProgress}%` }]} /><Text style={styles.progressCaption}>Photo upload {uploadProgress}%</Text></View>
          )}
        </View>

        {errorMessage ? (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={18} color="#B42318" />
            <Text style={styles.errorText}>{errorMessage}</Text>
            <TouchableOpacity onPress={() => void loadProfile()}><Text style={styles.retryText}>Retry</Text></TouchableOpacity>
          </View>
        ) : null}
        {lockedForReview && (
          <View style={styles.infoBanner}>
            <Ionicons name="lock-closed-outline" size={18} color="#8A4B08" />
            <Text style={styles.infoText}>Your profile is locked while SHADOWMEN reviews your submission. You can update documents when changes are requested.</Text>
          </View>
        )}
        {profile?.rejectionReason && ['CHANGES_REQUIRED', 'REJECTED'].includes(profileStatus) && (
          <View style={styles.errorBanner}>
            <Ionicons name="information-circle-outline" size={18} color="#B42318" />
            <Text style={styles.errorText}>Review feedback: {profile.rejectionReason}</Text>
          </View>
        )}
        {profile?.driverType === 'AGENCY' && (
          <View style={styles.infoBanner}>
            <Ionicons name="shield-checkmark-outline" size={18} color="#8A4B08" />
            <View style={{ flex: 1 }}>
              <Text style={styles.infoText}>Agency verification: {profile.agencyVerificationStatus || 'PENDING'}</Text>
              {profile.agencyRejectionReason ? <Text style={styles.errorText}>Agency reason: {profile.agencyRejectionReason}</Text> : null}
            </View>
          </View>
        )}
        <View style={styles.infoBanner}>
          <Ionicons name="shield-outline" size={18} color="#8A4B08" />
          <View style={{ flex: 1 }}>
            <Text style={styles.infoText}>Super Admin verification: {profile?.superAdminVerificationStatus || 'PENDING'}</Text>
            {profile?.superAdminRejectionReason ? <Text style={styles.errorText}>Super Admin reason: {profile.superAdminRejectionReason}</Text> : null}
          </View>
        </View>
        {profileStatus === 'REJECTED' && (
          <View style={styles.infoBanner}>
            <Ionicons name="refresh-circle-outline" size={18} color="#8A4B08" />
            <Text style={styles.infoText}>Update the requested profile details or documents, then resubmit verification. Agency Drivers must receive both approvals again.</Text>
          </View>
        )}

        <Section title="Personal information" subtitle="Your account details are protected and only shared as required for service." icon="person-outline">
          {field('Full name', 'fullName', { placeholder: 'As shown on your identity document' })}
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Email address</Text>
            <TextInput value={user?.email || ''} editable={false} style={[styles.input, styles.readOnlyInput]} />
            <Text style={styles.helperText}>Verified email addresses are managed in account settings.</Text>
          </View>
          {field('Phone number', 'phone', { keyboardType: 'phone-pad', placeholder: '+91' })}
          {field('Date of birth', 'dateOfBirth', { placeholder: 'YYYY-MM-DD' })}
          {field('Street address', 'address', { placeholder: 'House / street / locality' })}
          <View style={styles.twoColumns}>
            {field('City', 'city', { placeholder: 'City' })}
            {field('State', 'state', { placeholder: 'State' })}
          </View>
          {field('PIN code', 'postalCode', { keyboardType: 'numeric', placeholder: '6-digit PIN code' })}
        </Section>

        <Section title="Professional details" subtitle="Help customers understand the services and experience you offer." icon="briefcase-outline">
          <Text style={styles.fieldLabel}>Services offered</Text>
          <Text style={[styles.fieldLabel, { marginTop: 4 }]}>Specific services you provide</Text>
          {categoriesLoading || subcategoriesLoading ? <ActivityIndicator size="small" color="#EA5800" /> : null}
          {categoryLoadError ? (
            <View style={{ marginBottom: 8 }}>
              <Text style={styles.errorText}>{categoryLoadError}</Text>
              <TouchableOpacity onPress={() => void retryCategories()}>
                <Text style={styles.retryText}>Retry loading categories</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {subcategoryLoadError ? (
            <View style={{ marginBottom: 8 }}>
              <Text style={styles.errorText}>{subcategoryLoadError}</Text>
              <TouchableOpacity onPress={() => setSubcategoryReloadKey(value => value + 1)}>
                <Text style={styles.retryText}>Retry loading services</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {selectedCategories.length === 0 ? (
            draft.categoryIds.length === 0 ? (
              <Text style={styles.helperText}>
                Please select your main service categories in My Services &amp; Subcategories first.
              </Text>
            ) : hasUnavailableSelectedCategories ? (
              <Text style={styles.helperText}>Saved categories are not currently available and have been preserved.</Text>
            ) : null
          ) : (
            selectedCategories.map(category => {
              const childOptions = availableSubcategories.filter(option => option.categoryId === category.id);
              return (
                <View key={category.id} style={[styles.documentCard, { width: '100%', marginBottom: 8 }]}>
                  <Text style={styles.fieldLabel}>{category.name}</Text>
                  {childOptions.length > 0 ? (
                    <View style={styles.categoryGrid}>
                      {childOptions.map(subcategory => {
                        const selected = draft.subcategoryIds.includes(subcategory.id);
                        return (
                          <TouchableOpacity
                            key={subcategory.id}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected, disabled: !canEditServiceSelections || subcategoriesLoading || Boolean(subcategoryLoadError) }}
                            disabled={!canEditServiceSelections || subcategoriesLoading || Boolean(subcategoryLoadError)}
                            style={[styles.categoryChip, selected && styles.categoryChipSelected]}
                            onPress={() => toggleDraftSubcategory(subcategory.id)}
                          >
                            <Ionicons
                              name={selected ? 'checkbox' : 'square-outline'}
                              size={14}
                              color={selected ? '#FFFFFF' : '#64748B'}
                              style={{ marginRight: 4 }}
                            />
                            <Text style={[styles.categoryChipText, selected && styles.categoryChipTextSelected]}>
                              {subcategory.name}
                              {Number(subcategory.basePrice) > 0
                                ? ` • ₹${Number(subcategory.basePrice).toFixed(0)} (${subcategory.pricingType === 'FIXED' ? 'Fixed' : subcategory.pricingType === 'DAILY' ? 'Daily' : 'Hourly'})`
                                : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : !subcategoriesLoading && !subcategoryLoadError ? (
                    <Text style={styles.helperText}>No active subcategories available for this category yet.</Text>
                  ) : null}
                </View>
              );
            })
          )}
          {hasUnavailableSelectedSubcategories ? (
            <Text style={[styles.helperText, { marginBottom: 8 }]}>
              Some saved specific services are unavailable in the active list and have been preserved.
            </Text>
          ) : null}
          {!subcategorySelectionsValid && !hasUnavailableSelectedSubcategories ? (
            <Text style={[styles.errorText, { marginBottom: 8 }]}>
              Each selected specific service must belong to a selected main category.
            </Text>
          ) : null}
          <Text style={styles.helperText}>
            Specific services: {availableSubcategories.filter(item => draft.subcategoryIds.includes(item.id)).map(item => item.name).join(', ') || 'None selected'}
          </Text>
          {field('Skills (comma separated)', 'skills', { placeholder: 'Repairs, installation, maintenance' })}
          {field('Years of experience', 'yearsOfExperience', { keyboardType: 'numeric', placeholder: 'e.g. 5' })}
          {field('Hourly rate (₹)', 'hourlyRate', { keyboardType: 'numeric', placeholder: 'e.g. 350' })}
          {field('Professional bio', 'bio', { placeholder: 'Describe your experience and the work you do', multiline: true })}
          {field('Languages', 'languages', { placeholder: 'Hindi, English' })}
          {field('Service area radius (km)', 'serviceRadiusKm', { keyboardType: 'numeric', placeholder: '10' })}
        </Section>

        <Section
          title="My Services & Subcategories"
          subtitle="Choose your main service categories and the active subcategories you offer."
          icon="list-outline"
        >
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginBottom: 10 }}>
            {!editingServices ? (
              <TouchableOpacity
                style={[styles.secondaryButton, lockedForReview && styles.disabledButton]}
                disabled={lockedForReview}
                onPress={() => setEditingServices(true)}
              >
                <Ionicons name="create-outline" size={16} color="#1E293B" />
                <Text style={styles.secondaryButtonText}>{draft.categoryIds.length ? 'Edit Services' : 'Choose Services'}</Text>
              </TouchableOpacity>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.secondaryButton}
                  disabled={savingServices}
                  onPress={() => {
                    const restored = makeDraft(profile, user);
                    setDraft(current => ({
                      ...current,
                      categoryIds: restored.categoryIds,
                      subcategoryIds: restored.subcategoryIds,
                    }));
                    setEditingServices(false);
                  }}
                >
                  <Text style={styles.secondaryButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.uploadButton, (savingServices || !canPersistServiceSelections) && styles.disabledButton]}
                  disabled={savingServices || !canPersistServiceSelections}
                  onPress={() => void saveSubcategorySelections()}
                >
                  {savingServices ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="checkmark-outline" size={16} color="#fff" />}
                  <Text style={styles.uploadButtonText}>{savingServices ? 'Saving...' : 'Save Changes'}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          <Text style={styles.fieldLabel}>Main service categories</Text>
          <ServiceCategoryPicker
            categories={categories}
            selectedCategoryIds={draft.categoryIds}
            editable={canEditServiceSelections}
            loading={categoriesLoading}
            error={categoryLoadError}
            onRetry={() => void retryCategories()}
            onToggle={toggleDraftCategory}
          />
          {hasUnavailableSelectedCategories ? (
            <Text style={[styles.helperText, { marginBottom: 10 }]}>
              Some saved categories are not in the active list and are being preserved. Service selections cannot be saved until they are resolved.
            </Text>
          ) : null}
          {subcategoriesLoading ? <ActivityIndicator size="small" color="#EA5800" /> : null}
          {subcategoryLoadError ? (
            <View style={{ marginBottom: 10 }}>
              <Text style={styles.errorText}>{subcategoryLoadError}</Text>
              <TouchableOpacity onPress={() => setSubcategoryReloadKey(value => value + 1)}>
                <Text style={styles.retryText}>Retry loading services</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {hasUnavailableSelectedSubcategories ? (
            <Text style={[styles.helperText, { marginBottom: 10 }]}>
              Some previously saved services are not in the active list and are being preserved. Service selections cannot be saved until the list is available or the old assignments are resolved.
            </Text>
          ) : null}

          {selectedCategories.length === 0 ? (
            <Text style={styles.helperText}>No main categories assigned yet. Choose one or more above to see available services.</Text>
          ) : (
            selectedCategories.map(category => {
                const isExpanded = expandedCategoryIds[category.id] !== false;
                const catSubs = availableSubcategories.filter(s => s.categoryId === category.id);
                const selectedCount = catSubs.filter(s => draft.subcategoryIds.includes(s.id)).length;
                return (
                  <View key={category.id} style={styles.documentCard}>
                    <TouchableOpacity
                      style={styles.documentHeading}
                      onPress={() =>
                        setExpandedCategoryIds(prev => ({ ...prev, [category.id]: !isExpanded }))
                      }
                      activeOpacity={0.75}
                    >
                      <View style={styles.documentTitleArea}>
                        <Text style={styles.documentTitle}>{category.name}</Text>
                        <Text style={styles.helperText}>
                          {selectedCount} of {catSubs.length} selected
                        </Text>
                      </View>
                      <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={18} color="#475569" />
                    </TouchableOpacity>
                    {isExpanded ? (
                      <View style={[styles.categoryGrid, { marginTop: 8 }]}>
                        {subcategoriesLoading ? (
                          <ActivityIndicator size="small" color="#EA5800" />
                        ) : catSubs.length === 0 && !subcategoryLoadError ? (
                          <Text style={styles.helperText}>No active subcategories available for this category yet.</Text>
                        ) : catSubs.length > 0 ? (
                          catSubs.map(sub => {
                            const selected = draft.subcategoryIds.includes(sub.id);
                            return (
                              <TouchableOpacity
                                key={sub.id}
                                disabled={!canEditServiceSelections || subcategoriesLoading || Boolean(subcategoryLoadError)}
                                style={[
                                  styles.categoryChip,
                                  selected && styles.categoryChipSelected,
                                  !canEditServiceSelections && !selected && { opacity: 0.65 },
                                ]}
                                onPress={() => toggleDraftSubcategory(sub.id)}
                              >
                                <Ionicons
                                  name={selected ? 'checkbox' : 'square-outline'}
                                  size={14}
                                  color={selected ? '#FFFFFF' : '#64748B'}
                                  style={{ marginRight: 4 }}
                                />
                                <Text style={[styles.categoryChipText, selected && styles.categoryChipTextSelected]}>
                                  {sub.name}
                                </Text>
                              </TouchableOpacity>
                            );
                          })
                        ) : (
                          <Text style={styles.helperText}>Could not load active services. Retry loading them above.</Text>
                        )}
                      </View>
                    ) : null}
                  </View>
                );
              })
          )}
        </Section>

        <Section title="Availability & working hours" subtitle="Set the days and hours you are usually available." icon="time-outline">
          {draft.availability.map(slot => (
            <View key={slot.day} style={styles.availabilityRow}>
              <TouchableOpacity
                style={styles.dayToggle}
                onPress={() => editing && !lockedForReview && setAvailability(slot.day, { isWorking: !slot.isWorking })}
                disabled={!editing || lockedForReview}
              >
                <View style={[styles.checkbox, slot.isWorking && styles.checkboxOn]}>{slot.isWorking && <Ionicons name="checkmark" size={13} color="#fff" />}</View>
                <Text style={styles.dayName}>{DAYS[slot.day]}</Text>
              </TouchableOpacity>
              {slot.isWorking ? (
                <View style={styles.hoursInputs}>
                  <TextInput value={slot.start} editable={editing && !lockedForReview} onChangeText={start => setAvailability(slot.day, { start })} style={styles.timeInput} placeholder="09:00" />
                  <Text style={styles.toText}>to</Text>
                  <TextInput value={slot.end} editable={editing && !lockedForReview} onChangeText={end => setAvailability(slot.day, { end })} style={styles.timeInput} placeholder="18:00" />
                </View>
              ) : <Text style={styles.dayOff}>Day off</Text>}
            </View>
          ))}
          <Text style={styles.helperText}>Use 24-hour time (HH:MM). Changes are saved with your profile.</Text>
        </Section>

        <Section title="KYC documents" subtitle="Your uploads are encrypted in private storage and reviewed by SHADOWMEN admins." icon="shield-checkmark-outline">
          <View style={styles.privacyBanner}>
            <Ionicons name="lock-closed" size={17} color="#256B50" />
            <Text style={styles.privacyText}>Identity documents are private. Only you and authorized verification admins can view them.</Text>
          </View>
          {DOCUMENT_CARDS.map(card => {
            const doc = documentMap.get(card.type);
            const isRequired = requiredDocumentTypes.includes(card.type) || card.required;
            const cardInput = documentInputs[card.type] || { number: '', issueDate: '', expiryDate: '', vehicleCategories: '' };
            const cardDatesDirty = Boolean(doc && hasUnsavedDocumentDates(doc, cardInput));
            const cardMetadataDirty = Boolean(doc && hasUnsavedDocumentMetadata(doc, cardInput));
            const savingDates = savingDocumentDates === card.type;
            const cardDateValidation = validateKycDocumentDates({
              documentType: card.type,
              issueDate: cardInput.issueDate,
              expiryDate: cardInput.expiryDate,
              hasSavedIssueDate: Boolean(doc?.issueDate),
              requireIssueDateOnMissing: false,
            });
            const savedExpiryText = doc?.expiryDate ? dateOnly(doc.expiryDate) : '';
            const savedDaysToExpiry = savedExpiryText ? getKycExpiryDaysRemaining(savedExpiryText) : null;
            const inputExpiryText = cardInput.expiryDate.trim();
            const inputDaysToExpiry = isValidCalendarDate(inputExpiryText)
              ? getKycExpiryDaysRemaining(inputExpiryText)
              : null;
            const daysToExpiry = cardDatesDirty && inputDaysToExpiry !== null
              ? inputDaysToExpiry
              : savedDaysToExpiry;
            const expiryWarning = daysToExpiry !== null && daysToExpiry <= 30;
            const savedExpiredPendingUpdate = Boolean(
              cardDatesDirty
              && inputDaysToExpiry !== null
              && inputDaysToExpiry > 30
              && savedDaysToExpiry !== null
              && savedDaysToExpiry < 0
            );
            return (
              <View key={card.type} style={styles.documentCard}>
                <View style={styles.documentHeading}>
                  <View style={styles.documentIcon}><Ionicons name={card.icon} size={19} color="#A84A16" /></View>
                  <View style={styles.documentTitleArea}>
                    <Text style={styles.documentTitle}>{card.title}</Text>
                    <Text style={styles.documentRequired}>{card.type === 'DRIVING_LICENSE' ? 'Required for driving services only' : isRequired ? 'Required for verification' : 'Optional'}</Text>
                  </View>
                  <View style={[styles.statusPill, { backgroundColor: statusColor(doc?.verificationStatus).bg }]}>
                    <Text style={[styles.statusPillText, { color: statusColor(doc?.verificationStatus).text }]}>{statusLabel(doc?.verificationStatus)}</Text>
                  </View>
                </View>
                {card.number && (
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{card.type === 'AADHAAR' ? 'Aadhaar number' : card.type === 'PAN' ? 'PAN number' : card.type === 'DRIVING_LICENSE' ? 'Licence number' : 'Police reference number'}</Text>
                    <TextInput
                      value={cardInput.number}
                      editable={!lockedForReview}
                      onChangeText={value => updateDocumentInput(card.type, 'number', value)}
                      placeholder={doc?.documentNumberLast4 ? `Saved •••• ${doc.documentNumberLast4} (leave blank to keep)` : 'Enter document number'}
                      placeholderTextColor="#9AA5B4"
                      autoCapitalize={card.type === 'PAN' ? 'characters' : 'none'}
                      style={styles.input}
                      secureTextEntry
                    />
                    {doc?.documentNumberLast4 && <Text style={styles.helperText}>Only the last four digits are shown. Full numbers are never returned by the API.</Text>}
                  </View>
                )}
                {card.type === 'DRIVING_LICENSE' && (
                  <View style={styles.twoColumns}>
                    <View style={styles.field}>
                      <Text style={styles.fieldLabel}>Vehicle categories</Text>
                      <TextInput value={cardInput.vehicleCategories} editable={!lockedForReview} onChangeText={value => updateDocumentInput(card.type, 'vehicleCategories', value)} placeholder="LMV, MCWG" style={styles.input} />
                    </View>
                  </View>
                )}
                {card.type !== 'AADHAAR' && card.type !== 'PAN' && (
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Expiry date (optional)</Text>
                    <TextInput value={cardInput.expiryDate} editable={!lockedForReview} onChangeText={value => updateDocumentInput(card.type, 'expiryDate', value)} placeholder="YYYY-MM-DD" style={styles.input} />
                    {cardDateValidation.expiryDateError && (
                      <Text style={styles.uploadErrorText}>{cardDateValidation.expiryDateError}</Text>
                    )}
                  </View>
                )}
                {card.type === 'POLICE_VERIFICATION' && (
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Issue date</Text>
                    <TextInput value={cardInput.issueDate} editable={!lockedForReview} onChangeText={value => updateDocumentInput(card.type, 'issueDate', value)} placeholder="YYYY-MM-DD" style={styles.input} />
                    {cardDateValidation.issueDateError && (
                      <Text style={styles.uploadErrorText}>{cardDateValidation.issueDateError}</Text>
                    )}
                  </View>
                )}
                {doc && cardMetadataDirty && (
                  <View style={styles.field}>
                    {cardDatesDirty && card.type !== 'AADHAAR' && card.type !== 'PAN' && <Text style={styles.helperText}>Saved server expiry: {savedExpiryText || 'Not set'} · Edited expiry: {inputExpiryText || 'Not set'}</Text>}
                    <Text style={styles.helperText}>Changes are not saved until you save them. They will also be saved before verification submission.</Text>
                    <TouchableOpacity
                      style={[styles.uploadButton, (savingDates || submitting || Boolean(savingDocumentDates)) && styles.disabledButton]}
                      onPress={() => void saveDocumentDates(card.type)}
                      disabled={savingDates || submitting || Boolean(savingDocumentDates)}
                    >
                      {savingDates ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="save-outline" size={16} color="#fff" />}
                      <Text style={styles.uploadButtonText}>{savingDates ? 'Saving details…' : 'Save document details'}</Text>
                    </TouchableOpacity>
                  </View>
                )}
                {expiryWarning && (
                  <View style={styles.expiryWarning}>
                    <Ionicons name="warning-outline" size={16} color="#A85A00" />
                    <Text style={styles.expiryText}>{daysToExpiry !== null && daysToExpiry < 0 ? 'This document has expired. Replace it.' : `Expires within ${daysToExpiry} days. Please renew it.`}</Text>
                  </View>
                )}
                {savedExpiredPendingUpdate && (
                  <View style={styles.expiryWarning}>
                    <Ionicons name="warning-outline" size={16} color="#A85A00" />
                    <Text style={styles.expiryText}>Saved expiry date ({savedExpiryText}) has expired on the server. Save your updated date or replace a document side.</Text>
                  </View>
                )}
                {doc?.reviewComment && ['CHANGES_REQUIRED', 'REJECTED'].includes(doc.verificationStatus) && (
                  <View style={styles.rejectionBox}>
                    <Text style={styles.rejectionTitle}>Admin feedback{doc.reviewReasonCode ? ` · ${doc.reviewReasonCode.replace(/_/g, ' ')}` : ''}</Text>
                    <Text style={styles.rejectionText}>{doc.reviewComment}</Text>
                    <Text style={styles.helperText}>Upload a replacement to resubmit this document for review.</Text>
                  </View>
                )}
                <View style={styles.documentSides}>
                  {card.sides.map(side => {
                    const progressKey = `${card.type}-${side}`;
                    const sideLabel = side === 'front' ? 'Front' : 'Back';
                    const busy = uploading === progressKey;
                    const hasSide = side === 'front' ? Boolean(doc?.hasFront) : Boolean(doc?.hasBack);
                    const selectedAsset = selectedDocuments[progressKey];
                    const sideError = uploadErrors[progressKey];
                    const fileName = side === 'front' ? doc?.frontFileName : doc?.backFileName;
                    const mimeType = side === 'front' ? doc?.fileMimeType : doc?.backFileMimeType;
                    const sideActions = getKycDocumentSideActions({
                      side,
                      selected: Boolean(selectedAsset),
                      hasSide,
                      hasDocument: Boolean(doc && doc.hasFront),
                      hasFront: Boolean(doc?.hasFront),
                      locked: lockedForReview,
                      sideBusy: busy,
                      uploading: Boolean(uploading),
                    });
                    const sideStatus = busy ? 'UPLOADING' : sideError ? 'FAILED' : selectedAsset ? 'SELECTED' : hasSide
                      ? (doc?.verificationStatus === 'PENDING_REVIEW'
                        ? 'SUBMITTED'
                        : ['APPROVED', 'REJECTED', 'CHANGES_REQUIRED'].includes(doc?.verificationStatus || '')
                          ? statusLabel(doc?.verificationStatus)
                          : 'UPLOADED')
                      : 'NOT SELECTED';
                    const backNeedsFront = side === 'back' && !doc?.hasFront;
                    return (
                      <View key={side} style={styles.documentSide}>
                        <View style={styles.documentSideHeading}>
                          <Text style={styles.documentSideTitle}>{side === 'front' ? 'Front side' : 'Back side'}</Text>
                          <Text style={[
                            styles.documentSideStatus,
                            sideError && styles.documentSideFailed,
                            busy && styles.documentSideUploading,
                            selectedAsset && !sideError && styles.documentSideSelected,
                            !hasSide && !busy && !sideError && !selectedAsset && styles.documentSideMissing,
                          ]}>{sideStatus}</Text>
                        </View>
                        {selectedAsset ? (
                          <View style={styles.documentFileRow}>
                            <LocalDocumentPreview asset={selectedAsset} />
                            <View style={styles.documentFileDetails}>
                              <Text style={styles.documentFileName} numberOfLines={2}>{selectedAsset.name}</Text>
                              <Text style={styles.helperText}>{sideError ? 'Upload failed; this local selection is kept for retry.' : 'Selected locally; upload to save it to your KYC record.'}</Text>
                              {hasSide && <Text style={styles.helperText}>Your existing saved version remains unchanged until replacement succeeds.</Text>}
                            </View>
                          </View>
                        ) : hasSide && doc ? (
                          <View style={styles.documentFileRow}>
                            <TouchableOpacity
                              style={styles.documentThumbnailButton}
                              onPress={() => void openPreview(doc, side)}
                              accessibilityLabel={`Preview ${card.title} ${side}`}
                            >
                              <DocumentThumbnail
                                documentId={doc.id}
                                side={side}
                                mimeType={mimeType || 'application/octet-stream'}
                                uploadedAt={doc.uploadedAt}
                              />
                            </TouchableOpacity>
                            <View style={styles.documentFileDetails}>
                              <Text style={styles.documentFileName} numberOfLines={2}>{fileName || `${card.title} ${side}`}</Text>
                              <Text style={styles.helperText}>
                                {sideStatus === 'SUBMITTED'
                                  ? 'Submitted for admin review'
                                  : doc.uploadedAt
                                    ? `Uploaded ${new Date(doc.uploadedAt).toLocaleString()}`
                                    : 'Saved securely to your KYC record'}
                              </Text>
                              <TouchableOpacity onPress={() => void openPreview(doc, side)} style={styles.viewDocumentButton}>
                                <Text style={styles.viewDocumentText}>View document</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        ) : (
                          <View style={styles.documentMissing}>
                            <Ionicons name="cloud-upload-outline" size={21} color="#9AA5B4" />
                            <Text style={styles.documentMissingText}>No file uploaded for this side.</Text>
                          </View>
                        )}
                        {busy && (
                          <View style={styles.documentUploadProgress}>
                            <View style={[styles.progressFill, { width: `${uploadProgress}%` }]} />
                            <Text style={styles.helperText}>Uploading {uploadProgress}%</Text>
                          </View>
                        )}
                        {sideError && <Text style={styles.uploadErrorText}>{sideError}</Text>}
                        {sideActions.uploadVisible && (
                          <>
                            <TouchableOpacity
                              style={[styles.uploadButton, sideActions.uploadDisabled && styles.disabledButton]}
                              onPress={() => uploadSelectedDocumentSide(card.type, side)}
                              disabled={sideActions.uploadDisabled}
                            >
                              {busy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="cloud-upload-outline" size={16} color="#fff" />}
                              <Text style={styles.uploadButtonText}>
                                {busy ? `Uploading ${uploadProgress}%` : `Upload selected ${sideLabel}`}
                              </Text>
                            </TouchableOpacity>
                            {backNeedsFront && (
                              <Text style={styles.helperText}>Upload the front side first; this selected back image will remain here until then.</Text>
                            )}
                            <TouchableOpacity
                              style={styles.discardSelectionButton}
                              onPress={() => discardSelectedDocumentSide(card.type, side)}
                              disabled={busy}
                            >
                              <Text style={styles.discardSelectionText}>Discard selected file</Text>
                            </TouchableOpacity>
                          </>
                        )}
                        {sideActions.pickerVisible && (
                          <TouchableOpacity
                            style={[styles.uploadButton, sideActions.pickerDisabled && styles.disabledButton]}
                            onPress={() => chooseDocumentSide(card.type, side)}
                            disabled={sideActions.pickerDisabled}
                          >
                            <Ionicons name="images-outline" size={16} color="#fff" />
                            <Text style={styles.uploadButtonText}>{sideActions.pickerLabel}</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })}
                </View>
                {doc && !lockedForReview && ['DRAFT', 'INCOMPLETE_PROFILE', 'CHANGES_REQUIRED'].includes(profileStatus) && (
                  <TouchableOpacity
                    style={[styles.removeDocumentButton, removingDocumentId === doc.id && styles.disabledButton]}
                    onPress={() => setDocumentToRemove(doc)}
                    disabled={Boolean(removingDocumentId)}
                  >
                    {removingDocumentId === doc.id ? <ActivityIndicator size="small" color="#B42318" /> : <Ionicons name="trash-outline" size={15} color="#B42318" />}
                    <Text style={styles.removeDocumentText}>{removingDocumentId === doc.id ? 'Removing document…' : 'Remove document from draft'}</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })}
          <TouchableOpacity style={styles.consentRow} onPress={() => setDeclarationAccepted(value => !value)} disabled={lockedForReview}>
            <View style={[styles.checkbox, declarationAccepted && styles.checkboxOn]}>{declarationAccepted && <Ionicons name="checkmark" size={13} color="#fff" />}</View>
            <Text style={styles.consentText}>I confirm that the information and documents I submitted are accurate.</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.consentRow} onPress={() => setConsentAccepted(value => !value)} disabled={lockedForReview}>
            <View style={[styles.checkbox, consentAccepted && styles.checkboxOn]}>{consentAccepted && <Ionicons name="checkmark" size={13} color="#fff" />}</View>
            <Text style={styles.consentText}>I consent to SHADOWMEN verifying these documents for worker onboarding.</Text>
          </TouchableOpacity>
          {submitFeedback && (
            <View style={submitFeedback.type === 'error' ? styles.errorBanner : styles.privacyBanner}>
              <Ionicons
                name={submitFeedback.type === 'error' ? 'alert-circle-outline' : 'checkmark-circle-outline'}
                size={18}
                color={submitFeedback.type === 'error' ? '#B42318' : '#256B50'}
              />
              <Text style={submitFeedback.type === 'error' ? styles.errorText : styles.privacyText}>
                {submitFeedback.message}
              </Text>
            </View>
          )}
          <TouchableOpacity style={[styles.submitButton, submitting && styles.disabledButton]} onPress={() => void submitVerification()} disabled={submitting || lockedForReview}>
            {submitting ? <ActivityIndicator color="#fff" /> : <Ionicons name="send-outline" size={18} color="#fff" />}
            <Text style={styles.submitButtonText}>{profileStatus === 'CHANGES_REQUIRED' || profileStatus === 'REJECTED' ? 'Resubmit for verification' : 'Submit for verification'}</Text>
          </TouchableOpacity>
          <Text style={styles.submitNote}>Your documents remain pending until an authorized admin makes a review decision.</Text>
        </Section>

        <Section title="Payout details" subtitle="Bank information is masked and managed through the secure payout service." icon="wallet-outline">
          {payoutLoadError ? (
            <View style={styles.errorBanner}>
              <Ionicons name="alert-circle-outline" size={18} color="#B42318" />
              <Text style={styles.errorText}>{payoutLoadError}</Text>
              <TouchableOpacity onPress={() => void loadProfile()}><Text style={styles.retryText}>Retry</Text></TouchableOpacity>
            </View>
          ) : payoutAccounts.length ? payoutAccounts.map(account => (
            <View style={styles.payoutRow} key={account.id}>
              <View style={styles.payoutIcon}><Ionicons name={account.accountType === 'VPA' ? 'phone-portrait-outline' : 'business-outline'} size={19} color="#A84A16" /></View>
              <View style={styles.payoutText}>
                <Text style={styles.payoutName}>{account.displayName || 'Payout account'}{account.isDefault ? ' · Default' : ''}</Text>
                <Text style={styles.payoutMasked}>{account.accountType === 'VPA' ? account.vpaMasked || 'UPI account' : `Account ending ${account.accountNumberLast4 || '••••'}${account.ifscMasked ? ` · ${account.ifscMasked}` : ''}`}</Text>
              </View>
              <Text style={[styles.payoutStatus, { color: statusColor(account.verificationStatus).text }]}>{statusLabel(account.verificationStatus)}</Text>
            </View>
          )) : (
            <View style={styles.emptyPayout}>
              <Ionicons name="shield-outline" size={20} color="#768295" />
              <Text style={styles.helperText}>No payout account is on file. Add one from the secure payouts section after your worker profile is approved.</Text>
            </View>
          )}
        </Section>

        <TouchableOpacity style={styles.logoutButton} onPress={() => void logout()}>
          <Ionicons name="log-out-outline" size={18} color="#B42318" />
          <Text style={styles.logoutText}>Sign out</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal visible={Boolean(uploadTarget)} transparent animationType="fade" onRequestClose={() => setUploadTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.pickerModal}>
            <Text style={styles.modalTitle}>{uploadTarget?.kind === 'photo' ? 'Update profile photo' : 'Add document image or file'}</Text>
            {Platform.OS !== 'web' && (
              <TouchableOpacity style={styles.pickerOption} onPress={() => void openPicker('camera')}>
                <Ionicons name="camera-outline" size={21} color="#A84A16" /><Text style={styles.pickerOptionText}>Take a photo</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.pickerOption} onPress={() => void openPicker('gallery')}>
              <Ionicons name="images-outline" size={21} color="#A84A16" /><Text style={styles.pickerOptionText}>Choose from gallery</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.pickerOption} onPress={() => void openPicker('files')}>
              <Ionicons name="folder-open-outline" size={21} color="#A84A16" /><Text style={styles.pickerOptionText}>Browse files (images or PDF)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalCancel} onPress={() => setUploadTarget(null)}><Text style={styles.cancelText}>Cancel</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(preview)} transparent animationType="fade" onRequestClose={closePreview}>
        <View style={styles.modalBackdrop}>
          <View style={styles.previewModal}>
            <View style={styles.previewHeader}>
              <Text style={styles.modalTitle}>Private document preview</Text>
              <TouchableOpacity onPress={closePreview}><Ionicons name="close" size={24} color="#3E4856" /></TouchableOpacity>
            </View>
            {preview?.mimeType.startsWith('image/') || preview?.mimeType === 'image/*' ? (
              <Image
                source={{ uri: preview.uri, cache: 'reload', ...(preview.token ? { headers: { Authorization: `Bearer ${preview.token}` } } : {}) }}
                style={styles.previewImage}
                resizeMode="contain"
              />
            ) : (
              <View style={styles.pdfPreview}>
                <Ionicons name="document-text-outline" size={48} color="#A84A16" />
                <Text style={styles.pdfTitle}>PDF document</Text>
                <Text style={styles.helperText}>This file is fetched through your authenticated, private document endpoint.</Text>
              </View>
            )}
            <Text style={styles.previewPrivacy}>This preview is not publicly accessible and is not cached by the server.</Text>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(documentToRemove)} transparent animationType="fade" onRequestClose={() => setDocumentToRemove(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.confirmModal}>
            <Text style={styles.modalTitle}>Remove this document?</Text>
            <Text style={styles.confirmText}>It will be removed from your current KYC profile. The secure file remains in document history.</Text>
            <View style={styles.confirmActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setDocumentToRemove(null)} disabled={Boolean(removingDocumentId)}>
                <Text style={styles.cancelText}>Keep document</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.removeConfirmButton, Boolean(removingDocumentId) && styles.disabledButton]}
                onPress={() => documentToRemove && void removeDocument(documentToRemove)}
                disabled={Boolean(removingDocumentId)}
              >
                {removingDocumentId ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="trash-outline" size={15} color="#fff" />}
                <Text style={styles.removeConfirmText}>{removingDocumentId ? 'Removing…' : 'Remove'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function LocalDocumentPreview({ asset }: { asset: UploadAsset }) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isPdf = asset.name.toLowerCase().endsWith('.pdf') || asset.mimeType === 'application/pdf';

  useEffect(() => {
    let temporaryUri: string | null = null;
    setFailed(false);
    if (Platform.OS === 'web' && asset.file) {
      temporaryUri = URL.createObjectURL(asset.file);
      setUri(temporaryUri);
    } else {
      setUri(asset.uri);
    }
    return () => {
      if (temporaryUri) URL.revokeObjectURL(temporaryUri);
    };
  }, [asset.file, asset.uri]);

  if (isPdf) {
    return (
      <View style={styles.thumbnailFallback}>
        <Ionicons name="document-text-outline" size={25} color="#A84A16" />
        <Text style={styles.thumbnailLabel}>PDF · SELECTED</Text>
      </View>
    );
  }
  if (failed) {
    return (
      <View style={styles.thumbnailFallback}>
        <Ionicons name="image-outline" size={22} color="#7B8492" />
        <Text style={styles.thumbnailLabel}>Preview unavailable</Text>
      </View>
    );
  }
  return uri
    ? <Image source={{ uri }} style={styles.documentThumbnail} resizeMode="cover" onError={() => setFailed(true)} />
    : <View style={styles.thumbnailFallback}><ActivityIndicator size="small" color="#A84A16" /></View>;
}

function DocumentThumbnail({ documentId, side, mimeType, uploadedAt }: {
  documentId: string;
  side: 'front' | 'back';
  mimeType: string;
  uploadedAt?: string;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryAttempted, setRetryAttempted] = useState(false);
  const accessPath = `/worker/verification/documents/${documentId}/access`;
  const isImage = mimeType.startsWith('image/') || mimeType === 'image/*';

  useEffect(() => {
    let active = true;
    let temporaryUri: string | null = null;
    setUri(null);
    setToken(null);
    setFailed(false);
    setRetryAttempted(false);
    if (!isImage) return () => undefined;

    if (Platform.OS === 'web') {
      api.get(accessPath, { params: { side }, responseType: 'blob' })
        .then(response => {
          if (!active) return;
          temporaryUri = URL.createObjectURL(response.data as Blob);
          setUri(temporaryUri);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    } else {
      void storage.getItem('accessToken').then(currentToken => {
        if (!active) return;
        if (!currentToken) {
          setFailed(true);
          return;
        }
        setToken(currentToken);
        setUri(`${API_BASE_URL}${accessPath}?side=${side}`);
      }).catch(() => {
        if (active) setFailed(true);
      });
    }

    return () => {
      active = false;
      if (temporaryUri) URL.revokeObjectURL(temporaryUri);
    };
  }, [accessPath, isImage, side, uploadedAt]);

  const handleImageError = () => {
    if (Platform.OS === 'web' || retryAttempted || retrying) {
      setFailed(true);
      return;
    }
    setRetryAttempted(true);
    setRetrying(true);
    void api.get(accessPath, { params: { side }, responseType: 'arraybuffer' })
      .then(async () => {
        const freshToken = await storage.getItem('accessToken');
        if (!freshToken) throw new Error('Secure session unavailable.');
        setToken(freshToken);
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => setRetrying(false));
  };

  if (!isImage) {
    return (
      <View style={styles.thumbnailFallback}>
        <Ionicons name="document-text-outline" size={25} color="#A84A16" />
        <Text style={styles.thumbnailLabel}>{mimeType === 'application/pdf' ? 'PDF' : 'FILE'}</Text>
      </View>
    );
  }
  if (failed) {
    return (
      <View style={styles.thumbnailFallback}>
        <Ionicons name="eye-off-outline" size={22} color="#7B8492" />
        <Text style={styles.thumbnailLabel}>Unavailable</Text>
      </View>
    );
  }
  if (!uri || retrying) {
    return <View style={styles.thumbnailFallback}><ActivityIndicator size="small" color="#A84A16" /></View>;
  }
  return (
    <Image
      source={{ uri, cache: 'reload', ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) }}
      style={styles.documentThumbnail}
      resizeMode="cover"
      onError={handleImageError}
    />
  );
}

function Section({ title, subtitle, icon, children }: { title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode }) {
  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionHeading}>
        <View style={styles.sectionIcon}><Ionicons name={icon} size={18} color="#A84A16" /></View>
        <View style={styles.sectionTitleArea}><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.sectionSubtitle}>{subtitle}</Text></View>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F5F6F8' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { color: '#667085', fontSize: 14 },
  content: { padding: 16, paddingBottom: 120, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' },
  heroCard: { backgroundColor: '#fff', borderRadius: 22, padding: 20, borderWidth: 1, borderColor: '#E5E8ED', shadowColor: '#172033', shadowOpacity: 0.05, shadowRadius: 14, elevation: 2 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatarArea: { position: 'relative' },
  photoButton: { position: 'absolute', right: -2, bottom: 0, width: 34, height: 34, borderRadius: 17, backgroundColor: '#B95018', borderWidth: 2, borderColor: '#fff', justifyContent: 'center', alignItems: 'center' },
  heroIdentity: { flex: 1 },
  brandLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  brandMark: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#C85A18' },
  brand: { color: '#272B33', fontWeight: '900', letterSpacing: 1.1, fontSize: 11 },
  brandLight: { color: '#A84A16', fontWeight: '700' },
  heroName: { color: '#172033', fontWeight: '800', fontSize: 21, marginTop: 6 },
  heroCategory: { color: '#667085', fontSize: 13, marginTop: 2 },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8, flexWrap: 'wrap' },
  ratingText: { color: '#596476', fontSize: 12, fontWeight: '600' },
  verifiedTag: { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 7 },
  verifiedText: { color: '#138454', fontSize: 11, fontWeight: '700' },
  completionRow: { marginTop: 21 },
  completionTitleRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  completionTitle: { color: '#4E596A', fontSize: 12, fontWeight: '600' },
  completionValue: { color: '#A84A16', fontSize: 12, fontWeight: '800' },
  progressTrack: { height: 7, borderRadius: 5, backgroundColor: '#F1E5DE', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#C85A18', borderRadius: 5 },
  heroFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 17, gap: 10 },
  statusPill: { borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6, alignSelf: 'flex-start' },
  statusPillText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.35 },
  editButton: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 12, borderWidth: 1, borderColor: '#E8C4B1', borderRadius: 10 },
  editButtonText: { color: '#A84A16', fontSize: 12, fontWeight: '700' },
  editActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryButton: { backgroundColor: '#B95018', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, minWidth: 100, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  cancelButton: { paddingVertical: 9, paddingHorizontal: 10 },
  cancelText: { color: '#5C6675', fontSize: 13, fontWeight: '700' },
  photoProgress: { marginTop: 15, height: 7, borderRadius: 4, backgroundColor: '#F1E5DE' },
  progressCaption: { color: '#667085', fontSize: 10, marginTop: 5 },
  errorBanner: { backgroundColor: '#FFF0EF', borderRadius: 12, borderWidth: 1, borderColor: '#F8C7C3', padding: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  errorText: { color: '#8E261F', fontSize: 12, flex: 1 },
  retryText: { color: '#A84A16', fontSize: 12, fontWeight: '800' },
  infoBanner: { backgroundColor: '#FFF8EA', borderWidth: 1, borderColor: '#F4DCAA', borderRadius: 12, padding: 12, flexDirection: 'row', gap: 9, alignItems: 'flex-start' },
  infoText: { color: '#80500E', fontSize: 12, lineHeight: 18, flex: 1 },
  sectionCard: { backgroundColor: '#fff', borderRadius: 18, padding: 17, borderWidth: 1, borderColor: '#E5E8ED' },
  sectionHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 16 },
  sectionIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: '#FFF2E9', justifyContent: 'center', alignItems: 'center' },
  sectionTitleArea: { flex: 1 },
  sectionTitle: { fontSize: 16, color: '#172033', fontWeight: '800' },
  sectionSubtitle: { fontSize: 11, color: '#7B8492', lineHeight: 16, marginTop: 3 },
  field: { marginBottom: 13, flex: 1, minWidth: 0 },
  fieldLabel: { fontSize: 11, color: '#596476', fontWeight: '700', marginBottom: 6 },
  input: { borderRadius: 10, borderWidth: 1, borderColor: '#DDE2E8', backgroundColor: '#fff', minHeight: 43, paddingHorizontal: 11, paddingVertical: 10, color: '#253044', fontSize: 13 },
  readOnlyInput: { backgroundColor: '#F7F8FA', color: '#697586' },
  multiline: { minHeight: 84, textAlignVertical: 'top' },
  helperText: { color: '#828C9A', fontSize: 10, lineHeight: 15, marginTop: 5 },
  twoColumns: { flexDirection: 'row', gap: 10 },
  readOnlyValue: { color: '#253044', fontSize: 14, fontWeight: '600', marginBottom: 15 },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 12, marginTop: 1 },
  categoryChip: { borderWidth: 1, borderColor: '#DDE2E8', borderRadius: 18, paddingVertical: 7, paddingHorizontal: 11, backgroundColor: '#fff' },
  categoryChipSelected: { borderColor: '#BD541B', backgroundColor: '#FFF2E9' },
  categoryChipText: { color: '#667085', fontSize: 11, fontWeight: '600' },
  categoryChipTextSelected: { color: '#A84A16', fontWeight: '800' },
  availabilityRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F0F1F3' },
  dayToggle: { flexDirection: 'row', alignItems: 'center', gap: 9, minWidth: 112 },
  checkbox: { width: 18, height: 18, borderRadius: 5, borderWidth: 1, borderColor: '#C7CDD5', alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: '#B95018', borderColor: '#B95018' },
  dayName: { color: '#465164', fontSize: 12, fontWeight: '600' },
  hoursInputs: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  timeInput: { minWidth: 59, textAlign: 'center', borderWidth: 1, borderColor: '#E0E4E9', borderRadius: 8, color: '#354154', paddingVertical: 7, paddingHorizontal: 5, fontSize: 11 },
  toText: { color: '#98A1AD', fontSize: 10 },
  dayOff: { color: '#9AA2AD', fontSize: 11, paddingRight: 20 },
  privacyBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#EEF8F3', borderRadius: 10, padding: 11, marginBottom: 13 },
  privacyText: { flex: 1, color: '#256B50', fontSize: 11, lineHeight: 16 },
  documentCard: { borderWidth: 1, borderColor: '#E6E9ED', borderRadius: 14, padding: 13, marginBottom: 11, backgroundColor: '#FEFEFE' },
  documentHeading: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 12 },
  documentIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#FFF2E9', alignItems: 'center', justifyContent: 'center' },
  documentTitleArea: { flex: 1 },
  documentTitle: { color: '#283244', fontWeight: '800', fontSize: 13 },
  documentRequired: { color: '#8992A0', fontSize: 10, marginTop: 3 },
  documentSides: { gap: 9, marginBottom: 8 },
  documentSide: { borderWidth: 1, borderColor: '#E6E9ED', borderRadius: 11, padding: 11, backgroundColor: '#fff' },
  documentSideHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 },
  documentSideTitle: { color: '#344054', fontSize: 12, fontWeight: '800' },
  documentSideStatus: { color: '#087443', fontSize: 9, fontWeight: '800', letterSpacing: 0.4 },
  documentSideFailed: { color: '#B42318' },
  documentSideUploading: { color: '#A85A00' },
  documentSideSelected: { color: '#175CD3' },
  documentSideMissing: { color: '#7B8492' },
  documentFileRow: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 9 },
  documentThumbnailButton: { borderRadius: 9, overflow: 'hidden' },
  documentThumbnail: { width: 68, height: 68, backgroundColor: '#F3F4F6' },
  thumbnailFallback: { width: 68, height: 68, backgroundColor: '#F7F8FA', justifyContent: 'center', alignItems: 'center', gap: 4 },
  thumbnailLabel: { color: '#667085', fontSize: 9, fontWeight: '800' },
  documentFileDetails: { flex: 1, minWidth: 0 },
  documentFileName: { color: '#344054', fontSize: 12, fontWeight: '700' },
  viewDocumentButton: { alignSelf: 'flex-start', marginTop: 6 },
  viewDocumentText: { color: '#A84A16', fontSize: 11, fontWeight: '800' },
  documentMissing: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 9 },
  documentMissingText: { color: '#7B8492', fontSize: 11 },
  documentUploadProgress: { height: 6, borderRadius: 5, backgroundColor: '#F1E5DE', overflow: 'hidden', marginBottom: 8 },
  uploadErrorText: { color: '#B42318', fontSize: 11, lineHeight: 16, marginBottom: 8 },
  discardSelectionButton: { alignSelf: 'flex-start', paddingVertical: 5, marginBottom: 5 },
  discardSelectionText: { color: '#667085', fontSize: 10, fontWeight: '700' },
  removeDocumentButton: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 4 },
  removeDocumentText: { color: '#B42318', fontSize: 11, fontWeight: '700' },
  uploadButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#B95018', borderRadius: 9, paddingVertical: 9, paddingHorizontal: 11, minHeight: 36 },
  uploadButtonText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  disabledButton: { opacity: 0.5 },
  expiryWarning: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFF5E8', borderRadius: 8, padding: 9, marginBottom: 10 },
  expiryText: { color: '#9A5300', fontSize: 11, flex: 1 },
  rejectionBox: { backgroundColor: '#FFF0EF', borderRadius: 8, padding: 10, marginBottom: 10 },
  rejectionTitle: { color: '#A52B23', fontSize: 11, fontWeight: '800' },
  rejectionText: { color: '#7E2D27', fontSize: 12, lineHeight: 17, marginTop: 4 },
  submitButton: { minHeight: 48, borderRadius: 11, backgroundColor: '#B95018', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 3, paddingHorizontal: 12 },
  submitButtonText: { color: '#fff', fontSize: 13, fontWeight: '800', textAlign: 'center', flexShrink: 1 },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingVertical: 8 },
  consentText: { color: '#4E596A', fontSize: 11, lineHeight: 16, flex: 1 },
  submitNote: { color: '#7D8794', fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 8 },
  payoutRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F0F1F3' },
  payoutIcon: { width: 35, height: 35, borderRadius: 10, backgroundColor: '#FFF2E9', alignItems: 'center', justifyContent: 'center' },
  payoutText: { flex: 1 },
  payoutName: { color: '#283244', fontWeight: '700', fontSize: 12 },
  payoutMasked: { color: '#7E8795', fontSize: 10, marginTop: 3 },
  payoutStatus: { fontSize: 9, fontWeight: '800' },
  emptyPayout: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 7 },
  logoutButton: { height: 46, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#F1D4D1', borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  logoutText: { color: '#B42318', fontSize: 13, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(20, 27, 38, 0.48)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  pickerModal: { width: '100%', maxWidth: 420, backgroundColor: '#fff', borderRadius: 18, padding: 20 },
  modalTitle: { color: '#172033', fontSize: 16, fontWeight: '800', marginBottom: 13 },
  pickerOption: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#F0F1F3' },
  pickerOptionText: { color: '#344054', fontSize: 13, fontWeight: '600' },
  modalCancel: { alignItems: 'center', paddingTop: 15 },
  previewModal: { width: '100%', maxWidth: 500, minHeight: 250, maxHeight: '85%', backgroundColor: '#fff', borderRadius: 18, padding: 17 },
  confirmModal: { width: '100%', maxWidth: 420, backgroundColor: '#fff', borderRadius: 18, padding: 18 },
  confirmText: { color: '#667085', fontSize: 13, lineHeight: 19, marginTop: 8 },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginTop: 18 },
  removeConfirmButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#B42318', borderRadius: 9, paddingVertical: 10, paddingHorizontal: 13 },
  removeConfirmText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  previewHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  previewImage: { width: '100%', height: 410, marginTop: 8, backgroundColor: '#F7F8FA', borderRadius: 10 },
  pdfPreview: { flex: 1, minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 9 },
  pdfTitle: { color: '#344054', fontSize: 14, fontWeight: '700' },
  previewPrivacy: { textAlign: 'center', color: '#7D8794', fontSize: 10, lineHeight: 15, marginTop: 10 },
  secondaryButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  secondaryButtonText: { color: '#1E293B', fontSize: 12, fontWeight: '700' },
});
