import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

/**
 * Storage utility using SecureStore on native devices with AsyncStorage fallback.
 */
export const storage = {
  async getItem(key: string): Promise<string | null> {
    try {
      if (Platform.OS !== 'web') {
        const val = await SecureStore.getItemAsync(key);
        if (val !== null) return val;
      }
      return await AsyncStorage.getItem(key);
    } catch {
      try {
        return await AsyncStorage.getItem(key);
      } catch {
        return null;
      }
    }
  },

  async setItem(key: string, value: string): Promise<void> {
    let secureStoreWritten = false;
    let secureStoreError: unknown = null;
    let asyncStorageWritten = false;
    let asyncStorageError: unknown = null;
    try {
      if (Platform.OS !== 'web') {
        await SecureStore.setItemAsync(key, value);
        secureStoreWritten = true;
      }
    } catch (error) {
      secureStoreError = error;
    }
    try {
      await AsyncStorage.setItem(key, value);
      asyncStorageWritten = true;
    } catch (error) {
      asyncStorageError = error;
    }
    if (Platform.OS !== 'web' && !secureStoreWritten && asyncStorageWritten) {
      try {
        await SecureStore.deleteItemAsync(key);
      } catch {
        throw secureStoreError;
      }
    }
    if (secureStoreWritten || asyncStorageWritten) return;
    throw secureStoreError || asyncStorageError || new Error('Unable to persist session data.');
  },

  async removeItem(key: string): Promise<void> {
    const errors: unknown[] = [];
    try {
      if (Platform.OS !== 'web') {
        await SecureStore.deleteItemAsync(key);
      }
    } catch (error) {
      errors.push(error);
    }
    try {
      await AsyncStorage.removeItem(key);
    } catch (error) {
      errors.push(error);
    }
    if (errors.length > 1) {
      throw errors[0];
    }
  }
};
