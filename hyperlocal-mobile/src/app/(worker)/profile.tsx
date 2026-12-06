import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform
} from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import Header from '../../components/Header';
import ProfileAvatar from '../../components/ProfileAvatar';
import Button from '../../components/Button';
import Input from '../../components/Input';
import Badge from '../../components/Badge';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import api from '../../config/api';

const MAX_PROFILE_PHOTO_SIZE = 5 * 1024 * 1024;
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};
const EXTENSION_MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const getApiErrorMessage = (error: unknown, fallback: string) => {
  const apiError = error as {
    response?: { data?: { message?: string; errorCode?: string } };
    userMessage?: string;
    message?: string;
  };
  const errorCode = apiError.response?.data?.errorCode;

  if (errorCode === 'FILE_TOO_LARGE') {
    return 'Choose a profile photo smaller than 5 MB.';
  }
  if (
    errorCode === 'FILE_EXTENSION_NOT_ALLOWED' ||
    errorCode === 'FILE_MIME_NOT_ALLOWED' ||
    errorCode === 'FILE_SIGNATURE_MISMATCH'
  ) {
    return 'Choose a valid JPG, PNG, or WebP image.';
  }

  return apiError.response?.data?.message || apiError.userMessage || apiError.message || fallback;
};

export default function WorkerProfileScreen() {
  const { user, updateUser, logout } = useAuth();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [profile, setProfile] = useState<any>(null);
  const [bio, setBio] = useState('');
  const [hourlyRate, setHourlyRate] = useState('');
  const [experience, setExperience] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [profileError, setProfileError] = useState('');

  useEffect(() => {
    if (user) {
      if (user.name) setName(user.name);
      if (user.phone) setPhone(user.phone);
    }
  }, [user?.name, user?.phone]);

  const fetchProfile = useCallback(async () => {
    setLoading(true);
    setProfileError('');
    try {
      const res = await api.get('/v1/worker/verification');
      const p = res.data?.data?.profile || res.data?.profile || res.data?.data || res.data;
      if (p) {
        setProfile(p);
        setBio(p.bio || '');
        setHourlyRate(String(p.hourlyRate || 250));
        setExperience(String(p.yearsOfExperience || 2));
      }
    } catch (error) {
      console.error('Failed fetching worker profile:', error);
      setProfileError(getApiErrorMessage(error, 'Could not load your saved professional details.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void fetchProfile();
    }, [fetchProfile])
  );

  const handlePickPhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          Alert.alert(
            'Photo Access Required',
            permission.canAskAgain
              ? 'Allow photo library access to choose a profile photo.'
              : 'Enable photo library access for SHADOWMEN in your device settings.'
          );
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible
      });

      if (!result.canceled && result.assets.length > 0) {
        await uploadWorkerPhoto(result.assets[0]);
      }
    } catch (error) {
      Alert.alert('Photo Selection Error', getApiErrorMessage(error, 'Unable to open the photo library.'));
    }
  };

  const uploadWorkerPhoto = async (asset: ImagePicker.ImagePickerAsset) => {
    const sourceFilename = asset.fileName || asset.uri.split(/[\\/]/).pop() || 'profile-photo';
    const sourceExtension = sourceFilename.match(/\.[^.]+$/)?.[0].toLowerCase() || '';
    const mimeType = (asset.mimeType || asset.file?.type || EXTENSION_MIME_TYPES[sourceExtension] || '').toLowerCase();
    const fileExtension = IMAGE_EXTENSIONS[mimeType];

    if (!fileExtension) {
      Alert.alert('Unsupported Photo', 'Choose a JPG, PNG, or WebP image.');
      return;
    }

    const fileSize = asset.fileSize ?? asset.file?.size;
    if (fileSize !== undefined && fileSize > MAX_PROFILE_PHOTO_SIZE) {
      Alert.alert('Photo Too Large', 'Choose a profile photo smaller than 5 MB.');
      return;
    }

    const safeBaseName = sourceFilename
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_') || 'profile-photo';
    const filename = `${safeBaseName}${fileExtension}`;

    if (Platform.OS === 'web' && !asset.file) {
      Alert.alert('Upload Error', 'The selected image could not be read. Please choose it again.');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      if (Platform.OS === 'web' && asset.file) {
        formData.append('file', asset.file, filename);
      } else {
        // React Native FormData uses a URI-backed file descriptor.
        // @ts-expect-error React Native extends the FormData file-part shape.
        formData.append('file', { uri: asset.uri, name: filename, type: mimeType });
      }

      const res = await api.post('/v1/worker/verification/profile-photo', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      const newPhotoUrl = res.data?.photoUrl || res.data?.profileImage || res.data?.data?.photoUrl;
      if (!newPhotoUrl) {
        throw new Error('The server did not return the uploaded photo URL.');
      }
      updateUser({ profileImage: newPhotoUrl });
      setProfile((currentProfile: any) => currentProfile
        ? { ...currentProfile, profilePhotoId: newPhotoUrl }
        : currentProfile);
      Alert.alert('Success', 'Worker profile photo updated successfully!');
    } catch (error) {
      Alert.alert('Upload Error', getApiErrorMessage(error, 'Failed to upload photo. Please try again.'));
    } finally {
      setUploading(false);
    }
  };

  const handleSaveDetails = async () => {
    setSaving(true);
    try {
      if (name.trim()) {
        const uRes = await api.put('/auth/profile', { name: name.trim(), phone: phone.trim() });
        const updatedUser = uRes.data?.user || uRes.data;
        if (updatedUser) updateUser(updatedUser);
      }

      await api.put('/v1/worker/verification/professional-details', {
        bio,
        hourlyRate: Number(hourlyRate) || 250,
        yearsOfExperience: Number(experience) || 1
      });
      Alert.alert('Success', 'Worker profile details updated successfully.');
    } catch (error) {
      Alert.alert('Error', getApiErrorMessage(error, 'Failed to update details.'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header title="Worker Profile" />
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#EA580C" />
        </View>
      </SafeAreaView>
    );
  }

  const verificationStatus = profile?.verificationStatus || user?.verificationStatus || 'NOT_SUBMITTED';

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header title="Worker Profile" />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Profile Card Header */}
        <View style={styles.profileCard}>
          <View style={styles.avatarWrapper}>
            <ProfileAvatar user={user} size="2xl" showBadge />
            <TouchableOpacity style={styles.cameraBadge} onPress={handlePickPhoto} disabled={uploading}>
              {uploading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="camera" size={16} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          </View>
          <Text style={styles.userName}>{user?.name || 'Worker Pro'}</Text>
          <Text style={styles.userEmail}>{user?.email}</Text>
          <View style={{ marginTop: 8 }}>
            <Badge status={verificationStatus} />
          </View>
        </View>

        {profileError ? (
          <View style={styles.profileError}>
            <Text style={styles.profileErrorText}>{profileError}</Text>
            <TouchableOpacity onPress={() => void fetchProfile()} accessibilityRole="button">
              <Text style={styles.profileRetry}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Edit Personal Details */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Personal Information</Text>

          <Input
            label="Full Name *"
            value={name}
            onChangeText={setName}
            icon={<Ionicons name="person-outline" size={20} color="#64748B" />}
          />

          <Input
            label="Phone Number"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            icon={<Ionicons name="call-outline" size={20} color="#64748B" />}
          />
        </View>

        {/* Edit Professional Details */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Professional Details</Text>

          <Input
            label="Hourly Rate (₹/hr) *"
            value={hourlyRate}
            onChangeText={setHourlyRate}
            keyboardType="numeric"
            icon={<Ionicons name="cash-outline" size={20} color="#64748B" />}
          />

          <Input
            label="Years of Experience *"
            value={experience}
            onChangeText={setExperience}
            keyboardType="numeric"
            icon={<Ionicons name="briefcase-outline" size={20} color="#64748B" />}
          />

          <Input
            label="Professional Bio"
            placeholder="Describe your skills and experience..."
            value={bio}
            onChangeText={setBio}
            multiline
            numberOfLines={3}
            style={{ height: 80, textAlignVertical: 'top' }}
          />

          <Button
            title="Save Professional Details"
            onPress={handleSaveDetails}
            loading={saving}
            style={{ marginTop: 12 }}
          />
        </View>

        <Button
          title="Sign Out"
          variant="danger"
          onPress={async () => {
            await logout();
          }}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFDF9'
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 110
  },
  profileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16
  },
  avatarWrapper: {
    position: 'relative'
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    backgroundColor: '#EA580C',
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center'
  },
  userName: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 12
  },
  userEmail: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12
  },
  profileError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 16
  },
  profileErrorText: {
    color: '#991B1B',
    fontSize: 14
  },
  profileRetry: {
    color: '#C2410C',
    fontWeight: '700',
    marginTop: 8
  }
});
