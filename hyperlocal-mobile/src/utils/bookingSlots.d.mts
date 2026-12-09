export interface GeneratedThreeHourSlot {
  time: string;
  endTime: string;
  label: string;
  startIso: string;
  endIso: string;
  durationHours: number;
}

export function getTodayISTDateString(now?: Date): string;
export function getTomorrowISTDateString(now?: Date): string;
export function getISTWeekday(dateStr: string): number | null;
export function buildThreeHourSlotsFromWorker(
  worker: { availability?: Array<{ day?: number; start?: string; end?: string; isWorking?: boolean; ranges?: Array<{ start?: string; end?: string }> }> } | null | undefined,
  dateStr: string,
  slotDurationHours?: number
): GeneratedThreeHourSlot[];
export function parseWorkingHoursMessage(
  message: string | undefined,
  dateStr: string
): Array<{ day: number; start: string; end: string; isWorking: boolean }>;
