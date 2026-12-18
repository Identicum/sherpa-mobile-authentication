import AsyncStorage from "@react-native-async-storage/async-storage";
import { AuthConfiguration } from "react-native-app-auth";
import DeviceInfo from "react-native-device-info";

const CONFIG_KEY = "auth.configuration";

export type CustomConfig = Omit<
  AuthConfiguration,
  "redirectUrl" | "additionalParameters" | "usePKCE"
> & {
  additionalParameters?: { [key: string]: string };
  accountPageUrl?: string;
  deleteAccountUrl?: string;
};

export const defaultConfig: CustomConfig = {
  issuer: "https://idp.demo.idsherpa.com/realms/demo",
  clientId: "oidc_demoapp_expo",
  scopes: ["openid", "profile", "email", "offline_access"],
  accountPageUrl: "https://idp.demo.idsherpa.com/realms/demo/account/",
  deleteAccountUrl:
    "https://idp.demo.idsherpa.com/realms/demo/protocol/openid-connect/auth?response_type=code&client_id=oidc_demoapp_expo&redirect_uri=com.identicum.demo.mobile.auth:/callback&kc_action=delete_account",
};

export const getStoredConfig = async (): Promise<typeof defaultConfig> => {
  let config = defaultConfig;

  const storedConfig = await AsyncStorage.getItem(CONFIG_KEY);
  if (storedConfig) {
    const parsedConfig = JSON.parse(storedConfig);
    // Ensure scopes is an array
    if (typeof parsedConfig.scopes === "string") {
      parsedConfig.scopes = parsedConfig.scopes
        .split(",")
        .map((s: string) => s.trim());
    }
    config = parsedConfig;
    console.info('[Config] Using stored config');
  } else {
    console.info('[Config] Using default config');
  }

  return config;
};

export const getAuthConfig = async (): Promise<AuthConfiguration> => {
  let config = await getStoredConfig();

  // Always send the device id; a sherpa_device_id set in the configuration wins
  if (!config.additionalParameters?.sherpa_device_id) {
    const deviceId = await DeviceInfo.getUniqueId();
    config = {
      ...config,
      additionalParameters: {
        ...config.additionalParameters,
        sherpa_device_id: deviceId,
      },
    };
  }
  // Return a complete AuthConfiguration, adding redirectUrl and usePKCE
  const authConfig: AuthConfiguration = {
    ...(config as unknown as AuthConfiguration),
    redirectUrl: "com.identicum.demo.mobile.auth:/callback",
    usePKCE: true,
  } as unknown as AuthConfiguration;

  console.info(`[Config] Auth config ready - issuer: ${authConfig.issuer}, clientId: ${authConfig.clientId}`);
  return authConfig;
};

export const resetAuthConfig = async (): Promise<typeof defaultConfig> => {
  const deviceId = await DeviceInfo.getUniqueId();
  let config = {
    ...defaultConfig,
    additionalParameters: {
      sherpa_device_id: deviceId,
    },
  };

  console.info('[Config] Reset to default config');
  return config;
};

export const saveAuthConfig = async (
  config: typeof defaultConfig
): Promise<void> => {
  console.info('[Config] Saving config to AsyncStorage');
  await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  console.info('[Config] Config saved successfully');
};
