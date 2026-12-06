import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  Switch,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Header from '../../components/Header';
import Button from '../../components/Button';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import api, { API_BASE_URL } from '../../config/api';

type EmergencyCategory =
  | 'NATIONAL_EMERGENCY'
  | 'AMBULANCE'
  | 'FIRE_RESCUE'
  | 'POLICE'
  | 'WOMEN_SAFETY'
  | 'CHILD_HELPLINE'
  | 'FIRST_AID'
  | 'DISASTER_MANAGEMENT'
  | 'RAILWAY'
  | 'CYBER_CRIME'
  | 'OTHER';

interface EmergencyContactItem {
  _id: string;
  category: EmergencyCategory;
  displayName: string;
  contactNumber: string;
  description?: string;
  isActive: boolean;
  updatedAt?: string;
  updatedBy?: { name?: string; email?: string } | null;
}

const CATEGORIES: { key: EmergencyCategory; label: string }[] = [
  { key: 'NATIONAL_EMERGENCY', label: 'National Emergency / Police' },
  { key: 'AMBULANCE', label: 'Ambulance' },
  { key: 'FIRE_RESCUE', label: 'Fire & Rescue' },
  { key: 'POLICE', label: 'Police' },
  { key: 'WOMEN_SAFETY', label: 'Women Safety' },
  { key: 'CHILD_HELPLINE', label: 'Child Helpline' },
  { key: 'FIRST_AID', label: 'First Aid' },
  { key: 'DISASTER_MANAGEMENT', label: 'Disaster Management' },
  { key: 'RAILWAY', label: 'Railway' },
  { key: 'CYBER_CRIME', label: 'Cyber Crime' },
  { key: 'OTHER', label: 'Other Emergency Services' },
];

export default function AdminSettingsScreen() {
  const router = useRouter();
  const { logout } = useAuth();

  const [contacts, setContacts] = useState<EmergencyContactItem[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [saving, setSaving] = useState(false);

  // Add / Edit Modal state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [category, setCategory] = useState<EmergencyCategory>('AMBULANCE');
  const [displayName, setDisplayName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState('');

  const fetchEmergencyContacts = useCallback(async () => {
    setLoadingContacts(true);
    try {
      const res = await api.get('/admin/emergency-contacts');
      const list = res.data?.contacts || [];
      setContacts(Array.isArray(list) ? list : []);
    } catch (err: any) {
      console.warn('[ADMIN_EMERGENCY_CONTACTS_ERROR]', err?.response?.data?.message || err.message);
    } finally {
      setLoadingContacts(false);
    }
  }, []);

  useEffect(() => {
    fetchEmergencyContacts();
  }, [fetchEmergencyContacts]);

  const openAddModal = () => {
    setEditingId(null);
    setCategory('AMBULANCE');
    setDisplayName('');
    setContactNumber('');
    setDescription('');
    setIsActive(true);
    setFormError('');
    setModalVisible(true);
  };

  const openEditModal = (item: EmergencyContactItem) => {
    setEditingId(item._id);
    setCategory(item.category);
    setDisplayName(item.displayName);
    setContactNumber(item.contactNumber);
    setDescription(item.description || '');
    setIsActive(item.isActive);
    setFormError('');
    setModalVisible(true);
  };

  const handleSaveContact = async () => {
    if (saving) return;
    if (!displayName.trim() || displayName.trim().length < 2) {
      setFormError('Display Name is required (minimum 2 characters).');
      return;
    }
    const digits = contactNumber.replace(/\D/g, '');
    if (!/^[0-9+\-\s()]{3,20}$/.test(contactNumber.trim()) || digits.length < 3 || digits.length > 15) {
      setFormError('Please enter a valid phone or helpline number (3-15 digits).');
      return;
    }

    setFormError('');
    setSaving(true);
    try {
      const payload = {
        category,
        displayName: displayName.trim(),
        contactNumber: contactNumber.trim(),
        description: description.trim(),
        isActive,
      };
      if (editingId) {
        await api.put(`/admin/emergency-contacts/${editingId}`, payload);
      } else {
        await api.post('/admin/emergency-contacts', payload);
      }
      setModalVisible(false);
      await fetchEmergencyContacts();
    } catch (err: any) {
      setFormError(err.response?.data?.message || 'Failed to save emergency contact.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (item: EmergencyContactItem) => {
    try {
      await api.patch(`/admin/emergency-contacts/${item._id}/status`, {
        isActive: !item.isActive,
      });
      await fetchEmergencyContacts();
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.message || 'Failed to update contact status.');
    }
  };

  const activeCount = contacts.filter((c) => c.isActive).length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header title="Admin Settings" />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Central Emergency Contacts Management */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Central Emergency Contacts</Text>
              <Text style={styles.sectionSub}>
                Configure verified emergency numbers displayed to customers
              </Text>
            </View>
            <TouchableOpacity style={styles.addBtn} onPress={openAddModal} activeOpacity={0.8}>
              <Ionicons name="add" size={16} color="#FFFFFF" />
              <Text style={styles.addBtnText}>Add</Text>
            </TouchableOpacity>
          </View>

          {!loadingContacts && activeCount === 0 ? (
            <View style={styles.warningBox}>
              <Ionicons name="warning" size={18} color="#B45309" />
              <Text style={styles.warningText}>
                No active emergency contacts configured. Customers will see a configuration notice until verified numbers are added.
              </Text>
            </View>
          ) : null}

          {loadingContacts ? (
            <ActivityIndicator size="small" color="#F97316" style={{ marginVertical: 16 }} />
          ) : contacts.length === 0 ? (
            <Text style={styles.emptyText}>No emergency contacts configured yet.</Text>
          ) : (
            contacts.map((item) => (
              <View key={item._id} style={styles.contactRow}>
                <View style={{ flex: 1 }}>
                  <View style={styles.contactTop}>
                    <Text style={styles.contactName}>{item.displayName}</Text>
                    <View
                      style={[
                        styles.statusBadge,
                        item.isActive ? styles.statusActive : styles.statusInactive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusBadgeText,
                          item.isActive ? styles.statusActiveText : styles.statusInactiveText,
                        ]}
                      >
                        {item.isActive ? 'ACTIVE' : 'INACTIVE'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.contactNumber}>
                    {item.category.replace('_', ' ')} • {item.contactNumber}
                  </Text>
                  {item.description ? (
                    <Text style={styles.contactDesc}>{item.description}</Text>
                  ) : null}
                  {item.updatedAt ? (
                    <Text style={styles.auditText}>
                      Updated {new Date(item.updatedAt).toLocaleDateString()}
                      {item.updatedBy?.name ? ` by ${item.updatedBy.name}` : ''}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.contactActions}>
                  <Switch
                    value={item.isActive}
                    onValueChange={() => handleToggleStatus(item)}
                    trackColor={{ false: '#CBD5E1', true: '#BBF7D0' }}
                    thumbColor={item.isActive ? '#16A34A' : '#64748B'}
                  />
                  <TouchableOpacity
                    style={styles.editIconBtn}
                    onPress={() => openEditModal(item)}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="create-outline" size={18} color="#0F172A" />
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
        </View>

        {/* Platform Configuration */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Platform Configuration</Text>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Server API Base</Text>
            <Text style={styles.infoValue} numberOfLines={1}>{API_BASE_URL}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Admin Privilege Level</Text>
            <Text style={styles.infoValue}>SUPER_ADMIN</Text>
          </View>
        </View>

        <Button
          title="Sign Out Admin Session"
          variant="danger"
          onPress={async () => {
            await logout();
            router.replace('/account/login');
          }}
          style={{ marginTop: 12 }}
        />
      </ScrollView>

      {/* Add / Edit Emergency Contact Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingId ? 'Edit Emergency Contact' : 'Add Emergency Contact'}
            </Text>

            {formError ? <Text style={styles.formError}>{formError}</Text> : null}

            <Text style={styles.inputLabel}>Category</Text>
            <View style={styles.catChipsRow}>
              {CATEGORIES.map((c) => (
                <TouchableOpacity
                  key={c.key}
                  style={[styles.catChip, category === c.key && styles.catChipActive]}
                  onPress={() => setCategory(c.key)}
                >
                  <Text style={[styles.catChipText, category === c.key && styles.catChipTextActive]}>
                    {c.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.inputLabel}>Display Name *</Text>
            <TextInput
              style={styles.input}
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="e.g. Ambulance"
            />

            <Text style={styles.inputLabel}>Contact Number *</Text>
            <TextInput
              style={styles.input}
              value={contactNumber}
              onChangeText={setContactNumber}
              placeholder="e.g. 102"
              keyboardType="phone-pad"
            />

            <Text style={styles.inputLabel}>Description (Optional)</Text>
            <TextInput
              style={styles.input}
              value={description}
              onChangeText={setDescription}
              placeholder="Brief helpline description"
            />

            <View style={styles.switchRow}>
              <Text style={styles.inputLabel}>Active for Customers</Text>
              <Switch value={isActive} onValueChange={setIsActive} />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setModalVisible(false)}
                disabled={saving}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSaveContact}
                disabled={saving}
              >
                <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFDF9',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 10,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  sectionSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F97316',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    gap: 4,
  },
  addBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  warningText: {
    flex: 1,
    fontSize: 12,
    color: '#92400E',
    fontWeight: '600',
  },
  emptyText: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    paddingVertical: 12,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 10,
  },
  contactTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  contactName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  statusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  statusActive: {
    backgroundColor: '#DCFCE7',
  },
  statusInactive: {
    backgroundColor: '#F1F5F9',
  },
  statusBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
  },
  statusActiveText: {
    color: '#15803D',
  },
  statusInactiveText: {
    color: '#64748B',
  },
  contactNumber: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#EA580C',
    marginTop: 2,
  },
  contactDesc: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 2,
  },
  auditText: {
    fontSize: 10.5,
    color: '#94A3B8',
    marginTop: 3,
  },
  contactActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editIconBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  infoLabel: {
    fontSize: 13,
    color: '#64748B',
  },
  infoValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    maxWidth: 200,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 12,
  },
  formError: {
    fontSize: 12,
    color: '#DC2626',
    backgroundColor: '#FEF2F2',
    padding: 8,
    borderRadius: 8,
    marginBottom: 10,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 4,
    marginTop: 8,
  },
  catChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  catChipActive: {
    backgroundColor: '#F97316',
  },
  catChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#0F172A',
  },
  catChipTextActive: {
    color: '#FFFFFF',
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    color: '#0F172A',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  saveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F97316',
  },
  saveBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
