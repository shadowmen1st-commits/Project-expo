export type KycDocumentSide = 'front' | 'back';

export interface KycDocumentSummary {
  id: string;
  documentType: string;
  hasFront?: boolean;
  hasBack?: boolean;
  [key: string]: unknown;
}

export function getKycDocumentSideActions(input: {
  side: KycDocumentSide;
  selected: boolean;
  hasSide: boolean;
  hasDocument: boolean;
  hasFront?: boolean;
  locked: boolean;
  sideBusy: boolean;
  uploading: boolean;
}): {
  pickerVisible: boolean;
  pickerLabel: string;
  pickerDisabled: boolean;
  uploadVisible: boolean;
  uploadDisabled: boolean;
};

export function mergeUploadedDocument<T extends KycDocumentSummary>(
  documents: T[],
  serverDoc: Partial<T> & { id?: string; documentType?: string }
): T[];

export function clearUploadedSideSelection<T>(
  selectedDocuments: Record<string, T>,
  documentType: string,
  side: KycDocumentSide,
  expectedAsset?: T
): Record<string, T>;

export function isValidCalendarDate(value: string): boolean;

export function validateKycDocumentDates(input: {
  documentType: string;
  issueDate?: string;
  expiryDate?: string;
  hasSavedIssueDate?: boolean;
  requireIssueDateOnMissing?: boolean;
}): {
  valid: boolean;
  issueDateError?: string;
  expiryDateError?: string;
  firstError?: string;
};

export function getKycExpiryDaysRemaining(
  expiryDate?: string | null,
  referenceDate?: Date
): number | null;
