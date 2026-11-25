"use client";

import { useState } from "react";
import { Clock3 } from "lucide-react";
import { formatTime12Hour } from "@/components/shared/helpers";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Period = "AM" | "PM";
type PunchField = "morningIn" | "morningOut" | "afternoonIn" | "afternoonOut";
const HOURS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0"));
const PRESETS: Record<PunchField, string[]> = {
  morningIn: ["08:00", "07:58", "08:20", "08:35"],
  morningOut: ["12:00", "11:45", "12:05", "12:15"],
  afternoonIn: ["13:00", "12:45", "13:02", "13:30"],
  afternoonOut: ["17:00", "15:45", "18:00"],
};

export function AttendanceCorrectionTimeField({ id, label, field, value, recorded, onChange }: {
  id: string;
  label: string;
  field: PunchField;
  value: string;
  recorded: string | null;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [emptyPeriod, setEmptyPeriod] = useState<Period>("AM");
  const allowedPeriods: Period[] = field === "morningIn" ? ["AM"] : field === "morningOut" ? ["AM", "PM"] : ["PM"];
  const currentPeriod: Period = value && Number(value.slice(0, 2)) >= 12 ? "PM" : "AM";
  const validPeriod = !value || allowedPeriods.includes(currentPeriod);
  const hour = value && validPeriod ? String(Number(value.slice(0, 2)) % 12 || 12).padStart(2, "0") : "";
  const minute = value && validPeriod ? value.slice(3, 5) : "";
  const period = allowedPeriods.length === 1 ? allowedPeriods[0] : value ? currentPeriod : emptyPeriod;

  function setTime(nextHour: string, nextMinute: string, nextPeriod: Period) {
    if (!nextHour) { onChange(""); return; }
    const hour24 = Number(nextHour) % 12 + (nextPeriod === "PM" ? 12 : 0);
    onChange(`${String(hour24).padStart(2, "0")}:${nextMinute || "00"}`);
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" className={`h-10 w-full justify-between rounded-md border-input bg-background px-3 text-left font-normal shadow-xs hover:bg-background ${value ? "" : "text-muted-foreground"}`}>
            <span>{value ? formatTime12Hour(value) : "--:-- --"}</span>
            <Clock3 className="h-4 w-4 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="mt-2 w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-xl border border-primary/10 p-0 shadow-lg" align="start" side="bottom" sideOffset={6} avoidCollisions={false}>
          <div className="border-b border-border/60 px-3 pb-3 pt-4">
            <div className="text-sm font-semibold text-foreground">{label}</div>
            <div className="mt-1 text-xs text-muted-foreground">{allowedPeriods.length === 1 ? `Choose an ${allowedPeriods[0]} time or a quick time below.` : "Choose an AM or PM time, or a quick time below."}</div>
          </div>
          <div className="space-y-3 px-3 pb-4 pt-4">
            <div className="flex h-11 items-center justify-between rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground">
              <span>{value ? formatTime12Hour(value) : "--:-- --"}</span><Clock3 className="h-4 w-4 text-muted-foreground" />
            </div>
            {value && !validPeriod ? <p className="text-xs text-destructive">Select a {allowedPeriods[0]} time to replace this value.</p> : null}
            <div className="grid grid-cols-2 gap-2">
              <Select value={hour} onValueChange={(nextHour) => setTime(nextHour, minute || "00", period)}>
                <SelectTrigger className="h-9 w-full rounded-lg border-input bg-background px-3 font-medium"><SelectValue placeholder="HH" /></SelectTrigger>
                <SelectContent className="max-h-72 min-w-0">{HOURS.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={minute} onValueChange={(nextMinute) => setTime(hour || "12", nextMinute, period)}>
                <SelectTrigger className="h-9 w-full rounded-lg border-input bg-background px-3 font-medium"><SelectValue placeholder="MM" /></SelectTrigger>
                <SelectContent className="max-h-72 min-w-0">{MINUTES.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {allowedPeriods.length > 1 ? <div className="grid grid-cols-2 gap-2"><Button type="button" variant={period === "AM" ? "secondary" : "outline"} className="h-9 rounded-lg" onClick={() => { setEmptyPeriod("AM"); if (hour) setTime(hour, minute || "00", "AM"); }}>AM</Button><Button type="button" variant={period === "PM" ? "secondary" : "outline"} className="h-9 rounded-lg" onClick={() => { setEmptyPeriod("PM"); if (hour) setTime(hour, minute || "00", "PM"); }}>PM</Button></div> : null}
            <div className="grid grid-cols-2 gap-2">{PRESETS[field].map((preset) => <Button key={preset} type="button" variant={value === preset ? "secondary" : "outline"} className="h-9 justify-center rounded-lg" onClick={() => { onChange(preset); setOpen(false); }}>{formatTime12Hour(preset)}</Button>)}</div>
            <div className="flex justify-between gap-2"><Button type="button" variant="ghost" className="h-9 rounded-lg px-2 text-muted-foreground" onClick={() => onChange("")}>Clear</Button><Button type="button" className="h-9 rounded-lg px-3" onClick={() => setOpen(false)}>Done</Button></div>
          </div>
        </PopoverContent>
      </Popover>
      {recorded ? <p className="text-xs text-muted-foreground">Recorded: {formatTime12Hour(recorded)}</p> : null}
    </div>
  );
}
