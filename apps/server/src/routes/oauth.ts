import { Request, Response, Router } from "express";
import { sign } from "jsonwebtoken";
import { z } from "zod";

import {
  createUser,
  getUserCount,
  getUserFromField,
  storeInUser,
} from "../database";
import { getPrivateData } from "../database/queries/privateData";
import { SpotifyMe } from "../tools/apis/spotifyApi";
import { get, getWithDefault } from "../tools/env";
import { logger } from "../tools/logger";
import {
  logged,
  validate,
  withGlobalPreferences,
  withHttpClient,
} from "../tools/middleware";
import {
  getSpotifyProvider,
  spotifyProviderCount,
} from "../tools/oauth/Provider";
import { GlobalPreferencesRequest, SpotifyRequest } from "../tools/types";

export const router = Router();

function storeTokenInCookie(
  request: Request,
  response: Response,
  token: string,
) {
  response.cookie("token", token, {
    sameSite: "strict",
    httpOnly: true,
    secure: request.secure,
  });
}

const OAUTH_COOKIE_NAME = "oauth";
const spotifyCallbackOAuthCookie = z.object({
  state: z.string(),
  appId: z.number().optional(),
});
type OAuthCookie = z.infer<typeof spotifyCallbackOAuthCookie>;

/**
 * Picks the least used Spotify application so that users are dispatched
 * evenly over all the configured applications (each Spotify application
 * can only handle a limited number of users).
 */
const getLeastUsedAppId = async () => {
  if (spotifyProviderCount <= 1) {
    return 0;
  }
  const counts: number[] = await Promise.all(
    Array.from({ length: spotifyProviderCount }, (_, appId) =>
      getUserFromField("spotifyAppId", appId, false, false).then(
        (user) => (user ? 1 : 0),
      ),
    ),
  );
  return counts.indexOf(Math.min(...counts));
};

const spotifyCallback = z.object({ code: z.string(), state: z.string() });

// The callback route must be registered before /spotify/:appId so that
// "callback" is not treated as an application id.
router.get("/spotify/callback", withGlobalPreferences, async (req, res) => {
  const { query, globalPreferences } = req as GlobalPreferencesRequest;
  const { code, state } = validate(query, spotifyCallback);

  try {
    const cookie = spotifyCallbackOAuthCookie.parse(
      req.cookies[OAUTH_COOKIE_NAME],
    );

    if (state !== cookie.state) {
      throw new Error("State does not match");
    }

    const spotifyProvider = getSpotifyProvider(cookie.appId);
    const infos = await spotifyProvider.exchangeCode(code, cookie.state);

    const client = spotifyProvider.getHttpClient(infos.accessToken);
    const { data: spotifyMe } = await client.get<SpotifyMe>("/me", {
      priority: "high",
    });
    let user = await getUserFromField("spotifyId", spotifyMe.id, false);
    if (!user) {
      if (!globalPreferences.allowRegistrations) {
        return res.redirect(`${get("CLIENT_ENDPOINT")}/registrations-disabled`);
      }
      const nbUsers = await getUserCount();
      user = await createUser(
        spotifyMe.display_name,
        spotifyMe.id,
        nbUsers === 0,
        cookie.appId ?? 0,
      );
    } else {
      // Keep track of the Spotify application the user belongs to so that
      // token refreshes use the right credentials.
      await storeInUser("_id", user._id, { spotifyAppId: cookie.appId ?? 0 });
    }
    const privateData = await getPrivateData();
    if (!privateData?.jwtPrivateKey) {
      throw new Error("No private data found, cannot sign JWT");
    }
    const token = sign(
      { userId: user._id.toString() },
      privateData.jwtPrivateKey,
      { expiresIn: getWithDefault("COOKIE_VALIDITY_MS", "1h") as `${number}` },
    );
    storeTokenInCookie(req, res, token);
  } catch (e) {
    logger.error(e);
  } finally {
    res.clearCookie(OAUTH_COOKIE_NAME);
  }
  return res.redirect(get("CLIENT_ENDPOINT"));
});

const handleSpotifyLogin = (appId?: number) => async (
  req: Request,
  res: Response,
) => {
  const isOffline = get("OFFLINE_DEV_ID");
  if (isOffline) {
    const privateData = await getPrivateData();
    if (!privateData?.jwtPrivateKey) {
      throw new Error("No private data found, cannot sign JWT");
    }
    const token = sign({ userId: isOffline }, privateData.jwtPrivateKey, {
      expiresIn: getWithDefault("COOKIE_VALIDITY_MS", "1h") as `${number}`,
    });
    storeTokenInCookie(req, res, token);
    res.status(204).end();
    return;
  }
  const resolvedAppId = appId ?? (await getLeastUsedAppId());
  const spotifyProvider = getSpotifyProvider(resolvedAppId);
  const { url, state } = await spotifyProvider.getRedirect();
  const oauthCookie: OAuthCookie = { state, appId: resolvedAppId };

  res.cookie(OAUTH_COOKIE_NAME, oauthCookie, {
    sameSite: "lax",
    httpOnly: true,
    secure: req.secure,
  });

  res.redirect(url);
};

// Login through the least used Spotify application.
router.get("/spotify", handleSpotifyLogin());

// Must be registered before /spotify/:appId so that "me" is not treated
// as an application id.
router.get("/spotify/me", logged, withHttpClient, async (req, res) => {
  const { client } = req as SpotifyRequest;

  try {
    const me = await client.me();
    res.status(200).send(me);
  } catch (e) {
    logger.error(e);
    res.status(500).send({ code: "SPOTIFY_ERROR" });
  }
});

// Login through a specific Spotify application (0-indexed), useful to
// manually dispatch a user on a given application.
router.get("/spotify/:appId", async (req, res) => {
  const appIdParam = Number(req.params.appId);
  if (
    Number.isNaN(appIdParam) ||
    !Number.isInteger(appIdParam) ||
    appIdParam < 0 ||
    appIdParam >= spotifyProviderCount
  ) {
    res.status(404).send({ code: "UNKNOWN_SPOTIFY_APPLICATION" });
    return;
  }
  await handleSpotifyLogin(appIdParam)(req, res);
});

// Public endpoint letting the client know how many Spotify applications
// are configured, so it can display advanced login links.
router.get("/spotify-apps", (_, res) => {
  res.status(200).send({ count: spotifyProviderCount });
});
