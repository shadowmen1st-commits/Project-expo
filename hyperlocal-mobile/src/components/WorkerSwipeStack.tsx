import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  PanResponder,
  Animated,
  Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { colors, spacing, typography, radius, shadows } from '../theme';
import { resolveWorkerImage, getUserInitials } from '../utils/imageUtils';
import { getCanonicalWorkerId, normalizeWorkerData } from '../utils/workerUtils';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.28;
const CARD_WIDTH = Math.min(SCREEN_WIDTH - spacing.lg * 2, 400);
const CARD_HEIGHT = 222;

interface WorkerSwipeStackProps {
  workers: any[];
  onShortlist?: (worker: any) => void;
  onSkip?: (worker: any) => void;
  onSelectWorker?: (worker: any) => void;
  onBookWorker?: (worker: any) => void;
}

export const WorkerSwipeStack: React.FC<WorkerSwipeStackProps> = ({
  workers = [],
  onShortlist,
  onSkip,
  onSelectWorker,
  onBookWorker: _onBookWorker,
}) => {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [shortlistedCount, setShortlistedCount] = useState(0);

  const position = useRef(new Animated.ValueXY()).current;

  // Rotation based on horizontal swipe position
  const rotate = position.x.interpolate({
    inputRange: [-SCREEN_WIDTH * 0.8, 0, SCREEN_WIDTH * 0.8],
    outputRange: ['-10deg', '0deg', '10deg'],
    extrapolate: 'clamp',
  });

  // Stamp opacities
  const likeOpacity = position.x.interpolate({
    inputRange: [15, SCREEN_WIDTH * 0.25],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const nopeOpacity = position.x.interpolate({
    inputRange: [-SCREEN_WIDTH * 0.25, -15],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  // Subtle scale up of underneath card as top card is swiped
  const nextCardScale = position.x.interpolate({
    inputRange: [-SCREEN_WIDTH * 0.5, 0, SCREEN_WIDTH * 0.5],
    outputRange: [1, 0.96, 1],
    extrapolate: 'clamp',
  });

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return Math.abs(gestureState.dx) > 8 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy);
      },
      onPanResponderMove: (_, gestureState) => {
        position.setValue({ x: gestureState.dx, y: gestureState.dy * 0.3 });
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dx > SWIPE_THRESHOLD) {
          forceSwipe('right');
        } else if (gestureState.dx < -SWIPE_THRESHOLD) {
          forceSwipe('left');
        } else {
          resetPosition();
        }
      },
    })
  ).current;

  const forceSwipe = (direction: 'right' | 'left') => {
    const x = direction === 'right' ? SCREEN_WIDTH * 1.4 : -SCREEN_WIDTH * 1.4;
    Animated.timing(position, {
      toValue: { x, y: 0 },
      duration: 220,
      useNativeDriver: false,
    }).start(() => onSwipeComplete(direction));
  };

  const onSwipeComplete = (direction: 'right' | 'left') => {
    if (workers.length === 0) return;
    const currentWorker = workers[index % workers.length];

    if (direction === 'right') {
      onShortlist?.(currentWorker);
      setShortlistedCount((prev) => prev + 1);
    } else {
      onSkip?.(currentWorker);
    }

    position.setValue({ x: 0, y: 0 });
    setIndex((prev) => (prev + 1) % workers.length);
  };

  const resetPosition = () => {
    Animated.spring(position, {
      toValue: { x: 0, y: 0 },
      friction: 5,
      useNativeDriver: false,
    }).start();
  };

  if (!workers || workers.length === 0) {
    return null;
  }

  const currentIndex = index % workers.length;
  const nextIndex = (index + 1) % workers.length;

  const rawCurrentWorker = workers[currentIndex];
  const rawNextWorker = workers.length > 1 ? workers[nextIndex] : null;

  const current = normalizeWorkerData(rawCurrentWorker);
  const next = rawNextWorker ? normalizeWorkerData(rawNextWorker) : null;

  const currentImage = resolveWorkerImage(rawCurrentWorker);
  const nextImage = rawNextWorker ? resolveWorkerImage(rawNextWorker) : null;

  const currentWorkerId = getCanonicalWorkerId(rawCurrentWorker);

  const handleOpenProfile = () => {
    if (onSelectWorker) {
      onSelectWorker(rawCurrentWorker);
    } else if (currentWorkerId) {
      router.push(`/(customer)/worker/${currentWorkerId}`);
    }
  };

  const renderCardContent = (
    workerData: ReturnType<typeof normalizeWorkerData>,
    imageUri: string | null
  ) => {
    if (!workerData) return null;
    const chips =
      workerData.skills && workerData.skills.length > 0
        ? workerData.skills.slice(0, 3)
        : [workerData.categoryName];

    return (
      <>
        {/* Upper Cream/Yellow Profile Area */}
        <View style={styles.cardUpperArea}>
          {/* Top Badges Row */}
          <View style={styles.topBadgesRow}>
            <View style={styles.verifiedChip}>
              <Ionicons name="checkmark-circle" size={13} color="#2563EB" />
              <Text style={styles.verifiedChipText}>VERIFIED PRO</Text>
            </View>

            <View style={styles.rateChip}>
              <Text style={styles.rateChipText}>₹{workerData.hourlyRate}/hr</Text>
            </View>
          </View>

          {/* Main Content Row: Details Left + Photo Right */}
          <View style={styles.upperContentRow}>
            <View style={styles.detailsCol}>
              <Text numberOfLines={1} style={styles.workerName}>
                {workerData.name}
              </Text>

              {/* Profession, Experience, Jobs, Rating */}
              <View style={styles.metaRow}>
                <View style={styles.professionInline}>
                  <Ionicons name="briefcase-outline" size={12} color="#D97706" />
                  <Text numberOfLines={1} style={styles.professionText}>
                    {workerData.categoryName}
                  </Text>
                </View>
                <Text style={styles.metaDot}>•</Text>
                <Text style={styles.metaText}>{workerData.experienceYears} yrs exp</Text>
                <Text style={styles.metaDot}>•</Text>
                <Text style={styles.metaText}>{workerData.completedJobs} jobs</Text>
                <View style={styles.ratingBox}>
                  <Ionicons name="star" size={11} color="#F59E0B" />
                  <Text style={styles.ratingText}>{workerData.rating.toFixed(1)}</Text>
                </View>
              </View>

              {/* Service Category Chips */}
              <View style={styles.skillsRow}>
                {chips.map((chip: string, i: number) => (
                  <View key={i} style={styles.skillTag}>
                    <Text numberOfLines={1} style={styles.skillTagText}>
                      {chip}
                    </Text>
                  </View>
                ))}
              </View>

              {/* Active Now Indicator */}
              <View style={styles.onlineBadge}>
                <View style={styles.onlineDot} />
                <Text style={styles.onlineText}>Active Now</Text>
              </View>
            </View>

            {/* Worker Photo on Right Side (if available) or Initials Fallback */}
            <View style={styles.photoCol}>
              {imageUri ? (
                <Image source={{ uri: imageUri }} style={styles.workerPhoto} />
              ) : (
                <View style={styles.avatarFallback}>
                  <Text style={styles.fallbackInitials}>{getUserInitials(workerData.name)}</Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* Bottom White Footer */}
        <View style={styles.cardFooterRow}>
          <View style={styles.footerLeft}>
            <Ionicons name="shield-checkmark-outline" size={14} color={colors.textSecondary} />
            <Text style={styles.footerVerifiedText}>Verified Professional</Text>
          </View>
          <View style={styles.footerRight}>
            <Text style={styles.viewProfilePrompt}>View Profile</Text>
            <Ionicons name="chevron-forward" size={13} color={colors.accentDark} />
          </View>
        </View>
      </>
    );
  };

  const dotCount = Math.min(workers.length, 6);
  const activeDotIndex = currentIndex % dotCount;

  return (
    <View style={styles.deckWrapper}>
      {/* Shortlist Badge Counter if > 0 */}
      {shortlistedCount > 0 && (
        <View style={styles.shortlistCounter}>
          <Ionicons name="heart" size={13} color="#10B981" />
          <Text style={styles.shortlistCounterText}>
            {shortlistedCount} Professional{shortlistedCount > 1 ? 's' : ''} Shortlisted
          </Text>
        </View>
      )}

      <View style={styles.cardsStackArea}>
        {/* Underneath Background Card */}
        {next && (
          <Animated.View
            style={[
              styles.cardContainer,
              styles.nextCard,
              {
                transform: [{ scale: nextCardScale }],
              },
            ]}
          >
            {renderCardContent(next, nextImage)}
          </Animated.View>
        )}

        {/* Top Interactive Front Card */}
        {current && (
          <Animated.View
            {...panResponder.panHandlers}
            style={[
              styles.cardContainer,
              styles.topCard,
              {
                transform: [
                  { translateX: position.x },
                  { translateY: position.y },
                  { rotate: rotate },
                ],
              },
            ]}
          >
            {/* LIKE & NOPE STAMPS */}
            <Animated.View style={[styles.stampOverlay, styles.likeStamp, { opacity: likeOpacity }]}>
              <Text style={styles.likeStampText}>SHORTLIST</Text>
            </Animated.View>

            <Animated.View style={[styles.stampOverlay, styles.nopeStamp, { opacity: nopeOpacity }]}>
              <Text style={styles.nopeStampText}>SKIP</Text>
            </Animated.View>

            <TouchableOpacity
              activeOpacity={0.96}
              style={styles.cardTouchable}
              onPress={handleOpenProfile}
            >
              {renderCardContent(current, currentImage)}
            </TouchableOpacity>
          </Animated.View>
        )}
      </View>

      {/* Action Buttons Toolbar below Card */}
      <View style={styles.toolbar}>
        <TouchableOpacity
          style={[styles.actionBtn, styles.skipBtn]}
          onPress={() => forceSwipe('left')}
          activeOpacity={0.8}
        >
          <Ionicons name="close-sharp" size={18} color="#EF4444" />
          <Text style={styles.skipBtnText}>Skip</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionBtn, styles.profileBtn]}
          onPress={handleOpenProfile}
          activeOpacity={0.8}
        >
          <Ionicons name="person-outline" size={16} color={colors.textPrimary} />
          <Text style={styles.profileBtnText}>View Profile</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionBtn, styles.shortlistBtn]}
          onPress={() => forceSwipe('right')}
          activeOpacity={0.8}
        >
          <Ionicons name="heart" size={17} color="#10B981" />
          <Text style={styles.shortlistBtnText}>Shortlist</Text>
        </TouchableOpacity>
      </View>

      {/* Synchronized Pagination Dots */}
      {workers.length > 1 && (
        <View style={styles.paginationRow}>
          {Array.from({ length: dotCount }).map((_, i) => {
            const isActive = i === activeDotIndex;
            return (
              <View
                key={i}
                style={[styles.paginationDot, isActive ? styles.paginationDotActive : styles.paginationDotInactive]}
              />
            );
          })}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  deckWrapper: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.xs,
  },
  shortlistCounter: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.full,
    marginBottom: spacing.xs,
    gap: 6,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  shortlistCounterText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: '#065F46',
  },
  cardsStackArea: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardContainer: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadows.md,
  },
  topCard: {
    position: 'absolute',
    top: 0,
    zIndex: 10,
    elevation: 6,
  },
  nextCard: {
    position: 'absolute',
    top: 6,
    zIndex: 5,
    elevation: 2,
  },
  cardTouchable: {
    flex: 1,
  },
  cardUpperArea: {
    flex: 1,
    backgroundColor: '#FDF4D7',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
    justifyContent: 'space-between',
  },
  topBadgesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 2,
  },
  verifiedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
    gap: 4,
    ...shadows.sm,
  },
  verifiedChipText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: '#2563EB',
    letterSpacing: 0.4,
  },
  rateChip: {
    backgroundColor: colors.accent,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: radius.full,
    ...shadows.sm,
  },
  rateChipText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.textInverted,
  },
  upperContentRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  detailsCol: {
    flex: 1,
    paddingRight: 8,
    justifyContent: 'space-between',
    gap: 5,
  },
  workerName: {
    fontSize: 16,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  professionInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  professionText: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: '#B45309',
  },
  metaDot: {
    color: colors.textSecondary,
    fontSize: 10,
  },
  metaText: {
    fontSize: 11,
    color: colors.textPrimary,
    fontWeight: typography.weights.medium,
  },
  ratingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FDE68A',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    gap: 2,
  },
  ratingText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: '#B45309',
  },
  skillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  skillTag: {
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(226, 232, 240, 0.9)',
  },
  skillTagText: {
    fontSize: 10,
    color: colors.textPrimary,
    fontWeight: typography.weights.medium,
  },
  onlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#1F2937',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
    gap: 5,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#22C55E',
  },
  onlineText: {
    fontSize: 10,
    fontWeight: typography.weights.semibold,
    color: '#FFFFFF',
  },
  photoCol: {
    width: 124,
    height: 138,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  workerPhoto: {
    width: 124,
    height: 138,
    borderRadius: 14,
    resizeMode: 'cover',
  },
  avatarFallback: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#FDE68A',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  fallbackInitials: {
    fontSize: 28,
    fontWeight: typography.weights.bold,
    color: '#B45309',
  },
  cardFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  footerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  footerVerifiedText: {
    fontSize: 12,
    fontWeight: typography.weights.medium,
    color: colors.textPrimary,
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  viewProfilePrompt: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
  },

  // Stamp Overlays
  stampOverlay: {
    position: 'absolute',
    top: 20,
    zIndex: 25,
    borderWidth: 3,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 2,
  },
  likeStamp: {
    left: 20,
    borderColor: '#10B981',
    transform: [{ rotate: '-12deg' }],
  },
  likeStampText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#10B981',
    letterSpacing: 1,
  },
  nopeStamp: {
    right: 20,
    borderColor: '#EF4444',
    transform: [{ rotate: '12deg' }],
  },
  nopeStampText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#EF4444',
    letterSpacing: 1,
  },

  // Action Buttons Toolbar
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 12,
    width: CARD_WIDTH,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    gap: 5,
    ...shadows.sm,
  },
  skipBtn: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  skipBtnText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: '#EF4444',
  },
  profileBtn: {
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flex: 1.2,
  },
  profileBtnText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  shortlistBtn: {
    borderColor: '#6EE7B7',
    backgroundColor: '#ECFDF5',
  },
  shortlistBtnText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: '#10B981',
  },

  // Pagination Dots
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 10,
  },
  paginationDot: {
    height: 6,
    borderRadius: 3,
  },
  paginationDotActive: {
    width: 18,
    backgroundColor: colors.accent,
  },
  paginationDotInactive: {
    width: 6,
    backgroundColor: '#CBD5E1',
  },
});
