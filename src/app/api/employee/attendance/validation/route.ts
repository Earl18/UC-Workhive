import { NextRequest, NextResponse } from "next/server";
import { format } from "date-fns";
import { Prisma } from "@prisma/client";
import { requireAuthenticated } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { getEmployeeMasterRecordForUser } from "@/lib/hr-data";
import { invalidateAttendanceMetadataCache } from "@/lib/attendance-data";
import { inferAttendanceCorrectionKind, parseAttendanceCorrection } from "@/lib/attendance-correction";
import type { AttendanceValidationFlag } from "@/lib/types";

const PUNCH_FLAGS = new Set<AttendanceValidationFlag>([
  "MISSING_MORNING_IN", "MISSING_LUNCH_OUT", "MISSING_AFTERNOON_IN",
  "ONLY_TIME_IN", "ONLY_TIME_OUT", "INCOMPLETE_PUNCHES",
]);
const TIME_FIELDS = ["morningIn", "morningOut", "afternoonIn", "afternoonOut"] as const;
type TimeField = (typeof TIME_FIELDS)[number];

function employeeOnly(request: NextRequest) {
  const auth = requireAuthenticated(request);
  if (auth.response) return { response: auth.response, user: null };
  if (auth.user.role !== "employee") return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }), user: null };
  return { response: null, user: auth.user };
}

function flagsFromJson(value: unknown): AttendanceValidationFlag[] {
  return Array.isArray(value) ? value.filter((entry): entry is AttendanceValidationFlag => typeof entry === "string") : [];
}

function validTime(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value));
}

export async function GET(request: NextRequest) {
  const auth = employeeOnly(request);
  if (auth.response) return auth.response;
  const employee = await getEmployeeMasterRecordForUser(auth.user!);
  if (!employee) return NextResponse.json({ error: "No employee record found." }, { status: 404 });

  const rows = await db.$queryRaw<Array<{
    id: string; workDate: Date; dayName: string; morningIn: string | null; morningOut: string | null;
    afternoonIn: string | null; afternoonOut: string | null; validationFlags: Prisma.JsonValue;
    validationStatus: string; employeeCorrection: Prisma.JsonValue | null;
  }>>(Prisma.sql`
    SELECT a."id", a."workDate", a."dayName", a."morningIn", a."morningOut",
      a."afternoonIn", a."afternoonOut", a."validationFlags", a."validationStatus", a."employeeCorrection"
    FROM "AttendanceLog" a
    WHERE a."employeeId" = ${employee.id} AND a."deletedAt" IS NULL
      AND (a."employeeCorrection" IS NOT NULL OR EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(COALESCE(a."validationFlags", '[]'::jsonb)) flag(value)
        WHERE flag.value IN ('MISSING_MORNING_IN', 'MISSING_LUNCH_OUT', 'MISSING_AFTERNOON_IN',
          'ONLY_TIME_IN', 'ONLY_TIME_OUT', 'INCOMPLETE_PUNCHES', 'POSSIBLE_HALF_DAY')
      ))
    ORDER BY a."workDate" DESC
  `);

  return NextResponse.json({
    records: rows.map((row) => ({
      id: row.id,
      date: format(row.workDate, "yyyy-MM-dd"),
      day: row.dayName,
      morningIn: row.morningIn,
      morningOut: row.morningOut,
      afternoonIn: row.afternoonIn,
      afternoonOut: row.afternoonOut,
      validationFlags: flagsFromJson(row.validationFlags).filter((flag) => PUNCH_FLAGS.has(flag) || flag === "POSSIBLE_HALF_DAY"),
      validationStatus: row.validationStatus,
      correction: parseAttendanceCorrection(row.employeeCorrection),
    })),
  }, { headers: { "Cache-Control": "no-store" } });
}

async function submitAttendanceCorrection(request: NextRequest) {
  const auth = employeeOnly(request);
  if (auth.response) return auth.response;
  const employee = await getEmployeeMasterRecordForUser(auth.user!);
  if (!employee) return NextResponse.json({ error: "No employee record found." }, { status: 404 });

  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (typeof body.id !== "string" || !body.id) return NextResponse.json({ error: "Attendance record is required." }, { status: 400 });
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 10 || reason.length > 1000) return NextResponse.json({ error: "Explain the correction in 10 to 1000 characters." }, { status: 400 });
  if (!TIME_FIELDS.every((field) => validTime(body[field]))) return NextResponse.json({ error: "Enter valid 24-hour punch times (HH:mm)." }, { status: 400 });

  const record = await db.attendanceLog.findFirst({
    where: { id: body.id, employeeId: employee.id, deletedAt: null },
    select: { id: true, morningIn: true, morningOut: true, afternoonIn: true, afternoonOut: true, validationFlags: true, employeeCorrection: true, validationStatus: true },
  });
  if (!record) return NextResponse.json({ error: "Attendance record not found." }, { status: 404 });
  const flags = flagsFromJson(record.validationFlags);
  if (record.validationStatus === "Resolved" || !flags.some((flag) => PUNCH_FLAGS.has(flag) || flag === "POSSIBLE_HALF_DAY")) {
    return NextResponse.json({ error: "This record has no eligible attendance issue to correct." }, { status: 400 });
  }
  if (parseAttendanceCorrection(record.employeeCorrection)?.status === "Pending") return NextResponse.json({ error: "A correction is already waiting for HR review." }, { status: 409 });

  const proposed = Object.fromEntries(TIME_FIELDS.map((field) => [field, body[field]])) as Record<TimeField, string | null>;
  const kind = inferAttendanceCorrectionKind(flags, proposed);
  if (proposed.morningIn && proposed.morningIn >= "12:00") return NextResponse.json({ error: "AM In must be an AM time." }, { status: 400 });
  if (proposed.afternoonIn && proposed.afternoonIn < "12:00") return NextResponse.json({ error: "PM In must be a PM time." }, { status: 400 });
  if (proposed.afternoonOut && proposed.afternoonOut < "12:00") return NextResponse.json({ error: "PM Out must be a PM time." }, { status: 400 });
  if (kind === "Punch Correction" && !TIME_FIELDS.some((field) => proposed[field] !== record[field])) {
    return NextResponse.json({ error: "Change or add at least one punch." }, { status: 400 });
  }
  const orderedPunches = TIME_FIELDS.map((field) => proposed[field]).filter((time): time is string => Boolean(time));
  if (orderedPunches.some((time, index) => index > 0 && orderedPunches[index - 1] >= time)) {
    return NextResponse.json({ error: "Punch times must be in chronological order." }, { status: 400 });
  }
  if (kind === "Half Day" && !((proposed.morningIn && proposed.morningOut) || (proposed.afternoonIn && proposed.afternoonOut))) {
    return NextResponse.json({ error: "A half-day proposal needs a complete AM or PM punch pair." }, { status: 400 });
  }

  const correction = { ...proposed, kind, reason, status: "Pending", submittedAt: new Date().toISOString() };
  const changed = await db.$executeRaw(Prisma.sql`
    UPDATE "AttendanceLog" a SET
      "employeeCorrection" = CAST(${JSON.stringify(correction)} AS jsonb),
      "validationFlags" = CASE WHEN COALESCE(a."validationFlags", '[]'::jsonb) @> '["EMPLOYEE_CORRECTION_REVIEW"]'::jsonb
        THEN a."validationFlags" ELSE COALESCE(a."validationFlags", '[]'::jsonb) || '["EMPLOYEE_CORRECTION_REVIEW"]'::jsonb END,
      "requiresValidation" = TRUE, "validationStatus" = 'Pending',
      "validationResolvedBy" = NULL, "validationResolvedAt" = NULL, "validationResolutionNote" = NULL,
      "updatedAt" = NOW()
    WHERE a."id" = ${record.id} AND a."employeeId" = ${employee.id} AND a."deletedAt" IS NULL
      AND a."validationStatus" <> 'Resolved'
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(COALESCE(a."validationFlags", '[]'::jsonb)) flag(value)
        WHERE flag.value IN ('MISSING_MORNING_IN', 'MISSING_LUNCH_OUT', 'MISSING_AFTERNOON_IN',
          'ONLY_TIME_IN', 'ONLY_TIME_OUT', 'INCOMPLETE_PUNCHES', 'POSSIBLE_HALF_DAY')
      )
      AND COALESCE(a."employeeCorrection"->>'status', '') <> 'Pending'
  `);
  if (changed === 0) return NextResponse.json({ error: "Attendance changed while you were submitting. Reload and try again." }, { status: 409 });
  invalidateAttendanceMetadataCache();
  return NextResponse.json({ correction }, { status: 201 });
}

export async function POST(request: NextRequest) {
  try {
    return await submitAttendanceCorrection(request);
  } catch (error) {
    console.error("Employee attendance correction submission failed", error);
    return NextResponse.json({
      error: process.env.NODE_ENV === "development" && error instanceof Error
        ? error.message
        : "The attendance server could not submit this correction. Please try again.",
    }, { status: 500 });
  }
}
