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

export function isValidCalendarDate(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function validateKycDocumentDates({
  documentType,
  issueDate = '',
  expiryDate = '',
  hasSavedIssueDate = false,
  requireIssueDateOnMissing = false,
}) {
  const trimmedIssue = String(issueDate || '').trim();
  const trimmedExpiry = String(expiryDate || '').trim();
  let issueDateError = '';
  let expiryDateError = '';

  if (documentType === 'POLICE_VERIFICATION') {
    if (!trimmedIssue) {
      if (requireIssueDateOnMissing && !hasSavedIssueDate) {
        issueDateError = 'Enter a valid issue date shown on the police verification certificate.';
      }
    } else if (!isValidCalendarDate(trimmedIssue)) {
      issueDateError = 'Enter a real calendar issue date as YYYY-MM-DD (for example 2026-01-15).';
    }
  } else if (trimmedIssue && !isValidCalendarDate(trimmedIssue)) {
    issueDateError = 'Enter a real calendar issue date as YYYY-MM-DD.';
  }

  if (trimmedExpiry && !isValidCalendarDate(trimmedExpiry)) {
    expiryDateError = 'Enter a real calendar expiry date as YYYY-MM-DD.';
  }

  if (!issueDateError && !expiryDateError && trimmedIssue && trimmedExpiry && trimmedIssue > trimmedExpiry) {
    expiryDateError = 'Expiry date cannot be earlier than the issue date.';
  }

  const firstError = issueDateError || expiryDateError || '';
  return {
    valid: !firstError,
    issueDateError: issueDateError || undefined,
    expiryDateError: expiryDateError || undefined,
    firstError: firstError || undefined,
  };
}

/**
 * Returns calendar-day difference between expiryDate (YYYY-MM-DD or ISO string)
 * and referenceDate (defaults to today in local calendar time), avoiding UTC
 * midnight offset bugs.
 */
export function getKycExpiryDaysRemaining(expiryDate, referenceDate = new Date()) {
  if (!expiryDate) return null;
  const datePart = String(expiryDate).trim().slice(0, 10);
  if (!isValidCalendarDate(datePart)) return null;
  const [year, month, day] = datePart.split('-').map(Number);
  const expiryUtcDay = Date.UTC(year, month - 1, day);
  const todayUtcDay = Date.UTC(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  return Math.round((expiryUtcDay - todayUtcDay) / 86400000);
}
