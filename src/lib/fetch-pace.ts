// Browser side of GET /api/listing-pace. Sends the device's time zone so
// "this week" is today and the 6 days before it, as on the rest of Home.
import { apiFetch } from "@/lib/api";
import type { Pace } from "@/lib/listing-pace";

export function fetchPace(): Promise<Pace> {
  return apiFetch<Pace>(`/api/listing-pace?tz=${new Date().getTimezoneOffset()}`);
}
