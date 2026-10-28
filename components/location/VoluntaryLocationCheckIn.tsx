"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";

const POLICY_VERSION = "2026-10-23-v1";

export default function VoluntaryLocationCheckIn() {
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState<"success" | "error" | "info">("info");

  async function checkIn() {
    setMessage("");
    if (!consent) {
      setKind("error"); setMessage("Please read and accept the one-time location sharing notice first."); return;
    }
    if (!navigator.geolocation) {
      setKind("error"); setMessage("This browser does not support location sharing. You can continue using the dashboard without it."); return;
    }
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session?.access_token) throw new Error("Login session expired. Sign in again.");
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      });
      const response = await fetch("/api/location/check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ consent: true, policy_version: POLICY_VERSION, latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy_meters: position.coords.accuracy }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) throw new Error(result?.error || "Location check-in failed.");
      setKind("success");
      setMessage(`One-time check-in saved. Reported accuracy: about ${result.accuracy_meters} metres. No continuous tracking is active.`);
    } catch (error) {
      const geolocationError = error as GeolocationPositionError;
      let message = error instanceof Error ? error.message : "Location check-in failed.";
      if (typeof geolocationError?.code === "number") {
        if (geolocationError.code === 1) message = "Location permission was denied. No coordinates were saved; you can continue without sharing location.";
        else if (geolocationError.code === 2) message = "Your device could not determine a location. Try again later or continue without sharing.";
        else if (geolocationError.code === 3) message = "Location request timed out. Try again or continue without sharing.";
      }
      setKind("error"); setMessage(message);
    } finally { setBusy(false); }
  }

  return <section className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5" aria-labelledby="location-checkin-title">
    <p className="text-xs font-bold uppercase tracking-[.2em] text-amber-800">Optional · One-time only</p>
    <h2 id="location-checkin-title" className="mt-1 text-lg font-bold text-stone-900">Work location check-in</h2>
    <p className="mt-2 text-sm leading-6 text-stone-700">If you choose to check in, your browser will ask for location permission and send your current coordinates, reported accuracy, timestamp, and account ID to authorized Swamy Foods administrators for business check-in records. This action does not enable background or continuous tracking. Location sharing is optional and you may continue without it.</p>
    <label className="mt-3 flex items-start gap-2 text-sm text-stone-800"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1" /><span>I consent to share my current location once for this check-in. Policy version {POLICY_VERSION}.</span></label>
    <button type="button" onClick={() => void checkIn()} disabled={busy} className="mt-4 rounded-lg bg-emerald-950 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Requesting location…" : "Share location for check-in"}</button>
    {message && <p role={kind === "error" ? "alert" : "status"} className={`mt-3 rounded-lg p-3 text-sm ${kind === "error" ? "bg-red-100 text-red-900" : kind === "success" ? "bg-emerald-100 text-emerald-900" : "bg-white text-stone-700"}`}>{message}</p>}
  </section>;
}
