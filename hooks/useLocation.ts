"use client";

import { useState } from "react";
import { auth } from "@/lib/firebase";

export function useLocation() {
  const [locality, setLocality] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = () => setError(null);

  const fetchCurrentLocation = async (): Promise<string | null> => {
    setError(null);

    if (!auth.currentUser) {
      setError("Sign in to attach location");
      return null;
    }

    if (typeof window === 'undefined' || !navigator.geolocation) {
      setError("Location not supported");
      return null;
    }

    setLoading(true);
    return new Promise<string | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const currentUser = auth.currentUser;
            if (!currentUser) {
              setError("Sign in to attach location");
              resolve(null);
              return;
            }

            const token = await currentUser.getIdToken();
            if (!token) {
              setError("Sign in to attach location");
              resolve(null);
              return;
            }

            const res = await fetch("/api/location/geocode", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              }),
            });

            if (!res.ok) {
              setError("Location unavailable");
              resolve(null);
              return;
            }

            const data = await res.json();
            const rawLocality =
              data && typeof data.locality === 'string' ? data.locality.trim() : '';

            if (rawLocality && rawLocality.toLowerCase() !== 'unknown location') {
              setLocality(rawLocality);
              setError(null);
              resolve(rawLocality);
              return;
            }

            setError("Location unavailable");
            resolve(null);
          } catch (err) {
            console.error("Location lookup failed:", err);
            setError("Location unavailable");
            resolve(null);
          } finally {
            setLoading(false);
          }
        },
        (geoError) => {
          console.warn("Geolocation permission denied/unavailable:", geoError.message);
          if (geoError.code === 1) {
            setError("Location permission denied");
          } else if (geoError.code === 3) {
            setError("Location request timed out");
          } else {
            setError("Location unavailable");
          }
          setLoading(false);
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
      );
    });
  };

  return { locality, loading, error, clearError, fetchCurrentLocation };
}
