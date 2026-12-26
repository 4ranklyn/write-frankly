import { NextRequest, NextResponse } from 'next/server';
import { adminAuth } from '@/lib/firebase-admin';
import { geocodeCache, geocodeRateLimiter } from '@/lib/rate-limit';

export async function POST(req: NextRequest) {
  try {
    // 1. Verify User Token
    const authHeader = req.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let decodedUid: string;
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      decodedUid = decoded.uid;
    } catch (authError) {
      const errName = authError instanceof Error ? authError.name : 'AuthError';
      console.warn(`[WARN] Geocode auth verification failed | ErrorName: ${errName}`);
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 2. Enforce bounded per-UID sliding-window rate limit
    const rateLimit = geocodeRateLimiter.check(decodedUid);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many requests' },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateLimit.retryAfterSeconds),
          },
        }
      );
    }

    // 3. Parse JSON body safely (return 400 on malformed JSON)
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const body = rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
    const { latitude, longitude } = body;

    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return NextResponse.json({ error: 'Invalid coordinates' }, { status: 400 });
    }

    // 4. Check bounded TTL cache keyed on rounded coordinates (2 decimal places ~ 1.1km)
    const cacheKey = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
    const cachedLocality = geocodeCache.get(cacheKey);
    if (cachedLocality !== undefined) {
      return NextResponse.json({ locality: cachedLocality });
    }

    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      console.error('[ERROR] Geocode configuration missing: GOOGLE_MAPS_API_KEY is unset');
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }

    // 5. Upstream Google Maps Geocoding API call
    const mapsUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&result_type=locality|sublocality|administrative_area_level_2&key=${apiKey}`;
    const response = await fetch(mapsUrl);
    if (!response.ok) {
      console.error(`[ERROR] Geocode upstream HTTP failure | Status: ${response.status}`);
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }

    const data = (await response.json()) as {
      status?: string;
      results?: Array<{ formatted_address?: string }>;
    };

    if (data.status !== 'OK' || !data.results?.length || !data.results[0]?.formatted_address) {
      return NextResponse.json({ locality: 'Unknown Location' });
    }

    // Format locality string (e.g., "Tangerang, Banten")
    const formattedAddress = data.results[0].formatted_address;
    geocodeCache.set(cacheKey, formattedAddress);

    return NextResponse.json({ locality: formattedAddress });
  } catch (error: unknown) {
    // Log safe error metadata only (avoid logging raw error objects that may contain mapsUrl / API keys)
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorStatus = (error as { status?: number })?.status ?? 500;
    console.error(`[ERROR] Geocode proxy failed | Status: ${errorStatus} | ErrorName: ${errorName}`);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
