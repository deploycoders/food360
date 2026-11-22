export interface RestaurantSchedule {
  day_of_week: number;
  is_open: boolean;
  open_time: string | null;
  close_time: string | null;
  closes_next_day: boolean;
}

interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayOfWeek: number;
}

function parseLocalDateTime(value: string): LocalDateTimeParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);

  if (!match) return null;

  const [, year, month, day, hour, minute] = match;

  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
  };

  if (
    parts.year < 2000 ||
    parts.month < 1 ||
    parts.month > 12 ||
    parts.hour < 0 ||
    parts.hour > 23 ||
    parts.minute < 0 ||
    parts.minute > 59
  ) {
    return null;
  }

  const daysInMonth = new Date(
    Date.UTC(parts.year, parts.month, 0),
  ).getUTCDate();

  if (parts.day < 1 || parts.day > daysInMonth) {
    return null;
  }

  return {
    ...parts,
    dayOfWeek: new Date(
      Date.UTC(parts.year, parts.month - 1, parts.day),
    ).getUTCDay(),
  };
}

/**
 * Obtiene la fecha/hora actual expresada en la zona horaria
 * del restaurante, sin convertirla a la zona del navegador.
 */
export function getLocalDateTimeInTimezone(timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());

    const values = Object.fromEntries(
      parts.map((part) => [part.type, part.value]),
    );

    const year = values.year;
    const month = values.month;
    const day = values.day;
    const hour = values.hour;
    const minute = values.minute;

    if (!year || !month || !day || !hour || !minute) {
      return null;
    }

    return `${year}-${month}-${day}T${hour}:${minute}`;
  } catch {
    return null;
  }
}

function getMinutesFromTime(value: string | null): number | null {
  if (!value) return null;

  const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value);

  if (!match) return null;

  const hour = Number(match[1]);
  const minute = Number(match[2]);

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  return hour * 60 + minute;
}

function getTimezoneParts(timestamp: number, timeZone: string): LocalDateTimeParts | null {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const year = Number(values.year), month = Number(values.month), day = Number(values.day);
    const hour = Number(values.hour), minute = Number(values.minute);
    if (![year, month, day, hour, minute].every(Number.isFinite)) return null;
    return { year, month, day, hour, minute, dayOfWeek: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
  } catch { return null; }
}

/** Convert a wall-clock time to an instant. DST gaps return null. */
function getInstantForLocal(value: string, timeZone: string): number | null {
  const local = parseLocalDateTime(value);
  if (!local) return null;
  const target = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  let guess = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = getTimezoneParts(guess, timeZone);
    if (!parts) return null;
    const represented = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    guess += target - represented;
  }
  const check = getTimezoneParts(guess, timeZone);
  return check && check.year === local.year && check.month === local.month && check.day === local.day && check.hour === local.hour && check.minute === local.minute ? guess : null;
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export interface ScheduledDateOption { value: string; isToday: boolean; label: string; weekday: string; }

/** Next 14 restaurant-local dates that have at least one valid future slot. */
export function getAvailableScheduleDates(
  timeZone: string,
  schedules: RestaurantSchedule[],
  now = Date.now(),
): ScheduledDateOption[] {
  const today = getTimezoneParts(now, timeZone);
  if (!today) return [];
  const first = Date.UTC(today.year, today.month - 1, today.day);
  const output: ScheduledDateOption[] = [];
  for (let offset = 0; offset < 14; offset += 1) {
    const date = new Date(first + offset * 86_400_000);
    const key = dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    const dayOfWeek = date.getUTCDay();
    const intervals: Array<{ start: number; end: number }> = [];
    const todaySchedule = schedules.find((schedule) => schedule.day_of_week === dayOfWeek);
    if (todaySchedule?.is_open) {
      const start = getMinutesFromTime(todaySchedule.open_time);
      const end = getMinutesFromTime(todaySchedule.close_time);
      if (start !== null && end !== null) intervals.push({ start, end: todaySchedule.closes_next_day ? end + 1440 : end });
    }
    const yesterday = schedules.find((schedule) => schedule.day_of_week === (dayOfWeek + 6) % 7);
    const overnightEnd = yesterday?.is_open && yesterday.closes_next_day ? getMinutesFromTime(yesterday.close_time) : null;
    if (overnightEnd !== null && overnightEnd > 0) intervals.push({ start: 0, end: overnightEnd });

    let hasFutureSlot = false;
    for (const interval of intervals) {
      for (let minute = interval.start; minute < Math.min(interval.end, 1440); minute += 30) {
        const local = `${key}T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
        const instant = getInstantForLocal(local, timeZone);
        if (instant !== null && instant > now) { hasFutureSlot = true; break; }
      }
      if (hasFutureSlot) break;
    }
    if (!hasFutureSlot) continue;
    const weekday = new Intl.DateTimeFormat("es", { timeZone: "UTC", weekday: "short" }).format(date).replace(".", "");
    const label = new Intl.DateTimeFormat("es", { timeZone: "UTC", day: "numeric", month: "short" }).format(date).replace(".", "");
    output.push({ value: key, isToday: offset === 0, label, weekday });
  }
  return output;
}

export function getAvailableScheduleTimes(date: string, timeZone: string, schedules: RestaurantSchedule[], now = Date.now()): string[] {
  const parsed = parseLocalDateTime(`${date}T00:00`);
  if (!parsed) return [];
  const intervals: Array<{ start: number; end: number }> = [];
  const current = schedules.find((schedule) => schedule.day_of_week === parsed.dayOfWeek);
  if (current?.is_open) {
    const start = getMinutesFromTime(current.open_time), end = getMinutesFromTime(current.close_time);
    if (start !== null && end !== null) intervals.push({ start, end: current.closes_next_day ? end + 1440 : end });
  }
  const previous = schedules.find((schedule) => schedule.day_of_week === (parsed.dayOfWeek + 6) % 7);
  const previousEnd = previous?.is_open && previous.closes_next_day ? getMinutesFromTime(previous.close_time) : null;
  if (previousEnd !== null && previousEnd > 0) intervals.push({ start: 0, end: previousEnd });
  const times = new Set<string>();
  for (const interval of intervals) {
    for (let minute = interval.start; minute < Math.min(interval.end, 1440); minute += 30) {
      const hour = Math.floor(minute / 60), min = minute % 60;
      const value = `${date}T${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
      const instant = getInstantForLocal(value, timeZone);
      if (instant !== null && instant > now) times.add(value.slice(-5));
    }
  }
  return [...times].sort();
}

/**
 * Devuelve null cuando el pedido está dentro del horario permitido.
 * Devuelve un mensaje cuando la selección no es válida.
 */
export function getScheduledTimeValidationError(
  value: string,
  timeZone: string | null,
  schedules: RestaurantSchedule[],
): string | null {
  if (!value) {
    return "Selecciona la fecha y hora de llegada al restaurante.";
  }

  if (!timeZone) {
    return "No se pudo determinar la zona horaria del restaurante.";
  }

  const currentLocalDateTime = getLocalDateTimeInTimezone(timeZone);

  if (!currentLocalDateTime) {
    return "No se pudo consultar la hora local del restaurante.";
  }

  if (value <= currentLocalDateTime) {
    return "La fecha y hora de llegada deben estar en el futuro.";
  }

  if (schedules.length === 0) {
    return "El restaurante no tiene horarios públicos configurados.";
  }

  const selected = parseLocalDateTime(value);

  if (!selected) {
    return "La fecha y hora seleccionadas no son válidas.";
  }
  if (getInstantForLocal(value, timeZone) === null) {
    return "La hora seleccionada no existe en la zona horaria del restaurante.";
  }

  const selectedMinutes = selected.hour * 60 + selected.minute;

  const sameDaySchedule = schedules.find(
    (schedule) => schedule.day_of_week === selected.dayOfWeek,
  );

  if (sameDaySchedule?.is_open) {
    const openMinutes = getMinutesFromTime(sameDaySchedule.open_time);
    const closeMinutes = getMinutesFromTime(sameDaySchedule.close_time);

    if (openMinutes !== null && closeMinutes !== null) {
      if (sameDaySchedule.closes_next_day && selectedMinutes >= openMinutes) {
        return null;
      }

      if (
        !sameDaySchedule.closes_next_day &&
        selectedMinutes >= openMinutes &&
        selectedMinutes < closeMinutes
      ) {
        return null;
      }
    }
  }

  // Comprobar la parte posterior a medianoche de una jornada
  // que comenzó el día anterior.
  const previousDay = (selected.dayOfWeek + 6) % 7;

  const previousDaySchedule = schedules.find(
    (schedule) => schedule.day_of_week === previousDay,
  );

  if (previousDaySchedule?.is_open && previousDaySchedule.closes_next_day) {
    const closeMinutes = getMinutesFromTime(previousDaySchedule.close_time);

    if (closeMinutes !== null && selectedMinutes < closeMinutes) {
      return null;
    }
  }

  return "El restaurante no está abierto en el día o en la hora seleccionados.";
}

export function formatLocalDateTimeForDisplay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);

  if (!match) return value;

  const [, year, month, day, hour, minute] = match;

  return `${day}/${month}/${year} · ${hour}:${minute}`;
}
