export type AttendanceCorrection = {
  status: "Pending" | "Approved" | "Rejected";
  kind: "Punch Correction" | "Half Day";
  morningIn: string | null;
  morningOut: string | null;
  afternoonIn: string | null;
  afternoonOut: string | null;
  reason: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
};

type CorrectionPunches = Pick<AttendanceCorrection, "morningIn" | "morningOut" | "afternoonIn" | "afternoonOut">;

export function inferAttendanceCorrectionKind(flags: readonly string[], punches: CorrectionPunches): AttendanceCorrection["kind"] {
  const morningOnly = Boolean(punches.morningIn && punches.morningOut && !punches.afternoonIn && !punches.afternoonOut);
  const afternoonOnly = Boolean(!punches.morningIn && !punches.morningOut && punches.afternoonIn && punches.afternoonOut);
  return flags.includes("POSSIBLE_HALF_DAY") && (morningOnly || afternoonOnly) ? "Half Day" : "Punch Correction";
}

export function parseAttendanceCorrection(value: unknown): AttendanceCorrection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const correction = value as Partial<AttendanceCorrection>;
  if (correction.status !== "Pending" && correction.status !== "Approved" && correction.status !== "Rejected") return null;
  if (correction.kind !== "Punch Correction" && correction.kind !== "Half Day") return null;
  if (typeof correction.reason !== "string" || typeof correction.submittedAt !== "string") return null;
  for (const key of ["morningIn", "morningOut", "afternoonIn", "afternoonOut"] as const) {
    if (correction[key] !== null && typeof correction[key] !== "string") return null;
  }
  return correction as AttendanceCorrection;
}
