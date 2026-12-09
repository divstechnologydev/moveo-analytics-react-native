import { version as PACKAGE_VERSION } from "../package.json";
import { EVENTS_PATH, REMOTE_CONFIG_PATH, startSdk, tap } from "./support/testSdk";

/** The version being released, as confirmed by the owner. */
const RELEASED_VERSION = "1.1.0";

describe("the library version", () => {
  test("is the released version in package.json, where the SDK reads it from", () => {
    expect(PACKAGE_VERSION).toBe(RELEASED_VERSION);
  });

  test("is the released version in the Remote Config request", async () => {
    const { server } = await startSdk();

    const [request] = await server.waitForRequests("GET", REMOTE_CONFIG_PATH);

    expect(request.query.lib_version).toBe(RELEASED_VERSION);
  });

  test("is the released version in the session start event", async () => {
    const { sdk, server } = await startSdk({ options: { remoteConfigEnabled: false } });

    sdk.start("checkout_screen");
    sdk.track("checkout_screen", tap("pay"));
    sdk.flush();

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events[0]).toMatchObject({
      type: "start_session",
      meta: { libVersion: RELEASED_VERSION },
    });
  });
});
