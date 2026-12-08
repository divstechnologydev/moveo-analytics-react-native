# Moveo Analytics React Native Library

<img src="https://www.moveo.one/assets/og_white.png" alt="Moveo Analytics Logo" width="200" />

**Current version: 1.1.0**

A powerful analytics library for React Native applications that provides comprehensive user interaction tracking and behavioral analysis through the Moveo One platform.

## Table of Contents

1. [Introduction](#introduction)
2. [Quick Start Guide](#quick-start-guide)
   - [Prerequisites](#prerequisites)
   - [Installation](#installation)
   - [Library Initialization](#library-initialization)
   - [Setup](#setup)
   - [Metadata and Additional Metadata](#metadata-and-additional-metadata)
   - [Track Data](#track-data)
3. [Remote Config](#remote-config)
4. [Upgrading to 1.1.0](#upgrading-to-110)
5. [Event Types and Actions](#event-types-and-actions)
6. [Comprehensive Example Usage](#comprehensive-example-usage)
7. [Prediction API](#prediction-api)
8. [Obtain API Key](#obtain-api-key)
9. [Dashboard Access](#dashboard-access)
10. [Running the Tests](#running-the-tests)
11. [Support](#support)

## Introduction

Moveo Analytics React Native Library is designed to capture and analyze user interactions within your React Native application. It provides detailed insights into user behavior, interaction patterns, and application usage through a comprehensive tracking system.

The library supports:
- **Context-based tracking** for organizing user sessions
- **Semantic grouping** for logical element organization
- **Flexible metadata** for enhanced analytics
- **Data processing** with configurable flush intervals
- **Multiple event types and actions** for comprehensive interaction capture
- **Pre-built components** for automatic tracking
- **Remote Config** for changing the library's settings in installed apps without an app release

## Quick Start Guide

### Prerequisites

- React Native project
- Node.js and npm installed
- Moveo One API key (obtain from [Moveo One App](https://app.moveo.one/))

### Installation

Install the package using npm:

```bash
npm install moveo-one-analytics-react-native
```

### Library Initialization

Initialize the library in your main App component:

```jsx
import { MoveoOne } from "moveo-one-analytics-react-native";

// Initialize with your API token
const moveoInstance = MoveoOne.getInstance("YOUR_API_KEY");
```

`getInstance` returns at once. The first call creates the instance and starts fetching your organization's [Remote Config](#remote-config) in the background, unless you turn that off with the optional second argument. Later calls return the same instance and ignore their arguments.

### Setup

Configure optional parameters for your tracking needs. Every setter is optional:

```jsx
// Flush interval, in milliseconds: how long buffered events wait before they are sent.
// A value set in Remote Config overrides this one.
moveoInstance.setFlushInterval(20000); // 20 seconds

// Logging to the console, for debugging.
// A value set in Remote Config overrides this one.
moveoInstance.setLogging(true);

// Latency tracking for predictions.
// A value set in Remote Config overrides this one.
moveoInstance.calculateLatency(true);

// Predict timeout, in milliseconds.
// A value set in Remote Config overrides this one.
moveoInstance.setPredictTimeout(800);

// Max buffer size: the number of buffered events at which a flush is forced.
// A value set in Remote Config overrides this one.
moveoInstance.setMaxBufferSize(200);
```

| Setter | Unit | Default | Allowed range |
|--------|------|---------|---------------|
| `setFlushInterval(interval)` | milliseconds | 10000 (10 seconds) | 5000 to 60000 |
| `setLogging(enabled)` | `true` / `false` | `false` | |
| `calculateLatency(enabled)` | `true` / `false` | `true` | |
| `setPredictTimeout(timeoutMs)` | milliseconds | 500 | 100 to 5000 |
| `setMaxBufferSize(size)` | events | 500 | 10 to 5000 |

`setPredictTimeout` and `setMaxBufferSize` are new in version 1.1.0. A predict timeout or max buffer size outside the allowed range is not rejected: it is clamped to the nearest limit, and the library logs that it did so when logging is enabled. For example, `setPredictTimeout(50)` applies 100 ms. A value that is not a whole number is ignored and logged, and the setting keeps its previous value.

`setFlushInterval` works as in earlier versions: a value outside 5000 to 60000 ms (5 to 60 seconds) is refused and logged, and the flush interval keeps its previous value.

A new predict timeout applies from the next `predict` call, a new max buffer size from the next tracked event, and a new flush interval from the next time the flush timer is scheduled.

Each of these five settings can also be set in [Remote Config](#remote-config), and a value set there overrides the one set in code. A flush interval set in Remote Config can be anywhere from 1 to 300 seconds, so it can be shorter or longer than `setFlushInterval` accepts.

Buffered events are sent when the flush interval has passed or the max buffer size is reached. The library does not send them when the app is closed, so events tracked in the last moments before that can be lost; a shorter flush interval narrows that window.

### Metadata and Additional Metadata

The library supports two types of metadata management:

#### updateSessionMetadata()

Updates current session metadata. Session metadata should split sessions by information that influences content or creates visually different variations of the same application. Sessions split by these parameters will be analyzed separately by our UX analyzer.

**Session metadata examples:**
- `sessionMetadata.put("test", "a");`
- `sessionMetadata.put("locale", "eng");`
- `sessionMetadata.put("app_version", "2.1.0");`

#### updateAdditionalMetadata()

Updates additional metadata for the session. This is used as data enrichment and enables specific queries or analysis by the defined split.

**Additional metadata examples:**
- `additionalMetadata.put("user_country", "US");`
- `additionalMetadata.put("company", "example_company");`
- `additionalMetadata.put("user_role", "admin"); // or "user", "manager", "viewer"`
- `additionalMetadata.put("acquisition_channel", "organic"); // or "paid", "referral", "direct"`
- `additionalMetadata.put("device_category", "mobile"); // or "desktop", "tablet"`
- `additionalMetadata.put("subscription_plan", "pro"); // or "basic", "enterprise"`
- `additionalMetadata.put("has_purchased", "true"); // or "false"`

**Metadata Support in Track and Tick Events:**

```jsx
import { TYPE, ACTION } from 'moveo-one-analytics-react-native';

// Track with metadata
moveoInstance.track("checkout_screen", {
  semanticGroup: "user_interactions",
  id: "checkout_button",
  type: TYPE.BUTTON,
  action: ACTION.CLICK,
  value: "proceed_to_payment"
});

// Tick with metadata
moveoInstance.tick({
  semanticGroup: "content_interactions",
  id: "product_card",
  type: TYPE.CARD,
  action: ACTION.APPEAR,
  value: "product_view"
});
```

### Track Data

#### Understanding start() Calls and Context

**Single Session, Single Start**

You **do not need multiple start() calls for multiple contexts**. The `start()` method is called only **once at the beginning of a session** and must be called before any `track()` or `tick()` calls.

```jsx
// Start session with context
moveoInstance.start("main_app_flow", {
  test: "a",
  locale: "eng"
});
```

#### When to Use Each Tracking Method

**Use track() when:**
- You want to explicitly specify the event context
- You need to change context between events
- You want to use different context than one specified in start method

```jsx
import { TYPE, ACTION } from 'moveo-one-analytics-react-native';

moveoInstance.track("checkout_process", {
  semanticGroup: "user_interactions",
  id: "payment_button",
  type: TYPE.BUTTON,
  action: ACTION.CLICK,
  value: "pay_now"
});
```

**Use tick() when:**
- You're tracking events within the same context
- You want tracking without explicitly defining context
- You want to track events in same context specified in start method

```jsx
import { TYPE, ACTION } from 'moveo-one-analytics-react-native';

moveoInstance.tick({
  semanticGroup: "screen_0",
  id: "text_view_1",
  type: TYPE.TEXT,
  action: ACTION.VIEW,
  value: "welcome_message"
});
```

#### Context Definition

- **Context** represents large, independent parts of the application and serves to divide the app into functional units that can exist independently of each other
- Examples: `onboarding`, `main_app_flow`, `checkout_process`

#### Semantic Groups

- **Semantic groups** are logical units **within a context** that group related elements
- Depending on the application, this could be a group of elements or an entire screen (most common)
- Examples: `navigation`, `user_input`, `content_interaction`

## Remote Config

Remote Config lets you change how the library behaves in apps that are already installed, without an app release. It is a set of values held in Moveo One for your organization. There is one Remote Config per organization, so it applies to every app that uses that organization's API key and to no other.

### Where to set it

Remote Config is set in the [Moveo One App](https://app.moveo.one/), in the settings of your organization. Changing it requires the admin role on the organization; other members can see the current values. No change to your app's code is needed: the library picks up whatever is set there.

### What it controls

Remote Config can set the same five settings you can set in code:

| Setting | Setter in code | Remote Config range |
|---------|----------------|---------------------|
| Predict timeout | `setPredictTimeout(timeoutMs)` | 100 to 5000 ms |
| Max buffer size | `setMaxBufferSize(size)` | 10 to 5000 events |
| Flush interval | `setFlushInterval(interval)` | 1 to 300 seconds |
| Logging | `setLogging(enabled)` | on / off |
| Latency tracking | `calculateLatency(enabled)` | on / off |

Each setting is independent: your organization can set one remotely and leave the others unset. Nothing else is remotely configurable.

### Precedence

For each setting, the library uses the first of these that is set:

1. the value in **Remote Config**,
2. the value **set in code** with the setter,
3. the **default**.

A remote value overrides the setter in both directions. Logging enabled in code can be switched off remotely, and latency tracking disabled in code can be switched on remotely. If your organization sets nothing in Remote Config, the library behaves exactly as your code and the defaults say.

Remotely enabled logging prints to the console exactly the lines `setLogging(true)` prints. It is intended for short diagnostic periods and should be switched off again afterwards.

### When it is fetched

- The library fetches Remote Config when the instance is created with `MoveoOne.getInstance(token)`, and when you call `initialize` with an API key, and at no other time. There is no periodic refresh and no refresh when the app returns to the foreground.
- The fetch runs in the background. `getInstance` and `initialize` return immediately, and tracking, flushing and `predict` never wait for it.
- The library fetches once per API key per launch: once the fetch has succeeded, calling `initialize` again with the same API key makes no further request during that launch. Calling it with a different API key discards the values fetched for the previous one and fetches for the new one.
- If the fetch fails, the app carries on with the values set in code or the defaults. A failure that may be momentary (no connection, a timeout, a server error) is retried once, 5 seconds later.

A change made to Remote Config therefore reaches each device the next time the app is launched on it.

### When a fetched value takes effect

A fetched value is used from the moment it arrives, in the current launch:

| Setting | Takes effect |
|---------|--------------|
| Predict timeout | at the next `predict` call |
| Max buffer size | at the next tracked event |
| Flush interval | the next time the flush timer is scheduled; a timer already running is left to fire |
| Logging | immediately |
| Latency tracking | immediately |

### Nothing is stored on the device

Remote Config is held in memory only. The library writes nothing to your app's storage for it. Each launch therefore uses the values set in code or the defaults until the fetch returns, and for the whole launch when the device is offline.

### Turning Remote Config off

Remote Config is on by default. To turn it off, pass `{ remoteConfigEnabled: false }` as the second argument when you create the instance:

```jsx
const moveoInstance = MoveoOne.getInstance("YOUR_API_KEY", { remoteConfigEnabled: false });
```

The second argument is optional: `MoveoOne.getInstance("YOUR_API_KEY")` without it leaves Remote Config on. When it is off, the library makes no Remote Config request at all, and only the values set in code and the defaults apply.

If your app also calls `initialize`, pass `{ remoteConfigEnabled: false }` there as well. `initialize` with the API key alone turns Remote Config on:

```jsx
moveoInstance.initialize("YOUR_API_KEY", { remoteConfigEnabled: false });
```

## Upgrading to 1.1.0

Version 1.1.0 needs no code changes: every existing method keeps its name, arguments and behaviour. An app that changes nothing can observe three things after upgrading:

- **The default predict timeout is 500 ms.** It was fixed at 400 ms in earlier versions, so a `predict` call that sets nothing waits up to 100 ms longer before it reports a timeout. Call `setPredictTimeout(400)` to keep the earlier value. See [Predict Timeout](#predict-timeout).
- **The library reports version 1.1.0.** This is the `libVersion` sent with the session start event. The version number matches the Moveo One iOS, Android and Flutter libraries that support Remote Config.
- **The log prints a message for a failed request.** With logging on, a request that fails is logged as a short message, with the HTTP status when there is one, where earlier versions printed the whole error object.

The library also starts fetching your organization's [Remote Config](#remote-config) when the instance is created. Until your organization sets something there, it changes nothing; see [Turning Remote Config off](#turning-remote-config-off) if you do not want it.

## Event Types and Actions

### Available Event Types

| Type | Description |
|------|-------------|
| `button` | Interactive buttons |
| `text` | Text elements |
| `textEdit` | Text input fields |
| `image` | Single images |
| `images` | Multiple images |
| `image_scroll_horizontal` | Horizontal image scrolling |
| `image_scroll_vertical` | Vertical image scrolling |
| `picker` | Selection pickers |
| `slider` | Slider controls |
| `switchControl` | Toggle switches |
| `progressBar` | Progress indicators |
| `checkbox` | Checkbox controls |
| `radioButton` | Radio button controls |
| `table` | Table views |
| `collection` | Collection views |
| `segmentedControl` | Segmented controls |
| `stepper` | Stepper controls |
| `datePicker` | Date pickers |
| `timePicker` | Time pickers |
| `searchBar` | Search bars |
| `webView` | Web view components |
| `scrollView` | Scroll views |
| `activityIndicator` | Loading indicators |
| `video` | Video elements |
| `videoPlayer` | Video players |
| `audioPlayer` | Audio players |
| `map` | Map components |
| `tabBar` | Tab bar components |
| `tabBarPage` | Tab bar pages |
| `tabBarPageTitle` | Tab bar page titles |
| `tabBarPageSubtitle` | Tab bar page subtitles |
| `toolbar` | Toolbar components |
| `alert` | Alert dialogs |
| `alertTitle` | Alert titles |
| `alertSubtitle` | Alert subtitles |
| `modal` | Modal dialogs |
| `toast` | Toast notifications |
| `badge` | Badge elements |
| `dropdown` | Dropdown menus |
| `card` | Card components |
| `chip` | Chip elements |
| `grid` | Grid layouts |
| `custom` | Custom elements |

### Available Event Actions

| Action | Description |
|--------|-------------|
| `click` | Element clicked |
| `view` | Element viewed |
| `appear` | Element appeared |
| `disappear` | Element disappeared |
| `swipe` | Swipe gesture |
| `scroll` | Scroll action |
| `drag` | Drag action |
| `drop` | Drop action |
| `tap` | Tap gesture |
| `doubleTap` | Double tap gesture |
| `longPress` | Long press gesture |
| `pinch` | Pinch gesture |
| `zoom` | Zoom action |
| `rotate` | Rotate action |
| `submit` | Form submission |
| `select` | Selection action |
| `deselect` | Deselection action |
| `hover` | Hover action |
| `focus` | Focus action |
| `blur` | Blur action |
| `input` | Input action |
| `valueChange` | Value change |
| `dragStart` | Drag start |
| `dragEnd` | Drag end |
| `load` | Load action |
| `unload` | Unload action |
| `refresh` | Refresh action |
| `play` | Play action |
| `pause` | Pause action |
| `stop` | Stop action |
| `seek` | Seek action |
| `error` | Error action |
| `success` | Success action |
| `cancel` | Cancel action |
| `retry` | Retry action |
| `share` | Share action |
| `open` | Open action |
| `close` | Close action |
| `expand` | Expand action |
| `collapse` | Collapse action |
| `edit` | Edit action |
| `custom` | Custom action |

## Comprehensive Example Usage

Here's a complete example showing how to integrate Moveo Analytics in a React Native app:

```jsx
import React, { useEffect, useState } from 'react';
import { 
  View, 
  Text, 
  TouchableOpacity, 
  StyleSheet, 
  TextInput 
} from 'react-native';
import { 
  MoveoOne, 
  MoveoButton, 
  MoveoText, 
  MoveoTextInput,
  MoveoFlatList,
  TYPE,
  ACTION 
} from 'moveo-one-analytics-react-native';

// Initialize Moveo once at app entry
const moveoInstance = MoveoOne.getInstance("YOUR_API_KEY");

export default function App() {
  const [inputText, setInputText] = useState("");

  useEffect(() => {
    // Core initialization that should run once
    moveoInstance.setLogging(true);
    moveoInstance.setFlushInterval(20000);
    
    // Start session with context
moveoInstance.start("main_screen", {
  test: "a",
  locale: "eng"
});

// Update additional metadata
moveoInstance.updateAdditionalMetadata({
  user_country: "US",
  company: "example_company"
});
  }, []);

  const handleButtonPress = (buttonName) => {
    moveoInstance.track("main_screen", {
      semanticGroup: "user_interactions",
      id: "main_button",
      type: TYPE.BUTTON,
      action: ACTION.CLICK,
      value: "primary_action"
    });
    console.log(`${buttonName} clicked!`);
  };

  const handleInputSubmit = () => {
    moveoInstance.track("main_screen", {
      semanticGroup: "user_interactions",
      id: "main_input",
      type: TYPE.TEXT_EDIT,
      action: ACTION.INPUT,
      value: "text_entered"
    });
  };

  return (
    <View style={styles.mainContainer}>
      <Text style={styles.title}>Moveo One</Text>
      <View style={styles.contentContainer}>
        <Text style={styles.paragraph}>
          This is an example React Native app made for demo purposes.
        </Text>
        <View style={styles.buttonGroup}>
          <TouchableOpacity
            style={styles.button}
            onPress={() => handleButtonPress("Button One")}
          >
            <Text style={styles.buttonText}>Button One</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.button, styles.secondaryButton]}
            onPress={() => handleButtonPress("Button Two")}
          >
            <Text style={styles.buttonText}>Button Two</Text>
          </TouchableOpacity>
        </View>
        <TextInput
          style={styles.input}
          onChangeText={setInputText}
          value={inputText}
          onSubmitEditing={handleInputSubmit}
          placeholder="Type something..."
          placeholderTextColor="#a0aec0"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mainContainer: {
    flex: 1,
    backgroundColor: "#f0f8ff",
    alignItems: "center",
    paddingTop: 60,
  },
  title: {
    fontSize: 32,
    fontWeight: "700",
    color: "#1a365d",
    marginBottom: 40,
    letterSpacing: 1.2,
  },
  contentContainer: {
    backgroundColor: "white",
    width: "85%",
    borderRadius: 20,
    padding: 25,
    shadowColor: "#2b6cb0",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 5,
  },
  paragraph: {
    fontSize: 16,
    color: "#4a5568",
    lineHeight: 24,
    marginBottom: 30,
    textAlign: "center",
  },
  buttonGroup: {
    gap: 16,
  },
  button: {
    backgroundColor: "#2b6cb0",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    shadowColor: "#2b6cb0",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  secondaryButton: {
    backgroundColor: "#4299e1",
  },
  buttonText: {
    color: "white",
    fontSize: 16,
    fontWeight: "600",
  },
  input: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: 16,
    color: "#4a5568",
    marginTop: 20,
    shadowColor: "#2b6cb0",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
});
```

## Prediction API

The MoveoOne library includes a prediction method that allows you to get real-time predictions from your trained models using the current user's session data.

### Basic Usage

```jsx
// Make sure to start a session first
moveoInstance.start("app_context", {
  version: "1.0.0",
  environment: "production"
});

// Get prediction from a model
const result = await moveoInstance.predict("your-model-id");

if (result.success) {
  console.log("Prediction probability:", result.prediction_probability);
  console.log("Binary result:", result.prediction_binary);
} else {
  console.log("Error:", result.message);
}
```

### Prerequisites

Before using the predict method, ensure:

1. **Session is started**: Call `moveoInstance.start()` before making predictions
2. **Valid token**: The MoveoOne instance must be initialized with a valid API token
3. **Model access**: Your token must have access to the specified model

### Method Signature

```jsx
async predict(modelId): Promise<PredictionResponse>
```

**Parameters:**
- `modelId` (string, required): The ID of the model to use for prediction

**Returns:** Promise that resolves to an object

### Response Examples

#### Successful Prediction

```jsx
{
  success: true,
  status: "success",
  prediction_probability: 0.85,
  prediction_binary: true
}
```

#### Pending Model Loading

```jsx
{
  success: false,
  status: "pending",
  message: "Model is loading"
}
```

#### Error Responses

**Invalid Model ID**
```jsx
{
  success: false,
  status: "invalid_model_id",
  message: "Model ID is required and must be a non-empty string"
}
```

**Not Initialized**
```jsx
{
  success: false,
  status: "not_initialized",
  message: "MoveoOne must be initialized with a valid token before using predict method"
}
```

**No Session Started**
```jsx
{
  success: false,
  status: "no_session",
  message: "Session must be started before making predictions. Call start() method first."
}
```

**Model Not Found**
```jsx
{
  success: false,
  status: "not_found",
  message: "Model not found or not accessible"
}
```

**Conflict**
```jsx
{
  success: false,
  status: "conflict",
  message: "Conditional event not found for prediction"
}
```

**Target Already Reached**
```jsx
{
  success: false,
  status: "target_already_reached",
  message: "Completion target already reached - prediction not applicable"
}
```

**Server Error**
```jsx
{
  success: false,
  status: "server_error",
  message: "Server error processing prediction request"
}
```

**Network Error**
```jsx
{
  success: false,
  status: "network_error",
  message: "Network error - please check your connection"
}
```

**Request Timeout**
```jsx
{
  success: false,
  status: "timeout",
  message: "Request timed out after 500ms"
}
```

The message states the predict timeout that applied to that call, so it shows a different number when the timeout has been set in code or in Remote Config.

### Predict Timeout

The predict timeout is configurable and defaults to **500 milliseconds**. In versions before 1.1.0 it was fixed at 400 milliseconds, so an app that sets nothing waits up to 100 ms longer after upgrading.

```jsx
// Predict timeout, in milliseconds. Allowed range: 100 to 5000.
// A value set in Remote Config overrides this one.
moveoInstance.setPredictTimeout(800);
```

The timeout is measured as in earlier versions: it limits the prediction request as a whole, from sending it to receiving the full response.

### Advanced Usage Example

```jsx
async function getPersonalizedRecommendations(userId) {
  try {
    const prediction = await moveoInstance.predict(`recommendation-model-${userId}`);
    
    if (prediction.success) {
      // Prediction completed successfully
      if (prediction.prediction_binary) {
        return {
          showRecommendations: true,
          confidence: prediction.prediction_probability
        };
      } else {
        return {
          showRecommendations: false,
          reason: "Low confidence prediction"
        };
      }
    } else {
      // Handle all errors and pending states
      console.error(`Prediction failed: ${prediction.message}`);
      return null;
    }
  } catch (error) {
    console.error("Unexpected error during prediction:", error);
    return null;
  }
}
```


### Latency Tracking

The library includes built-in latency tracking for prediction requests. This feature helps monitor performance and execution times of your prediction models.

#### Configuration

```jsx
// Enable latency tracking (default: true)
moveoInstance.calculateLatency(true);

// Disable latency tracking
moveoInstance.calculateLatency(false);
```

A value set in [Remote Config](#remote-config) overrides `calculateLatency`: latency tracking disabled here can be switched on remotely, and the other way round.

#### How It Works

When latency tracking is enabled, the library automatically:

1. **Measures execution time** from when the prediction request is sent until the response is received
2. **Sends latency data asynchronously** to the service after returning the prediction result to your application
3. **Tracks all scenarios** including successful predictions, errors, timeouts, and pending states
4. **Does not affect performance** - latency tracking runs in the background and doesn't impact response times

### Notes

- The `predict` method is **non-blocking** and won't affect your application's performance
- Every prediction request has a timeout to prevent hanging: **500 milliseconds** by default (400 milliseconds in versions before 1.1.0), configurable with `setPredictTimeout` or in Remote Config. See [Predict Timeout](#predict-timeout)
- The method automatically uses the current session ID from the MoveoOne instance
- The method returns a Promise, so you can use async/await or `.then()/.catch()`
- **Latency tracking is enabled by default** and runs asynchronously in the background; Remote Config can switch it on or off

## Obtain API Key

You can find your organization's API token in the [Moveo One App](https://app.moveo.one/). Navigate to your organization settings to retrieve your unique API key.

## Dashboard Access

Once your data is being tracked, you can access your analytics through [Moveo One Dashboard](https://app.moveo.one/). The dashboard provides comprehensive insights into user behavior, interaction patterns, and application performance.

## Running the Tests

For contributors to this library. The tests run under Jest on a development machine. They drive the real SDK against an HTTP server that runs inside the test process, so they need no device, no simulator and no network access to Moveo One.

```bash
npm install
npm test
```

To run one file, pass its path: `npm test -- test/predict.test.js`.

## Support

For any issues or support, feel free to:

- Open an **issue** on our [GitHub repository](https://github.com/divstechnologydev/moveo-analytics-react-native/issues)
- Email us at [**info@moveo.one**](mailto:info@moveo.one)

---

**Note:** This library is designed for React Native applications and requires React Native 0.60.0 or later. Make sure to handle user privacy and data collection in compliance with relevant regulations.
