import { version as PACKAGE_VERSION } from "../package.json";
import { EVENTS_PATH, REMOTE_CONFIG_PATH, startSdk, tap } from "./support/testSdk";

/** The version being released, as confirmed by the owner. */
const RELEASED_VERSION = "1.1.0";

describe("the library version the SDK reports", () => {
  test("is the released version, and package.json states it", () => {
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
    const [sessionStart] = request.body.events;
    expect(sessionStart.type).toBe("start_session");
    expect(sessionStart.meta.libVersion).toBe(RELEASED_VERSION);
  });
});
