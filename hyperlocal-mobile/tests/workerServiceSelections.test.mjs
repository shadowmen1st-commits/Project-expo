import assert from 'node:assert/strict';
import test from 'node:test';
import {
  haveSameServiceIds,
  isValidServiceSelection,
  parseServiceCategories,
  parseServiceSubcategories,
  toggleServiceCategorySelection,
} from '../src/utils/workerServiceSelections.ts';

test('category API mapping normalizes IDs and removes duplicate categories', () => {
  assert.deepEqual(
    parseServiceCategories({
      success: true,
      categories: [
        { _id: 'category-a', name: 'Cleaning' },
        { id: 'category-a', name: 'Duplicate' },
      ],
    }),
    [{ id: 'category-a', name: 'Cleaning' }]
  );
});

test('subcategory mapping rejects records returned for a different parent', () => {
  const parsed = parseServiceSubcategories({
    subcategories: [
      { _id: 'service-a', categoryId: 'category-a', name: 'Deep clean' },
      { _id: 'service-b', categoryId: 'category-b', name: 'Wrong parent' },
    ],
  }, 'category-a');

  assert.deepEqual(parsed.subcategories, [
    { id: 'service-a', categoryId: 'category-a', name: 'Deep clean', description: undefined },
  ]);
  assert.match(parsed.errors[0], /different parent/);
});

test('category selection toggles are reusable across both profile sections', () => {
  const services = [
    { id: 'service-a', categoryId: 'category-a', name: 'Deep clean' },
    { id: 'service-b', categoryId: 'category-b', name: 'Window clean' },
  ];
  const added = toggleServiceCategorySelection(['category-b'], ['service-b'], 'category-a', services);
  assert.deepEqual(added, {
    categoryIds: ['category-b', 'category-a'],
    subcategoryIds: ['service-b'],
  });
  const removed = toggleServiceCategorySelection(added.categoryIds, ['service-a', 'service-b'], 'category-a', services);
  assert.deepEqual(removed, {
    categoryIds: ['category-b'],
    subcategoryIds: ['service-b'],
  });
});

test('selection validation requires selected subcategories to belong to selected parents', () => {
  const services = [{ id: 'service-a', categoryId: 'category-a', name: 'Deep clean' }];
  assert.equal(isValidServiceSelection(['category-a'], ['service-a'], services), true);
  assert.equal(isValidServiceSelection(['category-b'], ['service-a'], services), false);
  assert.equal(isValidServiceSelection(['category-a'], ['missing-service'], services), false);
});

test('saved service ID comparison ignores order but detects missing selections', () => {
  assert.equal(haveSameServiceIds(['category-a', 'category-b'], ['category-b', 'category-a']), true);
  assert.equal(haveSameServiceIds(['category-a'], []), false);
});
