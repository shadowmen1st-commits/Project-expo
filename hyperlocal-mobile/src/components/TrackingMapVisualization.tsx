import React, { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, radius, shadows, spacing, typography } from '../theme';
import {
  calculateStraightLineDistanceKm,
  getTrackingMapGeometry,
  isValidCoordinate,
  TrackingCoordinate,
} from '../utils/trackingMapGeometry';

interface TrackingLocation extends TrackingCoordinate {
  heading?: number | null;
  speed?: number | null;
}

interface TrackingMapVisualizationProps {
  workerLocation: TrackingLocation | null;
  destination: TrackingCoordinate | null;
  destinationAddress: string;
  lastPingTime: Date | null;
  socketConnected: boolean;
}

const formatCoordinates = (point: TrackingCoordinate | null) => {
  if (!point || !isValidCoordinate(point.latitude, point.longitude)) return 'Coordinates unavailable';
  return `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`;
};

export function TrackingMapVisualization({
  workerLocation,
  destination,
  destinationAddress,
  lastPingTime,
  socketConnected,
}: TrackingMapVisualizationProps) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const hasWorker = Boolean(
    workerLocation && isValidCoordinate(workerLocation.latitude, workerLocation.longitude)
  );
  const hasDestination = Boolean(
    destination && isValidCoordinate(destination.latitude, destination.longitude)
  );
  const distanceKm = calculateStraightLineDistanceKm(workerLocation, destination);
  const geometry = getTrackingMapGeometry(
    hasWorker ? workerLocation : null,
    hasDestination ? destination : null,
    viewport.width,
    viewport.height
  );
  const routeStyle = geometry.route
    ? {
        left:
          (geometry.route.start.x + geometry.route.end.x) / 2 -
          geometry.route.length / 2,
        top: (geometry.route.start.y + geometry.route.end.y) / 2 - 2,
        width: geometry.route.length,
        transform: [{ rotate: `${geometry.route.angleDegrees}deg` }],
      }
    : null;

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setViewport((current) =>
      current.width === width && current.height === height ? current : { width, height }
    );
  };

  const workerSpeedKmh =
    workerLocation?.speed !== null &&
    workerLocation?.speed !== undefined &&
    Number.isFinite(workerLocation.speed) &&
    workerLocation.speed > 0
      ? `${(workerLocation.speed * 3.6).toFixed(1)} km/h`
      : 'Unavailable';

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Live Route</Text>
          <Text style={styles.subtitle}>GPS positions • no geographic map tiles</Text>
        </View>
        <View style={styles.connection}>
          <View style={[styles.connectionDot, socketConnected ? styles.connectedDot : styles.waitingDot]} />
          <Text style={styles.connectionText}>{socketConnected ? 'LIVE' : 'GPS'}</Text>
        </View>
      </View>

      <View style={styles.metricsRow}>
        <View style={styles.metric}>
          <Ionicons name="compass-outline" size={15} color="#F97316" />
          <View style={styles.metricText}>
            <Text style={styles.metricLabel}>Straight-line distance</Text>
            <Text style={styles.metricValue}>
              {distanceKm === null ? 'Awaiting coordinates' : `${distanceKm} km`}
            </Text>
          </View>
        </View>
        <View style={styles.metric}>
          <Ionicons name="time-outline" size={15} color="#34D399" />
          <View style={styles.metricText}>
            <Text style={styles.metricLabel}>ETA</Text>
            <Text style={[styles.metricValue, styles.etaValue]}>No route data</Text>
          </View>
        </View>
        <View style={styles.metric}>
          <Ionicons name="speedometer-outline" size={15} color="#38BDF8" />
          <View style={styles.metricText}>
            <Text style={styles.metricLabel}>GPS speed</Text>
            <Text style={styles.metricValue}>{workerSpeedKmh}</Text>
          </View>
        </View>
      </View>

      <View style={styles.mapViewport} onLayout={handleViewportLayout}>
        <View pointerEvents="none" style={styles.dotPattern}>
          {Array.from({ length: 88 }, (_, index) => (
            <View key={index} style={styles.mapDot} />
          ))}
        </View>
        <View pointerEvents="none" style={styles.mapGlow} />

        {routeStyle ? (
          <LinearGradient
            colors={['#F97316', '#F59E0B', '#10B981']}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={[styles.routeLine, routeStyle]}
          />
        ) : null}

        {geometry.worker ? (
          <View
            style={[
              styles.marker,
              styles.workerMarker,
              { left: geometry.worker.x - 22, top: geometry.worker.y - 22 },
            ]}
          >
            <Ionicons
              name="car-sport"
              size={21}
              color="#FFFFFF"
              style={{ transform: [{ rotate: `${workerLocation?.heading || 0}deg` }] }}
            />
          </View>
        ) : null}

        {geometry.destination ? (
          <View
            style={[
              styles.marker,
              styles.destinationMarker,
              { left: geometry.destination.x - 22, top: geometry.destination.y - 22 },
            ]}
          >
            <Ionicons name="location" size={21} color="#FFFFFF" />
          </View>
        ) : null}

        {!hasWorker || !hasDestination ? (
          <View style={styles.unavailableNotice}>
            <Ionicons name="alert-circle-outline" size={15} color="#FBBF24" />
            <Text style={styles.unavailableText}>
              {!hasWorker && !hasDestination
                ? 'Waiting for worker GPS and destination coordinates'
                : !hasWorker
                  ? 'Waiting for valid worker GPS'
                  : 'Destination coordinates unavailable'}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.locationRows}>
        <View style={styles.locationRow}>
          <View style={[styles.legendDot, styles.workerLegend]} />
          <Text style={styles.locationLabel}>Worker</Text>
          <Text style={styles.locationValue}>{formatCoordinates(workerLocation)}</Text>
        </View>
        <View style={styles.locationRow}>
          <View style={[styles.legendDot, styles.destinationLegend]} />
          <Text style={styles.locationLabel}>Destination</Text>
          <Text style={styles.locationValue}>{formatCoordinates(destination)}</Text>
        </View>
      </View>

      <View style={styles.footer}>
        <Text style={styles.address} numberOfLines={1}>
          {destinationAddress || 'Customer service address unavailable'}
        </Text>
        <Text style={styles.lastPing}>
          {lastPingTime && !Number.isNaN(lastPingTime.getTime())
            ? `GPS ${lastPingTime.toLocaleTimeString()}`
            : 'No GPS update'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#020617',
    borderRadius: radius.xl,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#1E293B',
    marginBottom: spacing.lg,
    overflow: 'hidden',
    ...shadows.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  title: {
    color: '#F8FAFC',
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 10,
    marginTop: 2,
  },
  connection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0F172A',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radius.md,
  },
  connectionDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  connectedDot: {
    backgroundColor: '#34D399',
  },
  waitingDot: {
    backgroundColor: '#FBBF24',
  },
  connectionText: {
    color: '#CBD5E1',
    fontSize: 9,
    fontWeight: typography.weights.bold,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 5,
    marginBottom: spacing.sm,
  },
  metric: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#1E293B',
    borderRadius: radius.md,
    paddingHorizontal: 6,
    paddingVertical: 7,
  },
  metricText: {
    flex: 1,
    minWidth: 0,
  },
  metricLabel: {
    color: '#94A3B8',
    fontSize: 8,
    fontWeight: typography.weights.bold,
  },
  metricValue: {
    color: '#F8FAFC',
    fontSize: 10,
    fontWeight: typography.weights.bold,
    marginTop: 2,
  },
  etaValue: {
    color: '#34D399',
  },
  mapViewport: {
    height: 188,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: '#1E293B',
    backgroundColor: '#0B1220',
    overflow: 'hidden',
    position: 'relative',
  },
  dotPattern: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'space-around',
    justifyContent: 'space-around',
    opacity: 0.22,
  },
  mapDot: {
    width: 2,
    height: 2,
    margin: 7,
    borderRadius: 1,
    backgroundColor: '#F97316',
  },
  mapGlow: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(249, 115, 22, 0.05)',
    left: '50%',
    top: '50%',
    marginLeft: -75,
    marginTop: -75,
  },
  routeLine: {
    position: 'absolute',
    height: 4,
    borderRadius: 2,
    opacity: 0.95,
  },
  marker: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: 15,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    zIndex: 2,
    ...shadows.md,
  },
  workerMarker: {
    backgroundColor: '#F97316',
  },
  destinationMarker: {
    backgroundColor: '#059669',
  },
  unavailableNotice: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.94)',
    borderRadius: radius.md,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  unavailableText: {
    color: '#FDE68A',
    fontSize: 9,
    textAlign: 'center',
  },
  locationRows: {
    marginTop: spacing.sm,
    gap: 5,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  workerLegend: {
    backgroundColor: '#F97316',
  },
  destinationLegend: {
    backgroundColor: '#10B981',
  },
  locationLabel: {
    width: 72,
    color: '#94A3B8',
    fontSize: 9,
    fontWeight: typography.weights.semibold,
  },
  locationValue: {
    flex: 1,
    color: '#E2E8F0',
    fontSize: 9,
    fontFamily: 'monospace',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
    paddingTop: spacing.sm,
    marginTop: spacing.sm,
  },
  address: {
    flex: 1,
    color: '#94A3B8',
    fontSize: 9,
  },
  lastPing: {
    color: '#CBD5E1',
    fontSize: 9,
    fontFamily: 'monospace',
  },
});
