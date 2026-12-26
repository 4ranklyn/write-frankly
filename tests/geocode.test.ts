import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "../app/api/location/geocode/route";
import { NextRequest } from "next/server";
import { formatDisplayLocation } from "../lib/utils";
import { adminAuth } from "../lib/firebase-admin";
import { geocodeCache, geocodeRateLimiter } from "../lib/rate-limit";
import { deleteApp, getApps } from "firebase-admin/app";

function createExpiredJwt(projectId: string): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", kid: "test-key-id", typ: "JWT" };
  const payload = {
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: "user-123",
    user_id: "user-123",
    iat: now - 7200,
    auth_time: now - 7200,
    exp: now - 3600,
  };
  return `${encode(header)}.${encode(payload)}.invalid-signature`;
}

describe("formatDisplayLocation Helper", () => {
  it("extracts only the first iteration of the area from full location strings", () => {
    expect(formatDisplayLocation("Tangerang, Banten, Indonesia")).toBe("Tangerang");
    expect(formatDisplayLocation("San Francisco, CA 94103, USA")).toBe("San Francisco");
    expect(formatDisplayLocation("Brooklyn, New York, United States")).toBe("Brooklyn");
    expect(formatDisplayLocation("Tokyo, Japan")).toBe("Tokyo");
  });

  it("handles single-word or non-comma separated locations gracefully", () => {
    expect(formatDisplayLocation("Paris")).toBe("Paris");
    expect(formatDisplayLocation("   London   ")).toBe("London");
  });

  it("handles null, undefined, or empty location values safely", () => {
    expect(formatDisplayLocation(null)).toBe("");
    expect(formatDisplayLocation(undefined)).toBe("");
    expect(formatDisplayLocation("")).toBe("");
  });
});

describe("POST /api/location/geocode Security Gate", () => {
  const originalProjectId = process.env.FIREBASE_PROJECT_ID;
  const originalMapsKey = process.env.GOOGLE_MAPS_API_KEY;

  beforeEach(() => {
    process.env.FIREBASE_PROJECT_ID = "write-frankly-test";
    geocodeRateLimiter.reset();
    geocodeCache.clear();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    geocodeRateLimiter.reset();
    geocodeCache.clear();
    for (const app of getApps()) {
      await deleteApp(app);
    }
    if (originalProjectId === undefined) {
      delete process.env.FIREBASE_PROJECT_ID;
    } else {
      process.env.FIREBASE_PROJECT_ID = originalProjectId;
    }
    if (originalMapsKey === undefined) {
      delete process.env.GOOGLE_MAPS_API_KEY;
    } else {
      process.env.GOOGLE_MAPS_API_KEY = originalMapsKey;
    }
  });

  it("rejects requests missing Bearer Authorization header with 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      body: JSON.stringify({ latitude: -6.1754, longitude: 106.8272 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("rejects non-Bearer authorization header format with 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: {
        authorization: "Basic dXNlcjpwYXNz",
      },
      body: JSON.stringify({ latitude: -6.1754, longitude: 106.8272 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("rejects requests with an empty Bearer token with 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: {
        authorization: "Bearer    ",
      },
      body: JSON.stringify({ latitude: -6.1754, longitude: 106.8272 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("rejects requests with malformed or forged Bearer token with 401 before coordinate validation", async () => {
    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: {
        authorization: "Bearer invalid-test-token-marker",
      },
      body: JSON.stringify({ latitude: "invalid_lat", longitude: 106.8272 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ error: "Unauthorized" });
  });

  it("rejects requests with an expired JWT Bearer token with 401", async () => {
    const expiredToken = createExpiredJwt("write-frankly-test");
    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: {
        authorization: `Bearer ${expiredToken}`,
      },
      body: JSON.stringify({ latitude: -6.1754, longitude: 106.8272 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ error: "Unauthorized" });
  });

  it("rejects requests with invalid coordinate types with 400 when token is verified", async () => {
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValueOnce({
      uid: "verified-user-123",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);

    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: {
        authorization: "Bearer verified-token",
      },
      body: JSON.stringify({ latitude: "invalid_lat", longitude: 106.8272 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 on malformed JSON payload when token is verified", async () => {
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValueOnce({
      uid: "malformed-json-user",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);

    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: {
        authorization: "Bearer verified-token",
        "content-type": "application/json",
      },
      body: "{",
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON payload" });
  });

  it("rejects out-of-range and non-finite coordinates with 400", async () => {
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValue({
      uid: "coords-validation-user",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);

    const invalidPayloads = [
      { latitude: 91, longitude: 0 },
      { latitude: -91, longitude: 0 },
      { latitude: 0, longitude: 181 },
      { latitude: 0, longitude: -181 },
      { latitude: Number.NaN, longitude: 10 },
      { latitude: Number.POSITIVE_INFINITY, longitude: 10 },
    ];

    for (const payload of invalidPayloads) {
      const req = new NextRequest("http://localhost:3000/api/location/geocode", {
        method: "POST",
        headers: {
          authorization: "Bearer verified-token",
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid coordinates" });
    }
  });

  it("caches rounded coordinates (2 decimal places) to avoid redundant upstream fetch calls", async () => {
    process.env.GOOGLE_MAPS_API_KEY = "test-maps-key";
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValue({
      uid: "cache-test-user",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "OK",
          results: [{ formatted_address: "San Francisco, CA" }],
        }),
        { status: 200 }
      )
    );

    const req1 = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: { authorization: "Bearer verified-token" },
      body: JSON.stringify({ latitude: 37.7741, longitude: -122.4191 }),
    });
    const res1 = await POST(req1);
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ locality: "San Francisco, CA" });

    // Nearby coordinate rounding to same 2 decimal places (37.77, -122.42)
    const req2 = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: { authorization: "Bearer verified-token" },
      body: JSON.stringify({ latitude: 37.7749, longitude: -122.4194 }),
    });
    const res2 = await POST(req2);
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ locality: "San Francisco, CA" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces per-UID rate limiting returning 429 with Retry-After and capping upstream fetches", async () => {
    process.env.GOOGLE_MAPS_API_KEY = "test-maps-key";
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValue({
      uid: "test-user-rate-limit-check",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);

    let upstreamFetchCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      upstreamFetchCalls += 1;
      return new Response(
        JSON.stringify({
          status: "OK",
          results: [{ formatted_address: `City ${upstreamFetchCalls}` }],
        }),
        { status: 200 }
      );
    });

    let got429 = false;
    let retryAfterHeader: string | null = null;

    for (let i = 0; i < 25; i++) {
      const req = new NextRequest("http://localhost:3000/api/location/geocode", {
        method: "POST",
        headers: { authorization: "Bearer verified-token" },
        // Distinct rounded coordinates so cache doesn't mask rate limit
        body: JSON.stringify({ latitude: i * 0.5, longitude: i * 0.5 }),
      });

      const res = await POST(req);
      if (res.status === 429) {
        got429 = true;
        retryAfterHeader = res.headers.get("Retry-After");
        expect(await res.json()).toEqual({ error: "Too many requests" });
        break;
      }
      expect(res.status).toBe(200);
    }

    expect(got429).toBe(true);
    expect(Number(retryAfterHeader)).toBeGreaterThanOrEqual(1);
    expect(upstreamFetchCalls).toBe(10);
  });

  it("returns generic HTTP 500 without leaking Maps API key config status or raw error messages", async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValueOnce({
      uid: "missing-key-user",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: { authorization: "Bearer verified-token" },
      body: JSON.stringify({ latitude: 0, longitude: 0 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("Maps API key");
    expect(JSON.stringify(body)).not.toContain("GOOGLE_MAPS_API_KEY");
  });

  it("returns generic HTTP 500 and avoids logging raw error objects when upstream fetch throws", async () => {
    process.env.GOOGLE_MAPS_API_KEY = "SUPER_SECRET_MAPS_KEY_12345";
    vi.spyOn(adminAuth, "verifyIdToken").mockResolvedValueOnce({
      uid: "upstream-throw-user",
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>);

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("Network error fetching https://maps.googleapis.com?key=SUPER_SECRET_MAPS_KEY_12345")
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const req = new NextRequest("http://localhost:3000/api/location/geocode", {
      method: "POST",
      headers: { authorization: "Bearer verified-token" },
      body: JSON.stringify({ latitude: 10, longitude: 20 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("SUPER_SECRET_MAPS_KEY_12345");

    const logged = errorSpy.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logged).not.toContain("SUPER_SECRET_MAPS_KEY_12345");
  });
});
