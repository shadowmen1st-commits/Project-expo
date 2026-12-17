import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActionSheetIOS,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { MobileHeader } from '../../components/MobileHeader';
import { ProfileAvatar } from '../../components/ProfileAvatar';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as WebBrowser from 'expo-web-browser';
import api from '../../config/api';
import { colors, spacing, typography, radius, shadows } from '../../theme';

export default function CustomerProfileScreen() {
  const { user, login, logout, updateUser } = useAuth();
  const router = useRouter();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  React.useEffect(() => {
    if (user) {
      if (user.name) setName(user.name);
      if (user.phone) setPhone(user.phone);
    }
  }, [user?.name, user?.phone]);

  const handlePickPhotoOptions = () => {
    Alert.alert(
      'Profile Photo',
      'Choose an option to update your photo:',
      [
        { text: 'Take Photo (Camera)', onPress: handleTakePhoto },
        { text: 'Choose from Gallery', onPress: handlePickFromGallery },
        { text: 'Cancel', style: 'cancel' },
      ],
      { cancelable: true }
    );
  };

  const handleTakePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Required', 'Permission to access camera is required.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      await uploadProfilePhoto(result.assets[0]);
    }
  };

  const handlePickFromGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Required', 'Permission to access photos is required.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      await uploadProfilePhoto(result.assets[0]);
    }
  };

  const uploadProfilePhoto = async (asset: any) => {
    setUploading(true);
    try {
      const formData = new FormData();
      const filename = asset.uri.split('/').pop() || 'profile.jpg';
      const match = /\.(\w+)$/.exec(filename);
      const ext = match ? match[1].toLowerCase() : 'jpeg';
      const type = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;

      formData.append('photo', {
        uri: Platform.OS === 'android' ? asset.uri : asset.uri.replace('file://', ''),
        name: filename,
        type,
      } as any);

      const res = await api.post('/auth/profile/photo', formData, {
        transformRequest: (data) => data,
      });

      const newPhotoUrl = res.data?.profileImage || res.data?.photoUrl || res.data?.user?.profileImage;
      if (newPhotoUrl) {
        updateUser({ profileImage: newPhotoUrl });
        Alert.alert('Success', 'Profile photo updated successfully!');
      }
    } catch (err: any) {
      console.error('Profile photo upload error:', err);
      Alert.alert('Upload Error', err.response?.data?.message || 'Failed to upload profile photo.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!name.trim()) {
      Alert.alert('Validation Error', 'Please enter your full name.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.put('/auth/profile', { name: name.trim(), phone: phone.trim() });
      const updatedUser = res.data?.user || res.data;
      if (updatedUser) {
        updateUser(updatedUser);
      }
      Alert.alert('Success', 'Profile details updated successfully.');
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.message || 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoutConfirm = async () => {
    try {
      await logout();
    } catch (e) {
      console.error('Logout error:', e);
    }
  };

  const openPolicyUrl = async (url: string, title: string, fallbackMessage: string) => {
    try {
      await WebBrowser.openBrowserAsync(url);
    } catch {
      Alert.alert(title, fallbackMessage);
    }
  };

  const guestMenuItems: {
    key: string;
    title: string;
    icon: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
  }[] = [
    {
      key: 'privacy',
      title: 'Privacy Policy',
      icon: 'shield-checkmark-outline',
      onPress: () =>
        openPolicyUrl(
          'https://www.shadowmen.in/privacy-policy',
          'Privacy Policy',
          'Visit https://www.shadowmen.in/privacy-policy to view our Privacy Policy.'
        ),
    },
    {
      key: 'terms',
      title: 'Terms & Conditions',
      icon: 'document-text-outline',
      onPress: () =>
        openPolicyUrl(
          'https://www.shadowmen.in/terms',
          'Terms & Conditions',
          'Visit https://www.shadowmen.in/terms to view our Terms & Conditions.'
        ),
    },
    {
      key: 'refund',
      title: 'Refund & Cancellation Policy',
      icon: 'receipt-outline',
      onPress: () =>
        openPolicyUrl(
          'https://www.shadowmen.in/refund-policy',
          'Refund & Cancellation Policy',
          'Full refunds apply when a professional cancels or does not arrive. Visit https://www.shadowmen.in for details.'
        ),
    },
    {
      key: 'help',
      title: 'Help & Support',
      icon: 'help-buoy-outline',
      onPress: () => router.push('/(customer)/settings'),
    },
    {
      key: 'about',
      title: 'About SHADOWMEN',
      icon: 'information-circle-outline',
      onPress: () =>
        Alert.alert(
          'About SHADOWMEN',
          'SHADOWMEN connects households and businesses with police-verified home professionals, real-time work tracking, and escrow-protected payments.'
        ),
    },
  ];

  if (!user) {
    return (
      <View style={styles.container}>
        <MobileHeader
          title="My Profile"
          showBack={false}
          rightIcon="settings-outline"
          rightAction={() => router.push('/(customer)/settings')}
        />
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Guest Explorer Card */}
          <View style={styles.profileHeroCard}>
            <View style={styles.guestAvatarCircle}>
              <Ionicons name="person-outline" size={40} color={colors.accentDark} />
            </View>
            <Text style={styles.userName}>Guest Explorer</Text>
            <Text style={styles.userEmail}>Explore services & verified professionals</Text>

            <View style={styles.guestModeBadge}>
              <Ionicons name="sparkles-outline" size={13} color={colors.accentDark} />
              <Text style={styles.guestModeBadgeText}>GUEST MODE</Text>
            </View>
          </View>

          {/* Join SHADOWMEN Information Card */}
          <View style={styles.joinCard}>
            <View style={styles.joinIconBox}>
              <Ionicons name="people" size={22} color={colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.joinTitle}>Join SHADOWMEN</Text>
              <Text style={styles.joinDesc}>
                Create an account to book verified home professionals, track real-time updates, and manage safe payments.
              </Text>
            </View>
          </View>

          {/* Policy & Support Menu Card */}
          <View style={styles.guestMenuCard}>
            {guestMenuItems.map((item, idx) => {
              const isLast = idx === guestMenuItems.length - 1;
              return (
                <TouchableOpacity
                  key={item.key}
                  style={[styles.guestMenuRow, isLast && { borderBottomWidth: 0 }]}
                  onPress={item.onPress}
                  activeOpacity={0.75}
                >
                  <View style={styles.guestMenuIconBox}>
                    <Ionicons name={item.icon} size={19} color={colors.accentDark} />
                  </View>
                  <Text style={styles.guestMenuText}>{item.title}</Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Action Buttons */}
          <View style={styles.guestActionsCol}>
            <AppButton
              title="Sign In to Your Account"
              icon="log-in-outline"
              onPress={() => router.push('/(auth)/login')}
              variant="primary"
              size="lg"
              style={styles.signInBtn}
            />
            <AppButton
              title="Create New Account"
              icon="person-add-outline"
              onPress={() => router.push('/(auth)/signup')}
              variant="secondary"
              size="lg"
              style={styles.createAccountBtn}
            />
          </View>
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <MobileHeader title="My Profile" showBack={false} />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Profile Hero Card */}
        <View style={styles.profileHeroCard}>
          <ProfileAvatar
            user={user}
            size="3xl"
            showBadge
            editable
            onPressEdit={handlePickPhotoOptions}
            loading={uploading}
          />
          <Text style={styles.userName}>{user?.name || 'Customer'}</Text>
          <Text style={styles.userEmail}>{user?.email}</Text>
          
          <View style={styles.roleBadge}>
            <Ionicons name="person-circle-outline" size={14} color={colors.accent} />
            <Text style={styles.roleBadgeText}>CUSTOMER ACCOUNT</Text>
          </View>
        </View>

        {/* Form Details Card */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Account Details</Text>

          <AppInput
            label="Full Name"
            value={name}
            onChangeText={setName}
            placeholder="Enter your full name"
            icon="person-outline"
          />

          <AppInput
            label="Phone Number"
            value={phone}
            onChangeText={setPhone}
            placeholder="Enter phone number"
            keyboardType="phone-pad"
            icon="call-outline"
          />

          <AppButton
            title="Save Changes"
            onPress={handleSaveProfile}
            loading={saving}
            variant="primary"
            style={{ marginTop: spacing.xs }}
          />
        </View>

        {/* Navigation Group Section */}
        <View style={styles.card}>
          <Text style={styles.sectionHeaderLabel}>ACCOUNT</Text>

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => router.push('/(customer)/settings')}
            activeOpacity={0.7}
          >
            <View style={styles.menuIconContainer}>
              <Ionicons name="settings-outline" size={20} color={colors.textPrimary} />
            </View>
            <Text style={styles.menuText}>App Settings</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.menuRow, { borderBottomWidth: 0 }]}
            onPress={() => router.push('/(customer)/bookings')}
            activeOpacity={0.7}
          >
            <View style={styles.menuIconContainer}>
              <Ionicons name="calendar-outline" size={20} color={colors.textPrimary} />
            </View>
            <Text style={styles.menuText}>Booking History</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Account Action Section */}
        <View style={styles.card}>
          <Text style={styles.sectionHeaderLabel}>ACCOUNT ACTION</Text>
          
          <AppButton
            title="Log Out"
            variant="danger"
            icon="log-out-outline"
            onPress={handleLogoutConfirm}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl * 2,
  },
  profileHeroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  userName: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: spacing.md,
  },
  userEmail: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginTop: 2,
  },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentLight,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.full,
    marginTop: spacing.md,
    gap: 4,
  },
  roleBadgeText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.accent,
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  sectionTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  sectionHeaderLabel: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.textMuted,
    letterSpacing: 1,
    marginBottom: spacing.sm,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  menuIconContainer: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSecondary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  menuText: {
    flex: 1,
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  guestAvatarCircle: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: '#FFF5EE',
    borderWidth: 1,
    borderColor: '#FED7AA',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  guestModeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.full,
    marginTop: spacing.md,
    gap: 5,
  },
  guestModeBadgeText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
    letterSpacing: 0.6,
  },
  joinCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.md,
    gap: 12,
    ...shadows.sm,
  },
  joinIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#FFF5EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: 4,
  },
  joinDesc: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  guestMenuCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  guestMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  guestMenuIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#FFF7ED',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  guestMenuText: {
    flex: 1,
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  guestActionsCol: {
    gap: 10,
    marginBottom: spacing.md,
  },
  signInBtn: {
    borderRadius: radius.lg,
  },
  createAccountBtn: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
