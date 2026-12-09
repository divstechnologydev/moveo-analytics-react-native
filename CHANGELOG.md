# Changelog

## 1.1.0 (2026-12-09)

This release adds Remote Config: you can change the library's settings in apps that are already installed, without an app release. No code changes are needed to upgrade.

### New

#### Remote Config

Your organization can now set five of the library's settings in the [Moveo One App](https://app.moveo.one/), in the organization's settings (admin role required):

| Setting | Range |
|---|---|
| Predict timeout | 100 to 5000 ms |
| Max buffer size | 10 to 5000 events |
| Flush interval | 1 to 300 seconds |
| Logging | on / off |
| Latency tracking | on / off |

- The library fetches Remote Config in the background when the instance is created and when you call `initialize` with an API key. It never delays your app's start, tracking or `predict`.
- A change reaches each device the next time the app is launched on it.
- For each setting, the library uses the Remote Config value if one is set, then the value set in code, then the default.
- Nothing is saved on the device. If the fetch fails or the device is offline, the values set in code and the defaults apply.

#### Two new setters

- `setPredictTimeout(timeoutMs)`: 100 to 5000 ms, default 500.
- `setMaxBufferSize(size)`: 10 to 5000 events, default 500.

A value outside the range is clamped to the nearest limit.

### Changes you may notice

- **Remote values override values set in code.** If your organization sets a value in Remote Config, it wins over the matching setter, in both directions: for example, logging enabled in code can be switched off remotely. Until your organization sets something, nothing changes. To opt out, create the instance with `MoveoOne.getInstance("YOUR_API_KEY", { remoteConfigEnabled: false })`, and pass the same option to `initialize` if you call it.
- **The default predict timeout is now 500 ms.** It was fixed at 400 ms before. Call `setPredictTimeout(400)` to keep the earlier value.
- **The library reports version 1.1.0** in the session start event, matching the Moveo One iOS, Android and Flutter libraries that support Remote Config.
- **Failed requests are logged as a short message.** With logging on, a failed request prints a message with the HTTP status, where earlier versions printed the whole error object.

### Upgrading

```
npm install moveo-one-analytics-react-native@1.1.0
```

Every existing method keeps its name and arguments. See "Remote Config" and "Upgrading to 1.1.0" in the README for details.
