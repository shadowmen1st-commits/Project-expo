import { Ionicons } from '@expo/vector-icons';

export interface ClientSubcategory {
  name: string;
  slug: string;
  description: string;
}

export interface ClientCategoryMeta {
  _id: string;
  name: string;
  slug: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
  price: number;
  sortOrder: number;
  isActive: boolean;
  subcategories: ClientSubcategory[];
}

export const CLIENT_SERVICE_CATEGORIES: ClientCategoryMeta[] = [
  {
    _id: '6b124a8dec191fd0c00b1874',
    name: 'Government Works',
    slug: 'government-works',
    description: 'Assistance with municipal, RTO, electricity office, and banking errands.',
    icon: 'business-outline',
    price: 399,
    sortOrder: 1,
    isActive: true,
    subcategories: [
      { name: 'MC Office Works', slug: 'mc-office-works', description: 'Municipal corporation paperwork and queue assistance.' },
      { name: 'Document Deposit at Government Offices', slug: 'document-deposit-gov', description: 'Submitting forms and documents at government counters.' },
      { name: 'RTO Office Works', slug: 'rto-office-works', description: 'RTO registration, license, and counter assistance.' },
      { name: 'Electricity Bill Office Works', slug: 'electricity-bill-office-works', description: 'Electricity board office visits and bill inquiries.' },
      { name: 'Banking Works', slug: 'banking-works', description: 'Bank branch queue, passbook, and form assistance.' },
      { name: 'Other Government Office Works', slug: 'other-government-office-works', description: 'General government office errands and follow-ups.' },
    ],
  },
  {
    _id: '6b124a8eec191fd0c00b1875',
    name: 'Personal Works',
    slug: 'personal-works',
    description: 'Trusted companions for walks, shopping, temple visits, and travel.',
    icon: 'walk-outline',
    price: 350,
    sortOrder: 2,
    isActive: true,
    subcategories: [
      { name: 'Morning Walk Personal Assistance', slug: 'morning-walk-assistance', description: 'Friendly companion for safe morning walks.' },
      { name: 'Shopping Personal Assistance', slug: 'shopping-personal-assistance', description: 'Helping carry bags and assist during shopping trips.' },
      { name: 'Temple Visit Assistance', slug: 'temple-visit-assistance', description: 'Respectful assistance for temple visits and darshan.' },
      { name: 'Guide Assistance', slug: 'guide-assistance', description: 'Local city guidance and route accompaniment.' },
      { name: 'Market Visit with Loved Ones', slug: 'market-visit-loved-ones', description: 'Accompanying family members on local market visits.' },
      { name: 'Male/Female Assistant for Traveling to Another City with Loved Ones', slug: 'intercity-travel-assistant', description: 'Dedicated travel companion for intercity trips with family.' },
    ],
  },
  {
    _id: '6b124a8eec191fd0c00b1876',
    name: 'Medical Works',
    slug: 'medical-works',
    description: 'Non-medical hospital queue, billing, pharmacy, and report collection help.',
    icon: 'medkit-outline',
    price: 399,
    sortOrder: 3,
    isActive: true,
    subcategories: [
      { name: 'Hospital Line / Queue Assistance', slug: 'hospital-queue-assistance', description: 'Standing in OPD/registration queues and coordinating.' },
      { name: 'Hospital Billing Assistance', slug: 'hospital-billing-assistance', description: 'Help with hospital billing counters and paperwork.' },
      { name: 'Other Hospital-Related Assistance', slug: 'other-hospital-assistance', description: 'General non-clinical hospital coordination support.' },
      { name: 'Medicine Search Assistance', slug: 'medicine-search-assistance', description: 'Locating and picking up prescribed medicines from pharmacies.' },
      { name: 'Medical Report Collection', slug: 'medical-report-collection', description: 'Collecting lab and diagnostic reports on your behalf.' },
      { name: 'Home Emergency Assistance when the customer is unavailable', slug: 'home-emergency-assistance', description: 'Immediate non-medical home check-in and family coordination.' },
    ],
  },
  {
    _id: '6b124a8eec191fd0c00b1877',
    name: 'Care & Compassion Works',
    slug: 'care-compassion-works',
    description: 'Elderly care, day/night look-after, drivers, and household care support.',
    icon: 'heart-outline',
    price: 450,
    sortOrder: 4,
    isActive: true,
    subcategories: [
      { name: 'Elderly Care for Family Members', slug: 'elderly-care-family', description: 'Compassionate daily support and companionship for seniors.' },
      { name: 'Look-After Assistance — Day or Night', slug: 'look-after-day-night', description: 'Attentive day or night care assistance at home.' },
      { name: 'Children Drop & Pickup', slug: 'children-drop-pickup', description: 'Safe school and activity drop-off and pickup accompaniment.' },
      { name: 'Personal Car Driver', slug: 'personal-car-driver', description: 'Experienced driver for personal car trips.' },
      { name: 'Truck Driver', slug: 'truck-driver', description: 'Licensed commercial truck driver for goods transport.' },
      { name: 'House Care Worker — for Hours, Weeks or Months', slug: 'house-care-worker', description: 'Flexible house care support for short or extended stays.' },
      { name: 'Drain Cleaner', slug: 'drain-cleaner', description: 'Drain unblocking and household drainage cleaning.' },
      { name: 'Dish Washer', slug: 'dish-washer', description: 'Kitchen utensil washing and dish cleaning assistance.' },
    ],
  },
  {
    _id: '6b124a8eec191fd0c00b1878',
    name: 'Event Works / Entertainment',
    slug: 'event-works-entertainment',
    description: 'Celebration decorations, private house party chefs, and bartenders.',
    icon: 'sparkles-outline',
    price: 799,
    sortOrder: 5,
    isActive: true,
    subcategories: [
      { name: 'Marriage Anniversary Decoration', slug: 'marriage-anniversary-decoration', description: 'Custom floral and lighting decor for anniversaries.' },
      { name: 'Birthday Decoration', slug: 'birthday-decoration', description: 'Balloon, backdrop, and themed birthday decorations.' },
      { name: 'Retirement Celebration Decoration', slug: 'retirement-celebration-decoration', description: 'Elegant celebration setup for retirement milestones.' },
      { name: 'Promotion Celebration Decoration', slug: 'promotion-celebration-decoration', description: 'Festive home/office decor for career celebrations.' },
      { name: 'Family Get-Together Decoration', slug: 'family-get-together-decoration', description: 'Warm setup for family reunions and gatherings.' },
      { name: 'Private House Party Chef', slug: 'private-house-party-chef', description: 'Experienced chef for home parties and family dinners.' },
      { name: 'Private House Party Bartender', slug: 'private-house-party-bartender', description: 'Professional bartender for mocktails and house events.' },
    ],
  },
  {
    _id: '6b124a8eec191fd0c00b1879',
    name: 'Other Services',
    slug: 'other-services',
    description: 'Friendly indoor and outdoor games companions for all ages.',
    icon: 'game-controller-outline',
    price: 350,
    sortOrder: 6,
    isActive: true,
    subcategories: [
      { name: 'Indoor Games Companion — Carrom, Ludo, etc.', slug: 'indoor-games-companion', description: 'Engaging companion for board and indoor games.' },
      { name: 'Outdoor Games Companion — Cricket, Badminton, etc.', slug: 'outdoor-games-companion', description: 'Active partner for cricket, badminton, and outdoor sports.' },
    ],
  },
];

export interface EmergencyServiceItem {
  id: string;
  title: string;
  subtitle: string;
  helplineNumber: string;
  buttonLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
  accentColor: string;
  bgColor: string;
}

export const EMERGENCY_SAFETY_SERVICES: EmergencyServiceItem[] = [
  {
    id: 'ambulance',
    title: 'Ambulance',
    subtitle: 'Medical emergencies — Call 102 / local ambulance immediately',
    helplineNumber: '102',
    buttonLabel: 'Call 102',
    icon: 'medkit',
    accentColor: '#DC2626',
    bgColor: '#FEF2F2',
  },
  {
    id: 'police',
    title: 'Police',
    subtitle: 'Immediate danger or crime — Call 112 emergency helpline',
    helplineNumber: '112',
    buttonLabel: 'Call 112',
    icon: 'shield-half',
    accentColor: '#1D4ED8',
    bgColor: '#EFF6FF',
  },
  {
    id: 'first-aid',
    title: 'First Aid',
    subtitle: 'Urgent medical guidance & emergency response helpline',
    helplineNumber: '108',
    buttonLabel: 'Call 108',
    icon: 'bandage',
    accentColor: '#EA580C',
    bgColor: '#FFF7ED',
  },
  {
    id: 'women-safety',
    title: 'Women Safety',
    subtitle: '24/7 Women Helpline for immediate safety support',
    helplineNumber: '1091',
    buttonLabel: 'Call 1091',
    icon: 'hand-left',
    accentColor: '#7C3AED',
    bgColor: '#F5F3FF',
  },
];
