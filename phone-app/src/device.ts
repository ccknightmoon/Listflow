// The iPhone side of sender.ts: photo library, files, uploads and sign-in.
import * as FileSystem from "expo-file-system/legacy";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import * as MediaLibrary from "expo-media-library/legacy";
import * as SecureStore from "expo-secure-store";
import { Stop, type Phone, type Pick } from "./sender";
import type { Shot } from "./pick";

export const LISTFLOW = "https://listflow-two.vercel.app";
const MAX_SIDE = 1600, QUALITY = 0.75; // same as the website
const PICK_FILE = `${FileSystem.documentDirectory}pick.json`;
const KEY = "listflow-session";

// ---------- sign-in ----------
interface Session { token: string; refreshToken: string; expiresAt: number; email?: string }
let session: Session | null = null;
let renewing: Promise<void> | null = null;

async function post<T>(path: string, body: unknown, token?: string): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 45_000);
  try {
    const res = await fetch(`${LISTFLOW}/api/app/${path}`, { method: "POST", signal: stop.signal, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { error?: string; signIn?: boolean };
    if (res.ok) return data as T;
    const message = data.error ?? "Listflow didn't answer. Try again.";
    if (data.signIn) throw new SignInAgain(message);
    throw res.status >= 500 && res.status !== 507 ? new Error(message) : new Stop(message);
  } finally {
    clearTimeout(timer);
  }
}
export class SignInAgain extends Stop {}

async function keep(s: Session | null) {
  session = s;
  if (s) await SecureStore.setItemAsync(KEY, JSON.stringify(s), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
  else await SecureStore.deleteItemAsync(KEY);
}
export async function restoreSession(): Promise<string | null> {
  try { session = JSON.parse((await SecureStore.getItemAsync(KEY)) ?? "null") as Session | null; } catch { session = null; }
  return session ? session.email ?? "" : null;
}
export async function signIn(email: string, password: string): Promise<void> {
  await keep(await post<Session>("session", { email, password }));
}
export const signOut = () => keep(null);

async function renew(): Promise<void> {
  renewing ??= (async () => {
    if (!session) throw new SignInAgain("Please sign in again.");
    await keep({ ...session, ...(await post<Session>("session", { refreshToken: session.refreshToken })) });
  })().finally(() => { renewing = null; });
  return renewing;
}
async function api<T>(path: string, body: unknown): Promise<T> {
  if (!session || session.expiresAt * 1000 < Date.now() + 60_000) await renew();
  try {
    return await post<T>(path, body, session!.token);
  } catch (e) {
    if (!(e instanceof SignInAgain)) throw e;
    await renew();
    return post<T>(path, body, session!.token);
  }
}

// ---------- photo library ----------
export async function askForPhotos(): Promise<"all" | "some" | "no"> {
  const p = await MediaLibrary.requestPermissionsAsync(false, ["photo"]);
  return !p.granted ? "no" : p.accessPrivileges === "limited" ? "some" : "all";
}
export async function newestPhotos(after?: string): Promise<{ shots: Shot[]; next: string | null }> {
  const page = await MediaLibrary.getAssetsAsync({ first: 200, after, mediaType: "photo", sortBy: [["creationTime", false]] });
  const shots = page.assets
    .filter((a) => !a.mediaSubtypes?.includes("screenshot"))
    .map((a) => ({ id: a.id, takenAt: a.creationTime, uri: a.uri, width: a.width, height: a.height }));
  return { shots, next: page.hasNextPage ? page.endCursor : null };
}

// ---------- the pick being sent ----------
export async function savedPick(): Promise<Pick | null> {
  try { return JSON.parse(await FileSystem.readAsStringAsync(PICK_FILE)) as Pick; } catch { return null; }
}

export const phone: Phone = {
  async prepare(asset) {
    // A photo that's only in iCloud is downloaded here.
    const info = await MediaLibrary.getAssetInfoAsync(asset, { shouldDownloadFromNetwork: true });
    if (!info?.localUri) throw new Error("not on this phone");
    const uri = info.localUri.split("#")[0];
    const long = Math.max(info.width, info.height);
    const resize = long > MAX_SIDE ? [{ resize: info.width >= info.height ? { width: MAX_SIDE } : { height: MAX_SIDE } }] : [];
    const out = await manipulateAsync(uri, resize, { compress: QUALITY, format: SaveFormat.JPEG });
    return out.uri;
  },
  async upload(file, link) {
    const r = await FileSystem.uploadAsync(link, file, {
      httpMethod: "PUT",
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystem.FileSystemSessionType.BACKGROUND, // iOS keeps sending while the app sleeps
      headers: { "Content-Type": "image/jpeg", "x-upsert": "true" },
    });
    return r.status;
  },
  discard: (file) => FileSystem.deleteAsync(file, { idempotent: true }),
  async save(pick) {
    if (pick) await FileSystem.writeAsStringAsync(PICK_FILE, JSON.stringify(pick));
    else await FileSystem.deleteAsync(PICK_FILE, { idempotent: true });
  },
  api,
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: Date.now,
};

export function newBatchId(): string {
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, hex);
}
