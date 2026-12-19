import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MobileHeader } from '../../../components/MobileHeader';
import { AppInput } from '../../../components/AppInput';
import { AppButton } from '../../../components/AppButton';
import { WorkerAvatar } from '../../../components/WorkerAvatar';
import { CategorySelector } from '../../../components/CategorySelector';
import { LoadingState } from '../../../components/LoadingState';
import { EmptyState } from '../../../components/EmptyState';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../config/api';
import { checkPlatformServiceArea } from '../../../config/serviceArea';
import { useAuth } from '../../../context/AuthContext';
import { isValidCoordinate, useLocationContext } from '../../../context/LocationContext';
import { LocationPickerModal, CustomerAddressData } from '../../../components/LocationPickerModal';
import { colors, spacing, typography, radius, shadows } from '../../../theme';
import { getCanonicalWorkerId, isValidObjectId, normalizeWorkerData } from '../../../utils/workerUtils';
import { resolveWorkerImage } from '../../../utils/imageUtils';
import RazorpayCheckout from 'react-native-razorpay';
import { storage } from '../../../utils/storage';
import { normalizeBookingStatus } from '../../../utils/formatters';
import { buildAvailabilityLocationKey } from '../../../utils/availabilityLocation';
import {
  buildThreeHourSlotsFromWorker,
  getTodayISTDateString,
  getTomorrowISTDateString,
  parseWorkingHoursMessage,
} from '../../../utils/bookingSlots.mjs';

export interface SlotAvailability {
  time: string; // e.g. "08:00 AM"
  endTime?: string; // e.g. "09:00 AM"
  label?: string; // e.g. "08:00 AM – 09:00 AM"
  startIso: string;
  endIso: string;
  lotEndIso?: string;
  lotDurationHours?: number;
  durationHours?: number;
  available: boolean;
  status?: 'AVAILABLE' | 'BUSY' | 'UNAVAILABLE';
  reason?: string;
  reasonCode?: string;
  isPast?: boolean;
  pricePreview?: any;
}

type BookingCategory = {
  id?: string;
  _id?: string;
  name: string;
  [key: string]: any;
};

type BookingSubcategory = {
  id?: string;
  _id?: string;
  categoryId?: string;
  name: string;
  description?: string;
  basePrice?: number;
  pricingType?: 'FIXED' | 'HOURLY' | 'DAILY';
  currency?: string;
  minimumDuration?: number;
};

type AvailabilityServiceLocation = {
  latitude?: number;
  longitude?: number;
  city?: string;
  state?: string;
  postalCode?: string;
};

function getTodayDateInTimezone(timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Asia/Kolkata',
    }).format(new Date());
  } catch {
    return getTodayISTDateString();
  }
}

function getAvailabilityServiceLocation(location: {
  selectedLat: number | null;
  selectedLng: number | null;
  city: string;
  detectedCity: string | null;
  serviceState: string;
  detectedState: string | null;
  pincode: string;
  detectedPostalCode: string | null;
}): AvailabilityServiceLocation {
  const { selectedLat, selectedLng } = location;
  return {
    ...(selectedLat !== null && selectedLng !== null && isValidCoordinate(selectedLat, selectedLng)
      ? { latitude: selectedLat, longitude: selectedLng }
      : {}),
    city: location.city.trim() || location.detectedCity || undefined,
    state: location.serviceState.trim() || location.detectedState || undefined,
    postalCode: location.pincode.trim() || location.detectedPostalCode || undefined,
  };
}

function getApiRejectionMessage(error: unknown): string | null {
  const responseMessage = (error as { response?: { data?: { message?: unknown } } } | null)
    ?.response?.data?.message;
  return typeof responseMessage === 'string' && responseMessage.trim()
    ? responseMessage
    : null;
}

/**
 * Deterministic conversion of a date string (YYYY-MM-DD) and a time string (e.g. "11:30 AM")
 * in Asia/Kolkata (+05:30) timezone into an ISO-8601 UTC string.
 */
export function formatToISTIsoString(dateStr: string, timeStr: string): string {
  let hours = 10;
  let minutes = 0;
  const match = timeStr.match(/(\d+):?(\d*)\s*(AM|PM)?/i);
  if (match) {
    hours = parseInt(match[1], 10) || 10;
    minutes = parseInt(match[2], 10) || 0;
    const meridiem = (match[3] || '').toUpperCase();
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
  }

  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10) - 1; // 0-indexed month
  const day = parseInt(dayStr, 10);

  // IST offset is UTC+5:30 (+330 minutes)
  const totalUTCMinutes = hours * 60 + minutes - 330;
  const utcDate = new Date(Date.UTC(year, month, day, 0, totalUTCMinutes, 0, 0));
  return utcDate.toISOString();
}

/**
 * Calculates end ISO string from start ISO and duration in hours.
 */
export function calculateScheduledEndIso(startIso: string, durationHours: number): string {
  const startDate = new Date(startIso);
  const endDate = new Date(startDate.getTime() + durationHours * 60 * 60 * 1000);
  return endDate.toISOString();
}

/**
 * Formats a Date/ISO into 12-hour AM/PM in IST.
 */
export function formatTimeInIST(isoStr: string): string {
  try {
    const d = new Date(isoStr);
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d);
  } catch {
    return '';
  }
}

/**
 * Checks if a slot on a given date is in the past relative to current IST time.
 */
export function isSlotPassedInIST(dateStr: string, timeStr: string): boolean {
  try {
    const now = Date.now();
    const slotUtcMs = new Date(formatToISTIsoString(dateStr, timeStr)).getTime();
    return slotUtcMs <= now + 60000; // 1 min buffer
  } catch {
    return false;
  }
}

/**
 * Helper to generate 30-minute interval time slots between opening and closing hours (08:00 AM to 08:00 PM)
 */
export function generateCandidateTimeSlots(openingHour = 8, closingHour = 20, intervalMinutes = 30): string[] {
  const slots: string[] = [];
  let totalMinutes = openingHour * 60;
  const endMinutes = closingHour * 60;

  while (totalMinutes <= endMinutes) {
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    const meridiem = hours >= 12 ? 'PM' : 'AM';
    const displayHour = hours % 12 === 0 ? 12 : hours % 12;
    const displayMinutes = mins < 10 ? `0${mins}` : `${mins}`;
    slots.push(`${displayHour < 10 ? '0' : ''}${displayHour}:${displayMinutes} ${meridiem}`);
    totalMinutes += intervalMinutes;
  }
  return slots;
}

/**
 * Returns current IST date (YYYY-MM-DD), time (hh:mm AM/PM), and ISO start string
 * using the device's current time for display. The backend sets the authoritative instant start.
 */
export function getCurrentISTDateAndTime(): { dateStr: string; timeStr: string; startIso: string } {
  const now = new Date();
  const startIso = now.toISOString();
  let dateStr = '';
  let timeStr = '';
  try {
    dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
    timeStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(now);
  } catch {
    dateStr = now.toISOString().split('T')[0];
    timeStr = 'Now';
  }
  return { dateStr, timeStr, startIso };
}

export default function CreateBookingScreen() {
  const { workerId, bookingType, mode, category, subcategoryId, workDescription: workDescriptionParam } = useLocalSearchParams();
  const router = useRouter();
  const rawCategoryId = Array.isArray(category) ? category[0] : category;
  const rawSubcategoryId = Array.isArray(subcategoryId) ? subcategoryId[0] : subcategoryId;
  const rawWorkDescription = Array.isArray(workDescriptionParam) ? workDescriptionParam[0] : workDescriptionParam;
  const { user } = useAuth();
  const {
    city: detectedCity,
    state: detectedState,
    postalCode: detectedPostalCode,
    street: detectedStreet,
    district: detectedDistrict,
    latitude: customerLat,
    longitude: customerLng,
    loading: locationLoading,
    error: locationError,
    refreshLocation,
  } = useLocationContext();

  const rawWorkerId = Array.isArray(workerId) ? workerId[0] : workerId;
  const canonicalParamId = getCanonicalWorkerId(rawWorkerId);

  const [worker, setWorker] = useState<any>(null);
  const [categories, setCategories] = useState<BookingCategory[]>([]);
  const [categoryLoading, setCategoryLoading] = useState(true);
  const [categoryLoadError, setCategoryLoadError] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(rawCategoryId || '');
  const [subcategories, setSubcategories] = useState<BookingSubcategory[]>([]);
  const [offeredSubcategoryIds, setOfferedSubcategoryIds] = useState<string[]>([]);
  const [subcategoriesLoading, setSubcategoriesLoading] = useState(false);
  const [subcategoriesError, setSubcategoriesError] = useState('');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>(rawSubcategoryId || '');
  const [workDescription, setWorkDescription] = useState(rawWorkDescription || '');

  // Default to tomorrow's date in Asia/Kolkata
  const defaultDate = getTomorrowISTDateString();

  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState('');
  const [duration, setDuration] = useState<number>(1);
  const [instantDuration, setInstantDuration] = useState<number>(1);
  const [showTimeModal, setShowTimeModal] = useState(false);

  // Booking Mode: INSTANT ('Book Now') vs SCHEDULED ('Schedule for Later')
  const rawBookingType = Array.isArray(bookingType) ? bookingType[0] : bookingType;
  const rawMode = Array.isArray(mode) ? mode[0] : mode;
  const [bookingMode, setBookingMode] = useState<'INSTANT' | 'SCHEDULED'>(
    rawBookingType === 'SCHEDULED' || rawMode === 'scheduled' ? 'SCHEDULED' : 'INSTANT'
  );

  // Sync booking mode when navigation parameter changes
  useEffect(() => {
    if (rawBookingType === 'SCHEDULED' || rawMode === 'scheduled') {
      setBookingMode('SCHEDULED');
    } else {
      setBookingMode('INSTANT');
    }
  }, [rawBookingType, rawMode]);
  const [instantAvailable, setInstantAvailable] = useState<boolean | null>(null);
  const [instantAvailabilityMsg, setInstantAvailabilityMsg] = useState('');
  const [checkingInstantAvailability, setCheckingInstantAvailability] = useState(false);
  const [serverPricePreview, setServerPricePreview] = useState<any>(null);
  const [instantConfirmedBooking, setInstantConfirmedBooking] = useState<{
    bookingId: string;
    bookingNumber: string;
    totalAmount: number;
    paymentMethod: 'ONLINE' | 'CASH';
  } | null>(null);

  // Dynamic Availability State
  const [slotAvailabilities, setSlotAvailabilities] = useState<SlotAvailability[]>([]);
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  const [availabilityWarning, setAvailabilityWarning] = useState('');

  // Address State — dynamically populated from real GPS or manual selection
  const [houseNo, setHouseNo] = useState('Flat 101');
  const [street, setStreet] = useState(detectedStreet || detectedDistrict || '');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState(detectedCity || '');
  const [serviceState, setServiceState] = useState(detectedState || '');
  const [pincode, setPincode] = useState(detectedPostalCode || '');
  const [instructions, setInstructions] = useState('');
  const [addressType, setAddressType] = useState<'HOME' | 'OFFICE' | 'OTHER'>('HOME');
  const [locationSource, setLocationSource] = useState<'GPS' | 'MANUAL'>(
    isValidCoordinate(customerLat, customerLng) ? 'GPS' : 'MANUAL'
  );
  const [selectedLat, setSelectedLat] = useState<number | null>(customerLat);
  const [selectedLng, setSelectedLng] = useState<number | null>(customerLng);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const manualAddressEditedRef = useRef(false);

  // Auto-sync address once if location finishes detecting after mount
  useEffect(() => {
    if (manualAddressEditedRef.current) return;
    if (detectedCity) setCity((prev) => prev || detectedCity);
    if (detectedPostalCode) setPincode((prev) => prev || detectedPostalCode);
    if (detectedStreet || detectedDistrict) {
      setStreet((prev) => prev || detectedStreet || detectedDistrict || '');
    }
    if (detectedState) setServiceState((prev) => prev || detectedState);
    if (isValidCoordinate(customerLat, customerLng)) {
      setSelectedLat((prev) => (prev === null ? customerLat : prev));
      setSelectedLng((prev) => (prev === null ? customerLng : prev));
      setLocationSource((prev) => (prev === 'MANUAL' ? 'GPS' : prev));
    }
  }, [detectedCity, detectedState, detectedPostalCode, detectedStreet, detectedDistrict, customerLat, customerLng]);

  const handleLocationPicked = (loc: CustomerAddressData) => {
    manualAddressEditedRef.current = true;
    setHouseNo(loc.houseNumber);
    setStreet(loc.street);
    setLandmark(loc.landmark);
    setCity(loc.city);
    setServiceState(loc.state);
    setPincode(loc.pincode);
    setAddressType(loc.addressType);
    setSelectedLat(loc.latitude);
    setSelectedLng(loc.longitude);
    setLocationSource(loc.source);
  };

  const invalidateCoordinatesForManualAddress = () => {
    manualAddressEditedRef.current = true;
    setLocationSource('MANUAL');
    setSelectedLat(null);
    setSelectedLng(null);
  };

  const [loadingWorker, setLoadingWorker] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const hasNavigatedRef = useRef(false);
  const isProcessingRef = useRef(false);
  const instantAvailabilityRequestRef = useRef(0);
  const slotAvailabilityRequestRef = useRef(0);
  const slotFetchKeyRef = useRef('');
  const instantFetchKeyRef = useRef('');
  const startTimeRef = useRef(startTime);
  startTimeRef.current = startTime;
  const workerRef = useRef(worker);
  workerRef.current = worker;
  const locationSnapshotRef = useRef({
    selectedLat,
    selectedLng,
    city,
    detectedCity,
    serviceState,
    detectedState,
    pincode,
    detectedPostalCode,
  });
  const subcategoryRequestRef = useRef(0);
  locationSnapshotRef.current = {
    selectedLat,
    selectedLng,
    city,
    detectedCity,
    serviceState,
    detectedState,
    pincode,
    detectedPostalCode,
  };

  const getSelectedWorkerId = useCallback(() => {
    const currentWorker = workerRef.current;
    const loadedWorkerId = getCanonicalWorkerId(currentWorker);
    if (
      loadedWorkerId &&
      (loadedWorkerId === canonicalParamId || String(currentWorker?._id || '') === canonicalParamId)
    ) {
      return loadedWorkerId;
    }
    return canonicalParamId;
  }, [canonicalParamId]);

  // 1. Load Worker Profile and this worker's active service categories.
  useEffect(() => {
    let active = true;
    instantAvailabilityRequestRef.current += 1;
    slotAvailabilityRequestRef.current += 1;
    setLoadingWorker(true);
    setWorker(null);
    setSelectedCategoryId(rawCategoryId || '');
    setCategories([]);
    setCategoryLoading(true);
    setCategoryLoadError('');
    setSubcategories([]);
    setSelectedSubcategoryId(rawSubcategoryId || '');
    setWorkDescription(rawWorkDescription || '');
    const nextDay = new Date();
    nextDay.setDate(nextDay.getDate() + 1);
    setDate(nextDay.toISOString().split('T')[0]);
    setStartTime('');
    setDuration(1);
    setInstantDuration(1);
    setInstantAvailable(null);
    setInstantAvailabilityMsg('');
    setCheckingInstantAvailability(false);
    setCheckingAvailability(false);
    setSlotAvailabilities([]);
    setServerPricePreview(null);
    setErrorMsg('');

    const initData = async () => {
      if (!canonicalParamId || !isValidObjectId(canonicalParamId)) {
        if (active) {
          setErrorMsg('Invalid worker ID. Please select a verified professional from the home screen.');
          setLoadingWorker(false);
          setCategoryLoading(false);
        }
        return;
      }

      try {
        const [wRes, serviceCategoriesRes] = await Promise.allSettled([
          api.get(`/workers/profile/${canonicalParamId}`).catch(() => api.get(`/workers/${canonicalParamId}`)),
          api.get(`/workers/${canonicalParamId}/service-categories`),
        ]);

        if (!active) return;
        if (wRes.status === 'fulfilled' && wRes.value.data) {
          const wData = wRes.value.data.data || wRes.value.data.worker || wRes.value.data;
          setWorker(wData);
        }

        if (serviceCategoriesRes.status === 'fulfilled' && serviceCategoriesRes.value.data) {
          const cats: BookingCategory[] = Array.isArray(serviceCategoriesRes.value.data.categories)
            ? serviceCategoriesRes.value.data.categories
            : [];
          setCategories(cats);
          setOfferedSubcategoryIds(Array.isArray(serviceCategoriesRes.value.data.subcategoryIds)
            ? serviceCategoriesRes.value.data.subcategoryIds.map(String)
            : []);
          const requestedCategory = cats.find((item) => String(item._id || item.id) === rawCategoryId);
          setSelectedCategoryId(String(requestedCategory?._id || requestedCategory?.id || cats[0]?._id || cats[0]?.id || ''));
        } else {
          setCategories([]);
          setOfferedSubcategoryIds([]);
          setCategoryLoadError(
            serviceCategoriesRes.status === 'rejected'
              ? serviceCategoriesRes.reason?.response?.data?.message || 'Unable to load this professional’s service categories.'
              : 'Unable to load this professional’s service categories.'
          );
        }
      } catch (err) {
        if (active) {
          console.error('Error loading worker info:', err);
          setCategoryLoadError('Unable to load this professional’s service categories.');
        }
      } finally {
        if (active) {
          setLoadingWorker(false);
          setCategoryLoading(false);
        }
      }
    };

    initData();
    return () => {
      active = false;
      subcategoryRequestRef.current += 1;
    };
  }, [canonicalParamId, rawCategoryId, rawSubcategoryId, rawWorkDescription]);

  const selectedServiceCategory = categories.find(
    (item) => String(item._id || item.id) === selectedCategoryId
  );
  const minimumBookingHours = Math.max(
    1,
    Number(worker?.minimumBookingDuration) || 1,
    Number(selectedServiceCategory?.minimumBookingDuration) || 1
  );

  useEffect(() => {
    if (bookingMode !== 'INSTANT' || !selectedServiceCategory) return;
    setInstantDuration((current) => Math.max(current, minimumBookingHours));
  }, [bookingMode, selectedCategoryId, minimumBookingHours, selectedServiceCategory]);

  const selectedCategoryName = selectedServiceCategory?.name || '';
  const selectedCategoryIsOffered = Boolean(selectedServiceCategory);

  const offeredSubcategoryKey = offeredSubcategoryIds.join(',');

  useEffect(() => {
    if (categoryLoading) return;
    if (!selectedCategoryId || !selectedCategoryIsOffered) {
      subcategoryRequestRef.current += 1;
      return;
    }

    let active = true;
    const requestId = ++subcategoryRequestRef.current;
    setSubcategories([]);
    setSubcategoriesLoading(true);
    setSubcategoriesError('');

    api.get(`/categories/${selectedCategoryId}/subcategories`)
      .then((response) => {
        if (!active || requestId !== subcategoryRequestRef.current) return;
        const list: BookingSubcategory[] = Array.isArray(response.data?.subcategories)
          ? response.data.subcategories
          : [];
        const offeredIds = new Set(offeredSubcategoryIds);
        const workerOptions = list.filter(item => offeredIds.has(String(item._id || item.id || '')));
        setSubcategories(workerOptions);
        setSelectedSubcategoryId((current) =>
          workerOptions.some((item) => String(item._id || item.id) === current) ? current : ''
        );
      })
      .catch((error: any) => {
        if (!active || requestId !== subcategoryRequestRef.current) return;
        setSubcategoriesError(
          error?.response?.data?.message || 'Unable to load active subcategories for this service.'
        );
      })
      .finally(() => {
        if (active && requestId === subcategoryRequestRef.current) {
          setSubcategoriesLoading(false);
        }
      });

    return () => {
      active = false;
      subcategoryRequestRef.current += 1;
    };
  }, [categoryLoading, selectedCategoryId, selectedCategoryIsOffered, offeredSubcategoryKey]);

  const instantBookingDuration = Math.max(instantDuration, minimumBookingHours);
  const instantTimezone = String(worker?.timezone || 'Asia/Kolkata');
  const instantDate = getTodayDateInTimezone(instantTimezone);

  // Restore guest pending booking if returning after login / signup / Explore Demo
  useEffect(() => {
    const restorePendingBooking = async () => {
      try {
        const rawPending =
          (await storage.getItem('SHADOWMEN_GUEST_PENDING_BOOKING')) ||
          (await storage.getItem('SHADOWMAN_GUEST_PENDING_BOOKING')) ||
          (await storage.getItem('JOBNEST_GUEST_PENDING_BOOKING'));
        if (rawPending) {
          const pending = JSON.parse(rawPending);
          if (pending && (!pending.workerId || pending.workerId === canonicalParamId)) {
            if (pending.bookingMode === 'INSTANT' || pending.bookingMode === 'SCHEDULED') {
              setBookingMode(pending.bookingMode);
            }
            if (pending.date) setDate(pending.date);
            if (pending.startTime) setStartTime(pending.startTime);
            if (Number.isFinite(Number(pending.duration)) && Number(pending.duration) >= 1) {
              if (pending.bookingMode === 'INSTANT') setInstantDuration(Number(pending.duration));
              else setDuration(Number(pending.duration));
            }
            if (pending.houseNo) setHouseNo(pending.houseNo);
            if (pending.street) setStreet(pending.street);
            if (pending.landmark) setLandmark(pending.landmark);
            if (pending.city) setCity(pending.city);
            if (pending.pincode) setPincode(pending.pincode);
            if (pending.instructions) setInstructions(pending.instructions);
            if (pending.addressType) setAddressType(pending.addressType);
            if (pending.selectedCategoryId) setSelectedCategoryId(pending.selectedCategoryId);
            if (pending.selectedSubcategoryId) setSelectedSubcategoryId(pending.selectedSubcategoryId);
            if (pending.workDescription) setWorkDescription(pending.workDescription);
            if (pending.selectedLat) setSelectedLat(pending.selectedLat);
            if (pending.selectedLng) setSelectedLng(pending.selectedLng);
            if (user) {
              await storage.removeItem('SHADOWMEN_GUEST_PENDING_BOOKING');
              await storage.removeItem('SHADOWMAN_GUEST_PENDING_BOOKING');
              await storage.removeItem('JOBNEST_GUEST_PENDING_BOOKING');
            }
          }
        }
      } catch (err) {
        console.error('Failed to restore pending booking:', err);
      }
    };

    restorePendingBooking();
  }, [canonicalParamId, user]);

  const fetchThreeHourSlotsForDate = useCallback(
    async (
      targetDate: string,
      effectiveWorkerId: string,
      effectiveCatId: string | undefined,
      targetDuration: number,
      serviceLocation: AvailabilityServiceLocation,
      targetBookingType: 'INSTANT' | 'SCHEDULED' = 'SCHEDULED'
    ): Promise<{ slots: SlotAvailability[]; unavailableReason: string | null }> => {
      try {
        if (__DEV__) {
          console.log('[DEV_SLOTS_REQUEST]', {
            baseURL: api.defaults.baseURL,
            workerId: String(effectiveWorkerId),
            date: targetDate,
            bookingType: targetBookingType,
            serviceCategoryId: effectiveCatId,
            serviceLocation,
          });
        }
        const res = await api.get('/bookings/availability/slots', {
          params: {
            workerId: String(effectiveWorkerId),
            date: targetDate,
            slotDurationHours: 1,
            lotDurationHours: targetDuration || 1,
            bookingType: targetBookingType,
            ...serviceLocation,
            ...(effectiveCatId && isValidObjectId(effectiveCatId) ? { serviceCategoryId: String(effectiveCatId) } : {}),
            ...(selectedSubcategoryId && isValidObjectId(selectedSubcategoryId) ? { subcategoryId: String(selectedSubcategoryId) } : {}),
          },
        });
        if (__DEV__) {
          const slotsList = Array.isArray(res.data?.slots) ? res.data.slots : [];
          console.log('[DEV_SLOTS_RESPONSE]', {
            status: res.status,
            slotsCount: slotsList.length,
            availableCount: slotsList.filter((s: any) => s?.available || s?.status === 'AVAILABLE').length,
            unavailableReason: res.data?.unavailableReason || null,
            firstSlotReason: slotsList.find((s: any) => !s?.available && s?.reason)?.reason || null,
          });
        }
        return {
          slots: Array.isArray(res.data?.slots) ? res.data.slots : [],
          unavailableReason: res.data?.unavailableReason || null,
        };
      } catch (slotsErr: any) {
        if (slotsErr?.response?.status !== 404) {
          throw slotsErr;
        }
        let candidateSlots: any[] = buildThreeHourSlotsFromWorker(workerRef.current, targetDate, targetDuration || 1);
        let unavailableReason: string | null = null;

        if (candidateSlots.length === 0 && !Array.isArray(workerRef.current?.availability)) {
          // If worker profile response omitted availability, probe /availability/check
          // so the backend's OUTSIDE_WORKING_HOURS message reveals actual saved working hours.
          const [yStr, mStr, dStr] = String(targetDate).split('-');
          const y = Number(yStr);
          const m = Number(mStr) - 1;
          const d = Number(dStr);
          const probeStart = new Date(Date.UTC(y, m, d, 0, -330, 0, 0)).toISOString();
          const probeEnd = new Date(Date.UTC(y, m, d, 0, -150, 0, 0)).toISOString();
          try {
            await api.post('/bookings/availability/check', {
              workerId: String(effectiveWorkerId),
              scheduledStart: probeStart,
              scheduledEnd: probeEnd,
              pricingType: 'HOURLY',
              bookingType: targetBookingType,
              ...(effectiveCatId && isValidObjectId(effectiveCatId) ? { serviceCategoryId: String(effectiveCatId) } : {}),
            });
          } catch (probeErr: any) {
            const code = probeErr?.response?.data?.errorCode || probeErr?.response?.data?.reason;
            if (code === 'WORKER_NOT_WORKING_TODAY' || code === 'WORKER_ON_LEAVE') {
              unavailableReason = code;
            } else {
              const parsedRanges = parseWorkingHoursMessage(probeErr?.response?.data?.message, targetDate);
              if (parsedRanges.length > 0) {
                candidateSlots = buildThreeHourSlotsFromWorker(
                  { availability: parsedRanges },
                  targetDate,
                  targetDuration || 1
                );
              }
            }
          }
        }

        const slots = await Promise.all(
          candidateSlots.map(async (slot) => {
            const isPast = new Date(slot.startIso).getTime() <= Date.now() + 60000;
            if (isPast) {
              return {
                ...slot,
                available: false,
                status: 'UNAVAILABLE' as const,
                isPast: true,
                reason: 'Time has already passed',
              };
            }
            try {
              const checkRes = await api.post('/bookings/availability/check', {
                workerId: String(effectiveWorkerId),
                scheduledStart: slot.startIso,
                scheduledEnd: slot.lotEndIso || slot.endIso,
                pricingType: 'HOURLY',
                bookingType: targetBookingType,
                serviceLocation,
                ...(effectiveCatId && isValidObjectId(effectiveCatId) ? { serviceCategoryId: String(effectiveCatId) } : {}),
              });
              const isAvail = checkRes.data?.success && checkRes.data?.available !== false;
              const status: SlotAvailability['status'] = isAvail ? 'AVAILABLE' : 'BUSY';
              return {
                ...slot,
                available: isAvail,
                status,
                reason: isAvail ? undefined : checkRes.data?.message || 'Slot unavailable',
                pricePreview: checkRes.data?.pricePreview,
              };
            } catch (checkErr: any) {
              const reasonCode = checkErr?.response?.data?.errorCode;
              const status: SlotAvailability['status'] = ['SLOT_UNAVAILABLE', 'BOOKING_CONFLICT', 'WORKER_BUSY'].includes(reasonCode)
                ? 'BUSY'
                : 'UNAVAILABLE';
              return {
                ...slot,
                available: false,
                status,
                reasonCode,
                reason: checkErr?.response?.data?.message || 'Conflict with another booking or buffer',
              };
            }
          })
        );
        return { slots, unavailableReason };
      }
    },
    []
  );

  // 2. Fetch Dynamic 3-Hour Slot Availability from Backend
  const checkSlotAvailability = useCallback(
    async (targetDate: string, targetDuration: number) => {
      const effectiveWorkerId = getSelectedWorkerId();
      if (!effectiveWorkerId || !isValidObjectId(effectiveWorkerId) || !targetDate || !selectedCategoryIsOffered) return;
      const requestId = ++slotAvailabilityRequestRef.current;

      const serviceLocation = getAvailabilityServiceLocation(locationSnapshotRef.current);
      const effectiveCatId = isValidObjectId(selectedCategoryId) ? selectedCategoryId : undefined;

      if (!isValidCoordinate(serviceLocation.latitude, serviceLocation.longitude)) {
        setSlotAvailabilities([]);
        setStartTime('');
        setServerPricePreview(null);
        setAvailabilityWarning('Search and select an address or choose a saved location to check worker availability.');
        setCheckingAvailability(false);
        return;
      }

      setCheckingAvailability(true);
      setAvailabilityWarning('');
      if (!selectedSubcategoryId) {
        setServerPricePreview(null);
      }

      try {
        const { slots: fetchedSlots, unavailableReason } = await fetchThreeHourSlotsForDate(
          targetDate,
          effectiveWorkerId,
          effectiveCatId,
          targetDuration || 1,
          serviceLocation
        );

        if (requestId !== slotAvailabilityRequestRef.current) return;

        setSlotAvailabilities(fetchedSlots);

        const availableCount = fetchedSlots.filter((s) => s.available).length;
        const activeStartTime = startTimeRef.current;
        const currentSlotObj = activeStartTime ? fetchedSlots.find((s) => s.time === activeStartTime) : undefined;
        const priceSlot = currentSlotObj?.available && currentSlotObj.pricePreview
          ? currentSlotObj
          : fetchedSlots.find((s) => s.available && s.pricePreview);
        if (!selectedSubcategoryId) {
          setServerPricePreview(priceSlot?.pricePreview || null);
        }

        const serviceAreaRejection = fetchedSlots.find(
          (slot) => slot.reasonCode === 'WORKER_OUT_OF_SERVICE_AREA'
        );
        if (unavailableReason === 'WORKER_OUT_OF_SERVICE_AREA' || serviceAreaRejection) {
          if (activeStartTime) setStartTime('');
          setAvailabilityWarning(serviceAreaRejection?.reason || 'This professional does not serve the selected service location.');
        } else if (activeStartTime && (!currentSlotObj || !currentSlotObj.available)) {
          setStartTime('');
          setAvailabilityWarning(
            `The previously selected LOT is no longer available. Please choose another available ${targetDuration}-hour LOT.`
          );
        } else if (unavailableReason === 'WORKER_NOT_WORKING_TODAY') {
          setAvailabilityWarning('Worker is not available on the selected day of the week.');
        } else if (unavailableReason === 'WORKER_ON_LEAVE') {
          setAvailabilityWarning('Worker is on leave on the selected date.');
        } else if (fetchedSlots.length > 0 && availableCount === 0) {
          setAvailabilityWarning(`All ${targetDuration}-hour LOTs on ${targetDate} are booked or passed. Please select another date.`);
        } else if (fetchedSlots.length === 0) {
          setAvailabilityWarning(`No ${targetDuration}-hour LOTs are configured for this worker on ${targetDate}.`);
        }
      } catch (err) {
        if (requestId === slotAvailabilityRequestRef.current) {
          console.error('Availability scan error:', err);
          setSlotAvailabilities([]);
          setAvailabilityWarning(
            getApiRejectionMessage(err) ||
            `Unable to load available ${targetDuration}-hour LOTs right now.`
          );
        }
      } finally {
        if (requestId === slotAvailabilityRequestRef.current) {
          setCheckingAvailability(false);
        }
      }
    },
    [
      getSelectedWorkerId,
      selectedCategoryId,
      selectedCategoryIsOffered,
      selectedLat,
      selectedLng,
      fetchThreeHourSlotsForDate,
      city,
      detectedCity,
      serviceState,
      detectedState,
      pincode,
      detectedPostalCode,
    ]
  );

  // Load today's availability for the selected Instant Booking duration.
  const checkInstantAvailability = useCallback(
    async (targetDuration: number) => {
      const effectiveWorkerId = getSelectedWorkerId();
      if (!effectiveWorkerId || !isValidObjectId(effectiveWorkerId) || !selectedCategoryIsOffered) return;
      const requestId = ++instantAvailabilityRequestRef.current;

      const effectiveCatId = isValidObjectId(selectedCategoryId) ? selectedCategoryId : undefined;
      const serviceLocation = getAvailabilityServiceLocation(locationSnapshotRef.current);
      if (!isValidCoordinate(serviceLocation.latitude, serviceLocation.longitude)) {
        setSlotAvailabilities([]);
        setStartTime('');
        setServerPricePreview(null);
        setInstantAvailable(null);
        setInstantAvailabilityMsg('Search and select an address or choose a saved location to check availability.');
        setCheckingInstantAvailability(false);
        return;
      }
      setCheckingInstantAvailability(true);
      setInstantAvailabilityMsg('');

      try {
        const { slots, unavailableReason } = await fetchThreeHourSlotsForDate(
          instantDate,
          effectiveWorkerId,
          effectiveCatId,
          targetDuration || 1,
          serviceLocation,
          'INSTANT'
        );
        if (requestId !== instantAvailabilityRequestRef.current) return;
        setSlotAvailabilities(slots);

        const availableSlots = slots.filter((slot) => slot.status === 'AVAILABLE' || slot.available);
        const selectedSlot = startTimeRef.current
          ? slots.find((slot) => slot.time === startTimeRef.current)
          : undefined;
        const priceSlot = selectedSlot?.available
          ? selectedSlot
          : availableSlots.find((slot) => slot.pricePreview);
        if (!selectedSubcategoryId) {
          setServerPricePreview(priceSlot?.pricePreview || null);
        }

        if (selectedSlot && !selectedSlot.available) {
          setStartTime('');
          setInstantAvailable(null);
          setInstantAvailabilityMsg('The selected time is no longer available. Choose another slot.');
        } else if (selectedSlot) {
          setInstantAvailable(true);
          setInstantAvailabilityMsg(`Available at ${selectedSlot.label || selectedSlot.time}.`);
        } else if (availableSlots.length > 0) {
          setInstantAvailable(null);
          setInstantAvailabilityMsg(`${availableSlots.length} available time slot(s) today. Select one to continue.`);
        } else {
          setInstantAvailable(false);
          const rejectedSlot = slots.find((slot) => !slot.available && slot.reason);
          const reasonMessages: Record<string, string> = {
            SERVICE_LOCATION_REQUIRED: 'Select your service location to check availability.',
            WORKER_OUT_OF_SERVICE_AREA: 'This professional does not serve the selected service location.',
            WORKER_OFFLINE: 'This professional is offline and cannot accept Instant Bookings.',
            WORKER_NOT_WORKING_TODAY: 'This professional is not working today.',
            WORKER_ON_LEAVE: 'This professional is on leave today.',
            NO_COMPLETE_SLOTS: 'No slots fit the estimated service duration today.',
          };
          setInstantAvailabilityMsg(
            reasonMessages[unavailableReason || ''] ||
            rejectedSlot?.reason ||
            (slots.length > 0
              ? 'No available time slots remain today. Choose Scheduled Booking or another professional.'
              : 'No time slots are configured for this professional today.')
          );
        }
      } catch (err: any) {
        if (requestId !== instantAvailabilityRequestRef.current) return;
        console.error('Instant slot availability error:', err);
        setSlotAvailabilities([]);
        setServerPricePreview(null);
        setInstantAvailable(null);
        setInstantAvailabilityMsg(
          getApiRejectionMessage(err) || 'Unable to load today’s time slots right now.'
        );
      } finally {
        if (requestId === instantAvailabilityRequestRef.current) {
          setCheckingInstantAvailability(false);
        }
      }
    },
    [
      getSelectedWorkerId,
      selectedCategoryId,
      selectedCategoryIsOffered,
      selectedLat,
      selectedLng,
      fetchThreeHourSlotsForDate,
      instantDate,
      city,
      detectedCity,
      serviceState,
      detectedState,
      pincode,
      detectedPostalCode,
    ]
  );

  const loadedWorkerKey = String(worker?._id || worker?.userId || '');

  const activeInstantDuration = bookingMode === 'INSTANT' ? instantBookingDuration : 0;
  const activeInstantDate = bookingMode === 'INSTANT' ? instantDate : '';
  const activeScheduledDate = bookingMode === 'SCHEDULED' ? date : '';
  const activeScheduledDuration = bookingMode === 'SCHEDULED' ? duration : 0;

  useEffect(() => {
    if (loadingWorker || !canonicalParamId || !loadedWorkerKey) return;
    if (!selectedCategoryIsOffered) return;
    if (bookingMode === 'INSTANT') {
      if (!activeInstantDuration) return;
      const fetchKey = `${activeInstantDate}|${activeInstantDuration}|${selectedCategoryId || ''}|${selectedSubcategoryId || ''}|instant`;
      const fetchKeyWithLocation = `${fetchKey}|${buildAvailabilityLocationKey({
        latitude: selectedLat,
        longitude: selectedLng,
        city,
        state: serviceState,
        postalCode: pincode,
      })}`;
      if (instantFetchKeyRef.current === fetchKeyWithLocation) return;
      instantFetchKeyRef.current = fetchKeyWithLocation;
      void checkInstantAvailability(activeInstantDuration);
    } else if (activeScheduledDate) {
      const fetchKey = `${activeScheduledDate}|${activeScheduledDuration}|${selectedCategoryId || ''}|${selectedSubcategoryId || ''}|scheduled`;
      const fetchKeyWithLocation = `${fetchKey}|${buildAvailabilityLocationKey({
        latitude: selectedLat,
        longitude: selectedLng,
        city,
        state: serviceState,
        postalCode: pincode,
      })}`;
      if (slotFetchKeyRef.current === fetchKeyWithLocation) return;
      slotFetchKeyRef.current = fetchKeyWithLocation;
      void checkSlotAvailability(activeScheduledDate, activeScheduledDuration || 1);
    }

    return () => {
      instantAvailabilityRequestRef.current += 1;
      slotAvailabilityRequestRef.current += 1;
    };
  }, [
    loadingWorker,
    bookingMode,
    activeInstantDuration,
    activeInstantDate,
    activeScheduledDate,
    activeScheduledDuration,
    canonicalParamId,
    loadedWorkerKey,
    selectedCategoryId,
    selectedSubcategoryId,
    selectedLat,
    selectedLng,
    city,
    serviceState,
    pincode,
    selectedCategoryIsOffered,
    checkInstantAvailability,
    checkSlotAvailability,
  ]);

  const quoteRequestRef = useRef(0);
  const quoteFetchKeyRef = useRef('');

  useEffect(() => {
    if (__DEV__) {
      console.log('[DEV_QUOTE_EFFECT_START]', {
        loadingWorker,
        canonicalParamId,
        loadedWorkerKey,
        selectedCategoryId,
        selectedSubcategoryId,
        selectedCategoryIsOffered,
        bookingMode,
        activeInstantDate,
        activeInstantDuration,
        activeScheduledDate,
        activeScheduledDuration,
        startTime,
        selectedLat,
        selectedLng,
      });
    }

    if (loadingWorker || !canonicalParamId || !loadedWorkerKey) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'worker_loading_or_route_not_loaded');
      return;
    }
    if (!selectedCategoryId || !isValidObjectId(selectedCategoryId) || !selectedCategoryIsOffered) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'category_missing_or_not_offered');
      return;
    }
    const effectiveWorkerId = getSelectedWorkerId();
    if (!effectiveWorkerId || !isValidObjectId(effectiveWorkerId)) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'invalid_worker_id', effectiveWorkerId);
      return;
    }
    const serviceLocation = getAvailabilityServiceLocation(locationSnapshotRef.current);
    if (!isValidCoordinate(serviceLocation.latitude, serviceLocation.longitude)) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'invalid_service_location_coords', serviceLocation);
      return;
    }
    if (subcategories.length > 0 && (!selectedSubcategoryId || !isValidObjectId(selectedSubcategoryId))) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'subcategory_required_not_selected');
      return;
    }

    const activeDate = bookingMode === 'INSTANT' ? activeInstantDate : activeScheduledDate;
    const activeDuration = bookingMode === 'INSTANT' ? activeInstantDuration : (activeScheduledDuration || 1);
    if (!activeDate || !activeDuration) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'missing_date_or_duration', { activeDate, activeDuration });
      return;
    }

    const targetStartTime = startTime || (bookingMode === 'INSTANT' ? '' : '10:00');
    const selectedSub = subcategories.find(
      (item) => String(item._id || item.id) === String(selectedSubcategoryId)
    );
    const effectivePricingType =
      selectedSub?.pricingType === 'FIXED' || selectedSub?.pricingType === 'DAILY'
        ? selectedSub.pricingType
        : 'HOURLY';

    const locKey = buildAvailabilityLocationKey({
      latitude: serviceLocation.latitude ?? null,
      longitude: serviceLocation.longitude ?? null,
      city: serviceLocation.city || '',
      state: serviceLocation.state || '',
      postalCode: serviceLocation.postalCode || '',
    });
    const quoteKey = [
      effectiveWorkerId,
      selectedCategoryId,
      selectedSubcategoryId || '',
      bookingMode,
      activeDate,
      targetStartTime,
      activeDuration,
      effectivePricingType,
      locKey,
    ].join('|');

    if (quoteFetchKeyRef.current === quoteKey) {
      if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'duplicate_quote_key');
      return;
    }
    quoteFetchKeyRef.current = quoteKey;

    const tzOffset = '+05:30';
    let startIso: string;
    let endIso: string;
    if (bookingMode === 'INSTANT' && !targetStartTime) {
      const now = new Date();
      startIso = now.toISOString();
      endIso = new Date(now.getTime() + activeDuration * 60 * 60 * 1000).toISOString();
    } else {
      const parsedDirect = targetStartTime.includes('T') ? new Date(targetStartTime) : null;
      const parsedStart = parsedDirect && !Number.isNaN(parsedDirect.getTime())
        ? parsedDirect
        : new Date(`${activeDate}T${targetStartTime.length === 5 ? `${targetStartTime}:00` : targetStartTime}${tzOffset}`);
      if (Number.isNaN(parsedStart.getTime())) {
        if (__DEV__) console.log('[DEV_QUOTE_SKIP]', 'invalid_start_date', { activeDate, targetStartTime });
        return;
      }
      startIso = parsedStart.toISOString();
      endIso = new Date(parsedStart.getTime() + activeDuration * 60 * 60 * 1000).toISOString();
    }

    const requestId = ++quoteRequestRef.current;
    setServerPricePreview(null);
    const payload = {
      workerId: String(effectiveWorkerId),
      serviceCategoryId: String(selectedCategoryId),
      ...(selectedSubcategoryId && isValidObjectId(selectedSubcategoryId)
        ? { subcategoryId: String(selectedSubcategoryId) }
        : {}),
      scheduledStart: startIso,
      scheduledEnd: endIso,
      pricingType: effectivePricingType,
      bookingType: bookingMode,
      serviceLocation,
    };

    if (__DEV__) {
      console.log('[DEV_QUOTE_REQUEST]', { baseURL: api.defaults.baseURL, source: 'effect', payload });
    }

    api
      .post('/pricing/quote', payload)
      .then((res) => {
        if (requestId !== quoteRequestRef.current) {
          if (__DEV__) console.log('[DEV_QUOTE_STALE_IGNORED]', { requestId, current: quoteRequestRef.current });
          return;
        }
        const quote = res.data;
        if (__DEV__) {
          console.log('[DEV_QUOTE_RESPONSE]', { status: res.status, quote });
        }
        const quotedTotalPaise = Number(quote?.breakdown?.totalAmountPaise);
        if (quote?.success && Number.isSafeInteger(quotedTotalPaise) && quotedTotalPaise >= 0) {
          setServerPricePreview({
            baseAmount: Number(quote.breakdown.baseAmountPaise),
            platformFee: Number(quote.breakdown.platformFeePaise),
            taxAmount: Number(quote.breakdown.taxAmountPaise),
            discountAmount: Number(quote.breakdown.discountAmountPaise || 0),
            totalAmount: quotedTotalPaise,
          });
        }
      })
      .catch((err: any) => {
        if (requestId !== quoteRequestRef.current) return;
        if (__DEV__) {
          console.log('[DEV_QUOTE_ERROR]', {
            status: err?.response?.status ?? null,
            data: err?.response?.data ?? err?.message ?? 'Unknown error',
          });
        }
        setServerPricePreview(null);
      })
      .finally(() => {
        if (__DEV__ && requestId === quoteRequestRef.current) {
          console.log('[DEV_QUOTE_FINALLY]', { requestId });
        }
      });
  }, [
    loadingWorker,
    canonicalParamId,
    loadedWorkerKey,
    selectedCategoryId,
    selectedSubcategoryId,
    selectedCategoryIsOffered,
    subcategories,
    bookingMode,
    activeInstantDate,
    activeInstantDuration,
    activeScheduledDate,
    activeScheduledDuration,
    startTime,
    selectedLat,
    selectedLng,
    city,
    serviceState,
    pincode,
    getSelectedWorkerId,
  ]);

  const handleDateChange = (newDate: string) => {
    setDate(newDate);
    setServerPricePreview(null);
    setErrorMsg('');
  };

  const handleDurationChange = (newDuration: number) => {
    if (bookingMode === 'INSTANT') {
      setInstantDuration(Math.max(minimumBookingHours, newDuration));
    } else {
      setDuration(newDuration);
    }
    setServerPricePreview(null);
    setErrorMsg('');
    if (bookingMode === 'INSTANT') {
      setStartTime('');
      setInstantAvailable(null);
      setInstantAvailabilityMsg('');
    }
  };

  const normalized = normalizeWorkerData(worker);
  const previewSnapshot = serverPricePreview?.pricingSnapshot || {};
  const baseAmountPaise = Number(serverPricePreview?.baseAmount ?? previewSnapshot.baseAmountPaise);
  const platformFeePaise = Number(serverPricePreview?.platformFee ?? previewSnapshot.platformFeeAmountPaise);
  const taxAmountPaise = Number(serverPricePreview?.taxAmount ?? previewSnapshot.taxAmountPaise);
  const discountAmountPaise = Number(serverPricePreview?.discountAmount ?? previewSnapshot.discountAmountPaise ?? 0);
  const totalAmountPaise = Number(serverPricePreview?.totalAmount ?? previewSnapshot.customerTotalPaise);
  const hasServerPrice = [
    baseAmountPaise,
    platformFeePaise,
    taxAmountPaise,
    discountAmountPaise,
    totalAmountPaise,
  ].every((amount) => Number.isSafeInteger(amount) && amount >= 0);
  const basePrice = hasServerPrice ? baseAmountPaise / 100 : null;
  const platformFee = hasServerPrice ? platformFeePaise / 100 : null;
  const taxAmount = hasServerPrice ? taxAmountPaise / 100 : null;
  const discountAmount = hasServerPrice ? discountAmountPaise / 100 : null;
  const estimatedTotal = hasServerPrice ? totalAmountPaise / 100 : null;

  const isLoadedWorkerForRoute =
    Boolean(worker) &&
    (getCanonicalWorkerId(worker) === canonicalParamId ||
      String(worker?._id || '') === canonicalParamId);

  const handleConfirmBooking = async () => {
    if (__DEV__) {
      console.log('[BOOK_NOW_PRESSED]', {
        bookingMode,
        selectedCategoryId,
        selectedSubcategoryId,
        hasServerPrice,
        instantAvailable,
        selectedInstantSlotAvailable: selectedInstantSlot?.available,
        selectedLat,
        selectedLng,
      });
    }
    if (submitting || isProcessingRef.current) return;
    if (loadingWorker || !isLoadedWorkerForRoute) {
      setErrorMsg('Worker details are still loading. Please wait and try again.');
      return;
    }

    // 1. Worker ID validation
    const effectiveWorkerId = getSelectedWorkerId();
    if (!effectiveWorkerId || !isValidObjectId(effectiveWorkerId)) {
      setErrorMsg('Invalid worker ID. Please select a valid verified professional.');
      return;
    }
    if (!isValidCoordinate(selectedLat, selectedLng)) {
      setErrorMsg('Choose a service address from search or saved locations so we can verify its coordinates.');
      return;
    }

    // 2. Address validation with robust fallbacks
    const effectiveHouseNo = houseNo.trim() || 'Flat 101';
    const effectiveStreet = street.trim() || detectedStreet || detectedDistrict || '';
    const effectiveCity = city.trim() || detectedCity || '';
    const effectiveState = serviceState.trim() || detectedState || '';
    const effectivePincode = pincode.trim() || detectedPostalCode || '';

    if (effectiveStreet.length < 2) {
      setErrorMsg('Enter the service street or locality.');
      return;
    }
    if (effectiveCity.length < 2 || effectiveState.length < 2) {
      setErrorMsg('Enter the service city and state.');
      return;
    }
    if (!/^\d{6}$/.test(effectivePincode)) {
      setErrorMsg('Please enter a valid 6-digit PIN code.');
      return;
    }

    // 3. Category ID validation
    if (isValidCoordinate(selectedLat, selectedLng)) {
      const areaCheck = checkPlatformServiceArea(selectedLat, selectedLng);
      if (!areaCheck.serviceable) {
        setErrorMsg(areaCheck.message);
        return;
      }
    }
    let effectiveCatId = selectedCategoryId;
    if (!effectiveCatId || !isValidObjectId(effectiveCatId) || !selectedCategoryIsOffered) {
      setErrorMsg('Select a service category offered by this professional before confirming.');
      return;
    }

    // 4. Date & Time validation and parsing
    let finalDate = date;
    let finalTime = startTime;
    let startIso = '';
    let endIso = '';
    let effectiveBookingType: 'INSTANT' | 'SCHEDULED' = bookingMode;
    let bookingDuration = bookingMode === 'INSTANT' ? instantBookingDuration : duration;
    if (!Number.isFinite(bookingDuration) || bookingDuration < 1) {
      setErrorMsg('Minimum booking duration is 1 hour.');
      return;
    }

    if (bookingMode === 'INSTANT') {
      const selectedInstantSlot = slotAvailabilities.find((slot) => slot.time === startTime);
      if (!selectedInstantSlot?.available || selectedInstantSlot.status === 'BUSY' || selectedInstantSlot.status === 'UNAVAILABLE') {
        setErrorMsg('Select an available time slot for today before confirming.');
        return;
      }
      if (new Date(selectedInstantSlot.startIso).getTime() <= Date.now()) {
        setErrorMsg('The selected time slot has already passed. Choose another available slot.');
        void checkInstantAvailability(instantBookingDuration);
        return;
      }
      finalDate = instantDate;
      finalTime = selectedInstantSlot.time;
      startIso = selectedInstantSlot.startIso;
      endIso = selectedInstantSlot.lotEndIso || selectedInstantSlot.endIso;
    } else {
      if (!date.trim()) {
        setErrorMsg('Please select a valid service date.');
        return;
      }
      if (!startTime.trim()) {
        setErrorMsg(`Please select an available ${bookingDuration}-hour LOT.`);
        return;
      }
      const selectedSlot = slotAvailabilities.find((slot) => slot.time === startTime);
      if (!selectedSlot?.available) {
        setErrorMsg(selectedSlot?.reason || `Please select a ${bookingDuration}-hour LOT confirmed as available.`);
        return;
      }
      if (isSlotPassedInIST(date, startTime)) {
        setErrorMsg('The selected time slot has already passed. Please select a future time slot.');
        return;
      }
      startIso = selectedSlot.startIso || formatToISTIsoString(date, startTime);
      endIso = selectedSlot.lotEndIso || calculateScheduledEndIso(startIso, bookingDuration || 1);
    }

    const fullAddress = [
      effectiveHouseNo,
      effectiveStreet,
      landmark.trim() ? `Near ${landmark.trim()}` : '',
      effectiveCity,
      effectiveState,
      effectivePincode ? `PIN: ${effectivePincode}` : '',
    ].filter(Boolean).join(', ');

    // Check if user is logged in before proceeding to backend booking & payment
    if (!user) {
      const pending = {
        workerId: String(effectiveWorkerId),
        selectedCategoryId: String(effectiveCatId),
        selectedCategoryName,
        selectedSubcategoryId,
        workDescription: workDescription.trim(),
        bookingMode,
        date: finalDate,
        startTime: finalTime,
        duration: bookingDuration,
        houseNo: effectiveHouseNo,
        street: effectiveStreet,
        landmark,
        city: effectiveCity,
        state: effectiveState,
        pincode: effectivePincode,
        instructions,
        addressType,
        selectedLat,
        selectedLng,
        locationSource,
      };
      await storage.setItem('SHADOWMEN_GUEST_PENDING_BOOKING', JSON.stringify(pending));
      router.push({
        pathname: '/(auth)/login',
        params: {
          redirect: 'booking',
          workerId: String(effectiveWorkerId),
        },
      });
      return;
    }

    if (!hasServerPrice) {
      setErrorMsg('We could not verify the current price. Please wait for availability and pricing to finish loading.');
      return;
    }

    isProcessingRef.current = true;
    setErrorMsg('');
    setSubmitting(true);
    hasNavigatedRef.current = false;

    console.log('[BOOKING_FORM]', {
      bookingMode,
      workerId: effectiveWorkerId,
      categoryId: effectiveCatId,
      date: finalDate,
      time: finalTime,
      durationHours: bookingDuration,
      serviceLocation: {
        coordinatesProvided: isValidCoordinate(selectedLat, selectedLng),
        cityProvided: Boolean(effectiveCity),
        postalCodeProvided: Boolean(effectivePincode),
      },
    });
    try {
      const quotePayload = {
        workerId: String(effectiveWorkerId),
        serviceCategoryId: String(effectiveCatId),
        ...(selectedSubcategoryId ? { subcategoryId: String(selectedSubcategoryId) } : {}),
        workDescription: workDescription.trim() || undefined,
        scheduledStart: startIso,
        scheduledEnd: endIso,
        pricingType: 'HOURLY',
        bookingType: effectiveBookingType,
        serviceLocation: {
          ...(isValidCoordinate(selectedLat, selectedLng)
            ? { latitude: selectedLat, longitude: selectedLng }
            : {}),
          city: effectiveCity,
          state: effectiveState,
          postalCode: effectivePincode,
        },
      };
      if (__DEV__) {
        console.log('[DEV_QUOTE_REQUEST]', { baseURL: api.defaults.baseURL, quotePayload });
      }
      const quoteRes = await api.post('/pricing/quote', quotePayload);
      if (__DEV__) {
        console.log('[DEV_QUOTE_RESPONSE]', quoteRes.data);
      }
      const quote = quoteRes.data;
      const quotedTotalPaise = Number(quote?.breakdown?.totalAmountPaise);
      if (!quote?.success || !quote?.quoteId || !Number.isSafeInteger(quotedTotalPaise) || quotedTotalPaise < 0) {
        throw new Error('We could not verify the current price. Please check availability again.');
      }

      if (quotedTotalPaise !== totalAmountPaise) {
        setServerPricePreview({
          baseAmount: Number(quote.breakdown.baseAmountPaise),
          platformFee: Number(quote.breakdown.platformFeePaise),
          taxAmount: Number(quote.breakdown.taxAmountPaise),
          discountAmount: Number(quote.breakdown.discountAmountPaise || 0),
          totalAmount: quotedTotalPaise,
        });
        setErrorMsg('The verified price changed. Review the updated total and confirm again.');
        return;
      }

      const quotedStart = quote.scheduledStart || startIso;
      const quotedEnd = quote.scheduledEnd || endIso;
      startIso = quotedStart;
      endIso = quotedEnd;

      // Create the booking with the server-owned price quote and payment method.
      const payload = {
        workerId: String(effectiveWorkerId),
        serviceCategoryId: String(effectiveCatId),
        ...(selectedSubcategoryId ? { subcategoryId: String(selectedSubcategoryId) } : {}),
        scheduledStart: quotedStart,
        scheduledEnd: quotedEnd,
        bookingDate: finalDate,
        bookingTime: finalTime,
        pricingType: 'HOURLY',
        bookingType: effectiveBookingType,
        quoteId: quote.quoteId,
        serviceAddress: fullAddress,
        addressSnapshot: {
          houseNumber: effectiveHouseNo || '1',
          street: effectiveStreet,
          locality: landmark.trim() || effectiveStreet,
          landmark: landmark.trim() || undefined,
          city: effectiveCity,
          state: effectiveState,
          pincode: effectivePincode,
          addressType: (addressType === 'OFFICE' || addressType === 'OTHER') ? addressType : 'HOME',
          instructions: instructions.trim() || undefined,
          ...(isValidCoordinate(selectedLat, selectedLng)
            ? { latitude: selectedLat, longitude: selectedLng }
            : {}),
          source: locationSource === 'GPS' ? 'GPS' : 'MANUAL',
        },
        customerNotes: instructions.trim() || 'SHADOWMEN Mobile Service Request',
      };

      console.log('[BOOKING_CREATE_REQUEST]', {
        workerId: effectiveWorkerId,
        serviceCategoryId: effectiveCatId,
        bookingType: bookingMode,
        scheduledStart: quotedStart,
        scheduledEnd: quotedEnd,
        durationMinutes: Math.round((new Date(quotedEnd).getTime() - new Date(quotedStart).getTime()) / 60000),
        serviceLocation: {
          coordinatesProvided: isValidCoordinate(selectedLat, selectedLng),
          cityProvided: Boolean(effectiveCity),
          postalCodeProvided: Boolean(effectivePincode),
        },
      });
      const res = await api.post('/bookings', payload, {
        headers: { 'Idempotency-Key': `booking-${quote.quoteId}` },
      });
      const createdBooking = res.data?.booking || res.data;
      const bookingId =
        createdBooking?.id ??
        createdBooking?._id ??
        res.data?.id ??
        res.data?._id;

      if (!bookingId) {
        throw new Error('Booking was created, but server did not return a booking ID.');
      }

      console.log('[BOOKING_CREATED]', {
        bookingId,
        bookingNumber: createdBooking?.bookingNumber,
        status: createdBooking?.bookingStatus || createdBooking?.status,
      });

      // Immediate instant bookings pause here so the customer can choose cash or online payment.
      if (effectiveBookingType === 'INSTANT') {
        const displayBookingNumber =
          createdBooking?.bookingNumber || String(bookingId);
        setInstantConfirmedBooking({
          bookingId: String(bookingId),
          bookingNumber: String(displayBookingNumber),
          totalAmount: Number(createdBooking?.totalAmount ?? quotedTotalPaise) / 100,
          paymentMethod: 'ONLINE',
        });
        return;
      }

      console.log('[BOOKING_SUBMIT] Transitioning to payment screen for booking:', bookingId);
      hasNavigatedRef.current = true;
      router.replace({
        pathname: '/(customer)/booking/payment/[id]',
        params: { id: String(bookingId) },
      } as any);
      return;
    } catch (err: any) {
      const status = err.response?.status;
      const responseBody = err.response?.data;
      const validationList = responseBody?.validationDetails;
      let msg = '';
      console.warn('[BOOKING_CONFIRM_REJECTED]', {
        status,
        response: {
          success: responseBody?.success,
          statusCode: responseBody?.statusCode,
          errorCode: responseBody?.errorCode,
          reason: responseBody?.reason,
          message: responseBody?.message,
          available: responseBody?.available,
        },
        request: {
          workerId: effectiveWorkerId,
          bookingType: bookingMode,
          scheduledStart: startIso,
          durationMinutes: Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000),
          serviceLocation: {
            coordinatesProvided: isValidCoordinate(selectedLat, selectedLng),
            cityProvided: Boolean(effectiveCity),
            postalCodeProvided: Boolean(effectivePincode),
          },
        },
      });
      if (Array.isArray(validationList) && validationList.length > 0) {
        msg = validationList.map((v: any) => v.issue || v.message || v.field).join('. ');
      } else if (status === 409) {
        const conflictMessages: Record<string, string> = {
          WORKER_OFFLINE: 'Worker is unavailable for instant booking. Choose a scheduled time instead.',
          WORKER_BUSY: 'This professional is currently busy with another booking.',
          WORKER_UNAVAILABLE: 'Worker is unavailable right now. Please choose another professional.',
          WORKER_NOT_APPROVED: 'Worker is not currently approved to accept bookings.',
          WORKER_NOT_AVAILABLE: 'Worker is unavailable right now. Please choose another professional.',
          WORKER_OUT_OF_SERVICE_AREA: 'This worker does not serve the selected service location.',
          WORKER_NOT_WORKING_TODAY: 'Worker is not available on this day.',
          OUTSIDE_WORKING_HOURS: err.response?.data?.message || "This time is outside the worker's working hours.",
          WORKER_ON_LEAVE: 'Worker is on leave for the selected date.',
          WORKER_BLOCKED: 'Worker is unavailable during the selected time.',
          SLOT_UNAVAILABLE: 'This time slot is no longer available. Choose another available slot.',
          BOOKING_CONFLICT: bookingMode === 'INSTANT'
            ? 'This time slot is no longer available. Choose another available slot.'
            : 'A booking already exists for this time. Please choose another time.',
          INSTANT_BOOKING_WINDOW_EXPIRED: 'Instant availability expired. Please check availability again.',
          PRICE_QUOTE_EXPIRED: 'The price quote expired. Please check availability and confirm again.',
          PRICE_QUOTE_ALREADY_USED: 'This booking request was already used. Please request a fresh quote.',
        };
        const code = responseBody?.errorCode;
        msg = responseBody?.message || (code && conflictMessages[code]) || 'The selected time is no longer available. Please choose another time.';
      } else if (status === 400) {
        msg = err.response?.data?.message || 'Please check your booking details and try again.';
      } else {
        msg = err.response?.data?.message || err.message || 'Failed to create booking. Please try again.';
      }
      setErrorMsg(msg);
      if (status === 409 && bookingMode === 'SCHEDULED') {
        setStartTime('');
        setAvailabilityWarning(`This LOT is no longer available. Available ${duration}-hour LOTs have been refreshed.`);
        void checkSlotAvailability(date, duration);
      }
      if (status === 409 && bookingMode === 'INSTANT') {
        setStartTime('');
        setInstantAvailable(null);
        void checkInstantAvailability(instantBookingDuration);
      }
    } finally {
      setSubmitting(false);
      isProcessingRef.current = false;
    }
  };

  if (loadingWorker) {
    return (
      <View style={styles.container}>
        <MobileHeader title="Book Service" showBack />
        <LoadingState message="Loading professional and service details..." />
      </View>
    );
  }

  if (!canonicalParamId || !isValidObjectId(canonicalParamId)) {
    return (
      <View style={styles.container}>
        <MobileHeader title="Book Service" showBack />
        <EmptyState
          icon="alert-circle-outline"
          title="Invalid Worker"
          description="Please select a verified professional from the home screen."
          actionTitle="Back to Home"
          onAction={() => router.replace('/(customer)/dashboard')}
        />
      </View>
    );
  }

  const workerName = normalized?.name || 'Verified Professional';
  const profileImage = resolveWorkerImage(worker);
  const availableSlotsCount = slotAvailabilities.filter((s) => s.available).length;
  const selectedInstantSlot = slotAvailabilities.find((slot) => slot.time === startTime);
  const availableInstantSlotsCount = slotAvailabilities.filter(
    (slot) => slot.status === 'AVAILABLE' || slot.available
  ).length;
  const instantBadgeStatus = checkingInstantAvailability
    ? 'CHECKING'
    : selectedInstantSlot?.status || (availableInstantSlotsCount > 0 ? 'SELECT A SLOT' : 'UNAVAILABLE');

  return (
    <View style={styles.container}>
      <MobileHeader title="Book Service" showBack />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Worker Summary Banner */}
          <View style={styles.workerCard}>
            <WorkerAvatar uri={profileImage} name={workerName} size="lg" isVerified />
            <View style={styles.workerInfo}>
              <Text style={styles.workerName}>{workerName}</Text>
              <Text style={styles.workerCategory}>{normalized?.categoryName || 'Home Specialist'}</Text>
              <View style={styles.workerMetaRow}>
                <Ionicons name="star" size={13} color="#F59E0B" />
                <Text style={styles.ratingText}>{(normalized?.rating || 4.8).toFixed(1)}</Text>
                <Text style={styles.dot}>•</Text>
                <Text style={styles.rateText}>
                  {Number.isSafeInteger(Number(previewSnapshot.hourlyRatePaise))
                    ? `₹${(Number(previewSnapshot.hourlyRatePaise) / 100).toFixed(2)}/hr`
                    : 'Rate confirmed with server'}
                </Text>
              </View>
            </View>
          </View>

          {/* Booking Type Segmented Selector */}
          <View style={styles.modeSelectorCard}>
            <TouchableOpacity
              style={[styles.modeTab, bookingMode === 'INSTANT' && styles.modeTabActive]}
              onPress={() => {
                setBookingMode('INSTANT');
                setErrorMsg('');
                setAvailabilityWarning('');
              }}
              activeOpacity={0.85}
            >
              <Ionicons
                name="flash"
                size={16}
                color={bookingMode === 'INSTANT' ? '#FFFFFF' : colors.accentDark}
              />
              <Text style={[styles.modeTabText, bookingMode === 'INSTANT' && styles.modeTabTextActive]}>
                Book Now
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modeTab, bookingMode === 'SCHEDULED' && styles.modeTabActive]}
              onPress={() => {
                setBookingMode('SCHEDULED');
                setErrorMsg('');
              }}
              activeOpacity={0.85}
            >
              <Ionicons
                name="calendar"
                size={16}
                color={bookingMode === 'SCHEDULED' ? '#FFFFFF' : colors.textPrimary}
              />
              <Text style={[styles.modeTabText, bookingMode === 'SCHEDULED' && styles.modeTabTextActive]}>
                Schedule for Later
              </Text>
            </TouchableOpacity>
          </View>

          {/* Availability Notice / Warning Banner */}
          {bookingMode === 'SCHEDULED' && availabilityWarning ? (
            <View style={styles.infoBanner}>
              <Ionicons name="information-circle-outline" size={18} color="#2563EB" />
              <Text style={styles.infoText}>{availabilityWarning}</Text>
            </View>
          ) : null}

          {/* Validation Error Banner */}
          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Ionicons name="alert-circle" size={16} color="#EF4444" />
              <Text style={styles.errorText} numberOfLines={2} ellipsizeMode="tail">{errorMsg}</Text>
            </View>
          ) : null}

          {/* Service Category Selection */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>1. Select Service Category</Text>
            <CategorySelector
              categoriesList={categories}
              loading={categoryLoading}
              emptyMessage={categoryLoadError || 'This worker has not added any services yet.'}
              selectedCategoryId={selectedCategoryId}
              error={categoryLoadError}
              onSelect={(cat) => {
                const nextCategoryId = String(cat._id || cat.id);
                if (nextCategoryId !== selectedCategoryId) {
                  setSelectedSubcategoryId('');
                  setWorkDescription('');
                }
                setSelectedCategoryId(nextCategoryId);
                setServerPricePreview(null);
              }}
            />
            {(() => {
              if (subcategories.length === 0) return null;
              return (
                <View style={{ marginTop: 12, gap: 8 }}>
                  <Text style={[styles.sectionTitle, { fontSize: 13, marginBottom: 4 }]}>Select Subcategory</Text>
                  {subcategories.map((sub: any) => {
                    const subId = String(sub._id || sub.id || '');
                    const isSelected = Boolean(subId && selectedSubcategoryId === subId);
                    const unitLabel = sub.pricingType === 'FIXED' ? 'Fixed' : sub.pricingType === 'DAILY' ? 'Daily' : 'Hourly';
                    return (
                      <TouchableOpacity
                        key={subId || sub.name}
                        activeOpacity={0.75}
                        onPress={() => {
                          setSelectedSubcategoryId(subId);
                          setServerPricePreview(null);
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 10,
                          paddingHorizontal: 12,
                          borderRadius: 12,
                          borderWidth: 1.5,
                          borderColor: isSelected ? colors.primary : colors.border,
                          backgroundColor: isSelected ? '#FFF7ED' : '#FFFFFF',
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: isSelected ? '700' : '500', color: colors.textPrimary, flex: 1, paddingRight: 8 }}>
                          {sub.name}
                        </Text>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: isSelected ? colors.primary : colors.textSecondary }}>
                          {Number(sub.basePrice) > 0 ? `₹${Number(sub.basePrice).toFixed(0)} · ${unitLabel}` : unitLabel}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              );
            })()}
            {selectedCategoryIsOffered ? (
              <View style={styles.subcategorySection}>
                <Text style={styles.subcategoryLabel}>This professional can help with:</Text>
                {subcategoriesLoading ? (
                  <View style={styles.subcategoryLoading}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.subcategoryHint}>Loading service details...</Text>
                  </View>
                ) : subcategoriesError ? (
                  <Text style={styles.subcategoryError}>{subcategoriesError}</Text>
                ) : subcategories.length > 0 ? (
                  <Text style={styles.subcategoryHint}>
                    {subcategories.map((item) => item.name).join(' | ')}
                  </Text>
                ) : null}
                <Text style={styles.subcategoryLabel}>DESCRIBE YOUR WORK (OPTIONAL)</Text>
                <TextInput
                  style={styles.workDescriptionInput}
                  value={workDescription}
                  onChangeText={setWorkDescription}
                  placeholder="Add details that will help the professional prepare"
                  placeholderTextColor={colors.textMuted}
                  multiline
                  maxLength={2000}
                  textAlignVertical="top"
                  accessibilityLabel="Describe your work"
                />
              </View>
            ) : null}
          </View>

          {/* Instant Booking OR Schedule Date & Time */}
          {bookingMode === 'INSTANT' ? (
            <View style={styles.section}>
              <View style={styles.instantHeaderRow}>
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>2. Instant Booking</Text>
                <View
                  style={[
                    styles.instantBadge,
                    {
                      backgroundColor: selectedInstantSlot?.status === 'BUSY'
                        ? '#DC2626'
                        : selectedInstantSlot?.status === 'UNAVAILABLE' || instantBadgeStatus === 'UNAVAILABLE'
                          ? '#64748B'
                          : selectedInstantSlot?.status === 'AVAILABLE'
                            ? '#16A34A'
                            : colors.accentDark,
                    },
                  ]}
                >
                  <Ionicons
                    name={selectedInstantSlot?.status === 'BUSY' ? 'time' : 'flash'}
                    size={12}
                    color="#FFFFFF"
                  />
                  <Text style={styles.instantBadgeText}>{instantBadgeStatus}</Text>
                </View>
              </View>

              <View style={styles.instantInfoCard}>
                <View style={styles.instantInfoRow}>
                  <View style={styles.instantIconCircle}>
                    <Ionicons name="calendar-outline" size={18} color={colors.accentDark} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.instantInfoTitle}>Available times today</Text>
                    <Text style={styles.instantInfoSub}>
                      {instantDate} · {instantTimezone}
                    </Text>
                  </View>
                </View>

                <View style={styles.instantStatusRow}>
                  {checkingInstantAvailability ? (
                    <>
                      <ActivityIndicator size="small" color={colors.accent} />
                      <Text style={styles.instantStatusChecking}>
                        Checking today’s time slots...
                      </Text>
                    </>
                  ) : selectedInstantSlot?.status === 'AVAILABLE' ? (
                    <>
                      <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                      <Text style={styles.instantStatusAvailable}>
                        {instantAvailabilityMsg}
                      </Text>
                    </>
                  ) : availableInstantSlotsCount > 0 ? (
                    <>
                      <Ionicons name="information-circle-outline" size={16} color={colors.textSecondary} />
                      <Text style={styles.instantStatusChecking}>
                        {instantAvailabilityMsg}
                      </Text>
                    </>
                  ) : (
                    <>
                      <Ionicons name="alert-circle" size={16} color={colors.error} />
                      <Text style={styles.instantStatusUnavailable}>
                        {instantAvailabilityMsg || 'No available time slots today.'}
                      </Text>
                    </>
                  )}
                </View>
              </View>

              <Text style={styles.fieldLabel}>Booking Duration</Text>
              <Text style={styles.instantInfoSub}>
                {instantBookingDuration} {instantBookingDuration === 1 ? 'hour' : 'hours'} selected.
              </Text>

              <View style={styles.lotDurationRow}>
                <View>
                  <Text style={styles.instantInfoSub}>
                    Minimum booking: {minimumBookingHours} {minimumBookingHours === 1 ? 'hour' : 'hours'}
                  </Text>
                </View>
                <View style={styles.lotDurationControls}>
                  {Array.from(
                    { length: Math.max(0, 12 - minimumBookingHours + 1) },
                    (_, index) => minimumBookingHours + index
                  ).map((hours) => (
                    <TouchableOpacity
                      key={hours}
                      style={[
                        styles.lotDurationChip,
                        instantBookingDuration === hours && styles.lotDurationChipActive,
                      ]}
                      onPress={() => handleDurationChange(hours)}
                    >
                      <Text
                        style={[
                          styles.lotDurationChipText,
                          instantBookingDuration === hours && styles.lotDurationChipTextActive,
                        ]}
                      >
                        {hours}h
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {checkingInstantAvailability ? (
                <View style={styles.instantSlotsLoading}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={styles.instantStatusChecking}>Loading available time slots...</Text>
                </View>
              ) : slotAvailabilities.length === 0 ? (
                <View style={styles.instantSlotsEmpty}>
                  <Ionicons name="calendar-clear-outline" size={18} color={colors.textMuted} />
                  <Text style={styles.instantStatusUnavailable}>
                    {instantAvailabilityMsg || 'No time slots are configured for this professional today.'}
                  </Text>
                </View>
              ) : (
                <View style={styles.instantSlotGrid}>
                  {slotAvailabilities.map((slot) => {
                    const status = slot.status || (slot.available ? 'AVAILABLE' : 'UNAVAILABLE');
                    const isSelected = startTime === slot.time;
                    const isAvailable = status === 'AVAILABLE' && slot.available;
                    const slotLabel = slot.label || `${slot.time}${slot.endTime ? ` – ${slot.endTime}` : ''}`;
                    return (
                      <TouchableOpacity
                        key={slot.startIso || slot.time}
                        disabled={!isAvailable || checkingInstantAvailability}
                        accessibilityState={{ disabled: !isAvailable || checkingInstantAvailability }}
                        style={[
                          styles.slotCard,
                          !isAvailable && styles.slotCardDisabled,
                          status === 'BUSY' && styles.slotCardBusy,
                          isSelected && styles.slotCardSelected,
                        ]}
                        onPress={() => {
                          setStartTime(slot.time);
                          setInstantAvailable(true);
                          setInstantAvailabilityMsg(`Available at ${slotLabel}.`);
                          if (!selectedSubcategoryId) {
                            setServerPricePreview(slot.pricePreview || null);
                          }
                          setErrorMsg('');
                        }}
                        activeOpacity={0.7}
                      >
                        <View style={styles.slotCardHeader}>
                          <Ionicons
                            name={isSelected ? 'checkmark-circle' : status === 'AVAILABLE' ? 'time-outline' : 'close-circle'}
                            size={14}
                            color={isSelected ? '#FFFFFF' : status === 'BUSY' ? '#DC2626' : isAvailable ? colors.accent : colors.textMuted}
                          />
                          <Text
                            style={[
                              styles.slotText,
                              !isAvailable && styles.slotTextDisabled,
                              status === 'BUSY' && styles.slotTextBusy,
                              isSelected && styles.slotTextSelected,
                            ]}
                            numberOfLines={1}
                          >
                            {slotLabel}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.slotStatusTag,
                            !isAvailable && styles.slotStatusTagDisabled,
                            status === 'BUSY' && styles.slotStatusTagBusy,
                            isSelected && styles.slotStatusTagSelected,
                          ]}
                        >
                          {status}
                        </Text>
                        {!isAvailable && slot.reason ? (
                          <Text style={{ color: colors.textSecondary, fontSize: typography.sizes.xs }}>
                            {slot.reason}
                          </Text>
                        ) : null}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          ) : (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>2. Schedule Date & Time</Text>
              <View style={styles.dateTimeGrid}>
                <View style={{ flex: 1 }}>
                  <AppInput
                    label="Date"
                    placeholder="YYYY-MM-DD"
                    value={date}
                    onChangeText={handleDateChange}
                    icon="calendar-outline"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Available LOT (Asia/Kolkata)</Text>
                  <TouchableOpacity
                    style={[
                      styles.timeDropdownButton,
                      checkingAvailability && styles.timeDropdownDisabled,
                    ]}
                    onPress={() => setShowTimeModal(true)}
                    activeOpacity={0.7}
                    disabled={checkingAvailability}
                  >
                    <View style={styles.timeDropdownContent}>
                      {checkingAvailability ? (
                        <ActivityIndicator size="small" color={colors.accent} />
                      ) : (
                        <Ionicons
                          name="time-outline"
                          size={16}
                          color={startTime ? colors.accent : colors.textMuted}
                        />
                      )}
                      <Text
                        style={[
                          styles.timeDropdownText,
                          !startTime && styles.timeDropdownPlaceholder,
                        ]}
                        numberOfLines={1}
                      >
                        {checkingAvailability
                          ? 'Checking...'
                          : (() => {
                              const activeSlot = slotAvailabilities.find((s) => s.time === startTime);
                              if (activeSlot) {
                                return activeSlot.label || `${formatTimeInIST(activeSlot.startIso)} – ${formatTimeInIST(activeSlot.endIso)}`;
                              }
                              return startTime || `Select ${duration}-hr LOT`;
                            })()}
                      </Text>
                    </View>
                    <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.lotDurationRow}>
                <View>
                  <Text style={styles.fieldLabel}>LOT Duration</Text>
                  <Text style={styles.instantInfoSub}>Minimum booking: 1 hour</Text>
                </View>
                <View style={styles.lotDurationControls}>
                  {Array.from({ length: 12 - minimumBookingHours + 1 }, (_, index) => minimumBookingHours + index)
                    .filter((hours) => hours <= 12)
                    .map((hours) => (
                      <TouchableOpacity
                        key={hours}
                        style={[
                          styles.lotDurationChip,
                          duration === hours && styles.lotDurationChipActive,
                        ]}
                        onPress={() => handleDurationChange(hours)}
                      >
                        <Text
                          style={[
                            styles.lotDurationChipText,
                            duration === hours && styles.lotDurationChipTextActive,
                          ]}
                        >
                          {hours}h
                        </Text>
                      </TouchableOpacity>
                    ))}
                </View>
              </View>

              <View style={styles.slotSummaryRow}>
                <Text style={styles.slotCountText}>
                  {checkingAvailability
                    ? `Loading ${duration}-hour LOTs...`
                    : `${availableSlotsCount} of ${slotAvailabilities.length} ${duration}-hour LOT(s) available for ${date} (IST)`}
                </Text>
                {availableSlotsCount === 0 && !checkingAvailability && (
                  <TouchableOpacity
                    onPress={() => {
                      const nextDay = new Date(date);
                      nextDay.setDate(nextDay.getDate() + 1);
                      setDate(nextDay.toISOString().split('T')[0]);
                    }}
                  >
                    <Text style={styles.nextDayText}>Try Next Day →</Text>
                  </TouchableOpacity>
                )}
              </View>

              {startTime ? (() => {
                const activeSlot = slotAvailabilities.find((s) => s.time === startTime);
                const startDisplay = activeSlot?.startIso ? formatTimeInIST(activeSlot.startIso) : startTime;
                const lotEndIso = activeSlot?.lotEndIso || activeSlot?.endIso;
                const endDisplay = lotEndIso ? formatTimeInIST(lotEndIso) : '';
                return (
                  <View style={styles.infoBanner}>
                    <Ionicons name="checkmark-circle-outline" size={18} color="#2563EB" />
                    <Text style={styles.infoText}>
                      Selected LOT: {startDisplay}{endDisplay ? ` – ${endDisplay}` : ''} (Asia/Kolkata · {duration} hrs)
                    </Text>
                  </View>
                );
              })() : null}

              {!checkingAvailability && slotAvailabilities.length > 0 && (
                <View style={styles.slotGrid}>
                  {slotAvailabilities.map((slot) => {
                    const isSelected = startTime === slot.time;
                    const isAvailable = slot.available;
                    const slotLabel = slot.label || `${formatTimeInIST(slot.startIso)} – ${formatTimeInIST(slot.endIso)}`;
                    return (
                      <TouchableOpacity
                        key={slot.startIso || slot.time}
                        disabled={!isAvailable}
                        style={[
                          styles.slotCard,
                          isSelected && styles.slotCardSelected,
                          !isAvailable && styles.slotCardDisabled,
                        ]}
                        onPress={() => {
                          setStartTime(slot.time);
                          if (!selectedSubcategoryId) {
                            setServerPricePreview(slot.pricePreview || null);
                          }
                          setErrorMsg('');
                          setAvailabilityWarning('');
                        }}
                        activeOpacity={0.7}
                      >
                        <View style={styles.slotCardHeader}>
                          <Ionicons
                            name={isSelected ? 'checkmark-circle' : isAvailable ? 'time-outline' : 'close-circle'}
                            size={14}
                            color={isSelected ? '#FFFFFF' : isAvailable ? colors.accent : colors.textMuted}
                          />
                          <Text
                            style={[
                              styles.slotText,
                              isSelected && styles.slotTextSelected,
                              !isAvailable && styles.slotTextDisabled,
                            ]}
                            numberOfLines={1}
                          >
                            {slotLabel}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.slotStatusTag,
                            isSelected && styles.slotStatusTagSelected,
                            !isAvailable && styles.slotStatusTagDisabled,
                          ]}
                        >
                          {slot.isPast ? 'Past' : isAvailable ? 'Available' : ['BOOKING_CONFLICT', 'BUFFER_CONFLICT', 'ACTIVE_BOOKING'].includes(String((slot as any).unavailableReason || '')) ? 'Booked' : 'Unavailable'}
                        </Text>
                        {!isAvailable && slot.reason ? (
                          <Text style={{ color: colors.textSecondary, fontSize: typography.sizes.xs }}>
                            {slot.reason}
                          </Text>
                        ) : null}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          )}

          {/* Address Details & Location Selection */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>3. Service Location</Text>
            </View>

            {/* Location Banner Card with Source & Actions */}
            <View style={styles.locationCard}>
              <View style={styles.locationCardTop}>
                <View style={[styles.sourceBadge, locationSource === 'GPS' ? styles.gpsSourceBadge : styles.manualSourceBadge]}>
                  <Ionicons
                    name={locationSource === 'GPS' ? 'navigate-circle' : 'create'}
                    size={13}
                    color={locationSource === 'GPS' ? colors.success : colors.accent}
                  />
                  <Text style={[styles.sourceBadgeText, locationSource === 'GPS' ? { color: colors.success } : { color: colors.accent }]}>
                    {locationSource === 'GPS' ? 'Location detected automatically' : 'Location selected manually'}
                  </Text>
                </View>
              </View>

              <Text style={styles.locationSummaryText}>
                {houseNo ? `${houseNo}, ` : ''}{street ? `${street}, ` : ''}{city || 'Set your service location'}{pincode ? ` - ${pincode}` : ''}
              </Text>

              <View style={styles.locationActionRow}>
                <TouchableOpacity
                  style={styles.locationActionBtn}
                  onPress={async () => {
                    const detected = await refreshLocation(true);
                    if (!detected) return;
                    manualAddressEditedRef.current = false;
                    setSelectedLat(detected.latitude);
                    setSelectedLng(detected.longitude);
                    setStreet(detected.street || '');
                    setCity(detected.city || '');
                    setServiceState(detected.state || '');
                    setPincode(detected.postalCode && /^\d{6}$/.test(detected.postalCode) ? detected.postalCode : '');
                    setLocationSource('GPS');
                  }}
                  activeOpacity={0.7}
                >
                  <Ionicons name="navigate" size={14} color={colors.accent} />
                  <Text style={styles.locationActionBtnText}>
                    {locationLoading ? 'Detecting GPS...' : 'Use Current Location'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.locationActionBtn, styles.manualPickerBtn]}
                  onPress={() => setShowLocationPicker(true)}
                  activeOpacity={0.7}
                >
                  <Ionicons name="search" size={14} color="#FFF" />
                  <Text style={[styles.locationActionBtnText, { color: '#FFF' }]}>Select Manually</Text>
                </TouchableOpacity>
              </View>
            </View>

            {!isValidCoordinate(selectedLat, selectedLng) ? (
              <Text style={{ color: colors.error, marginTop: spacing.xs }}>
                {locationError || 'Search and select an address or choose a saved location to set coordinates and check availability.'}
              </Text>
            ) : null}

            <View style={styles.addressTypeRow}>
              {(['HOME', 'OFFICE', 'OTHER'] as const).map((type) => (
                <TouchableOpacity
                  key={type}
                  style={[styles.typeChip, addressType === type && styles.typeChipActive]}
                  onPress={() => setAddressType(type)}
                >
                  <Ionicons
                    name={type === 'HOME' ? 'home-outline' : type === 'OFFICE' ? 'business-outline' : 'location-outline'}
                    size={14}
                    color={addressType === type ? colors.accent : colors.textSecondary}
                  />
                  <Text style={[styles.typeChipText, addressType === type && styles.typeChipTextActive]}>
                    {type}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.addressGrid}>
              <View style={{ flex: 1 }}>
                <AppInput
                  label="Flat / House No *"
                  placeholder="e.g. Flat 302 / House 12"
                  value={houseNo}
                  onChangeText={setHouseNo}
                />
              </View>
              <View style={{ flex: 1.5 }}>
                <AppInput
                  label="Street / Area *"
                  placeholder="e.g. Main Road, Sector 5"
                  value={street}
                  onChangeText={(value) => {
                    setStreet(value);
                    invalidateCoordinatesForManualAddress();
                  }}
                />
              </View>
            </View>

            <AppInput
              label="Landmark (Optional)"
              placeholder="e.g. Near Metro Station / Main Market"
              value={landmark}
              onChangeText={setLandmark}
            />

            <View style={styles.addressGrid}>
              <View style={{ flex: 1 }}>
                <AppInput
                  label="City *"
                  placeholder={detectedCity || "Enter City"}
                  value={city}
                  onChangeText={(value) => {
                    setCity(value);
                    invalidateCoordinatesForManualAddress();
                  }}
                />
              </View>
              <View style={{ flex: 1 }}>
                <AppInput
                  label="Pincode (6 digits) *"
                  placeholder={detectedPostalCode || "e.g. 110001"}
                  value={pincode}
                  onChangeText={(value) => {
                    setPincode(value);
                    manualAddressEditedRef.current = true;
                    setLocationSource('MANUAL');
                  }}
                  keyboardType="numeric"
                  maxLength={6}
                />
              </View>
            </View>

            <AppInput
              label="Instructions / Special Notes"
              placeholder="e.g. Please bring extra copper pipe and check compressor"
              value={instructions}
              onChangeText={setInstructions}
              multiline
              numberOfLines={2}
            />
          </View>

          {/* Pricing Breakdown */}
          <View style={styles.pricingCard}>
            <Text style={styles.pricingCardTitle}>Payment & Price Summary</Text>

            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>
                Base Service ({bookingMode === 'INSTANT' ? instantBookingDuration : duration} hrs)
              </Text>
              <Text style={styles.priceValue}>{hasServerPrice ? `₹${basePrice?.toFixed(2)}` : 'Calculating...'}</Text>
            </View>

            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>Platform & Safety Fee</Text>
              <Text style={styles.priceValue}>{hasServerPrice ? `₹${platformFee?.toFixed(2)}` : '—'}</Text>
            </View>

            {hasServerPrice && taxAmount! > 0 ? (
              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>Taxes</Text>
                <Text style={styles.priceValue}>₹{taxAmount?.toFixed(2)}</Text>
              </View>
            ) : null}

            {hasServerPrice && discountAmount! > 0 ? (
              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>Discount</Text>
                <Text style={[styles.priceValue, { color: '#16A34A' }]}>-₹{discountAmount?.toFixed(2)}</Text>
              </View>
            ) : null}

            <View style={styles.priceDivider} />

            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Total Payable</Text>
              <Text style={styles.totalValue}>{hasServerPrice ? `₹${estimatedTotal?.toFixed(2)}` : '—'}</Text>
            </View>
                  <Text style={styles.priceHint}>
                    Choose Online Payment or Pay After Service on the next step.
                  </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Submit Action Footer */}
      <View style={styles.footerBar}>
        <View style={styles.footerPriceColumn}>
          <Text style={styles.footerPriceLabel}>Total Amount</Text>
          <Text style={styles.footerPriceValue}>{hasServerPrice ? `₹${estimatedTotal?.toFixed(2)}` : '—'}</Text>
        </View>

        {__DEV__ && (() => {
          const reasons: string[] = [];
          if (submitting) reasons.push('Submitting');
          if (loadingWorker) reasons.push('Loading worker');
          if (categoryLoading) reasons.push('Loading categories');
          if (categories.length === 0) reasons.push('No categories');
          if (!selectedCategoryIsOffered) reasons.push('Selected category not offered');
          if (isValidCoordinate(selectedLat, selectedLng) && !checkPlatformServiceArea(selectedLat, selectedLng).serviceable) {
            reasons.push('Location outside service area');
          }
          if (!isLoadedWorkerForRoute) reasons.push('Worker route mismatch');
          if (!hasServerPrice) reasons.push('Server price quote not loaded');
          if (bookingMode === 'SCHEDULED' && checkingAvailability) reasons.push('Checking scheduled availability');
          if (bookingMode === 'INSTANT') {
            if (checkingInstantAvailability) reasons.push('Checking instant availability');
            if (instantAvailable !== true) reasons.push('Instant availability not confirmed');
            if (!selectedInstantSlot?.available || selectedInstantSlot.status !== 'AVAILABLE') {
              reasons.push('No available instant slot selected');
            }
          }
          if (reasons.length === 0) return null;
          return (
            <Text style={{ fontSize: 11, color: '#B91C1C', marginBottom: 6, textAlign: 'center' }}>
              Booking blocked: {reasons.join(' • ')}
            </Text>
          );
        })()}
        <AppButton
          title={
            submitting
              ? 'Confirming...'
              : bookingMode === 'INSTANT' && !selectedInstantSlot && !checkingInstantAvailability
                ? availableInstantSlotsCount > 0 ? 'Select a Time' : 'No Slots Today'
                : bookingMode === 'INSTANT'
                  ? 'Book Now'
                  : 'Confirm Booking'
          }
          variant="primary"
          icon="checkmark-circle-outline"
          loading={submitting}
          disabled={
            submitting ||
            loadingWorker ||
            categoryLoading ||
            categories.length === 0 ||
            !selectedCategoryIsOffered ||
            (isValidCoordinate(selectedLat, selectedLng) && !checkPlatformServiceArea(selectedLat, selectedLng).serviceable) ||
            !isLoadedWorkerForRoute ||
            !hasServerPrice ||
            (bookingMode === 'SCHEDULED' && checkingAvailability) ||
            (bookingMode === 'INSTANT' && (
              checkingInstantAvailability ||
              instantAvailable !== true ||
              !selectedInstantSlot?.available ||
              selectedInstantSlot.status !== 'AVAILABLE'
            ))
          }
          onPress={handleConfirmBooking}
          fullWidth={false}
          style={styles.confirmButton}
        />
      </View>

      {/* Time Slot Picker Modal with Dynamic Availability */}
      <Modal
        visible={showTimeModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowTimeModal(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setShowTimeModal(false)}
        >
          <View style={styles.modalContent} onStartShouldSetResponder={() => true}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <Ionicons name="time" size={20} color={colors.accent} />
                <Text style={styles.modalTitle}>Select Start Time</Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowTimeModal(false)}
                style={styles.modalCloseBtn}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSubtitle}>
              Showing {duration}-hour LOTs for {date} · Asia/Kolkata (IST)
            </Text>

            {checkingAvailability ? (
              <View style={styles.emptySlotsContainer}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.emptySlotsText}>Loading worker schedule...</Text>
              </View>
            ) : slotAvailabilities.length === 0 || availableSlotsCount === 0 ? (
              <View style={styles.emptySlotsContainer}>
                <Ionicons name="calendar-outline" size={32} color={colors.textMuted} />
                <Text style={styles.noSlotsTitle}>No Available Slots</Text>
                <Text style={styles.emptySlotsText}>
                  No {duration}-hour LOTs are available on {date} for this worker.
                </Text>
                <TouchableOpacity
                  style={styles.changeDateBtn}
                  onPress={() => {
                    const nextDay = new Date(date);
                    nextDay.setDate(nextDay.getDate() + 1);
                    setDate(nextDay.toISOString().split('T')[0]);
                    setShowTimeModal(false);
                  }}
                >
                  <Text style={styles.changeDateBtnText}>Try Next Day</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView
                style={styles.slotList}
                contentContainerStyle={styles.slotGrid}
                showsVerticalScrollIndicator={false}
              >
                {slotAvailabilities.map((slot) => {
                  const isSelected = startTime === slot.time;
                  const isAvailable = slot.available;
                  const slotLabel = slot.label || `${formatTimeInIST(slot.startIso)} – ${formatTimeInIST(slot.endIso)}`;

                  return (
                    <TouchableOpacity
                      key={slot.startIso || slot.time}
                      disabled={!isAvailable}
                      style={[
                        styles.slotCard,
                        isSelected && styles.slotCardSelected,
                        !isAvailable && styles.slotCardDisabled,
                      ]}
                      onPress={() => {
                        setStartTime(slot.time);
                        if (!selectedSubcategoryId) {
                          setServerPricePreview(slot.pricePreview || null);
                        }
                        setErrorMsg('');
                        setAvailabilityWarning('');
                        setShowTimeModal(false);
                      }}
                      activeOpacity={0.7}
                    >
                      <View style={styles.slotCardHeader}>
                        <Ionicons
                          name={isSelected ? 'checkmark-circle' : isAvailable ? 'time-outline' : 'close-circle'}
                          size={15}
                          color={
                            isSelected
                              ? '#FFFFFF'
                              : isAvailable
                              ? colors.accent
                              : colors.textMuted
                          }
                        />
                        <Text
                          style={[
                            styles.slotText,
                            isSelected && styles.slotTextSelected,
                            !isAvailable && styles.slotTextDisabled,
                          ]}
                          numberOfLines={1}
                        >
                          {slotLabel}
                        </Text>
                      </View>

                      <Text
                        style={[
                          styles.slotStatusTag,
                          isSelected && styles.slotStatusTagSelected,
                          !isAvailable && styles.slotStatusTagDisabled,
                        ]}
                      >
                        {slot.isPast ? 'Past' : isAvailable ? 'Available' : ['BOOKING_CONFLICT', 'BUFFER_CONFLICT', 'ACTIVE_BOOKING'].includes(String((slot as any).unavailableReason || '')) ? 'Booked' : 'Unavailable'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Dedicated Customer Location Picker Modal */}
      <LocationPickerModal
        visible={showLocationPicker}
        onClose={() => setShowLocationPicker(false)}
        onConfirm={handleLocationPicked}
        initialAddress={{
          houseNumber: houseNo,
          street,
          landmark,
          city,
          state: serviceState,
          pincode,
          addressType,
          latitude: selectedLat,
          longitude: selectedLng,
          source: locationSource,
        }}
      />
      {/* Instant Booking Confirmation Modal */}
      <Modal
        visible={!!instantConfirmedBooking}
        transparent
        animationType="fade"
        onRequestClose={() => {
          const bId = instantConfirmedBooking?.bookingId;
          const isCash = instantConfirmedBooking?.paymentMethod === 'CASH';
          setInstantConfirmedBooking(null);
          if (bId) {
            router.replace({
              pathname: isCash ? '/(customer)/booking/details/[id]' : '/(customer)/booking/payment/[id]',
              params: { id: bId },
            } as any);
          }
        }}
      >
        <View style={styles.confirmModalBackdrop}>
          <View style={styles.confirmModalCard}>
            <View style={styles.confirmIconCircle}>
              <Ionicons name="checkmark-circle" size={44} color={colors.success} />
            </View>
            <View style={styles.instantBadge}>
              <Ionicons name="flash" size={12} color="#FFFFFF" />
              <Text style={styles.instantBadgeText}>INSTANT BOOKING CREATED</Text>
            </View>
            <Text style={styles.confirmModalTitle}>
              {instantConfirmedBooking?.paymentMethod === 'CASH' ? 'Booking Request Created' : 'Booking Created'}
            </Text>
            <Text style={styles.confirmModalSub}>
              {instantConfirmedBooking?.paymentMethod === 'CASH'
                ? `Your cash booking request with ${workerName} has been created. Cash is due after the service.`
                : `Your instant booking with ${workerName} is ready. Choose a payment method to continue.`}
            </Text>

            <View style={styles.confirmIdBox}>
              <Text style={styles.confirmIdLabel}>Booking ID</Text>
              <Text style={styles.confirmIdValue}>
                {instantConfirmedBooking?.bookingNumber}
              </Text>
              <Text style={styles.confirmAmountText}>
                Total Amount: ₹{instantConfirmedBooking?.totalAmount.toFixed(2)}
              </Text>
            </View>

            {__DEV__ && (() => {
          const reasons: string[] = [];
          if (submitting) reasons.push('Submitting');
          if (loadingWorker) reasons.push('Loading worker');
          if (categoryLoading) reasons.push('Loading categories');
          if (categories.length === 0) reasons.push('No categories');
          if (!selectedCategoryIsOffered) reasons.push('Selected category not offered');
          if (isValidCoordinate(selectedLat, selectedLng) && !checkPlatformServiceArea(selectedLat, selectedLng).serviceable) {
            reasons.push('Location outside service area');
          }
          if (!isLoadedWorkerForRoute) reasons.push('Worker route mismatch');
          if (!hasServerPrice) reasons.push('Server price quote not loaded');
          if (bookingMode === 'SCHEDULED' && checkingAvailability) reasons.push('Checking scheduled availability');
          if (bookingMode === 'INSTANT') {
            if (checkingInstantAvailability) reasons.push('Checking instant availability');
            if (instantAvailable !== true) reasons.push('Instant availability not confirmed');
            if (!selectedInstantSlot?.available || selectedInstantSlot.status !== 'AVAILABLE') {
              reasons.push('No available instant slot selected');
            }
          }
          if (reasons.length === 0) return null;
          return (
            <Text style={{ fontSize: 11, color: '#B91C1C', marginBottom: 6, textAlign: 'center' }}>
              Booking blocked: {reasons.join(' • ')}
            </Text>
          );
        })()}
        <AppButton
              title={instantConfirmedBooking?.paymentMethod === 'CASH' ? 'View Booking' : 'Proceed to Payment'}
              variant="primary"
              icon={instantConfirmedBooking?.paymentMethod === 'CASH' ? 'briefcase-outline' : 'card-outline'}
              onPress={() => {
                const bId = instantConfirmedBooking?.bookingId;
                const isCash = instantConfirmedBooking?.paymentMethod === 'CASH';
                setInstantConfirmedBooking(null);
                if (bId) {
                  router.replace({
                    pathname: isCash ? '/(customer)/booking/details/[id]' : '/(customer)/booking/payment/[id]',
                    params: { id: bId },
                  } as any);
                }
              }}
              style={{ marginBottom: spacing.sm }}
            />

            <TouchableOpacity
              style={styles.viewBookingsLinkBtn}
              onPress={() => {
                setInstantConfirmedBooking(null);
                router.replace('/(customer)/bookings');
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.viewBookingsLinkText}>View My Bookings</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  locationCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  locationCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  sourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  gpsSourceBadge: {
    backgroundColor: '#ECFDF5',
  },
  manualSourceBadge: {
    backgroundColor: '#FFF7ED',
  },
  sourceBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  locationSummaryText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginVertical: spacing.xs,
  },
  locationActionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  locationActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.sm,
  },
  manualPickerBtn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  locationActionBtnText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl * 4,
  },
  workerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  workerInfo: {
    marginLeft: spacing.md,
    flex: 1,
  },
  workerName: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  workerCategory: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  workerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 4,
  },
  ratingText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: '#D97706',
  },
  dot: {
    color: colors.textMuted,
    fontSize: 10,
  },
  rateText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    padding: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  infoText: {
    fontSize: typography.sizes.xs,
    color: '#1D4ED8',
    flex: 1,
    fontWeight: typography.weights.medium,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: '90%',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    marginBottom: 10,
    gap: 6,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 16,
    color: '#B91C1C',
    flexShrink: 1,
    fontWeight: typography.weights.medium,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  gpsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surfaceSecondary,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  gpsButtonText: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: colors.accent,
  },
  dateTimeGrid: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  fieldLabel: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  lotDurationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  lotDurationControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
    flexShrink: 1,
  },
  lotDurationChip: {
    minWidth: 38,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderLight,
    backgroundColor: colors.surface,
  },
  lotDurationChipActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  lotDurationChipText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
  },
  lotDurationChipTextActive: {
    color: colors.textPrimary,
  },
  slotSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: spacing.md,
  },
  slotCountText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: typography.weights.medium,
  },
  nextDayText: {
    fontSize: 11,
    color: colors.accent,
    fontWeight: typography.weights.bold,
  },
  durationSelector: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  durationChip: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  durationChipActive: {
    backgroundColor: colors.accentLight,
    borderColor: colors.accent,
  },
  durationChipText: {
    fontSize: 12,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  durationChipTextActive: {
    color: colors.accent,
    fontWeight: typography.weights.bold,
  },
  addressTypeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    gap: 4,
  },
  typeChipActive: {
    backgroundColor: colors.accentLight,
    borderColor: colors.accent,
  },
  typeChipText: {
    fontSize: 11,
    fontWeight: typography.weights.medium,
    color: colors.textSecondary,
  },
  typeChipTextActive: {
    color: colors.accent,
    fontWeight: typography.weights.bold,
  },
  addressGrid: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  pricingCard: {
    backgroundColor: colors.surface,
    padding: spacing.lg,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
  },
  pricingCardTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  priceLabel: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
  },
  priceValue: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  priceDivider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginVertical: spacing.sm,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  totalLabel: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  totalValue: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
  priceHint: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 4,
  },
  footerBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...shadows.lg,
  },
  footerPriceColumn: {
    flex: 1,
  },
  footerPriceLabel: {
    fontSize: typography.sizes.xs,
    color: colors.textMuted,
  },
  footerPriceValue: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
  confirmButton: {
    flex: 1.4,
  },
  timeDropdownButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    minHeight: 48,
  },
  timeDropdownDisabled: {
    opacity: 0.6,
  },
  timeDropdownContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
  },
  timeDropdownText: {
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    fontWeight: typography.weights.medium,
  },
  timeDropdownPlaceholder: {
    color: colors.textMuted,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    maxHeight: '75%',
    ...shadows.lg,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.xs,
  },
  modalTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  modalSubtitle: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  modalCloseBtn: {
    padding: spacing.xs,
  },
  slotList: {
    maxHeight: 380,
  },
  slotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingBottom: spacing.lg,
  },
  instantSlotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  instantSlotsLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  instantSlotsEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  slotCard: {
    width: '48%',
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.lg,
    paddingVertical: 10,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 56,
  },
  slotCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  slotCardSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  slotCardDisabled: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    opacity: 0.55,
  },
  slotCardBusy: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
    opacity: 1,
  },
  slotText: {
    fontSize: 12,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  slotTextSelected: {
    color: '#FFFFFF',
    fontWeight: typography.weights.bold,
  },
  slotTextDisabled: {
    color: colors.textMuted,
  },
  slotTextBusy: {
    color: '#B91C1C',
  },
  slotStatusTag: {
    fontSize: 9,
    fontWeight: typography.weights.bold,
    color: colors.success,
    marginTop: 2,
    textTransform: 'uppercase',
  },
  slotStatusTagSelected: {
    color: '#FFFFFF',
  },
  slotStatusTagDisabled: {
    color: '#94A3B8',
  },
  slotStatusTagBusy: {
    color: '#B91C1C',
  },
  emptySlotsContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    gap: spacing.sm,
  },
  noSlotsTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: spacing.xs,
  },
  emptySlotsText: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 280,
  },
  changeDateBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    marginTop: spacing.md,
  },
  changeDateBtnText: {
    color: '#FFFFFF',
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
  },
  modeSelectorCard: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 5,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.md,
    gap: 6,
    ...shadows.sm,
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    gap: 6,
    backgroundColor: colors.surface,
  },
  modeTabActive: {
    backgroundColor: colors.accent,
    ...shadows.sm,
  },
  modeTabText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  modeTabTextActive: {
    color: '#FFFFFF',
  },
  instantHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  instantBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.accent,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  instantBadgeText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  instantInfoCard: {
    backgroundColor: colors.accentLight,
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  instantInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  instantIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.sm,
  },
  instantInfoTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  instantInfoSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  instantStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: '#FED7AA',
  },
  instantStatusChecking: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    flex: 1,
  },
  instantStatusAvailable: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.success,
    flex: 1,
  },
  instantStatusUnavailable: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.error,
    flex: 1,
  },
  confirmModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  confirmModalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    ...shadows.md,
  },
  confirmIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.successLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  confirmModalTitle: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  confirmModalSub: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: spacing.md,
  },
  confirmIdBox: {
    width: '100%',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: 'center',
    marginBottom: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  confirmIdLabel: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  confirmIdValue: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: 2,
  },
  confirmAmountText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.accentDark,
    marginTop: 4,
  },
  viewBookingsLinkBtn: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  viewBookingsLinkText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
  },
  subcategorySection: {
    marginTop: spacing.md,
  },
  subcategoryLabel: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  subcategoryLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  subcategoryHint: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  subcategoryError: {
    fontSize: typography.sizes.xs,
    color: colors.error,
    marginBottom: spacing.sm,
  },
  subcategoryOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  subcategoryOption: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  subcategoryOptionSelected: {
    borderColor: colors.primaryDark,
    backgroundColor: colors.primaryLight,
  },
  subcategoryOptionText: {
    fontSize: typography.sizes.xs,
    color: colors.textPrimary,
    fontWeight: typography.weights.medium,
  },
  subcategoryOptionTextSelected: {
    color: colors.primaryDark,
    fontWeight: typography.weights.bold,
  },
  workDescriptionInput: {
    minHeight: 88,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});
