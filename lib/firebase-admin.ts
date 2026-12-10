import {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";

function getAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();

  const hasAnyServiceAccountVar = Boolean(clientEmail || privateKey);
  if (hasAnyServiceAccountVar) {
    if (!projectId || !clientEmail || !privateKey) {
      throw new Error(
        "FIREBASE_ADMIN_MISCONFIGURED: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY must all be set when using service account credentials."
      );
    }

    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    });
  }

  const adcProjectId =
    projectId ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.GCLOUD_PROJECT?.trim();

  const hasAdcEnvironment = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
      process.env.K_SERVICE?.trim() ||
      adcProjectId
  );

  if (!hasAdcEnvironment) {
    throw new Error(
      "FIREBASE_ADMIN_UNCONFIGURED: Firebase Admin SDK credentials or Application Default Credentials are not configured."
    );
  }

  return initializeApp({
    credential: applicationDefault(),
    ...(adcProjectId ? { projectId: adcProjectId } : {}),
  });
}

export const adminAuth = {
  async verifyIdToken(token: string): Promise<DecodedIdToken> {
    if (!token || typeof token !== "string" || token.trim() === "") {
      throw new Error("AUTH_MISSING_TOKEN: Authorization token was not provided.");
    }

    const app = getAdminApp();
    return getAuth(app).verifyIdToken(token.trim());
  },
};
