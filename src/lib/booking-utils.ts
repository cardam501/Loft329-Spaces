// Pure helpers shared by client + server — no DB access.
import type { Database } from "@/integrations/supabase/types";

export type PrivacyMode = Database["public"]["Enums"]["privacy_mode"];

export interface PriceInputs {
  baseHourlyRate: number;
  privacyAddon: number; // per hour
  hours: number;
  attendees: number;
  cleaningFeeAmount: number;
  cleaningMinAttendees: number;
  cleaningMinHours: number;
}

export interface PriceBreakdown {
  hourly: number;
  privacy: number;
  cleaning: number;
  total: number;
  hours: number;
}

export function computePrice(i: PriceInputs): PriceBreakdown {
  const hourly = i.baseHourlyRate * i.hours;
  const privacy = i.privacyAddon * i.hours;
  const triggerCleaning =
    i.attendees >= i.cleaningMinAttendees || i.hours >= i.cleaningMinHours;
  const cleaning = triggerCleaning ? i.cleaningFeeAmount : 0;
  return {
    hourly,
    privacy,
    cleaning,
    hours: i.hours,
    total: hourly + privacy + cleaning,
  };
}

export function hoursBetween(start: Date, end: Date): number {
  return (end.getTime() - start.getTime()) / 3_600_000;
}

export function isValidStartMinute(d: Date): boolean {
  const m = d.getMinutes();
  return m === 0 || m === 30;
}

export function formatRange(start: Date, end: Date): string {
  const fmt = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const eFmt = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${fmt.format(start)} – ${eFmt.format(end)}`;
}

export const PRIVACY_LABELS: Record<PrivacyMode, string> = {
  shared: "Shared",
  partial: "Partial privacy",
  full: "Full privacy",
};
