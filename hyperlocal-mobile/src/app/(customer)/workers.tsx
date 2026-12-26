import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  RefreshControl,
  Image,
  Modal,
  ScrollView,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MobileHeader } from '../../components/MobileHeader';
import { WorkerCard } from '../../components/WorkerCard';
import { WorkerSwipeStack } from '../../components/WorkerSwipeStack';
import { EmptyState } from '../../components/EmptyState';
import { LoadingState } from '../../components/LoadingState';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import { CACHE_TTL, buildCacheKey, fetchWithCache, getPersistedCache } from '../../services/dataCache';
import { colors, spacing, typography, radius } from '../../theme';
import { getCanonicalWorkerId } from '../../utils/workerUtils';
import { useLocationContext } from '../../context/LocationContext';

export default function WorkersScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { latitude, longitude, city, state, postalCode } = useLocationContext();
  const {
    category: categoryParam,
    bookingType: bookingTypeParam,
    subcategory: subcategoryParam,
    categoryName: categoryNameParam,
  } = useLocalSearchParams();
  const rawCategoryParam = Array.isArray(categoryParam) ? categoryParam[0] : categoryParam;
  const rawBookingType = Array.isArray(bookingTypeParam) ? bookingTypeParam[0] : bookingTypeParam;
  const instantBooking = String(rawBookingType || '').toUpperCase() === 'INSTANT';
  const rawSubcategory = Array.isArray(subcategoryParam) ? subcategoryParam[0] : subcategoryParam;
  const rawCategoryName = Array.isArray(categoryNameParam) ? categoryNameParam[0] : categoryNameParam;

  const [workers, setWorkers] = useState<any[]>([]);
  const [businesses, setBusinesses] = useState<any[]>([]);
  const [selectedBusiness, setSelectedBusiness] = useState<any | null>(null);
  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>(rawCategoryParam || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // View Mode: 'swipe' (Tinder Card Mode) vs 'list' (FlatList Mode) vs 'businesses' (Approved Businesses)
  const [viewMode, setViewMode] = useState<'swipe' | 'list' | 'businesses'>('swipe');
  const [shortlistedWorkers, setShortlistedWorkers] = useState<any[]>([]);

  useEffect(() => {
    if (rawCategoryParam !== undefined) {
      setSelectedCategory(rawCategoryParam || '');
    }
  }, [rawCategoryParam]);

  useEffect(() => {
    if (instantBooking && viewMode === 'businesses') {
      setViewMode('swipe');
    }
  }, [instantBooking, viewMode]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchWorkers = useCallback(async (forceRefresh = false) => {
    setError(null);
    setEmptyMessage(null);
    try {
      const params: any = {};
      if (selectedCategory) params.categoryId = selectedCategory;
      if (debouncedSearchQuery) params.query = debouncedSearchQuery;
      if (instantBooking) {
        params.bookingType = 'INSTANT';
        if (latitude !== null && longitude !== null) {
          params.latitude = latitude;
          params.longitude = longitude;
        }
        if (city) params.city = city;
        if (state) params.state = state;
        if (postalCode) params.postalCode = postalCode;
      }

      const workersCacheKey = buildCacheKey('workers:search', params);
      if (!forceRefresh) {
        const [cachedWorkers, cachedCats, cachedBiz] = await Promise.all([
          getPersistedCache<any[]>(workersCacheKey),
          getPersistedCache<any[]>('categories:active'),
          getPersistedCache<any[]>('company:approved'),
        ]);
        if (cachedWorkers?.data) {
          setWorkers(cachedWorkers.data);
          setLoading(false);
        }
        if (cachedCats?.data) setCategories(cachedCats.data);
        if (cachedBiz?.data) setBusinesses(cachedBiz.data);
      }

      const [wRes, cRes, bRes] = await Promise.allSettled([
        fetchWithCache(
          workersCacheKey,
          async () => {
            const res = await api.get('/workers/search', { params });
            const raw = res.data;
            const list = Array.isArray(raw) ? raw : raw?.workers || raw?.data || [];
            setEmptyMessage(raw?.message || null);
            return list;
          },
          { ttlMs: CACHE_TTL.WORKERS_LIST, persist: true, forceRefresh }
        ),
        fetchWithCache(
          'categories:active',
          async () => {
            const res = await api.get('/categories');
            const raw = res.data;
            const loaded = Array.isArray(raw) ? raw : raw?.categories || raw?.data || [];
            return loaded
              .filter((c: any) => c && c.isActive !== false)
              .sort((a: any, b: any) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
          },
          { ttlMs: CACHE_TTL.CATEGORIES, persist: true, forceRefresh: false }
        ),
        fetchWithCache(
          'company:approved',
          async () => {
            const res = await api.get('/company/approved');
            return Array.isArray(res.data?.businesses) ? res.data.businesses : [];
          },
          { ttlMs: CACHE_TTL.BUSINESSES, persist: true, forceRefresh: false }
        ),
      ]);

      if (wRes.status === 'fulfilled') {
        setWorkers(wRes.value.data);
      } else {
        setWorkers((prev) => {
          if (prev.length === 0) {
            setError('Unable to load worker listings. Please check connection and try again.');
          }
          return prev;
        });
      }

      if (cRes.status === 'fulfilled') {
        setCategories(cRes.value.data);
      }

      if (bRes.status === 'fulfilled') {
        setBusinesses(bRes.value.data);
      }
    } catch {
      setError('Unable to load worker listings. Please check connection and try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedCategory, debouncedSearchQuery, instantBooking, latitude, longitude, city, state, postalCode]);

  useEffect(() => {
    fetchWorkers(false);
  }, [fetchWorkers]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchWorkers(true);
  };

  const handleShortlistWorker = (worker: any) => {
    const canonicalId = getCanonicalWorkerId(worker);
    setShortlistedWorkers((prev) => {
      if (prev.some((w) => getCanonicalWorkerId(w) === canonicalId)) return prev;
      return [...prev, worker];
    });
  };

  const handleSelectWorker = (worker: any) => {
    const canonicalId = getCanonicalWorkerId(worker);
    if (canonicalId) {
      router.push({
        pathname: '/(customer)/worker/[id]',
        params: {
          id: canonicalId,
          ...(rawBookingType ? { bookingType: rawBookingType } : {}),
          ...(instantBooking && selectedCategory ? { category: selectedCategory } : {}),
          ...(instantBooking
            ? {
                categoryName: categories.find((item) => String(item._id || item.id) === selectedCategory)?.name || rawCategoryName,
              }
            : rawCategoryName ? { categoryName: rawCategoryName } : {}),
          ...(rawSubcategory ? { subcategory: rawSubcategory } : {}),
        },
      } as any);
    }
  };

  const handleBookWorker = (worker: any) => {
    const canonicalId = getCanonicalWorkerId(worker);
    if (canonicalId) {
      router.push({
        pathname: '/(customer)/booking/[workerId]',
        params: {
          workerId: canonicalId,
          ...(rawBookingType ? { bookingType: rawBookingType } : {}),
          ...(instantBooking && selectedCategory ? { category: selectedCategory } : {}),
          ...(instantBooking
            ? {
                categoryName: categories.find((item) => String(item._id || item.id) === selectedCategory)?.name || rawCategoryName,
              }
            : rawCategoryName ? { categoryName: rawCategoryName } : {}),
          ...(rawSubcategory ? { subcategory: rawSubcategory } : {}),
        },
      } as any);
    }
  };

  return (
    <View style={styles.container}>
      <MobileHeader title="Find Professionals" showBack />

      {/* Top Controls: Search Bar & View Mode Segment */}
      <View style={styles.topControlRow}>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color={colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search pro name or skill..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={() => fetchWorkers(true)}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {/* Swipe / List Mode Toggle Segment */}
        <View style={styles.segmentContainer}>
          <TouchableOpacity
            style={[styles.segmentBtn, viewMode === 'swipe' && styles.segmentBtnActive]}
            onPress={() => setViewMode('swipe')}
            activeOpacity={0.8}
          >
            <Ionicons name="layers-outline" size={18} color={viewMode === 'swipe' ? colors.accent : colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.segmentBtn, viewMode === 'list' && styles.segmentBtnActive]}
            onPress={() => setViewMode('list')}
            activeOpacity={0.8}
          >
            <Ionicons name="list-outline" size={18} color={viewMode === 'list' ? colors.accent : colors.textMuted} />
          </TouchableOpacity>

          {!instantBooking && (
            <TouchableOpacity
              style={[styles.segmentBtn, viewMode === 'businesses' && styles.segmentBtnActive]}
              onPress={() => setViewMode('businesses')}
              activeOpacity={0.8}
            >
              <Ionicons name="business-outline" size={18} color={viewMode === 'businesses' ? colors.accent : colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Horizontal Category Filter Pills */}
      <View style={styles.categoryFilterRow}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={instantBooking ? categories : [{ _id: '', name: 'All Pros' }, ...categories]}
          keyExtractor={(item) => String(item._id || item.id || 'all')}
          contentContainerStyle={styles.categoryPillsContainer}
          renderItem={({ item }) => {
            const itemId = String(item._id || item.id || '');
            const isSelected = selectedCategory === itemId;
            return (
              <TouchableOpacity
                style={[styles.categoryPill, isSelected && styles.categoryPillActive]}
                onPress={() => {
                  setSelectedCategory(itemId);
                }}
                activeOpacity={0.7}
              >
                <Text style={[styles.categoryPillText, isSelected && styles.categoryPillTextActive]}>
                  {item.name}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>

      {/* Content View: Tinder Swipe Deck vs FlatList */}
      {loading ? (
        <LoadingState message="Finding verified specialists..." />
      ) : error ? (
        <EmptyState
          icon="alert-circle-outline"
          title="Listing Error"
          description={error}
          actionTitle="Retry Search"
          onAction={() => fetchWorkers(true)}
        />
      ) : viewMode === 'businesses' ? (
        businesses.length === 0 ? (
          <EmptyState
            icon="business-outline"
            title="No Approved Businesses Yet"
            description="Approved registered businesses will appear here once verified by Admin."
            actionTitle="View Professionals"
            onAction={() => setViewMode('swipe')}
          />
        ) : (
          <FlatList
            data={businesses}
            keyExtractor={(item, idx) => String(item._id || item.companyName || idx)}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.bizCard}
                onPress={() => setSelectedBusiness(item)}
                activeOpacity={0.85}
              >
                <View style={styles.bizHeader}>
                  <View style={styles.bizLogoBox}>
                    {item.logo ? (
                      <Image source={{ uri: item.logo }} style={styles.bizLogoImg} />
                    ) : (
                      <Ionicons name="business" size={24} color={colors.accentDark} />
                    )}
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.bizName}>{item.companyName}</Text>
                    <Text style={styles.bizType}>
                      {item.businessType}
                      {item.city ? ` • ${item.city}${item.state ? `, ${item.state}` : ''}` : ''}
                    </Text>
                  </View>
                  <View style={styles.bizVerifiedBadge}>
                    <Ionicons name="shield-checkmark" size={12} color="#16A34A" />
                    <Text style={styles.bizVerifiedText}>VERIFIED</Text>
                  </View>
                </View>

                {item.workDescription ? (
                  <Text style={styles.bizDesc} numberOfLines={2}>
                    {item.workDescription}
                  </Text>
                ) : null}

                <View style={styles.bizMetaRow}>
                  {item.workTiming ? (
                    <View style={styles.bizMetaChip}>
                      <Ionicons name="time-outline" size={12} color={colors.accentDark} />
                      <Text style={styles.bizMetaText}>{item.workTiming}</Text>
                    </View>
                  ) : null}
                  {item.employmentType ? (
                    <View style={styles.bizMetaChip}>
                      <Text style={styles.bizMetaText}>
                        {String(item.employmentType).replace('_', ' ')}
                      </Text>
                    </View>
                  ) : null}
                  {item.expectedPayment ? (
                    <View style={styles.bizMetaChip}>
                      <Text style={styles.bizMetaText}>{item.expectedPayment}</Text>
                    </View>
                  ) : null}
                </View>
              </TouchableOpacity>
            )}
          />
        )
      ) : workers.length === 0 ? (
        <EmptyState
          icon="search-outline"
          title={instantBooking && !selectedCategory ? 'Choose a Service Category' : instantBooking ? 'No Workers Available' : 'No Professionals Found'}
          description={instantBooking
            ? emptyMessage || 'No worker is currently available. Please try again shortly.'
            : 'Try clearing search filters or choosing another category.'}
          actionTitle={instantBooking ? 'Refresh Availability' : 'View All'}
          onAction={() => {
            if (instantBooking) {
              fetchWorkers();
            } else {
              setSelectedCategory('');
              setSearchQuery('');
            }
          }}
        />
      ) : viewMode === 'swipe' ? (
        <WorkerSwipeStack
          workers={workers}
          onShortlist={handleShortlistWorker}
          onSelectWorker={handleSelectWorker}
          onBookWorker={handleBookWorker}
        />
      ) : (
        <FlatList
          data={workers}
          keyExtractor={(item, index) => getCanonicalWorkerId(item) || String(index)}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
          }
          renderItem={({ item }) => (
            <WorkerCard
              worker={item}
              instantBooking={instantBooking}
              onPressProfile={() => handleSelectWorker(item)}
              onPressBook={() => handleBookWorker(item)}
            />
          )}
        />
      )}

      {/* Public Approved Business Profile Modal */}
      <Modal
        visible={!!selectedBusiness}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedBusiness(null)}
      >
        <View style={[styles.bizModalBackdrop, { paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.bizModalCard}>
            <View style={styles.bizModalHeader}>
              <View style={styles.bizLogoBox}>
                {selectedBusiness?.logo ? (
                  <Image source={{ uri: selectedBusiness.logo }} style={styles.bizLogoImg} />
                ) : (
                  <Ionicons name="business" size={26} color={colors.accentDark} />
                )}
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.bizName}>{selectedBusiness?.companyName}</Text>
                <Text style={styles.bizType}>{selectedBusiness?.businessType}</Text>
              </View>
              <TouchableOpacity onPress={() => setSelectedBusiness(null)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              {selectedBusiness?.description ? (
                <Text style={styles.bizModalSectionText}>{selectedBusiness.description}</Text>
              ) : null}
              {selectedBusiness?.workDescription ? (
                <View style={styles.bizModalRow}>
                  <Text style={styles.bizModalLabel}>Services / Available Work</Text>
                  <Text style={styles.bizModalVal}>{selectedBusiness.workDescription}</Text>
                </View>
              ) : null}
              {selectedBusiness?.previousWorkExperience ? (
                <View style={styles.bizModalRow}>
                  <Text style={styles.bizModalLabel}>Work Experience</Text>
                  <Text style={styles.bizModalVal}>{selectedBusiness.previousWorkExperience}</Text>
                </View>
              ) : null}
              {Array.isArray(selectedBusiness?.previousWorkplaces) &&
              selectedBusiness.previousWorkplaces.length > 0 ? (
                <View style={styles.bizModalRow}>
                  <Text style={styles.bizModalLabel}>Previous Workplaces</Text>
                  <Text style={styles.bizModalVal}>
                    {selectedBusiness.previousWorkplaces.join(', ')}
                  </Text>
                </View>
              ) : null}
              {selectedBusiness?.workTiming ? (
                <View style={styles.bizModalRow}>
                  <Text style={styles.bizModalLabel}>Working Hours</Text>
                  <Text style={styles.bizModalVal}>{selectedBusiness.workTiming}</Text>
                </View>
              ) : null}
              {selectedBusiness?.serviceArea || selectedBusiness?.city ? (
                <View style={styles.bizModalRow}>
                  <Text style={styles.bizModalLabel}>Service Area</Text>
                  <Text style={styles.bizModalVal}>
                    {selectedBusiness.serviceArea ||
                      `${selectedBusiness.city}${selectedBusiness.state ? `, ${selectedBusiness.state}` : ''}`}
                  </Text>
                </View>
              ) : null}
              {selectedBusiness?.expectedPayment ? (
                <View style={styles.bizModalRow}>
                  <Text style={styles.bizModalLabel}>Expected Payment</Text>
                  <Text style={styles.bizModalVal}>{selectedBusiness.expectedPayment}</Text>
                </View>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderLight,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    height: 44,
  },
  searchInput: {
    flex: 1,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    marginLeft: spacing.xs,
  },
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.md,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  segmentBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.sm,
  },
  segmentBtnActive: {
    backgroundColor: colors.surface,
  },
  categoryFilterRow: {
    marginVertical: spacing.sm,
  },
  categoryPillsContainer: {
    paddingHorizontal: spacing.lg,
    gap: spacing.xs,
  },
  categoryPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  categoryPillActive: {
    backgroundColor: colors.accentLight,
    borderColor: colors.accent,
  },
  categoryPillText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  categoryPillTextActive: {
    color: colors.accent,
    fontWeight: typography.weights.bold,
  },
  listContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl * 2,
  },
  bizCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.md,
  },
  bizHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bizLogoBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.accentLight,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  bizLogoImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  bizName: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  bizType: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  bizVerifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  bizVerifiedText: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: '#16A34A',
  },
  bizDesc: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    lineHeight: 17,
  },
  bizMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: spacing.sm,
  },
  bizMetaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surfaceSecondary,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  bizMetaText: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  bizModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  bizModalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.lg,
  },
  bizModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  bizModalSectionText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginBottom: spacing.md,
    lineHeight: 19,
  },
  bizModalRow: {
    marginBottom: spacing.sm,
  },
  bizModalLabel: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.textMuted,
    textTransform: 'uppercase',
  },
  bizModalVal: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.medium,
    color: colors.textPrimary,
    marginTop: 2,
  },
});
