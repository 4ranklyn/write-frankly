import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "../app/api/location/geocode/route";
import { NextRequest } from "next/server";
import { formatDisplayLocation } from "../lib/utils";
import { adminAuth } from "../lib/firebase-admin";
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

  beforeEach(() => {
    process.env.FIREBASE_PROJECT_ID = "write-frankly-test";
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const app of getApps()) {
      await deleteApp(app);
    }
    if (originalProjectId === undefined) {
      delete process.env.FIREBASE_PROJECT_ID;
    } else {
      process.env.FIREBASE_PROJECT_ID = originalProjectId;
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
});
