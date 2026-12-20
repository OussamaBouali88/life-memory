import axios from 'axios';
import { clearSession, getSession, setSession } from './session.js';

/** One configured Axios client for the whole app (LM-213). */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:4000',
  timeout: 10000,
  // Refresh tokens live in an httpOnly cookie set by the backend (LM-224).
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Best human-readable message from an API failure. Validation responses carry
 * field-level `issues`; everything else falls back to `error` or a default.
 */
export function apiErrorMessage(error, fallback = 'Something went wrong. Please try again.') {
  return (
    error?.response?.data?.issues?.[0]?.message ??
    error?.response?.data?.error ??
    fallback
  );
}

// Attach the current access token to every request (Epic 03).
api.interceptors.request.use((config) => {
  const token = getSession()?.accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshing = null;
let retrying = null;

function postRefresh() {
  return axios
    .post(`${api.defaults.baseURL}/api/auth/refresh`, {}, { withCredentials: true })
    .then(({ data }) => {
      setSession({ user: data.user, ...data.tokens });
      return data;
    });
}

// Another tab may rotate the shared cookie before this tab's Set-Cookie lands.
// Retry briefly with the cookie the browser now holds.
async function retryRefreshFromCookie() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      return await postRefresh();
    } catch (error) {
      if (error?.response?.data?.details?.code !== 'REFRESH_ALREADY_ROTATED') throw error;
    }
  }
  throw new Error('No refreshed session from the other tab');
}

// On a 401, try the refresh cookie once, then replay the original request.
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { response, config } = error;
    const isAuthCall =
      config?.url?.includes('/api/auth/login') ||
      config?.url?.includes('/api/auth/register') ||
      config?.url?.includes('/api/auth/refresh') ||
      config?.url?.includes('/api/auth/logout');

    if (!response || response.status !== 401 || config?._retry || isAuthCall) {
      return Promise.reject(error);
    }

    const session = getSession();
    if (!session?.accessToken) {
      clearSession();
      return Promise.reject(error);
    }

    config._retry = true;

    try {
      refreshing ??= postRefresh().finally(() => {
        refreshing = null;
      });

      let data;
      try {
        data = await refreshing;
      } catch (refreshError) {
        if (refreshError?.response?.data?.details?.code !== 'REFRESH_ALREADY_ROTATED') {
          clearSession();
          return Promise.reject(refreshError);
        }
        // Share the retry across requests in this tab so they don't race each
        // other with the cookie the other tab just rotated.
        retrying ??= retryRefreshFromCookie().finally(() => {
          retrying = null;
        });
        try {
          data = await retrying;
        } catch {
          clearSession();
          return Promise.reject(refreshError);
        }
      }
      config.headers = {
        ...config.headers,
        Authorization: `Bearer ${data.tokens.accessToken}`,
      };
      return api(config);
    } catch (refreshError) {
      clearSession();
      return Promise.reject(refreshError);
    }
  },
);
