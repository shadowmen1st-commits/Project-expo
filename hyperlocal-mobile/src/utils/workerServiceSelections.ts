export type ServiceCategoryOption = { id: string; name: string };
export type ServiceSubcategoryOption = {
  id: string;
  categoryId: string;
  name: string;
  description?: string;
  basePrice?: number;
  pricingType?: 'FIXED' | 'HOURLY' | 'DAILY';
  currency?: string;
  minimumDuration?: number;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

export const normalizeServiceId = (value: unknown): string => {
  if (typeof value === 'string') return value;
  const record = asRecord(value);
  if (!record) return '';
  return normalizeServiceId(record._id ?? record.id);
};

export const parseServiceCategories = (payload: unknown): ServiceCategoryOption[] => {
  const response = asRecord(payload);
  const source = Array.isArray(response?.categories)
    ? response.categories
    : Array.isArray(response?.data)
      ? response.data
      : null;
  if (!source) throw new Error('The service category response did not contain a category list.');

  const categories = new Map<string, ServiceCategoryOption>();
  for (const item of source) {
    const record = asRecord(item);
    const id = normalizeServiceId(record?._id ?? record?.id);
    const name = typeof record?.name === 'string' ? record.name.trim() : '';
    if (!id || !name) {
      throw new Error('The service category response contained an invalid category.');
    }
    if (!categories.has(id)) categories.set(id, { id, name });
  }
  return [...categories.values()];
};

export const parseServiceSubcategories = (
  payload: unknown,
  requestedCategoryId: string
): { subcategories: ServiceSubcategoryOption[]; errors: string[] } => {
  const response = asRecord(payload);
  if (!Array.isArray(response?.subcategories)) {
    return { subcategories: [], errors: ['The service response did not contain a subcategory list.'] };
  }

  const subcategories = new Map<string, ServiceSubcategoryOption>();
  const errors: string[] = [];
  for (const item of response.subcategories) {
    const record = asRecord(item);
    const id = normalizeServiceId(record?._id ?? record?.id);
    const categoryId = normalizeServiceId(record?.categoryId);
    const name = typeof record?.name === 'string' ? record.name.trim() : '';
    const basePrice = typeof record?.basePrice === 'number' ? record.basePrice : Number(record?.basePrice) || 0;
    const pricingType = record?.pricingType === 'FIXED' || record?.pricingType === 'DAILY' ? record.pricingType : 'HOURLY';
    const currency = typeof record?.currency === 'string' ? record.currency : 'INR';
    const minimumDuration = typeof record?.minimumDuration === 'number' ? record.minimumDuration : Number(record?.minimumDuration) || 1;
    if (!id || !categoryId || !name) {
      errors.push('The service response contained an invalid subcategory.');
      continue;
    }
    if (categoryId !== requestedCategoryId) {
      errors.push(`Subcategory ${name} was returned for a different parent category.`);
      continue;
    }
    const existing = subcategories.get(id);
    if (existing && (existing.categoryId !== categoryId || existing.name !== name)) {
      errors.push(`Subcategory ${name} was returned with conflicting details.`);
      continue;
    }
    if (!existing) {
      subcategories.set(id, {
        id,
        categoryId,
        name,
        description: typeof record?.description === 'string' ? record.description : undefined,
      });
    }
  }
  return { subcategories: [...subcategories.values()], errors };
};

export const toggleServiceCategorySelection = (
  categoryIds: string[],
  subcategoryIds: string[],
  categoryId: string,
  availableSubcategories: ServiceSubcategoryOption[]
): { categoryIds: string[]; subcategoryIds: string[] } => {
  if (categoryIds.includes(categoryId)) {
    return {
      categoryIds: categoryIds.filter(id => id !== categoryId),
      subcategoryIds: subcategoryIds.filter(id =>
        !availableSubcategories.some(option => option.id === id && option.categoryId === categoryId)
      ),
    };
  }
  return {
    categoryIds: [...new Set([...categoryIds, categoryId])],
    subcategoryIds: [...new Set(subcategoryIds)],
  };
};

export const isValidServiceSelection = (
  categoryIds: string[],
  subcategoryIds: string[],
  availableSubcategories: ServiceSubcategoryOption[]
): boolean => {
  const selectedCategories = new Set(categoryIds);
  const subcategoriesById = new Map(availableSubcategories.map(item => [item.id, item]));
  return new Set(subcategoryIds).size === subcategoryIds.length
    && subcategoryIds.every(id => {
      const subcategory = subcategoriesById.get(id);
      return Boolean(subcategory && selectedCategories.has(subcategory.categoryId));
    });
};

export const haveSameServiceIds = (first: string[], second: string[]): boolean => {
  const firstIds = [...new Set(first)].sort();
  const secondIds = [...new Set(second)].sort();
  return firstIds.length === secondIds.length
    && firstIds.every((id, index) => id === secondIds[index]);
};
