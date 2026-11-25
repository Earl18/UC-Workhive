ALTER TABLE "AttendanceLog" ADD COLUMN IF NOT EXISTS "employeeCorrection" JSONB;

CREATE INDEX IF NOT EXISTS "AttendanceLog_employeeCorrection_status_idx"
  ON "AttendanceLog" (("employeeCorrection"->>'status'));
