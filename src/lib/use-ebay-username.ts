"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";

// The connected eBay account's username, for the "make sure you're signed
// in as …" note under links that open eBay. One request per page load
// (shared by every button); null while loading, on error, or if unknown.
let pending: Promise<string | null> | null = null;

function load(): Promise<string | null> {
  if (!pending) {
    pending = apiFetch<{ ebayUsername?: string | null }>("/api/ebay/connection-status", { redirectOnUnauthorized: false })
      .then((r) => (typeof r.ebayUsername === "string" && r.ebayUsername.trim() ? r.ebayUsername.trim() : null))
      .catch(() => {
        pending = null; // try again next time
        return null;
      });
  }
  return pending;
}

export function useEbayUsername(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void load().then((n) => { if (alive) setName(n); });
    return () => { alive = false; };
  }, []);
  return name;
}
