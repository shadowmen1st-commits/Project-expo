import { Alert, Linking } from 'react-native';
import api from '../config/api';

export interface EmergencyContact {
  _id?: string;
  category: string;
  displayName: string;
  contactNumber: string;
  description?: string;
  isActive?: boolean;
  source?: 'verified-fallback' | 'admin-managed';
}

export const EMERGENCY_CATEGORY_LABELS: Record<string, string> = {
  NATIONAL_EMERGENCY: 'National Emergency / Police',
  AMBULANCE: 'Ambulance / Emergency Medical',
  FIRE_RESCUE: 'Fire & Rescue',
  POLICE: 'Police',
  WOMEN_SAFETY: 'Women Safety',
  CHILD_HELPLINE: 'Child Helpline',
  FIRST_AID: 'First Aid',
  DISASTER_MANAGEMENT: 'Disaster Management',
  RAILWAY: 'Railway Assistance',
  CYBER_CRIME: 'Cyber Crime',
  OTHER: 'Other Emergency Services',
};

export const VERIFIED_EMERGENCY_FALLBACKS: EmergencyContact[] = [
  {
    category: 'NATIONAL_EMERGENCY',
    displayName: 'Emergency Response Support System (ERSS)',
    contactNumber: '112',
    description: 'Unified national emergency number for police and urgent response.',
    source: 'verified-fallback',
  },
  {
    category: 'AMBULANCE',
    displayName: 'National Ambulance Service',
    contactNumber: '102',
    description: 'Ambulance assistance. Availability and service scope may vary by area.',
    source: 'verified-fallback',
  },
  {
    category: 'AMBULANCE',
    displayName: 'Emergency Medical Response',
    contactNumber: '108',
    description: 'Emergency medical and trauma response where available.',
    source: 'verified-fallback',
  },
  {
    category: 'FIRE_RESCUE',
    displayName: 'Fire & Rescue via ERSS',
    contactNumber: '112',
    description: 'Call the unified emergency response number for urgent fire assistance.',
    source: 'verified-fallback',
  },
  {
    category: 'WOMEN_SAFETY',
    displayName: 'Women Helpline',
    contactNumber: '181',
    description: 'Women Helpline supported by the Ministry of Women and Child Development.',
    source: 'verified-fallback',
  },
  {
    category: 'CHILD_HELPLINE',
    displayName: 'Child Helpline',
    contactNumber: '1098',
    description: '24-hour child helpline under the Ministry of Women and Child Development.',
    source: 'verified-fallback',
  },
  {
    category: 'DISASTER_MANAGEMENT',
    displayName: 'Emergency Response during Disasters',
    contactNumber: '112',
    description: 'For immediate danger; state and district disaster-control contacts vary by location.',
    source: 'verified-fallback',
  },
  {
    category: 'RAILWAY',
    displayName: 'Indian Railways Assistance',
    contactNumber: '139',
    description: 'Integrated railway passenger assistance and enquiry helpline.',
    source: 'verified-fallback',
  },
  {
    category: 'CYBER_CRIME',
    displayName: 'National Cybercrime Helpline',
    contactNumber: '1930',
    description: 'National helpline for reporting financial cyber fraud.',
    source: 'verified-fallback',
  },
];

export async function fetchEmergencyContacts(): Promise<EmergencyContact[]> {
  const response = await api.get('/emergency-contacts');
  if (!Array.isArray(response.data?.contacts)) {
    throw new Error('The emergency contacts response was invalid.');
  }
  const contacts: EmergencyContact[] = response.data.contacts;
  if (
    contacts.some(
      (contact) =>
        !contact ||
        typeof contact.category !== 'string' ||
        typeof contact.displayName !== 'string' ||
        typeof contact.contactNumber !== 'string'
    )
  ) {
    throw new Error('The emergency contacts response was invalid.');
  }
  return contacts
    .filter((contact) => contact.isActive !== false)
    .map((contact) => ({ ...contact, source: 'admin-managed' }));
}

export async function callEmergencyContact(contact: EmergencyContact): Promise<void> {
  const number = String(contact.contactNumber || '').replace(/[^\d+]/g, '');
  const digitCount = number.replace(/\D/g, '').length;
  if (!number || digitCount < 3 || digitCount > 15) {
    Alert.alert('Invalid Number', 'This emergency contact number is not valid.');
    return;
  }

  try {
    await Linking.openURL(`tel:${number}`);
  } catch {
    Alert.alert(
      'Dialer Unavailable',
      `Unable to open the dialer. Please call ${contact.contactNumber} directly.`
    );
  }
}

export function getEmergencyCategoryLabel(category: string): string {
  return (
    EMERGENCY_CATEGORY_LABELS[category] ||
    category
      .split('_')
      .filter(Boolean)
      .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
      .join(' ') ||
    EMERGENCY_CATEGORY_LABELS.OTHER
  );
}
