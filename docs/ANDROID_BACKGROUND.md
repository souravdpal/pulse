# Android background playback

The web player uses one persistent `<audio>` element for direct, authorized audio URLs and the Media Session API for lock-screen metadata and transport controls. WebView behavior still depends on the wrapper and Android version. For reliable background playback, the APK should own a native media session and foreground service.

## Wrapper requirements

- Add `android.permission.FOREGROUND_SERVICE` and `android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK` to the manifest. Declare the playback service with `android:foregroundServiceType="mediaPlayback"`; request `POST_NOTIFICATIONS` on Android 13+ if the app shows its own notification.
- Start a foreground service while a user-initiated audio track is playing. Publish a media notification with play/pause, previous, next, seek, title, artist, album art, and playback position. Use Media3 (`MediaSession`/`MediaSessionService`) or `MediaSessionCompat` and Android's media-style notification.
- Keep the native session and WebView in sync. Forward notification and headset media-button actions to the web player's Media Session handlers (or a small JavaScript bridge), and forward browser playback/metadata changes to the native session. Do not start playback without a user action.
- Configure the WebView with `webView.settings.mediaPlaybackRequiresUserGesture = false` if the wrapper needs it. Keep the in-page user gesture as the normal start path; this setting does not override Android audio focus or guarantee that WebView timers continue in the background.
- Let Android audio focus handle calls and other interruptions. Pause on focus loss/headset removal, update the notification, and resume only when the focus callback says it is appropriate. Acquire a partial wake lock only while playback needs it, release it on pause/stop, and let the foreground service keep the process alive.
- Direct media endpoints should return a stable, authorized URL, a correct audio `Content-Type`, and byte-range support when possible. Avoid short-lived URLs if playback state must survive reloads.

The web app does not contain an Android project or native service implementation; these steps belong in the APK wrapper.
