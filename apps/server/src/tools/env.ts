import { z } from "zod";

import { toBoolean, toNumber } from "./zod";

/**
 * Parses the SP_ACCOUNTS env variable containing multiple Spotify applications
 * credentials, allowing the server to dispatch users on more than one
 * Spotify application (each application is limited to 25 users by Spotify).
 *
 * Format: "clientId1:clientSecret1,clientId2:clientSecret2,..."
 */
const toSpotifyAccounts = (value: unknown) => {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  return value
    .split(",")
    .map((entry) => {
      const [publicKey, ...secretParts] = entry.split(":");
      return {
        public: (publicKey ?? "").trim(),
        secret: secretParts.join(":").trim(),
      };
    })
    .filter((account) => account.public !== "" && account.secret !== "");
};

const validators = {
  CLIENT_ENDPOINT: z.string(),
  MAX_IMPORT_CACHE_SIZE: z.preprocess(toNumber, z.number().optional()),
  CORS: z.string().optional(),
  MONGO_ENDPOINT: z.string().optional(),
  SPOTIFY_PUBLIC: z.string(),
  SPOTIFY_SECRET: z.string(),
  SP_ACCOUNTS: z.preprocess(
    toSpotifyAccounts,
    z
      .array(
        z.object({
          public: z.string().min(1),
          secret: z.string().min(1),
        }),
      )
      .optional(),
  ),
  API_ENDPOINT: z.string(),
  PORT: z.preprocess(toNumber, z.number().optional()),
  TIMEZONE: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).optional(),
  NODE_ENV: z.enum(["production", "development"]).optional(),
  OFFLINE_DEV_ID: z.string().optional(),
  COOKIE_VALIDITY_MS: z.string().optional(),
  MONGO_NO_ADMIN_RIGHTS: z.preprocess(toBoolean, z.boolean().optional()),
  PROMETHEUS_USERNAME: z.string().optional(),
  PROMETHEUS_PASSWORD: z.string().optional(),
} as const;

const validatedEnv: Record<string, any> = {};

type EnvVariable = keyof typeof validators;

export function getWithDefault<E extends EnvVariable>(
  variable: E,
  defaultValue: NonNullable<z.infer<(typeof validators)[E]>>,
): NonNullable<z.infer<(typeof validators)[E]>> {
  return validatedEnv[variable] ?? defaultValue;
}

export function get<E extends EnvVariable>(
  variable: E,
): z.infer<(typeof validators)[E]> {
  return validatedEnv[variable];
}

Object.entries(validators).forEach(([key, value]) => {
  const v = process.env[key];
  try {
    const output = value.parse(v);
    validatedEnv[key] = output;
  } catch (e) {
    console.error(`[error] ${key} env variable is missing`);
    if (e instanceof z.ZodError) {
      e.issues.forEach((issue) => {
        console.error(`[error] -> ${issue.message}`);
      });
    }
  }
});

export const logLevel = getWithDefault("LOG_LEVEL", "info");
