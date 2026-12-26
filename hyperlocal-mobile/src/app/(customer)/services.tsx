import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  TextInput,
  Platform,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { MobileHeader } from '../../components/MobileHeader';
import { EmptyState } from '../../components/EmptyState';
import { LoadingState } from '../../components/LoadingState';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import { CACHE_TTL, buildCacheKey, fetchWithCache, getPersistedCache } from '../../services/dataCache';
import { colors, spacing, typography, radius, shadows } from '../../theme';
import { EmergencySafetySection } from '../../components/EmergencySafetySection';

export default function ServicesScreen() {
  const router = useRouter();
  const { bookingType: bookingTypeParam } = useLocalSearchParams();
  const rawBookingType = Array.isArray(bookingTypeParam) ? bookingTypeParam[0] : bookingTypeParam;
  const [categories, setCategories] = useState<any[]>([]);
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // Filter mode: 'all' (shows all categories & subcategories) vs 'ready' (only with online pros)
  const [activeFilter, setActiveFilter] = useState<'ready' | 'all'>('all');
  const [expandedCatIds, setExpandedCatIds] = useState<Record<string, boolean>>({});

  const fetchData = useCallback(async (forceRefresh = false) => {
    setError(null);
    const workersCacheKey = buildCacheKey('workers:search');

    if (!forceRefresh) {
      const [cachedCats, cachedWorkers] = await Promise.all([
        getPersistedCache<any[]>('categories:active'),
        getPersistedCache<any[]>(workersCacheKey),
      ]);
      if (cachedCats?.data) {
        setCategories(cachedCats.data);
        setLoading(false);
      }
      if (cachedWorkers?.data) {
        setWorkers(cachedWorkers.data);
      }
    }

    // Fetch Categories and Ready Workers in parallel
    const [catResult, workerResult] = await Promise.allSettled([
      fetchWithCache(
        'categories:active',
        async () => {
          const catRes = await api.get('/categories');
          const raw = catRes.data;
          const loaded = Array.isArray(raw) ? raw : raw?.categories || raw?.data || [];
          return loaded
            .filter((c: any) => c && c.isActive !== false)
            .sort((a: any, b: any) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
        },
        { ttlMs: CACHE_TTL.CATEGORIES, persist: true, forceRefresh }
      ),
      fetchWithCache(
        workersCacheKey,
        async () => {
          const workerRes = await api.get('/workers/search');
          const raw = workerRes.data;
          return Array.isArray(raw) ? raw : raw?.workers || raw?.data || [];
        },
        { ttlMs: CACHE_TTL.WORKERS_LIST, persist: true, forceRefresh }
      ),
    ]);

    if (catResult.status === 'fulfilled') {
      setCategories(catResult.value.data);
    } else {
      const catErr: any = catResult.reason;
      console.warn('[SERVICES] Category fetch error:', catErr);
      setCategories((prev) => {
        if (prev.length === 0) {
          setError(catErr?.userMessage || 'Unable to load service categories right now. Please try again.');
        }
        return prev;
      });
    }

    if (workerResult.status === 'fulfilled') {
      setWorkers(workerResult.value.data);
    } else {
      console.warn('[SERVICES] Worker fetch warning:', workerResult.reason);
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    fetchData(false);
  }, [fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData(true);
  };

  const getCategoryIcon = (name: string): keyof typeof Ionicons.glyphMap => {
    const n = name?.toLowerCase() || '';
    if (n.includes('government')) return 'business-outline';
    if (n.includes('personal')) return 'walk-outline';
    if (n.includes('medical')) return 'medkit-outline';
    if (n.includes('compassion') || n.includes('elderly') || n.includes('senior')) return 'heart-outline';
    if (n.includes('event') || n.includes('entertainment')) return 'sparkles-outline';
    if (n.includes('other') || n.includes('game')) return 'game-controller-outline';
    if (n.includes('clean') || n.includes('sparkle')) return 'sparkles';
    if (n.includes('electric') || n.includes('wire') || n.includes('zap')) return 'flash';
    if (n.includes('plumb') || n.includes('water') || n.includes('pipe')) return 'water';
    if (n.includes('paint') || n.includes('color')) return 'color-palette';
    if (n.includes('care') || n.includes('nurse') || n.includes('health')) return 'medical';
    if (n.includes('car') || n.includes('auto') || n.includes('vehicle')) return 'car';
    if (n.includes('driver')) return 'speedometer';
    if (n.includes('moving') || n.includes('truck') || n.includes('shift')) return 'cube';
    if (n.includes('beauty') || n.includes('salon') || n.includes('hair')) return 'cut';
    if (n.includes('carpenter') || n.includes('repair') || n.includes('hammer')) return 'hammer';
    return 'construct';
  };

  // Compute stats for each category (active ready workers count, etc.)
  const categoriesWithStats = useMemo(() => {
    return categories.map((cat) => {
      const catId = String(cat._id || cat.id || '');
      const catName = String(cat.name || '').toLowerCase();
      const catSlug = String(cat.slug || '').toLowerCase();

      // Find workers ready / available in this category
      const readyWorkers = workers.filter((w) => {
        // Check category id list
        const catIds = (w.serviceCategoryIds || []).map((id: any) => String(id));
        if (catIds.includes(catId)) return true;

        // Check primary category
        if (w.primaryServiceCategoryId && String(w.primaryServiceCategoryId) === catId) return true;

        // Check skills matching category
        const skills = (w.skills || []).map((s: any) => String(s).toLowerCase());
        if (skills.some((s: string) => catName.includes(s) || s.includes(catName) || catSlug.includes(s))) {
          return true;
        }

        return false;
      });

      const readyCount = readyWorkers.length;
      const minHourlyRate = readyWorkers.length > 0
        ? Math.min(...readyWorkers.map((w) => Number(w.hourlyRate) || 350))
        : Number(cat.price) || 350;

      return {
        ...cat,
        readyWorkersCount: readyCount,
        hasReadyWorkers: readyCount > 0,
        minHourlyRate,
        sampleWorkerNames: readyWorkers.slice(0, 2).map((w) => w.name || 'Pro').join(', '),
      };
    });
  }, [categories, workers]);

  // Filter based on active filter tab and search query
  const displayedCategories = useMemo(() => {
    return categoriesWithStats.filter((cat) => {
      // 1. Ready workers filter
      if (activeFilter === 'ready' && !cat.hasReadyWorkers) {
        return false;
      }

      // 2. Search query filter (matches category, description, workers, or subcategories)
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesName = String(cat.name || '').toLowerCase().includes(q);
        const matchesDesc = String(cat.description || '').toLowerCase().includes(q);
        const matchesSkills = String(cat.sampleWorkerNames || '').toLowerCase().includes(q);
        const matchesSub = Array.isArray(cat.subcategories)
          ? cat.subcategories.some(
              (sub: any) =>
                String(sub.name || '').toLowerCase().includes(q) ||
                String(sub.description || '').toLowerCase().includes(q)
            )
          : false;
        return matchesName || matchesDesc || matchesSkills || matchesSub;
      }

      return true;
    });
  }, [categoriesWithStats, activeFilter, searchQuery]);

  const readyCategoriesCount = useMemo(() => {
    return categoriesWithStats.filter((c) => c.hasReadyWorkers).length;
  }, [categoriesWithStats]);

  return (
    <View style={styles.container}>
      <MobileHeader title="Service Categories" showBack={false} />

      {/* Search & Filter Header */}
      <View style={styles.filterSection}>
        {/* Search Bar */}
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search ready services or pros..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            clearButtonMode="while-editing"
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Filter Tabs */}
        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tabButton, activeFilter === 'ready' && styles.tabButtonActive]}
            onPress={() => setActiveFilter('ready')}
            activeOpacity={0.7}
          >
            <View style={styles.onlineDot} />
            <Text style={[styles.tabText, activeFilter === 'ready' && styles.tabTextActive]}>
              Ready to Work ({readyCategoriesCount})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeFilter === 'all' && styles.tabButtonActive]}
            onPress={() => setActiveFilter('all')}
            activeOpacity={0.7}
          >
            <Text style={[styles.tabText, activeFilter === 'all' && styles.tabTextActive]}>
              All Services ({categories.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Main Content */}
      {loading && !refreshing ? (
        <LoadingState message="Finding active categories with ready workers..." />
      ) : error ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="Unable to Load Categories"
          description={error}
          actionTitle="Retry"
          onAction={() => fetchData(true)}
        />
      ) : displayedCategories.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title={activeFilter === 'ready' ? 'No Ready Workers Found' : 'No Categories Found'}
          description={
            activeFilter === 'ready'
              ? 'No workers are currently online for the selected search. View all categories or refresh.'
              : 'Try searching with a different keyword.'
          }
          actionTitle={activeFilter === 'ready' ? 'View All Categories' : 'Refresh'}
          onAction={() => {
            if (activeFilter === 'ready') setActiveFilter('all');
            else {
              setSearchQuery('');
              fetchData();
            }
          }}
        />
      ) : (
        <FlatList
          data={displayedCategories}
          keyExtractor={(item) => String(item._id || item.id)}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark, '#EA580C']} />
          }
          renderItem={({ item }) => {
            const hasWorkers = item.hasReadyWorkers;
            const catId = String(item._id || item.id);
            const subcategories = Array.isArray(item.subcategories) ? item.subcategories : [];
            const isExpanded = !!expandedCatIds[catId] || !!searchQuery.trim();
            const visibleSubs = isExpanded ? subcategories : subcategories.slice(0, 3);

            const navigateToWorkers = (subcategoryName?: string) => {
              router.push({
                pathname: '/(customer)/workers',
                params: {
                  category: catId,
                  categoryName: item.name,
                  ...(subcategoryName ? { subcategory: subcategoryName } : {}),
                  ...(rawBookingType ? { bookingType: rawBookingType } : {}),
                },
              } as any);
            };

            return (
              <View style={styles.card}>
                <TouchableOpacity
                  style={styles.cardMainRow}
                  onPress={() => navigateToWorkers()}
                  activeOpacity={0.75}
                >
                  <View style={styles.cardLeft}>
                    <View style={[styles.iconCircle, hasWorkers ? styles.iconCircleActive : null]}>
                      <Ionicons
                        name={getCategoryIcon(item.name)}
                        size={26}
                        color={hasWorkers ? '#EA580C' : colors.textSecondary}
                      />
                    </View>
                  </View>

                  <View style={styles.cardCenter}>
                    <View style={styles.titleRow}>
                      <Text style={styles.cardTitle}>{item.name}</Text>
                      {hasWorkers ? (
                        <View style={styles.liveBadge}>
                          <View style={styles.pulsingDot} />
                          <Text style={styles.liveBadgeText}>
                            {item.readyWorkersCount} Ready Pro{item.readyWorkersCount > 1 ? 's' : ''}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.offlineBadge}>
                          <Text style={styles.offlineBadgeText}>Available to Book</Text>
                        </View>
                      )}
                    </View>

                    {item.description ? (
                      <Text style={styles.cardSub} numberOfLines={2}>
                        {item.description}
                      </Text>
                    ) : null}

                    <View style={styles.bottomRow}>
                      <Text style={styles.priceTag}>
                        From ₹{item.minHourlyRate || 350}/hr
                      </Text>
                      <View style={styles.arrowBox}>
                        <Text style={styles.exploreLink}>Select Service</Text>
                        <Ionicons name="arrow-forward" size={14} color="#EA580C" />
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>

                {subcategories.length > 0 && (
                  <View style={styles.subcategoriesBox}>
                    <View style={styles.subcategoriesWrap}>
                      {visibleSubs.map((sub: any) => (
                        <TouchableOpacity
                          key={sub.slug || sub.name}
                          style={styles.subChip}
                          onPress={() => navigateToWorkers(sub.name)}
                          activeOpacity={0.75}
                        >
                          <Text style={styles.subChipText} numberOfLines={1}>
                            {sub.name}
                            {Number(sub.basePrice) > 0
                              ? ` • ₹${Number(sub.basePrice).toFixed(0)} (${sub.pricingType === 'FIXED' ? 'Fixed' : sub.pricingType === 'DAILY' ? 'Daily' : 'Hourly'})`
                              : ''}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    {subcategories.length > 3 && !searchQuery.trim() && (
                      <TouchableOpacity
                        style={styles.moreSubsBtn}
                        onPress={() =>
                          setExpandedCatIds((prev) => ({ ...prev, [catId]: !prev[catId] }))
                        }
                        activeOpacity={0.7}
                      >
                        <Text style={styles.moreSubsText}>
                          {isExpanded
                            ? 'Show fewer services'
                            : `+${subcategories.length - 3} more services`}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                <TouchableOpacity
                  style={styles.addCustomWorkBtn}
                  onPress={() =>
                    router.push({
                      pathname: '/(customer)/custom-work',
                      params: {
                        categoryId: catId,
                        categoryName: item.name,
                        subcategories: JSON.stringify(subcategories.map((s: any) => s.name)),
                      },
                    } as any)
                  }
                  activeOpacity={0.8}
                >
                  <Ionicons name="add-circle-outline" size={16} color="#EA580C" />
                  <Text style={styles.addCustomWorkText}>+ Add Your Own Work</Text>
                </TouchableOpacity>
              </View>
            );
          }}
          ListFooterComponent={<EmergencySafetySection />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  filterSection: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    ...shadows.sm,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 42,
    marginBottom: spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  tabRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  tabButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabButtonActive: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
  },
  onlineDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  tabTextActive: {
    color: '#EA580C',
    fontWeight: '700',
  },
  listContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxxl * 2,
    gap: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  subcategoriesBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  subcategoriesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  subChip: {
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  subChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  moreSubsBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  moreSubsText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#EA580C',
  },
  addCustomWorkBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#FF7A00',
    borderRadius: radius.md,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  addCustomWorkText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0B192C',
  },
  cardLeft: {
    marginRight: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceSecondary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconCircleActive: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FFEDD5',
  },
  cardCenter: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    flexShrink: 1,
    marginRight: 6,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 4,
  },
  pulsingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#16A34A',
  },
  liveBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  offlineBadge: {
    backgroundColor: colors.surfaceSecondary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  offlineBadgeText: {
    fontSize: 10,
    fontWeight: '500',
    color: colors.textMuted,
  },
  cardSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 16,
    marginBottom: spacing.xs,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  priceTag: {
    fontSize: typography.sizes.xs,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  arrowBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  exploreLink: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: '#EA580C',
  },
});
