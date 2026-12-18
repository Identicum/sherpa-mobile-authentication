import * as Keychain from "react-native-keychain";
import {
  authorize,
  refresh,
  revoke,
  logout,
  AuthorizeResult,
  RefreshResult,
} from "react-native-app-auth";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AuthTokens, KeychainCredentials } from "./types";

import { getAuthConfig } from "./configService";

// Extended auth result type with additional properties from OIDC provider
type AuthResultWithExpiry = {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  tokenType?: string;
  scope?: string;
  authorizationCode?: string;
  accessTokenExpirationDate?: string | number | Date;
  additionalParameters?: {
    refresh_expires_in?: number;
    [key: string]: string | number | undefined;
  };
  tokenAdditionalParameters?: {
    refresh_expires_in?: number;
    [key: string]: string | number | undefined;
  };
};

// Key constants for secure storage
const AUTH_CREDENTIALS = "auth.credentials";
const TOKEN_EXPIRY_KEY = "auth.tokenExpiry";
const REFRESH_EXPIRY_KEY = "auth.refreshExpiry";

// SecureStore options for AES-GCM encryption
export const KEYCHAIN_OPTIONS = {
  accessControl: Keychain.ACCESS_CONTROL.BIOMETRY_ANY_OR_DEVICE_PASSCODE,
  accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  storage: Keychain.STORAGE_TYPE.AES_GCM,
};

// Helper to get expiration date from auth result
const getAccessExpiry = (authResult: AuthResultWithExpiry): number => {
  const expiry = authResult.accessTokenExpirationDate;
  if (!expiry) {
    return Date.now();
  }
  return new Date(expiry).getTime();
};

// Helper to get refresh token from auth result
const getRefreshToken = (authResult: AuthResultWithExpiry): string => {
  return authResult.refreshToken ?? "";
};

// Helper to get the refresh token's expiry (epoch ms) from the token response.
// refresh_expires_in (seconds) is Keycloak's, also for offline tokens; other IdPs
// may not send it, and Keycloak before 26 sent 0 for offline tokens: 0 (unknown).
const getRefreshExpiry = (authResult: AuthResultWithExpiry): number => {
  const refreshExpiresRaw =
    authResult.additionalParameters?.refresh_expires_in ??
    authResult.tokenAdditionalParameters?.refresh_expires_in;
  const refreshExpiresIn = Number(refreshExpiresRaw ?? 0);
  if (!(refreshExpiresIn > 0)) {
    return 0;
  }
  return Date.now() + refreshExpiresIn * 1000;
};

// Store tokens securely
const storeTokens = async (
  authResult: AuthResultWithExpiry,
): Promise<boolean> => {
  console.info("[AuthService] Storing tokens from auth flow");
  try {
    const credentials: KeychainCredentials = {
      accessToken: authResult.accessToken,
      idToken: authResult.idToken,
      refreshToken: getRefreshToken(authResult),
    };

    console.info("[AuthService] Saving credentials to keychain");
    await Keychain.setGenericPassword(
      AUTH_CREDENTIALS,
      JSON.stringify(credentials),
      KEYCHAIN_OPTIONS,
    );
    console.info("[AuthService] Credentials saved successfully");

    const accessExpiry = getAccessExpiry(authResult);
    const refreshExpiry = getRefreshExpiry(authResult);

    console.info(
      `[AuthService] Access token expires at: ${new Date(accessExpiry).toISOString()}`,
    );
    await AsyncStorage.setItem(TOKEN_EXPIRY_KEY, accessExpiry.toString());
    await AsyncStorage.setItem(REFRESH_EXPIRY_KEY, refreshExpiry.toString());

    console.info("[AuthService] Token storage complete");
    return true;
  } catch (error) {
    console.error("[AuthService] Error storing tokens:", error);
    return false;
  }
};

// Get tokens and check expiration
const getTokens = async (): Promise<AuthTokens | null> => {
  console.info("[AuthService] getTokens called");
  try {
    // Get expiration timestamps
    const accessExpiryStr = await AsyncStorage.getItem(TOKEN_EXPIRY_KEY);
    const refreshExpiryStr = await AsyncStorage.getItem(REFRESH_EXPIRY_KEY);

    if (!accessExpiryStr || !refreshExpiryStr) {
      console.info(
        "[AuthService] No tokens found - expiry dates not in AsyncStorage",
      );
      return null;
    }

    const accessExpiry = parseInt(accessExpiryStr, 10);
    const refreshExpiry = parseInt(refreshExpiryStr, 10);
    const now = Date.now();
    const msUntilExpiry = accessExpiry - now;

    console.info(
      `[AuthService] Token check - expires in ${Math.round(msUntilExpiry / 1000 / 60)} minutes`,
    );

    // Check if access token has expired first
    if (now >= accessExpiry) {
      // Don't send a refresh token the IdP will reject (0: expiry unknown, try it)
      if (refreshExpiry > 0 && now >= refreshExpiry) {
        console.info(
          "[AuthService] Access and refresh tokens expired, clearing tokens",
        );
        await clearTokens();
        return null;
      }
      console.info("[AuthService] Access token expired, attempting refresh");
      // Try to refresh the token
      const newTokens = await refreshTokens();
      if (newTokens) {
        console.info("[AuthService] Token refresh successful");
        return newTokens;
      }
      console.warn("[AuthService] Token refresh failed - tokens cleared");
      return null;
    }

    console.info("[AuthService] Access token valid, retrieving from keychain");
    // Get credentials from keychain
    const credentialsResult = await Keychain.getGenericPassword();

    if (!credentialsResult) {
      console.warn("[AuthService] No credentials found in keychain");
      return null;
    }

    // Parse the stored JSON data
    const credentials = JSON.parse(
      credentialsResult.password,
    ) as KeychainCredentials;

    const tokens = {
      accessToken: credentials.accessToken,
      accessTokenExpirationDate: accessExpiry,
      idToken: credentials.idToken,
      refreshToken: credentials.refreshToken,
      refreshTokenExpirationDate: refreshExpiry,
    };

    console.info(
      `[AuthService] Tokens retrieved successfully - idToken present: ${!!tokens.idToken}`,
    );

    return tokens;
  } catch (error) {
    console.error("[AuthService] Error getting tokens:", error);
    return null;
  }
};

// Refresh tokens
const refreshTokens = async (): Promise<AuthTokens | null> => {
  console.info("[AuthService] Refreshing tokens");
  try {
    // Get credentials from keychain
    const credentialsResult = await Keychain.getGenericPassword();
    if (!credentialsResult) {
      console.warn("[AuthService] No credentials found for refresh");
      return null;
    }
    const credentials = JSON.parse(
      credentialsResult.password,
    ) as KeychainCredentials;
    const refreshToken = credentials.refreshToken;

    if (!refreshToken) {
      console.warn("[AuthService] No refresh token available");
      return null;
    }

    console.info("[AuthService] Calling OIDC token refresh endpoint");
    const config = await getAuthConfig();
    const refreshedState = await refresh(config, { refreshToken });
    console.info("[AuthService] Token refresh response received");

    const authResult: AuthResultWithExpiry = {
      accessToken: refreshedState.accessToken,
      idToken: refreshedState.idToken,
      refreshToken: refreshedState.refreshToken ?? undefined,
      accessTokenExpirationDate: refreshedState.accessTokenExpirationDate,
      additionalParameters: refreshedState.additionalParameters,
    };

    await storeTokens(authResult);

    const accessExp = getAccessExpiry(authResult);

    console.info(
      `[AuthService] Token refresh complete - new expiry: ${new Date(accessExp).toISOString()}`,
    );

    return {
      accessToken: authResult.accessToken,
      accessTokenExpirationDate: accessExp,
      idToken: authResult.idToken,
      refreshToken: getRefreshToken(authResult),
      refreshTokenExpirationDate: getRefreshExpiry(authResult),
    };
  } catch (error) {
    console.warn("[AuthService] Token refresh failed:", error);
    console.info("[AuthService] Clearing tokens after refresh failure");
    await clearTokens();
    return null;
  }
};

// Clear all tokens
const clearTokens = async (): Promise<boolean> => {
  console.info("[AuthService] Clearing all tokens");
  try {
    await Keychain.resetGenericPassword();
    console.info("[AuthService] Keychain cleared");
    await AsyncStorage.removeItem(TOKEN_EXPIRY_KEY);
    await AsyncStorage.removeItem(REFRESH_EXPIRY_KEY);
    console.info("[AuthService] AsyncStorage cleared");
    return true;
  } catch (error) {
    console.error("[AuthService] Error clearing tokens:", error);
    return false;
  }
};

// Login
const login = async (): Promise<AuthTokens | null> => {
  console.info("[AuthService] Login initiated");
  try {
    const config = await getAuthConfig();
    console.info(
      `[AuthService] Login config - issuer: ${config.issuer}, clientId: ${config.clientId}`,
    );

    console.info("[AuthService] Starting OIDC authorization flow");
    const authState = await authorize(config);
    console.info("[AuthService] Authorization response received");

    const authResult: AuthResultWithExpiry = {
      accessToken: authState.accessToken,
      idToken: authState.idToken,
      refreshToken: authState.refreshToken ?? undefined,
      accessTokenExpirationDate: authState.accessTokenExpirationDate,
      tokenAdditionalParameters: authState.tokenAdditionalParameters,
    };

    console.info("[AuthService] Storing tokens after successful auth");
    const stored = await storeTokens(authResult);
    if (stored) {
      const accessExp = getAccessExpiry(authResult);
      console.info(
        `[AuthService] Login successful - accessToken expires: ${new Date(accessExp).toISOString()}`,
      );
      return {
        accessToken: authResult.accessToken,
        accessTokenExpirationDate: accessExp,
        idToken: authResult.idToken,
        refreshToken: getRefreshToken(authResult),
        refreshTokenExpirationDate: getRefreshExpiry(authResult),
      };
    }
    console.warn("[AuthService] Login failed - token storage unsuccessful");
    return null;
  } catch (error) {
    console.error("[AuthService] Login failed:", error);
    return null;
  }
};

// Logout
const logoutUser = async (
  idToken: string,
  refreshToken?: string,
): Promise<boolean> => {
  console.info("[AuthService] Logout initiated");
  try {
    const config = await getAuthConfig();

    // The IdP's logout doesn't end an offline session: revoking its token does
    if (refreshToken) {
      try {
        console.info("[AuthService] Revoking refresh token");
        // typed as void, but resolves with the fetch Response (not rejected on HTTP errors)
        const response: unknown = await revoke(config, {
          tokenToRevoke: refreshToken,
          sendClientId: true,
        });
        if (response instanceof Response && !response.ok) {
          console.warn(
            `[AuthService] Refresh token revocation failed: HTTP ${response.status}`,
          );
        } else {
          console.info("[AuthService] Refresh token revoked");
        }
      } catch (error) {
        console.warn(
          "[AuthService] Refresh token revocation failed (continuing):",
          error,
        );
      }
    }

    console.info("[AuthService] Calling OIDC logout endpoint");
    await logout(config, {
      idToken: idToken,
      postLogoutRedirectUrl: config.redirectUrl,
    });
    console.info("[AuthService] OIDC logout successful");

    console.info("[AuthService] Clearing local tokens");
    return await clearTokens();
  } catch (error) {
    console.warn(
      "[AuthService] Logout error (proceeding with local clear):",
      error,
    );
    await clearTokens();
    return true;
  }
};

// Check if user is authenticated
const isAuthenticated = async (): Promise<boolean> => {
  const tokens = await getTokens();
  return tokens !== null;
};

export default {
  login,
  logoutUser,
  isAuthenticated,
  getTokens,
  refreshTokens,
};
