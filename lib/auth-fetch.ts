'use client';

import { auth } from '@/lib/firebase';

export const AUTH_REQUIRED_MESSAGE = 'Please sign in to use AI reflection.';

/**
 * Fetches an authenticated API endpoint by attaching a Firebase ID token
 * as `Authorization: Bearer <token>`, with a single forced token refresh
 * (`getIdToken(true)`) retry if the server responds with HTTP 401.
 */
export async function fetchWithAuth(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error(AUTH_REQUIRED_MESSAGE);
  }

  const execute = async (forceRefresh: boolean): Promise<Response> => {
    const token = await currentUser.getIdToken(forceRefresh);
    if (!token) {
      throw new Error(AUTH_REQUIRED_MESSAGE);
    }

    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);

    return fetch(input, {
      ...init,
      headers,
    });
  };

  const response = await execute(false);
  if (response.status === 401 && !init.signal?.aborted) {
    return execute(true);
  }

  return response;
}
