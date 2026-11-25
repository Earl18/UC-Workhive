"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateShort, formatTime12Hour } from "@/components/shared/helpers";
import { AttendanceCorrectionTimeField } from "@/components/shared/attendance-correction-time-field";
import { ValidationFilterDateField } from "@/components/shared/validation-filter-date-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { inferAttendanceCorrectionKind, type AttendanceCorrection } from "@/lib/attendance-correction";
import type { AttendanceValidationFlag } from "@/lib/types";
import { AlertTriangle, Clock3, Filter, Loader2, Search } from "lucide-react";

type RecordRow = {
  id: string; date: string; day: string;
  morningIn: string | null; morningOut: string | null; afternoonIn: string | null; afternoonOut: string | null;
  validationFlags: AttendanceValidationFlag[]; validationStatus: string; correction: AttendanceCorrection | null;
};
type PunchKey = "morningIn" | "morningOut" | "afternoonIn" | "afternoonOut";
type Draft = { punches: Record<PunchKey, string> };
const PUNCHES: Array<{ key: PunchKey; label: string }> = [
  { key: "morningIn", label: "AM In" }, { key: "morningOut", label: "AM Out" },
  { key: "afternoonIn", label: "PM In" }, { key: "afternoonOut", label: "PM Out" },
];

function issueLabel(record: RecordRow) {
  return record.validationFlags.includes("POSSIBLE_HALF_DAY") || record.correction?.kind === "Half Day" ? "Possible half day" : "Incomplete punches";
}

function canPropose(record: RecordRow) {
  return record.validationFlags.length > 0 && record.validationStatus !== "Resolved" && record.correction?.status !== "Pending";
}

function draftError(record: RecordRow, draft: Draft | undefined) {
  if (!draft) return "Missing proposal";
  const kind = inferAttendanceCorrectionKind(record.validationFlags, draft.punches);
  if (kind === "Punch Correction" && !PUNCHES.some(({ key }) => (draft.punches[key] || null) !== record[key])) return "Change or add at least one punch";
  const { morningIn, morningOut, afternoonIn, afternoonOut } = draft.punches;
  if (morningIn && morningIn >= "12:00") return "AM In must be an AM time";
  if (afternoonIn && afternoonIn < "12:00") return "PM In must be a PM time";
  if (afternoonOut && afternoonOut < "12:00") return "PM Out must be a PM time";
  const orderedPunches = PUNCHES.map(({ key }) => draft.punches[key]).filter(Boolean);
  if (orderedPunches.some((time, index) => index > 0 && orderedPunches[index - 1] >= time)) return "Punch times must be in order";
  return null;
}

async function sendCorrection(id: string, reason: string, punches: Record<PunchKey, string>) {
  const response = await fetch("/api/employee/attendance/validation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, reason, ...Object.fromEntries(PUNCHES.map(({ key }) => [key, punches[key] || null])) }),
  });
  const raw = await response.text();
  type CorrectionResponse = { error?: string; correction?: { status?: string } };
  let payload: CorrectionResponse | null = null;
  if (raw) {
    try { payload = JSON.parse(raw) as CorrectionResponse; } catch { /* An upstream error may not be JSON. */ }
  }
  if (response.ok && payload?.correction?.status === "Pending") return;

  // A connection can close after the correction is saved but before its response arrives.
  if (!payload?.error) {
    try {
      const verification = await fetch("/api/employee/attendance/validation", { cache: "no-store" });
      if (verification.ok) {
        const result = (await verification.json()) as { records?: RecordRow[] };
        if (result.records?.some((record) => record.id === id && record.correction?.status === "Pending")) return;
      }
    } catch { /* Use the original response below. */ }
  }
  throw new Error(payload?.error ?? `The attendance server returned ${response.status} without a confirmed correction. Please try again.`);
}

export function AttendanceValidationPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<RecordRow | null>(null);
  const [punches, setPunches] = useState<Record<PunchKey, string>>({ morningIn: "", morningOut: "", afternoonIn: "", afternoonOut: "" });
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [issueFilter, setIssueFilter] = useState("all");
  const [date, setDate] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [bulkReason, setBulkReason] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const query = useQuery({
    queryKey: ["employee-attendance-validation"],
    queryFn: async () => {
      const response = await fetch("/api/employee/attendance/validation", { cache: "no-store" });
      const payload = (await response.json()) as { records?: RecordRow[]; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Unable to load attendance issues.");
      return payload.records ?? [];
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const submit = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Select an attendance record.");
      await sendCorrection(selected.id, reason, punches);
    },
    onSuccess: () => {
      setSelected(null);
      void queryClient.invalidateQueries({ queryKey: ["employee-attendance-validation"] });
      void queryClient.invalidateQueries({ queryKey: ["employee-attendance-history"] });
      toast({ title: "Correction sent to HR", description: "Your recorded punches will change only if HR approves the proposal." });
    },
    onError: (error) => toast({ title: "Unable to submit correction", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" }),
  });

  function openCorrection(record: RecordRow) {
    setSelected(record);
    setPunches({ morningIn: record.morningIn ?? "", morningOut: record.morningOut ?? "", afternoonIn: record.afternoonIn ?? "", afternoonOut: record.afternoonOut ?? "" });
    setReason("");
  }

  const bulkSubmit = useMutation({
    mutationFn: async () => {
      const results = { successes: [] as string[], failures: [] as string[] };
      for (const record of records.filter((item) => selectedIds.includes(item.id) && canPropose(item))) {
        const draft = drafts[record.id];
        try {
          await sendCorrection(record.id, bulkReason, draft.punches);
          results.successes.push(record.id);
        } catch (error) {
          results.failures.push(`${formatDateShort(record.date)}: ${error instanceof Error ? error.message : "Unable to submit correction."}`);
        }
      }
      return results;
    },
    onSuccess: ({ successes, failures }) => {
      setSelectedIds((current) => current.filter((id) => !successes.includes(id)));
      if (successes.length) {
        void queryClient.invalidateQueries({ queryKey: ["employee-attendance-validation"] });
        void queryClient.invalidateQueries({ queryKey: ["employee-attendance-history"] });
        toast({ title: `${successes.length} correction${successes.length === 1 ? "" : "s"} sent to HR`, description: "Attendance changes only after HR approval." });
      }
      if (failures.length) toast({ title: `${failures.length} proposal${failures.length === 1 ? "" : "s"} could not be sent`, description: failures[0], variant: "destructive" });
      if (!failures.length) setBulkOpen(false);
    },
  });

  function openBulk() {
    const selectedRecords = records.filter((record) => selectedIds.includes(record.id) && canPropose(record));
    setDrafts(Object.fromEntries(selectedRecords.map((record) => [record.id, {
      punches: { morningIn: record.morningIn ?? "", morningOut: record.morningOut ?? "", afternoonIn: record.afternoonIn ?? "", afternoonOut: record.afternoonOut ?? "" },
    } satisfies Draft])));
    setBulkReason("");
    setBulkOpen(true);
  }

  function changeFilter(change: () => void) { change(); setSelectedIds([]); setPage(1); }

  const records = query.data ?? [];
  const filteredRecords = useMemo(() => records.filter((record) => {
    const term = search.trim().toLowerCase();
    if (term && ![record.date, formatDateShort(record.date), record.day, issueLabel(record), record.correction?.status ?? "", record.correction?.reviewNote ?? ""].some((value) => value.toLowerCase().includes(term))) return false;
    if (issueFilter === "incomplete" && !record.validationFlags.some((flag) => flag !== "POSSIBLE_HALF_DAY") && record.correction?.kind !== "Punch Correction") return false;
    if (issueFilter === "half-day" && !record.validationFlags.includes("POSSIBLE_HALF_DAY") && record.correction?.kind !== "Half Day") return false;
    if (issueFilter === "awaiting" && record.correction?.status !== "Pending") return false;
    if (issueFilter === "rejected" && record.correction?.status !== "Rejected") return false;
    if (date && record.date !== date) return false;
    if (!date && dateFrom && dateTo && (record.date < dateFrom || record.date > dateTo)) return false;
    return true;
  }), [records, search, issueFilter, date, dateFrom, dateTo]);
  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const visibleRecords = filteredRecords.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selectableIds = visibleRecords.filter(canPropose).map((record) => record.id);
  const selectedVisible = selectableIds.filter((id) => selectedIds.includes(id));
  const bulkRecords = records.filter((record) => selectedIds.includes(record.id) && canPropose(record));
  const bulkReady = bulkReason.trim().length >= 10 && bulkRecords.length > 0 && bulkRecords.every((record) => !draftError(record, drafts[record.id]));
  const singleError = selected ? draftError(selected, { punches }) : null;
  const needsAction = records.filter(canPropose);
  const awaitingHr = records.filter((record) => record.correction?.status === "Pending");
  const recentDecisions = records.filter((record) => record.correction?.status === "Approved" || record.correction?.status === "Rejected");

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div><h1 className="text-2xl font-bold">Attendance Validation</h1><p className="text-sm text-muted-foreground">Complete your missing punches or explain a possible half day. HR reviews your proposal before attendance is updated.</p></div>
      <div className="grid grid-cols-2 gap-3">
        <Card className="border-amber-300"><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">Needs your response</p><p className="mt-1 text-2xl font-semibold">{needsAction.length}</p></div><span className="rounded-lg bg-muted p-2"><AlertTriangle className="h-4 w-4 text-amber-600" /></span></CardContent></Card>
        <Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">Awaiting HR review</p><p className="mt-1 text-2xl font-semibold">{awaitingHr.length}</p></div><span className="rounded-lg bg-muted p-2"><Clock3 className="h-4 w-4 text-primary" /></span></CardContent></Card>
      </div>
      <Card><CardContent className="space-y-4 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1"><Label htmlFor="employee-validation-search" className="text-sm font-medium">Search</Label><div className="relative mt-2"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input id="employee-validation-search" value={search} onChange={(event) => changeFilter(() => setSearch(event.target.value))} placeholder="Search issue, day, or date..." className="pl-10" /></div></div>
          <Badge variant="outline" className="h-10 min-w-[7.5rem] shrink-0 justify-center border-primary/40 px-5 text-sm text-primary">{filteredRecords.length} items</Badge>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Issues</Label><Select value={issueFilter} onValueChange={(value) => changeFilter(() => setIssueFilter(value))}><SelectTrigger className="h-10 w-full"><span className="flex items-center gap-2"><Filter className="h-4 w-4 text-muted-foreground" /><SelectValue /></span></SelectTrigger><SelectContent><SelectItem value="all">All issues</SelectItem><SelectItem value="incomplete">Incomplete punches</SelectItem><SelectItem value="half-day">Possible half day</SelectItem><SelectItem value="awaiting">Awaiting HR review</SelectItem><SelectItem value="rejected">Rejected proposals</SelectItem></SelectContent></Select></div>
          <ValidationFilterDateField label="Date" value={date} onChange={(value) => changeFilter(() => { setDate(value); if (value) { setDateFrom(""); setDateTo(""); } })} />
          <ValidationFilterDateField label="Date From" value={dateFrom} onChange={(value) => changeFilter(() => { setDateFrom(value); if (!value) setDateTo(""); else { setDate(""); if (dateTo && value > dateTo) setDateTo(""); } })} />
          <ValidationFilterDateField label="Date To" value={dateTo} onChange={(value) => changeFilter(() => { setDateTo(value); if (!value) setDateFrom(""); else { setDate(""); if (dateFrom && value < dateFrom) setDateFrom(""); } })} />
        </div>
      </CardContent></Card>
      <Card>
        <CardHeader className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between"><div className="min-w-0 flex-1"><CardTitle className="text-base">Attendance Validation Queue</CardTitle><CardDescription>Only your incomplete punches, possible half days, and HR decisions appear here.</CardDescription></div><div className="flex shrink-0 justify-end md:pl-4"><Button variant="outline" onClick={openBulk} disabled={selectedIds.length === 0}>Bulk Propose Selected ({selectedIds.length})</Button></div></CardHeader>
        <CardContent>
          {query.isLoading ? <p className="text-sm text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading attendance issues...</p> : null}
          {query.error ? <p className="text-sm text-destructive">{query.error instanceof Error ? query.error.message : "Unable to load attendance issues."}</p> : null}
          {!query.isLoading && !query.error ? <div className="max-h-[40rem] overflow-auto rounded-lg border border-border"><Table className="w-full min-w-[1050px] table-fixed"><TableHeader className="sticky top-0 z-10 bg-card"><TableRow>
            <TableHead className="w-12 text-center"><Checkbox checked={selectableIds.length > 0 && selectedVisible.length === selectableIds.length ? true : selectedVisible.length > 0 ? "indeterminate" : false} onCheckedChange={(checked) => setSelectedIds((current) => checked === true ? [...new Set([...current, ...selectableIds])] : current.filter((id) => !selectableIds.includes(id)))} disabled={selectableIds.length === 0} aria-label="Select all visible attendance issues" className="mx-auto" /></TableHead>
            <TableHead className="w-[9%]">Date</TableHead><TableHead className="w-[6%]">Day</TableHead>{PUNCHES.map(({ key, label }) => <TableHead key={key} className="w-[9%] text-center">{label}</TableHead>)}<TableHead className="w-[20%]">Issues</TableHead><TableHead className="w-[14%] text-center">Status</TableHead><TableHead className="w-[15%] text-right">Action</TableHead>
          </TableRow></TableHeader><TableBody>
            {visibleRecords.map((record) => <TableRow key={record.id} className={record.correction?.status === "Pending" ? "bg-amber-500/5" : undefined}>
              <TableCell className="px-3 text-center"><Checkbox checked={selectedIds.includes(record.id)} onCheckedChange={(checked) => setSelectedIds((current) => checked ? [...new Set([...current, record.id])] : current.filter((id) => id !== record.id))} disabled={!canPropose(record)} aria-label={`Select ${formatDateShort(record.date)} attendance issue`} className="mx-auto" /></TableCell>
              <TableCell className="whitespace-nowrap text-xs font-medium">{formatDateShort(record.date)}</TableCell><TableCell className="text-xs text-muted-foreground">{record.day}</TableCell>{PUNCHES.map(({ key }) => <TableCell key={key} className="whitespace-nowrap text-center text-xs">{formatTime12Hour(record[key])}</TableCell>)}
              <TableCell><Badge variant="outline" className="border-amber-400/40 bg-amber-50 text-amber-700">{record.validationFlags.length ? issueLabel(record) : record.correction?.kind ?? "Reviewed"}</Badge></TableCell>
              <TableCell className="text-center"><div className="flex flex-col items-center gap-1">{record.correction?.status === "Pending" ? <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700">Awaiting HR</Badge> : record.correction?.status === "Approved" ? <Badge variant="outline" className="border-green-300 bg-green-50 text-green-700">{record.validationStatus === "Resolved" ? "Validated" : "Other issues pending"}</Badge> : record.correction?.status === "Rejected" ? <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700">Rejected</Badge> : <Badge variant="outline">Needs correction</Badge>}{record.correction?.reviewNote ? <span className="max-w-40 text-xs text-muted-foreground">{record.correction.reviewNote}</span> : null}</div></TableCell>
              <TableCell className="text-right">{canPropose(record) ? <Button size="sm" variant="outline" onClick={() => openCorrection(record)}>{record.correction?.status === "Rejected" ? "Resubmit" : "Propose correction"}</Button> : null}</TableCell>
            </TableRow>)}
            {visibleRecords.length === 0 ? <TableRow><TableCell colSpan={10} className="py-12 text-center text-muted-foreground">No attendance items matched the selected filters.</TableCell></TableRow> : null}
          </TableBody></Table></div> : null}
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-muted-foreground">{filteredRecords.length} of {records.length} records</p><div className="flex items-center gap-2"><Label className="text-xs text-muted-foreground">Rows</Label><Select value={String(pageSize)} onValueChange={(value) => { setPageSize(Number(value)); setPage(1); setSelectedIds([]); }}><SelectTrigger className="h-9 w-[88px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="25">25</SelectItem><SelectItem value="50">50</SelectItem><SelectItem value="100">100</SelectItem></SelectContent></Select><Button size="sm" variant="outline" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</Button><span className="text-xs text-muted-foreground">{currentPage} / {totalPages}</span><Button size="sm" variant="outline" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Next</Button></div></div>
          {recentDecisions.length > 0 ? <p className="mt-3 text-xs text-muted-foreground">HR decisions remain visible here. Rejected proposals keep the original attendance unchanged.</p> : null}
        </CardContent>
      </Card>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open && !submit.isPending) setSelected(null); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>Propose attendance correction</DialogTitle><DialogDescription>{selected ? `${formatDateShort(selected.date)} · ${issueLabel(selected)}` : ""}. Edit any incorrect punch, add missing times, and explain the correction for HR. Recorded attendance changes only after HR approval.</DialogDescription></DialogHeader>
          {selected ? <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">{PUNCHES.map(({ key, label }) => <AttendanceCorrectionTimeField key={key} id={`correction-${key}`} label={label} field={key} value={punches[key]} recorded={selected[key]} onChange={(value) => setPunches((current) => ({ ...current, [key]: value }))} />)}</div>
            {singleError ? <p className="text-xs text-destructive">{singleError}</p> : null}
            <div className="space-y-1.5"><Label htmlFor="correction-reason">Explanation for HR</Label><Textarea id="correction-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} placeholder="Explain what happened and why these times are accurate" /><p className="text-xs text-muted-foreground">At least 10 characters. Attendance stays pending until HR approves.</p></div>
          </div> : null}
          <DialogFooter><Button variant="outline" onClick={() => setSelected(null)} disabled={submit.isPending}>Cancel</Button><Button onClick={() => submit.mutate()} disabled={submit.isPending || reason.trim().length < 10 || Boolean(singleError)}>{submit.isPending ? "Submitting..." : "Send to HR"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={bulkOpen} onOpenChange={(open) => { if (!bulkSubmit.isPending) setBulkOpen(open); }}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>Bulk propose attendance corrections</DialogTitle><DialogDescription>Edit incorrect punches, add missing times, or confirm a half day. HR reviews every proposal before attendance is updated.</DialogDescription></DialogHeader>
          <div className="space-y-4">{bulkRecords.map((record) => { const draft = drafts[record.id]; if (!draft) return null; const error = draftError(record, draft); return <div key={record.id} className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{formatDateShort(record.date)} · {record.day}</p><Badge variant="outline">{issueLabel(record)}</Badge></div>
            <div className="grid gap-3 sm:grid-cols-4">{PUNCHES.map(({ key, label }) => <AttendanceCorrectionTimeField key={key} id={`bulk-${record.id}-${key}`} label={label} field={key} value={draft.punches[key]} recorded={record[key]} onChange={(value) => setDrafts((current) => ({ ...current, [record.id]: { ...draft, punches: { ...draft.punches, [key]: value } } }))} />)}</div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>; })}</div>
          <div className="space-y-1.5"><Label htmlFor="bulk-correction-reason">Explanation for HR</Label><Textarea id="bulk-correction-reason" value={bulkReason} onChange={(event) => setBulkReason(event.target.value)} maxLength={1000} placeholder="Explain what happened and why these times are accurate" /><p className="text-xs text-muted-foreground">At least 10 characters. This explanation applies to every selected record.</p></div>
          <DialogFooter><Button variant="outline" onClick={() => setBulkOpen(false)} disabled={bulkSubmit.isPending}>Cancel</Button><Button onClick={() => bulkSubmit.mutate()} disabled={bulkSubmit.isPending || !bulkReady}>{bulkSubmit.isPending ? "Submitting..." : `Send ${bulkRecords.length} to HR`}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
