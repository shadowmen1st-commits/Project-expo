const uniqueIds = (ids) => [...new Set(ids.filter(Boolean).map(String))];

export const getWorkerServiceCategoryIds = (profile) => {
    const categoryIds = Array.isArray(profile?.serviceCategoryIds) ? profile.serviceCategoryIds : [];
    if (categoryIds.length > 0) return uniqueIds(categoryIds);

    const hasExplicitSelection = typeof profile?.$isDefault === 'function'
        ? !profile.$isDefault('serviceCategoryIds')
        : Object.prototype.hasOwnProperty.call(profile || {}, 'serviceCategoryIds');
    if (hasExplicitSelection) return [];

    return uniqueIds([
        ...(Array.isArray(profile?.serviceIds) ? profile.serviceIds : []),
        profile?.primaryServiceCategoryId,
    ]);
};
