"use client";

import { useState } from "react";
import { format } from "date-fns";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const MONTH_OPTIONS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const MIN_PICKER_YEAR = 2000;

export function ValidationFilterDateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const parsedDate = value ? new Date(`${value}T00:00:00`) : undefined;
  const isValidDate = parsedDate instanceof Date && !Number.isNaN(parsedDate.getTime());
  const [displayMonth, setDisplayMonth] = useState<Date>(isValidDate ? parsedDate : new Date());
  const [monthOpen, setMonthOpen] = useState(false);
  const [yearOpen, setYearOpen] = useState(false);
  const years = Array.from({ length: new Date().getFullYear() - MIN_PICKER_YEAR + 1 }, (_, index) => new Date().getFullYear() - index);

  function moveMonth(direction: -1 | 1) {
    setDisplayMonth((current) => new Date(current.getFullYear(), current.getMonth() + direction, 1));
  }

  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className={cn("h-10 w-full justify-between rounded-md border-input bg-background px-3 text-left font-normal shadow-xs hover:bg-background", !isValidDate && "text-muted-foreground")}>
            <span>{isValidDate && parsedDate ? format(parsedDate, "MMMM d, yyyy") : `Select ${label.toLowerCase()}`}</span>
            <CalendarDays className="h-4 w-4 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="mt-2 w-auto overflow-hidden rounded-xl border border-primary/10 p-0 shadow-lg" align="start" side="bottom" sideOffset={6} avoidCollisions={false}>
          <div className="border-b border-border/60 px-3 pb-3 pt-4">
            <div className="relative flex items-center justify-center px-8">
              <Button type="button" variant="ghost" size="icon" className="absolute left-0 size-8 rounded-lg" onClick={() => moveMonth(-1)}><ChevronLeft className="h-4 w-4" /></Button>
              <div className="flex items-center justify-center gap-2.5">
                <Popover open={monthOpen} onOpenChange={setMonthOpen}>
                  <PopoverTrigger asChild><Button type="button" variant="outline" className="h-9 min-w-[6.75rem] justify-between rounded-lg border-input bg-background px-3 font-medium"><span>{MONTH_OPTIONS[displayMonth.getMonth()]}</span><ChevronDown className="h-4 w-4 text-muted-foreground" /></Button></PopoverTrigger>
                  <PopoverContent className="w-44 p-1" align="start" side="bottom" sideOffset={6} avoidCollisions={false}>
                    <div className="max-h-72 overflow-y-auto pr-1"><div className="grid gap-1">{MONTH_OPTIONS.map((monthName, index) => <Button key={monthName} type="button" variant={index === displayMonth.getMonth() ? "secondary" : "ghost"} className="h-9 justify-start rounded-md px-3" onClick={() => { setDisplayMonth((current) => new Date(current.getFullYear(), index, 1)); setMonthOpen(false); }}>{monthName}</Button>)}</div></div>
                  </PopoverContent>
                </Popover>
                <Popover open={yearOpen} onOpenChange={setYearOpen}>
                  <PopoverTrigger asChild><Button type="button" variant="outline" className="h-9 min-w-[5.75rem] justify-between rounded-lg border-input bg-background px-3 font-medium"><span>{displayMonth.getFullYear()}</span><ChevronDown className="h-4 w-4 text-muted-foreground" /></Button></PopoverTrigger>
                  <PopoverContent className="max-h-72 w-28 overflow-y-auto p-1" align="start" side="bottom" sideOffset={6} avoidCollisions={false}>
                    <div className="grid gap-1">{years.map((year) => <Button key={year} type="button" variant={year === displayMonth.getFullYear() ? "secondary" : "ghost"} className="h-9 justify-start rounded-md px-3" onClick={() => { setDisplayMonth((current) => new Date(year, current.getMonth(), 1)); setYearOpen(false); }}>{year}</Button>)}</div>
                  </PopoverContent>
                </Popover>
              </div>
              <Button type="button" variant="ghost" size="icon" className="absolute right-0 size-8 rounded-lg" onClick={() => moveMonth(1)}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
          <Calendar mode="single" month={displayMonth} onMonthChange={setDisplayMonth} selected={isValidDate ? parsedDate : undefined} onSelect={(selectedDate) => { if (selectedDate) { setDisplayMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1)); onChange(format(selectedDate, "yyyy-MM-dd")); } }} hideNavigation className="flex justify-center px-4 pb-4 pt-4" classNames={{ root: "mx-auto w-fit", months: "w-fit", month: "w-fit gap-3", month_caption: "hidden", table: "w-full table-fixed border-collapse", weekdays: "grid grid-cols-7", week: "grid grid-cols-7 mt-2", weekday: "text-center text-[0.8rem] font-normal text-muted-foreground", day: "relative p-0 text-center" }} initialFocus />
          {value ? <div className="border-t border-border/60 p-2"><Button type="button" variant="ghost" className="w-full justify-start text-muted-foreground" onClick={() => onChange("")}>Clear date</Button></div> : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
