import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, typography, radius, shadows } from '../theme';
import { formatBookingDateTimeIST, normalizeBookingStatus } from '../utils/formatters';

interface BookingStatusTimelineProps {
  booking: any;
  compact?: boolean;
}

interface TimelineStage {
  key: string;
  label: string;
  description: string;
  timestamp?: string | null;
}

const STATUS_STAGE_INDEX: Record<string, number> = {
  REQUESTED: 0,
  PAYMENT_PENDING: 0,
  PAID: 0,
  ACCEPTED: 1,
  CONFIRMED: 1,
  ASSIGNED: 1,
  WORKER_EN_ROUTE: 2,
  EN_ROUTE: 2,
  ARRIVED: 2,
  STARTED: 3,
  IN_PROGRESS: 3,
  COMPLETION_REQUESTED: 3,
  COMPLETED: 4,
};

export const BookingStatusTimeline: React.FC<BookingStatusTimelineProps> = ({
  booking,
  compact = false,
}) => {
  if (!booking) return null;

  const rawStatus = normalizeBookingStatus(booking.bookingStatus || booking.status || 'PAYMENT_PENDING');
  const isCancelledOrRejected = rawStatus === 'CANCELLED' || rawStatus === 'REJECTED';
  const currentStageIdx = STATUS_STAGE_INDEX[rawStatus] ?? 0;

  const stages: TimelineStage[] = [
    {
      key: 'RECEIVED',
      label: 'Booking Received',
      description:
        rawStatus === 'PAYMENT_PENDING'
          ? 'Awaiting payment confirmation'
          : 'Booking confirmed in system',
      timestamp: booking.createdAt,
    },
    {
      key: 'ASSIGNED',
      label: 'Professional Assigned',
      description: 'Verified professional accepted the request',
      timestamp: booking.acceptedAt || booking.confirmedAt,
    },
    {
      key: 'EN_ROUTE',
      label: 'On the Way / Work Started',
      description: 'Professional is heading to your service location',
      timestamp: booking.workerEnRouteAt,
    },
    {
      key: 'IN_PROGRESS',
      label: 'Work In Progress',
      description:
        rawStatus === 'COMPLETION_REQUESTED'
          ? 'Completion requested — awaiting customer confirmation'
          : 'Service is actively in progress',
      timestamp: booking.startedAt || booking.completionRequestedAt,
    },
    {
      key: 'COMPLETED',
      label: 'Work Completed',
      description: 'Service verified and marked complete',
      timestamp: booking.completedAt,
    },
  ];

  const completedCount = isCancelledOrRejected
    ? 0
    : rawStatus === 'COMPLETED'
    ? stages.length
    : currentStageIdx + 1;
  const progressPct = Math.round((completedCount / stages.length) * 100);

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Work Status Progress</Text>
        <View style={styles.progressPill}>
          <Text style={styles.progressPillText}>
            {isCancelledOrRejected ? rawStatus : `${progressPct}%`}
          </Text>
        </View>
      </View>

      {/* Progress Bar */}
      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            {
              width: `${isCancelledOrRejected ? 100 : progressPct}%`,
              backgroundColor: isCancelledOrRejected
                ? colors.error
                : rawStatus === 'COMPLETED'
                ? '#16A34A'
                : colors.accent,
            },
          ]}
        />
      </View>

      {isCancelledOrRejected && (
        <View style={styles.cancelledBanner}>
          <Ionicons name="close-circle" size={16} color={colors.error} />
          <Text style={styles.cancelledText}>
            This booking was {rawStatus.toLowerCase()}
            {booking.cancellationReason || booking.rejectionReason
              ? `: ${booking.cancellationReason || booking.rejectionReason}`
              : '.'}
          </Text>
        </View>
      )}

      {/* Vertical Timeline */}
      <View style={styles.timelineList}>
        {stages.map((stage, idx) => {
          const isCompleted =
            !isCancelledOrRejected &&
            (rawStatus === 'COMPLETED' || idx < currentStageIdx);
          const isCurrent =
            !isCancelledOrRejected &&
            rawStatus !== 'COMPLETED' &&
            idx === currentStageIdx;
          const isLast = idx === stages.length - 1;

          const formattedTs = stage.timestamp
            ? formatBookingDateTimeIST(stage.timestamp)
            : '';

          return (
            <View key={stage.key} style={styles.stageRow}>
              <View style={styles.indicatorCol}>
                <View
                  style={[
                    styles.dot,
                    isCompleted && styles.dotCompleted,
                    isCurrent && styles.dotCurrent,
                  ]}
                >
                  {isCompleted ? (
                    <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                  ) : isCurrent ? (
                    <View style={styles.innerPulseDot} />
                  ) : null}
                </View>
                {!isLast && (
                  <View
                    style={[
                      styles.connector,
                      isCompleted && styles.connectorCompleted,
                    ]}
                  />
                )}
              </View>

              <View style={[styles.stageContent, !isLast && styles.stageContentSpacing]}>
                <View style={styles.stageTitleRow}>
                  <Text
                    style={[
                      styles.stageLabel,
                      isCompleted && styles.stageLabelCompleted,
                      isCurrent && styles.stageLabelCurrent,
                    ]}
                  >
                    {stage.label}
                  </Text>
                  {isCurrent && (
                    <View style={styles.currentTag}>
                      <Text style={styles.currentTagText}>Current</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.stageDesc}>{stage.description}</Text>
                {formattedTs ? (
                  <Text style={styles.stageTime}>{formattedTs}</Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  containerCompact: {
    padding: spacing.md,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    backgroundColor: '#F8FAFC',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  title: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  progressPill: {
    backgroundColor: colors.accentLight,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  progressPillText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
  },
  progressTrack: {
    height: 6,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: spacing.md,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  cancelledBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    padding: spacing.sm,
    borderRadius: radius.md,
    marginBottom: spacing.sm,
  },
  cancelledText: {
    flex: 1,
    fontSize: 12,
    color: '#B91C1C',
    fontWeight: typography.weights.medium,
  },
  timelineList: {
    marginTop: 2,
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  indicatorCol: {
    width: 24,
    alignItems: 'center',
    marginRight: spacing.sm,
  },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotCompleted: {
    backgroundColor: '#16A34A',
    borderColor: '#16A34A',
  },
  dotCurrent: {
    backgroundColor: '#FFF7ED',
    borderColor: colors.accent,
  },
  innerPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  connector: {
    width: 2,
    flex: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 2,
  },
  connectorCompleted: {
    backgroundColor: '#16A34A',
  },
  stageContent: {
    flex: 1,
  },
  stageContentSpacing: {
    paddingBottom: 14,
  },
  stageTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stageLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textMuted,
  },
  stageLabelCompleted: {
    color: '#15803D',
    fontWeight: typography.weights.bold,
  },
  stageLabelCurrent: {
    color: colors.textPrimary,
    fontWeight: typography.weights.bold,
  },
  currentTag: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.full,
  },
  currentTagText: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
  },
  stageDesc: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  stageTime: {
    fontSize: 10.5,
    color: colors.textMuted,
    marginTop: 2,
  },
});
