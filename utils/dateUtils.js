const TIMEZONE = "Asia/Kolkata";

const MONTH_MAP = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Returns today's calendar date (YYYY-MM-DD) in Asia/Kolkata timezone.
 */
function getTodayInTimezone(now = new Date(), timeZone = TIMEZONE) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Validates strict YYYY-MM-DD calendar date (no rollover like Feb 30).
 */
function isValidISODate(isoStr) {
  if (typeof isoStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) {
    return false;
  }
  const [y, m, d] = isoStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function addDaysISO(isoDate, days) {
  if (!isValidISODate(isoDate)) return null;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days)));
  return dt.toISOString().slice(0, 10);
}

function diffNightsISO(checkIn, checkOut) {
  if (!isValidISODate(checkIn) || !isValidISODate(checkOut)) return null;
  const t1 = Date.parse(`${checkIn}T00:00:00Z`);
  const t2 = Date.parse(`${checkOut}T00:00:00Z`);
  return Math.round((t2 - t1) / (24 * 60 * 60 * 1000));
}

function parseSingleDateToken(token, todayISO) {
  if (!token) return null;
  const cleaned = String(token).trim().toLowerCase();

  if (cleaned === "today") return todayISO;
  if (cleaned === "tomorrow") return addDaysISO(todayISO, 1);
  if (cleaned === "day after tomorrow") return addDaysISO(todayISO, 2);
  if (cleaned === "yesterday") return addDaysISO(todayISO, -1);

  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    return isValidISODate(cleaned) ? cleaned : "INVALID";
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return isValidISODate(iso) ? iso : "INVALID";
  }

  // "Dec 5", "5 Dec", "December 6, 2026"
  const currentYear = Number(todayISO.slice(0, 4));
  const m1 = cleaned.match(/^([a-z]+)\s+(\d{1,2})(?:,?\s*(\d{4}))?$/);
  if (m1 && MONTH_MAP[m1[1]]) {
    const month = MONTH_MAP[m1[1]];
    const day = Number(m1[2]);
    const year = m1[3] ? Number(m1[3]) : currentYear;
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return isValidISODate(iso) ? iso : "INVALID";
  }

  const m2 = cleaned.match(/^(\d{1,2})\s+([a-z]+)(?:,?\s*(\d{4}))?$/);
  if (m2 && MONTH_MAP[m2[2]]) {
    const day = Number(m2[1]);
    const month = MONTH_MAP[m2[2]];
    const year = m2[3] ? Number(m2[3]) : currentYear;
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return isValidISODate(iso) ? iso : "INVALID";
  }

  return null;
}

function validateCheckInOut(checkIn, checkOut, todayISO) {
  if (!checkIn && !checkOut) {
    return { valid: true, checkIn: null, checkOut: null, nights: null };
  }

  if (checkIn === "INVALID" || (checkIn && !isValidISODate(checkIn))) {
    return {
      valid: false,
      errorCode: "INVALID_CHECK_IN_DATE",
      errorMessage: "Check-in date is not a valid calendar date (expected YYYY-MM-DD).",
    };
  }

  if (checkOut === "INVALID" || (checkOut && !isValidISODate(checkOut))) {
    return {
      valid: false,
      errorCode: "INVALID_CHECK_OUT_DATE",
      errorMessage: "Check-out date is not a valid calendar date (expected YYYY-MM-DD).",
    };
  }

  if (checkIn && !checkOut) {
    return {
      valid: false,
      checkIn,
      checkOut: null,
      errorCode: "MISSING_CHECK_OUT_DATE",
      errorMessage: `Check-in date (${checkIn}) was provided without a check-out date. Please specify when you want to check out.`,
    };
  }

  if (!checkIn && checkOut) {
    return {
      valid: false,
      checkIn: null,
      checkOut,
      errorCode: "MISSING_CHECK_IN_DATE",
      errorMessage: `Check-out date (${checkOut}) was provided without a check-in date. Please specify when you want to check in.`,
    };
  }

  if (todayISO && checkIn < todayISO) {
    return {
      valid: false,
      checkIn,
      checkOut,
      errorCode: "PAST_CHECK_IN_DATE",
      errorMessage: `Check-in date (${checkIn}) cannot be in the past (today is ${todayISO} in Asia/Kolkata).`,
    };
  }

  const nights = diffNightsISO(checkIn, checkOut);
  if (nights === null || nights <= 0) {
    return {
      valid: false,
      checkIn,
      checkOut,
      errorCode: "INVALID_DATE_ORDER",
      errorMessage: `Check-out date (${checkOut}) must be strictly after check-in date (${checkIn}).`,
    };
  }

  return {
    valid: true,
    checkIn,
    checkOut,
    nights,
  };
}

/**
 * Extracts check-in and check-out dates from natural language and resolves relative
 * terms ("today", "tomorrow", "day after tomorrow") using Asia/Kolkata timezone.
 */
function resolveNaturalDates(text, now = new Date()) {
  const todayISO = getTodayInTimezone(now, TIMEZONE);
  if (!text || !String(text).trim()) {
    return {
      hasDateExpression: false,
      todayISO,
      checkIn: null,
      checkOut: null,
      nights: null,
      valid: true,
    };
  }

  const str = String(text).trim();
  const dateTokenPattern =
    "(?:day\\s+after\\s+tomorrow|today|tomorrow|yesterday|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[\\/\\-]\\d{1,2}[\\/\\-]\\d{4}|(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\\s+\\d{1,2}(?:,?\\s*\\d{4})?|\\d{1,2}\\s+(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)(?:,?\\s*\\d{4})?)";

  const extractRoleDate = (rolePattern) => {
    const rx = new RegExp(
      `${rolePattern}\\s*(?:on|date|is|:)?\\s*(${dateTokenPattern}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[\\/\\-]\\d{1,2}[\\/\\-]\\d{2,4})`,
      "ig"
    );
    let found = null;
    for (const m of str.matchAll(rx)) {
      const raw = (m[1] || "").trim();
      if (!raw) continue;
      const parsed = parseSingleDateToken(raw, todayISO);
      if (parsed && parsed !== "INVALID") {
        return { matched: true, value: parsed };
      }
      if (parsed === "INVALID" || /\d/.test(raw)) {
        found = { matched: true, value: "INVALID" };
      }
    }
    return found || { matched: false, value: null };
  };

  const inRes = extractRoleDate("\\bcheck[-\\s]?in");
  const outRes = extractRoleDate("\\bcheck[-\\s]?out");

  let checkIn = inRes.value;
  let checkOut = outRes.value;
  let hasDateExpression = inRes.matched || outRes.matched;

  // Range pattern: "from today to tomorrow" or "from 2026-12-05 to 2026-12-06"
  if (!checkIn && !checkOut) {
    const rangeMatch = str.match(
      new RegExp(`\\bfrom\\s+(${dateTokenPattern})\\s+(?:to|until|till|-)\\s+(${dateTokenPattern})\\b`, "i")
    );
    if (rangeMatch) {
      hasDateExpression = true;
      checkIn = parseSingleDateToken(rangeMatch[1], todayISO) || "INVALID";
      checkOut = parseSingleDateToken(rangeMatch[2], todayISO) || "INVALID";
    }
  }

  // Standalone "today" / "tomorrow" or "for N nights from today"
  if (!checkIn && !checkOut) {
    const hasToday = /\btoday\b/i.test(str);
    const hasTomorrow = /\btomorrow\b/i.test(str);
    const nightsMatch = str.match(/\bfor\s+(\d+)\s+nights?\b/i);
    if (hasToday && hasTomorrow) {
      hasDateExpression = true;
      checkIn = todayISO;
      checkOut = addDaysISO(todayISO, 1);
    } else if ((hasToday || hasTomorrow) && nightsMatch) {
      hasDateExpression = true;
      checkIn = hasToday ? todayISO : addDaysISO(todayISO, 1);
      checkOut = addDaysISO(checkIn, Number(nightsMatch[1]));
    } else if (hasToday) {
      hasDateExpression = true;
      checkIn = todayISO;
    } else if (hasTomorrow) {
      hasDateExpression = true;
      checkIn = addDaysISO(todayISO, 1);
    }
  }

  // "for N nights" combined with checkIn
  if (checkIn && checkIn !== "INVALID" && !checkOut) {
    const nightsMatch = str.match(/\bfor\s+(\d+)\s+nights?\b/i);
    if (nightsMatch && Number(nightsMatch[1]) >= 1) {
      checkOut = addDaysISO(checkIn, Number(nightsMatch[1]));
    }
  }

  const validation = validateCheckInOut(checkIn, checkOut, todayISO);
  return {
    hasDateExpression,
    todayISO,
    ...validation,
  };
}

module.exports = {
  TIMEZONE,
  getTodayInTimezone,
  isValidISODate,
  addDaysISO,
  diffNightsISO,
  validateCheckInOut,
  resolveNaturalDates,
};
