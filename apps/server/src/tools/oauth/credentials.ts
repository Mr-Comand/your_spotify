import { get } from "../env";

export interface SpotifyCredentials {
  public: string;
  secret: string;
  scopes: string;
  redirectUri: string;
}

const scopes = [
  "user-read-private",
  "user-read-email",
  "user-read-recently-played",
  "user-modify-playback-state",
  "playlist-modify-private",
  "playlist-modify-public",
].join(" ");

const redirectUri = `${get("API_ENDPOINT")}/oauth/spotify/callback`;

// Multiple Spotify applications can be configured through the SP_ACCOUNTS
// env variable ("clientId1:secret1,clientId2:secret2, ..."). Each Spotify
// application can only handle a limited number of users, so defining
// several of them allows the server to dispatch users over multiple apps.
// SPOTIFY_PUBLIC / SPOTIFY_SECRET are kept for backward compatibility and
// are used when SP_ACCOUNTS is not defined.
const accounts = get("SP_ACCOUNTS");

const accountsCredentials: SpotifyCredentials[] = (accounts ?? []).map(
  (account) => ({
    public: account.public,
    secret: account.secret,
    scopes,
    redirectUri,
  }),
);

const legacyCredentials: SpotifyCredentials[] = [
  {
    public: get("SPOTIFY_PUBLIC"),
    secret: get("SPOTIFY_SECRET"),
    scopes,
    redirectUri,
  },
];

export const spotifyCredentials: SpotifyCredentials[] =
  accountsCredentials.length > 0 ? accountsCredentials : legacyCredentials;
