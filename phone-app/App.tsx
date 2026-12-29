import { Image } from "expo-image";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Linking, Pressable, StyleSheet, Switch, Text, TextInput, useColorScheme, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { askForPhotos, LISTFLOW, newBatchId, newestPhotos, phone, restoreSession, savedPick, SignInAgain, signIn, signOut } from "./src/device";
import { pickRange, shotOrder, takenToday, toggle, type Shot } from "./src/pick";
import { send, Stop, type Pick, type Progress, type Result } from "./src/sender";

const MAX = 500, COLUMNS = 4;
const light = { bg: "#f7f7f5", card: "#ffffff", text: "#1b1b1a", soft: "#64645f", line: "#dededa", accent: "#0f766e", danger: "#b42318" };
const dark = { bg: "#141413", card: "#20201f", text: "#f4f4f1", soft: "#aaa9a3", line: "#383836", accent: "#2dd4bf", danger: "#ff8a7a" };
const useColors = () => (useColorScheme() === "dark" ? dark : light);
const words = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");
const clock = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

export default function App() {
  const c = useColors();
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [pick, setPick] = useState<Pick | null>(null);
  useEffect(() => {
    void (async () => {
      const [who, left] = await Promise.all([restoreSession(), savedPick()]);
      setPick(left); // a pick that wasn't finished carries on
      setEmail(who);
    })();
  }, []);
  const out = () => { void signOut(); setEmail(null); };
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        {email === undefined ? <ActivityIndicator style={{ marginTop: 80 }} />
          : email === null ? <SignIn onDone={() => setEmail("")} />
          : pick ? <Sending pick={pick} onClose={() => setPick(null)} onSignIn={() => setEmail(null)} />
          : <Picker onSend={setPick} onSignOut={out} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Button({ label, onPress, disabled, quiet }: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [s.button, { backgroundColor: quiet ? "transparent" : c.accent, borderColor: quiet ? c.line : c.accent, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}>
      <Text style={{ fontSize: 17, fontWeight: "600", color: quiet ? c.text : c === dark ? "#10201e" : "#ffffff" }}>{label}</Text>
    </Pressable>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const c = useColors();
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setError(null);
    try { await signIn(email.trim(), password); onDone(); } catch (e) { setError(words(e)); } finally { setBusy(false); }
  };
  const field = [s.input, { backgroundColor: c.card, borderColor: c.line, color: c.text }];
  return (
    <View style={{ padding: 20, gap: 12 }}>
      <Text style={[s.title, { color: c.text }]}>Listflow Photos</Text>
      <Text style={{ color: c.soft, fontSize: 16 }}>Sign in with your Listflow email and password.</Text>
      <TextInput style={field} placeholder="Email" placeholderTextColor={c.soft} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" />
      <TextInput style={field} placeholder="Password" placeholderTextColor={c.soft} value={password} onChangeText={setPassword} secureTextEntry textContentType="password" onSubmitEditing={() => void go()} />
      {error && <Text style={{ color: c.danger, fontSize: 16 }}>{error}</Text>}
      <Button label={busy ? "Signing in…" : "Sign in"} disabled={busy || !email || !password} onPress={() => void go()} />
    </View>
  );
}

function Picker({ onSend, onSignOut }: { onSend: (p: Pick) => void; onSignOut: () => void }) {
  const c = useColors();
  const { width } = useWindowDimensions();
  const [access, setAccess] = useState<"all" | "some" | "no" | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [test, setTest] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  const page = useRef<{ next: string | null; busy: boolean }>({ next: null, busy: false });

  const more = useCallback(async (first = false) => {
    if (page.current.busy || (!first && !page.current.next)) return;
    page.current.busy = true;
    try {
      const r = await newestPhotos(first ? undefined : page.current.next!);
      page.current.next = r.next;
      setShots((old) => (first ? r.shots : [...old, ...r.shots.filter((x) => !old.some((o) => o.id === x.id))]));
    } catch (e) { setError(words(e)); } finally { page.current.busy = false; }
  }, []);
  useEffect(() => { void askForPhotos().then((a) => { setAccess(a); if (a !== "no") void more(true); }, (e) => setError(words(e))); }, [more]);
  // Enough loaded for "Last 200" without scrolling.
  useEffect(() => { if (shots.length && shots.length < 400) void more(); }, [shots.length, more]);

  const size = width / COLUMNS;
  const today = takenToday(shots, new Date());
  const quick: Array<[string, string[]]> = [[`Today (${today.length})`, today], ...[50, 100, 200].filter((n) => shots.length >= n).map((n): [string, string[]] => [`Last ${n}`, shots.slice(0, n).map((x) => x.id)])];
  const start = () => {
    const list = shotOrder(shots, chosen);
    onSend({ id: newBatchId(), assets: list.map((x) => x.id), times: list.map((x) => x.takenAt || null), test, startedAt: Date.now(), unreadable: [] });
  };

  if (access === "no") return (
    <View style={{ padding: 20, gap: 12 }}>
      <Text style={[s.title, { color: c.text }]}>Allow your photos</Text>
      <Text style={{ color: c.soft, fontSize: 16 }}>This app needs to see your photos so you can pick them. Tap below, then Photos, then Full Access.</Text>
      <Button label="Open iPhone settings" onPress={() => void Linking.openSettings()} />
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 8 }}>
        <View style={s.row}>
          <Text style={[s.title, { color: c.text, flex: 1 }]}>Pick photos</Text>
          <Pressable onPress={onSignOut} hitSlop={12}><Text style={{ color: c.soft, fontSize: 15 }}>Sign out</Text></Pressable>
        </View>
        <Text style={{ color: c.soft, fontSize: 14 }}>Tap one photo, then press and hold another to pick everything between them.</Text>
        {access === "some" && <Text style={{ color: c.danger, fontSize: 14 }} onPress={() => void Linking.openSettings()}>You only allowed some photos. Tap here to allow all of them.</Text>}
        {error && <Text style={{ color: c.danger, fontSize: 14 }}>{error}</Text>}
        <View style={[s.row, { flexWrap: "wrap" }]}>
          {quick.map(([label, ids]) => (
            <Pressable key={label} disabled={!ids.length} onPress={() => { setChosen(new Set(ids.slice(0, MAX))); last.current = ids[0] ?? null; }} style={[s.chip, { borderColor: c.line, backgroundColor: c.card, opacity: ids.length ? 1 : 0.5 }]}>
              <Text style={{ color: c.text, fontSize: 14 }}>{label}</Text>
            </Pressable>
          ))}
          {chosen.size > 0 && <Pressable onPress={() => setChosen(new Set())} style={[s.chip, { borderColor: c.line }]}><Text style={{ color: c.soft, fontSize: 14 }}>Clear</Text></Pressable>}
        </View>
      </View>
      <FlatList
        data={shots}
        numColumns={COLUMNS}
        keyExtractor={(x) => x.id}
        extraData={chosen}
        getItemLayout={(_, i) => ({ length: size, offset: size * i, index: i })}
        onEndReached={() => void more()}
        onEndReachedThreshold={2}
        renderItem={({ item }) => {
          const on = chosen.has(item.id);
          return (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => { last.current = item.id; setChosen((old) => toggle(old, item.id, MAX)); }}
              onLongPress={() => { setChosen((old) => pickRange(shots, old, last.current, item.id, MAX)); last.current = item.id; }}
              style={{ width: size, height: size, padding: 1 }}
            >
              <Image source={{ uri: item.uri }} recyclingKey={item.id} style={{ flex: 1, opacity: on ? 0.6 : 1 }} contentFit="cover" />
              {on && <View style={[s.tick, { backgroundColor: c.accent }]}><Text style={{ color: c === dark ? "#10201e" : "#fff", fontWeight: "700" }}>✓</Text></View>}
            </Pressable>
          );
        }}
      />
      <View style={{ padding: 16, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, backgroundColor: c.card }}>
        <View style={s.row}>
          <Text style={{ color: c.text, fontSize: 15, flex: 1 }}>{test ? "Test only: photos are counted, then deleted" : "Real batch: Listflow makes drafts"}</Text>
          <Switch accessibilityLabel="Test only" value={test} onValueChange={setTest} />
        </View>
        <Button label={chosen.size ? `Send ${chosen.size} photo${chosen.size === 1 ? "" : "s"}` : "Pick photos to send"} disabled={!chosen.size} onPress={start} />
      </View>
    </View>
  );
}

function Sending({ pick, onClose, onSignIn }: { pick: Pick; onClose: () => void; onSignIn: () => void }) {
  const c = useColors();
  const [p, setP] = useState<Progress | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [error, setError] = useState<{ text: string; final: boolean; signIn: boolean } | null>(null);
  const running = useRef(false);
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError(null);
    await activateKeepAwakeAsync("sending").catch(() => {});
    try { setDone(await send(pick, phone, setP)); } catch (e) { setError({ text: words(e), final: e instanceof Stop && !(await savedPick()), signIn: e instanceof SignInAgain }); } finally {
      running.current = false;
      void deactivateKeepAwake("sending").catch(() => {});
    }
  }, [pick]);
  useEffect(() => { void run(); }, [run]);

  const total = pick.assets.length;
  if (done) return (
    <View style={{ padding: 20, gap: 14 }}>
      <Text style={[s.title, { color: c.text }]}>{done.missing ? `${done.arrived} of ${total} arrived` : `All ${done.arrived} photos arrived`}</Text>
      <Text style={{ color: c.soft, fontSize: 16 }}>It took {clock(done.seconds)}.{done.unreadable ? ` ${done.unreadable} couldn't be read on this phone, so they were left out.` : ""}</Text>
      <Text style={{ color: c.text, fontSize: 16 }}>{pick.test ? "This was a test. The test photos have been deleted and no drafts were made." : "Listflow is sorting them into items now. You can close this app."}</Text>
      {!pick.test && <Button label="Open Listflow" onPress={() => void Linking.openURL(`${LISTFLOW}/batches`)} />}
      <Button quiet label="Send more photos" onPress={onClose} />
    </View>
  );
  const bar = (label: string, n: number) => (
    <View style={{ gap: 6 }}>
      <Text style={{ color: c.text, fontSize: 16 }}>{label}: {n} of {total}</Text>
      <View style={{ height: 10, borderRadius: 5, backgroundColor: c.line, overflow: "hidden" }}><View style={{ height: 10, width: `${(n / total) * 100}%`, backgroundColor: c.accent }} /></View>
    </View>
  );
  return (
    <View style={{ padding: 20, gap: 18 }}>
      <Text style={[s.title, { color: c.text }]}>{pick.test ? "Test: sending" : "Sending"} {total} photos</Text>
      {bar("Ready", p?.ready ?? 0)}
      {bar("Sent", p?.sent ?? 0)}
      {!error && <Text style={{ color: p?.safe ? c.accent : c.text, fontSize: 18, fontWeight: "600" }}>{p?.safe ? "Safe to leave. Your iPhone keeps sending. Don't swipe this app away." : "Keep this app open until it says Safe to leave."}</Text>}
      {p?.note && !error && <Text style={{ color: c.soft, fontSize: 15 }}>{p.note}</Text>}
      {error && <>
        <Text style={{ color: c.danger, fontSize: 16 }}>{error.text}</Text>
        {error.signIn ? <Button label="Sign in" onPress={onSignIn} /> : error.final ? <Button label="Back to photos" onPress={onClose} /> : <Button label="Try again" onPress={() => void run()} />}
        {!error.final && <Button quiet label="Stop this batch" onPress={() => { void phone.save(null).then(onClose); }} />}
      </>}
    </View>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 24, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  button: { minHeight: 52, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  input: { minHeight: 50, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontSize: 17 },
  chip: { minHeight: 40, justifyContent: "center", borderRadius: 20, borderWidth: 1, paddingHorizontal: 14 },
  tick: { position: "absolute", right: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
