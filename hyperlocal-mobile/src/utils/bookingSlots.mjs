const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function parseHhMmToMinutes(hhmm) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatMinutesTo12Hour(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const meridiem = hours >= 12 ? 'PM' : 'AM';
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(displayHour).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${meridiem}`;
}

function formatToISTIso(dateStr, totalMinutes) {
  const [yearStr, monthStr, dayStr] = String(dateStr).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr) - 1;
  const day = Number(dayStr);
  const totalUTCMinutes = totalMinutes - 330; // Asia/Kolkata UTC+5:30
  return new Date(Date.UTC(year, month, day, 0, totalUTCMinutes, 0, 0)).toISOString();
}

export function getTodayISTDateString(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
  } catch {
    return new Date(now.getTime() + 330 * 60000).toISOString().split('T')[0];
  }
}

export function getTomorrowISTDateString(now = new Date()) {
  return getTodayISTDateString(new Date(now.getTime() + 86400000));
}

export function getISTWeekday(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day, 6, 30, 0));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const shortWeekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(check);
  return WEEKDAYS[shortWeekday] ?? null;
}

/**
 * Builds hourly calendar-slot candidates from a worker's saved availability
 * for a given YYYY-MM-DD date in Asia/Kolkata timezone.
 * Never hardcodes working hours; respects disabled days and multiple ranges.
 */
export function buildThreeHourSlotsFromWorker(worker, dateStr, lotDurationHours = 1) {
  const dayOfWeek = getISTWeekday(dateStr);
  if (dayOfWeek === null) return [];
  const availability = Array.isArray(worker?.availability) ? worker.availability : [];
  const dayEntries = availability.filter((entry) => Number(entry?.day) === dayOfWeek);

  const ranges = [];
  for (const entry of dayEntries) {
    if (!entry || !entry.isWorking) continue;
    if (Array.isArray(entry.ranges) && entry.ranges.length > 0) {
      for (const sub of entry.ranges) {
        const s = parseHhMmToMinutes(sub?.start);
        const e = parseHhMmToMinutes(sub?.end);
        if (s !== null && e !== null && e > s) ranges.push({ startMin: s, endMin: e });
      }
      continue;
    }
    const s = parseHhMmToMinutes(entry.start);
    const e = parseHhMmToMinutes(entry.end);
    if (s !== null && e !== null && e > s) ranges.push({ startMin: s, endMin: e });
  }

  ranges.sort((a, b) => a.startMin - b.startMin);
  const calendarSlotMinutes = 60;
  const lotDurationMinutes = Math.max(1, Number(lotDurationHours) || 1) * 60;
  const slots = [];
  const seen = new Set();

  for (const range of ranges) {
    if (range.endMin - range.startMin < calendarSlotMinutes) continue;
    let cursor = range.startMin;
    while (cursor + calendarSlotMinutes <= range.endMin) {
      const endMin = cursor + calendarSlotMinutes;
      const lotEndMin = cursor + lotDurationMinutes;
      if (lotEndMin > range.endMin) {
        cursor = endMin;
        continue;
      }
      const key = `${cursor}-${endMin}`;
      if (!seen.has(key)) {
        seen.add(key);
        const startTime = formatMinutesTo12Hour(cursor);
        const endTime = formatMinutesTo12Hour(endMin);
        slots.push({
          time: startTime,
          endTime,
          label: `${startTime} – ${endTime}`,
          startIso: formatToISTIso(dateStr, cursor),
          endIso: formatToISTIso(dateStr, endMin),
          lotEndIso: formatToISTIso(dateStr, lotEndMin),
          durationHours: 1,
          lotDurationHours: lotDurationMinutes / 60,
        });
      }
      cursor = endMin;
    }
  }

  return slots;
}

/**
 * Extracts HH:MM-HH:MM working ranges from backend OUTSIDE_WORKING_HOURS messages
 * such as "Outside working hours. Worker operates between 08:00 and 20:00."
 */
export function parseWorkingHoursMessage(message, dateStr) {
  const dayOfWeek = getISTWeekday(dateStr);
  if (dayOfWeek === null || !message) return [];
  const matches = [...String(message).matchAll(/([01]\d|2[0-3]):([0-5]\d)\s*(?:and|-|to)\s*([01]\d|2[0-3]):([0-5]\d)/gi)];
  return matches.map((m) => ({
    day: dayOfWeek,
    start: `${m[1]}:${m[2]}`,
    end: `${m[3]}:${m[4]}`,
    isWorking: true,
  }));
}
