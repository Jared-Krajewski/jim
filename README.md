# Jim

fitness tracker

<img height="568" alt="Simulator Screenshot - iPhone 11 Pro Max - 2026-05-13 at 13 27 59" src="https://github.com/user-attachments/assets/0f54ede4-ecee-40ae-83bb-69ef35555eb1" />
<img height="568" alt="Simulator Screenshot - iPhone 11 Pro Max - 2026-05-13 at 13 28 12" src="https://github.com/user-attachments/assets/d892048f-104c-4574-9650-3e086c1c34eb" />
<img height="568" alt="Simulator Screenshot - iPhone 11 Pro Max - 2026-05-13 at 13 28 06" src="https://github.com/user-attachments/assets/d862aa12-4904-496a-8d71-ea3c5fe23a48" />
<img height="568" alt="Simulator Screenshot - iPhone 11 Pro Max - 2026-05-13 at 13 28 12" src="https://github.com/user-attachments/assets/d95ac044-5f9f-4620-881c-c860de1b7c64" />
<img height="568" alt="Simulator Screenshot - iPhone 11 Pro Max - 2026-05-13 at 13 33 50" src="https://github.com/user-attachments/assets/a21c1cc0-86bd-415c-be4d-0a97eb5e302c" />


## Your data

Workouts, templates and exercises are kept in a database on the phone. There are
no accounts and no servers.

On iPhone, Jim also backs up to the user's own iCloud Drive, in a folder named
"jim":

- **When:** a few seconds after a change, and when the app leaves the screen. A
  workout in progress is backed up once it ends.
- **First time:** nothing is saved to iCloud until the user has seen a message
  about it, with the option to turn it off. The switch is in Settings.
- **Restoring:** a new install that finds a backup offers to restore it. Settings
  > Restore from iCloud lists earlier ones.
- **What's kept:** up to 10 backups per install, plus the one with the most
  workouts. For each day that's the newest one and the fullest one.
- **What's in it:** workouts, templates and exercises. The dark mode and lbs/kg
  settings are not included.

TestFlight and App Store builds are the same app to the phone, so installing one
over the other keeps the data. They also share the same iCloud backups.

Settings can also export and import the same data as a JSON file.

The code is in `src/cloudBackup.ts` (what to save and keep), `src/BackupContext.tsx`
(when), and `plugins/ios-src/CloudBackup*` (iCloud files).

## Rest timer and Apple Watch

The rest timer can be controlled from the app, the lock screen and an Apple
Watch. The watch app is optional: it comes with the iPhone app, and nothing
changes for people without a watch.

- **One timer:** each device keeps a copy of the timer. The countdown and the
  rest length are each stamped with when they last changed, and the newest wins
  (`targets/_shared/RestTimerState.swift`).
- **On iPhone:** `targets/live-timer/_shared/RestTimerCenter.swift` holds the
  timer, the lock screen activity and the "Rest complete" alert. It works while
  JS isn't running. `src/TimerContext.tsx` shows the same timer in the app.
- **On the watch:** `targets/watch/`. Changes go through
  `targets/watch/_shared/RestTimerLink.swift`.
- **Mirrored timer:** iOS also shows the lock screen timer in the watch's Smart
  Stack, with its own layout and buttons (`WatchTimerActivityView` in
  `targets/live-timer/LiveTimerLiveActivity.swift`). It works without the watch
  app. Tapping it outside the buttons opens the watch app if it's installed, and
  otherwise offers to open jim on the iPhone.
- **Alert:** the iPhone schedules it, and iOS shows it on the watch while the
  iPhone is locked. The watch only schedules its own if it can't reach the iPhone.

## Getting Started

Install dependencies:

```bash
bun install
```

## Development

Start the Expo development server:

```bash
npx expo start -c
```

Run on iOS simulator/device:

```bash
bun run ios
```

Run on Android emulator/device:

```bash
bun run android
```

Run on web:

```bash
bun run web
```

## Native Build / Prebuild

Generate native iOS and Android projects:

```bash
npx expo prebuild --platform ios --clean
```

If you need both platforms:

```bash
npx expo prebuild --clean
```

Building for iOS also builds the watch app, so Xcode needs watchOS installed
(Xcode > Settings > Components).

`ios/` and `android/` are generated and not committed. Prebuild deletes and
recreates them, so make native changes in `plugins/` and `targets/`.

## Releasing to TestFlight

1. Set `version` and `ios.buildNumber` in `app.config.js`, and `version` in
   `package.json`. The build number must be higher than the last one uploaded to
   App Store Connect.
2. Run `npx expo prebuild --platform ios --clean`.
3. In Xcode, open `ios/jim.xcworkspace`, choose Product > Archive, then
   Distribute App > App Store Connect.

The app uses the iCloud container `iCloud.com.jaredkrajewski.jim`. Xcode's
automatic signing sets it up the first time.

If what the app stores or sends changes, also update the text at the bottom of
Settings, the policy at https://www.jaredkrajewski.com/privacy/jim, and the App
Privacy answers in App Store Connect.
