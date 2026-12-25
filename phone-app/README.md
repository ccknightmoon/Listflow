# Listflow Photos (iPhone)

Picks up to 500 photos at once in its own grid (no wait on the iPhone's photo
screen) and sends them to Listflow, which sorts them into drafts. Opens in the
free Expo Go app; plan: https://claude.ai/artifact/YK8M4c5oNRs8W9Bd1hz6tg

- `src/sender.ts`: sending rules (no phone code; tested in `src/lib/phone-app-sender.test.ts`)
- `src/pick.ts`: choosing photos
- `src/device.ts`: photo library, files, uploads, sign-in
- Server: `/api/app/{session,batch,finish}`, `src/lib/phone-app*.ts`; the batch's group job waits for the photos (`processGroup`)
- Release: `.github/workflows/phone-app.yml` (secret `EXPO_TOKEN`)

Keep the Expo SDK equal to the one the App Store's Expo Go supports (58).
"Test only" is on by default: photos are counted, then deleted; no drafts.
