import React from 'react';
import { View, Text, Image, StyleSheet, ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

type LogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface BrandLogoProps {
  size?: LogoSize;
  showWordmark?: boolean;
  dark?: boolean;
  style?: ViewStyle;
}

const SIZE_MAP: Record<LogoSize, { box: number; radius: number; pad: number; text: number }> = {
  xs: { box: 28, radius: 8, pad: 3, text: 14 },
  sm: { box: 36, radius: 10, pad: 4, text: 18 },
  md: { box: 48, radius: 14, pad: 5, text: 22 },
  lg: { box: 68, radius: 18, pad: 7, text: 26 },
  xl: { box: 84, radius: 22, pad: 9, text: 28 },
};

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showWordmark = false,
  dark = false,
  style,
}) => {
  const s = SIZE_MAP[size];

  return (
    <View style={[styles.row, style]}>
      <LinearGradient
        colors={['#FFC928', '#FF7A00']}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={[
          styles.badge,
          {
            width: s.box,
            height: s.box,
            borderRadius: s.radius,
            padding: s.pad,
          },
        ]}
      >
        <Image
          source={require('../../assets/shadowmen-logo.png')}
          style={styles.image}
          resizeMode="contain"
        />
      </LinearGradient>

      {showWordmark && (
        <Text style={[styles.wordmark, { fontSize: s.text, color: dark ? '#FFFFFF' : '#0B192C' }]}>
          SHADOW<Text style={styles.wordmarkAccent}>MEN</Text>
        </Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 201, 40, 0.45)',
    shadowColor: '#0B192C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  wordmark: {
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  wordmarkAccent: {
    color: '#FF7A00',
  },
});

export default BrandLogo;
