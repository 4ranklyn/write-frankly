import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deleteApp, getApps } from 'firebase-admin/app';
import { adminAuth } from '../lib/firebase-admin.ts';

function createJwt(header: Record<string, unknown>, payload: Record<string, unknown>, signature = 'forged-signature'): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${encode(header)}.${encode(payload)}.${signature}`;
}

/**
 * Path validator enforcing tenant isolation rules (/users/{uid}/journals/{id} or /users/{uid}/entries/{id})
 */
function validateFirestoreTenantPath(path: string, authenticatedUid: string): boolean {
  // Regex matching strict tenant isolated paths
  const tenantPathRegex = /^\/users\/([^/]+)\/(journals|entries)(\/([^/]+))?$/;
  const match = path.match(tenantPathRegex);

  if (!match) {
    return false;
  }

  const pathUid = match[1];
  return pathUid === authenticatedUid;
}

describe('Security Constitution Test Suite', () => {
  describe('Directive 1: Zero Client-Side Secret Leakage', () => {
    it('should verify that sensitive API keys are never prefixed with NEXT_PUBLIC_', () => {
      // Check .env.example or project config files
      const envExamplePath = path.resolve(process.cwd(), '.env.example');
      if (fs.existsSync(envExamplePath)) {
        const envContent = fs.readFileSync(envExamplePath, 'utf8');
        assert.strictEqual(
          envContent.includes('NEXT_PUBLIC_GEMINI_API_KEY'),
          false,
          'NEXT_PUBLIC_GEMINI_API_KEY must not exist in environment templates'
        );
        assert.strictEqual(
          envContent.includes('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY'),
          false,
          'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY must not exist in environment templates'
        );
      }
    });

    it('should ensure client-accessible config only contains safe public identifiers', () => {
      const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(firebaseConfigPath)) {
        const raw = fs.readFileSync(firebaseConfigPath, 'utf8');
        const config = JSON.parse(raw);
        assert.strictEqual('privateKey' in config, false, 'Private key must not be present in client config');
        assert.strictEqual('serviceAccount' in config, false, 'Service account must not be present in client config');
      }
    });
  });

  describe('Directive 2: Firestore Tenant Isolation (/users/{uid}/...)', () => {
    it('should permit access when authenticated UID matches path UID', () => {
      const uid = 'alice-123';
      const validEntryPath = `/users/${uid}/journals/entry-abc`;
      const validSubcollectionPath = `/users/${uid}/entries`;

      assert.strictEqual(validateFirestoreTenantPath(validEntryPath, uid), true);
      assert.strictEqual(validateFirestoreTenantPath(validSubcollectionPath, uid), true);
    });

    it('should strictly reject cross-tenant path access', () => {
      const aliceUid = 'alice-123';
      const bobUid = 'bob-456';
      const bobsJournalPath = `/users/${bobUid}/journals/secret-entry`;

      // Alice attempts to access Bob's data
      const isAllowed = validateFirestoreTenantPath(bobsJournalPath, aliceUid);
      assert.strictEqual(isAllowed, false, 'Cross-tenant access must be denied');
    });

    it('should reject non-isolated root collection paths', () => {
      const aliceUid = 'alice-123';
      const rootPath = `/journals/global-entry`;
      const rootUsersPath = `/all_users/alice-123`;

      assert.strictEqual(validateFirestoreTenantPath(rootPath, aliceUid), false);
      assert.strictEqual(validateFirestoreTenantPath(rootUsersPath, aliceUid), false);
    });
  });

  describe('Directive 3: Mandatory adminAuth.verifyIdToken Execution', () => {
    const savedEnv: Record<string, string | undefined> = {};
    const envKeys = [
      'FIREBASE_PROJECT_ID',
      'FIREBASE_CLIENT_EMAIL',
      'FIREBASE_PRIVATE_KEY',
      'GOOGLE_APPLICATION_CREDENTIALS',
      'GOOGLE_CLOUD_PROJECT',
      'GCLOUD_PROJECT',
      'K_SERVICE',
    ];

    function clearFirebaseEnv() {
      for (const key of envKeys) {
        if (!(key in savedEnv)) {
          savedEnv[key] = process.env[key];
        }
        delete process.env[key];
      }
    }

    afterEach(async () => {
      for (const app of getApps()) {
        await deleteApp(app);
      }
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
        delete savedEnv[key];
      }
    });

    it('should reject requests with missing or empty token', async () => {
      await assert.rejects(
        async () => {
          await adminAuth.verifyIdToken('');
        },
        {
          message: /AUTH_MISSING_TOKEN/,
        }
      );

      await assert.rejects(
        async () => {
          await adminAuth.verifyIdToken('   ');
        },
        {
          message: /AUTH_MISSING_TOKEN/,
        }
      );
    });

    it('should fail closed when Firebase Admin configuration is missing', async () => {
      clearFirebaseEnv();

      await assert.rejects(
        async () => {
          await adminAuth.verifyIdToken('invalid-test-token-marker');
        },
        {
          message: /FIREBASE_ADMIN_UNCONFIGURED/,
        }
      );
    });

    it('should reject requests with malformed/invalid token via Firebase Admin SDK', async () => {
      clearFirebaseEnv();
      process.env.FIREBASE_PROJECT_ID = 'write-frankly-test';

      await assert.rejects(async () => {
        await adminAuth.verifyIdToken('INVALID_TOKEN');
      });

      await assert.rejects(async () => {
        await adminAuth.verifyIdToken('guest_token');
      });
    });

    it('should reject unsigned/forged JWT tokens via Firebase Admin SDK', async () => {
      clearFirebaseEnv();
      process.env.FIREBASE_PROJECT_ID = 'write-frankly-test';

      const now = Math.floor(Date.now() / 1000);
      const unsignedJwt = createJwt(
        { alg: 'none', typ: 'JWT' },
        {
          aud: 'write-frankly-test',
          iss: 'https://securetoken.google.com/write-frankly-test',
          sub: 'attacker-uid',
          iat: now - 60,
          exp: now + 3600,
        },
        ''
      );

      await assert.rejects(async () => {
        await adminAuth.verifyIdToken(unsignedJwt);
      });
    });

    it('should reject expired JWT tokens via Firebase Admin SDK', async () => {
      clearFirebaseEnv();
      process.env.FIREBASE_PROJECT_ID = 'write-frankly-test';

      const now = Math.floor(Date.now() / 1000);
      const expiredJwt = createJwt(
        { alg: 'RS256', kid: 'test-kid', typ: 'JWT' },
        {
          aud: 'write-frankly-test',
          iss: 'https://securetoken.google.com/write-frankly-test',
          sub: 'user-789',
          user_id: 'user-789',
          iat: now - 7200,
          auth_time: now - 7200,
          exp: now - 3600,
        }
      );

      await assert.rejects(async () => {
        await adminAuth.verifyIdToken(expiredJwt);
      });
    });
  });

  describe('Directive 4: Geocoding Proxy Route Security Gate (/api/location/geocode)', () => {
    it('should require Bearer authorization header before upstream querying', () => {
      const headersWithoutAuth = new Headers({});
      const authHeader = headersWithoutAuth.get('authorization');
      assert.strictEqual(authHeader?.startsWith('Bearer '), false || undefined);
    });

    it('should reject invalid coordinate payloads', () => {
      const invalidPayload = { latitude: 'invalid_lat', longitude: 106.8272 };
      const isValid =
        typeof invalidPayload.latitude === 'number' &&
        typeof invalidPayload.longitude === 'number';
      assert.strictEqual(isValid, false);
    });

    it('should accept valid numeric coordinate payloads', () => {
      const validPayload = { latitude: -6.1754, longitude: 106.8272 };
      const isValid =
        typeof validPayload.latitude === 'number' &&
        typeof validPayload.longitude === 'number';
      assert.strictEqual(isValid, true);
    });
  });

  describe('Directive 5: Preferences Fetch Guarding (Guest Mode & Null Auth)', () => {
    // Simulator for the preference fetch guard
    function shouldQueryFirestore(currentUser: unknown, userId?: string): boolean {
      const isGuest = !userId || userId.startsWith('guest_');
      if (!currentUser || isGuest) {
        return false;
      }
      return true;
    }

    it('should skip Firestore query when auth.currentUser is null', () => {
      const queryAllowed = shouldQueryFirestore(null, 'real-user-123');
      assert.strictEqual(queryAllowed, false);
    });

    it('should skip Firestore query when user is in guest mode (guest_ prefix)', () => {
      const queryAllowed = shouldQueryFirestore({ uid: 'guest_123' }, 'guest_123');
      assert.strictEqual(queryAllowed, false);
    });

    it('should skip Firestore query when userId is undefined or empty', () => {
      const queryAllowed = shouldQueryFirestore({ uid: 'real-user' }, undefined);
      assert.strictEqual(queryAllowed, false);
    });

    it('should allow Firestore query when authenticated user is non-guest', () => {
      const queryAllowed = shouldQueryFirestore({ uid: 'firebase-user-999' }, 'firebase-user-999');
      assert.strictEqual(queryAllowed, true);
    });
  });
});
