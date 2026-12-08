export function getKycDocumentSideActions({
  side,
  selected,
  hasSide,
  hasDocument,
  hasFront,
  locked,
  sideBusy,
  uploading,
}) {
  const label = side === 'back' ? 'Back' : 'Front';
  const hasFrontPersisted = typeof hasFront === 'boolean' ? hasFront : Boolean(hasDocument);

  return {
    pickerVisible: true,
    pickerLabel: selected
      ? `Choose another ${label} photo`
      : `${hasSide ? 'Replace' : 'Choose'} ${label} Photo`,
    pickerDisabled: locked || sideBusy,
    uploadVisible: selected,
    uploadDisabled: locked || uploading || (side === 'back' && !hasFrontPersisted),
  };
}

export function mergeUploadedDocument(documents, serverDoc) {
  if (!serverDoc || !serverDoc.id || !serverDoc.documentType) return documents;
  const normalized = {
    ...serverDoc,
    id: String(serverDoc.id),
    hasFront: Boolean(serverDoc.hasFront),
    hasBack: Boolean(serverDoc.hasBack),
  };
  const existingIndex = documents.findIndex(
    item => item.documentType === normalized.documentType || String(item.id) === normalized.id
  );
  if (existingIndex === -1) {
    return [...documents, normalized];
  }
  const next = [...documents];
  next[existingIndex] = { ...next[existingIndex], ...normalized };
  return next;
}

export function clearUploadedSideSelection(selectedDocuments, documentType, side, expectedAsset) {
  const key = `${documentType}-${side}`;
  if (expectedAsset && selectedDocuments[key] !== expectedAsset) {
    return selectedDocuments;
  }
  if (!(key in selectedDocuments)) {
    return selectedDocuments;
  }
  const next = { ...selectedDocuments };
  delete next[key];
  return next;
}
