import {
  EVENTS_PATH,
  TOKEN,
  requestsBesidesRemoteConfig,
  sleep,
  startSdk,
  tap,
} from "./support/testSdk";

describe("flushing events to the Event Service", () => {
  test("tracking events up to the max buffer size sends them at once, with the Token", async () => {
    const { sdk, server } = await startSdk();

    sdk.start("checkout_screen"); // the session start is the 1st event
    for (let i = 0; i < 498; i++) {
      sdk.track("checkout_screen", tap(`button_${i}`));
    }
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0); // 499 events: still buffered

    sdk.track("checkout_screen", tap("the_500th"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.address).toBe(`${server.url}/api/analytic/event`);
    expect(request.authorization).toBe(TOKEN);
    expect(request.body.events).toHaveLength(500);
    expect(request.body.events[0]).toMatchObject({
      c: "checkout_screen",
      type: "start_session",
    });
    expect(request.body.events[499]).toMatchObject({
      c: "checkout_screen",
      type: "track",
      prop: { sg: "checkout", eID: "the_500th", eA: "tap", eT: "button", eV: "Pay" },
    });
  });

  test("events below the max buffer size are sent after the flush interval", async () => {
    const { sdk, server } = await startSdk();
    sdk.setFlushInterval(5000); // the shortest interval the SDK accepts

    const startedAt = Date.now();
    sdk.start("checkout_screen");
    sdk.track("checkout_screen", tap("pay"));
    sdk.track("checkout_screen", tap("cancel"));

    await sleep(4000);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);

    const [request] = await server.waitForRequests("POST", EVENTS_PATH, {
      timeoutMs: 3000,
    });
    expect(request.time - startedAt).toBeGreaterThanOrEqual(4900);
    expect(request.authorization).toBe(TOKEN);
    expect(request.body.events.map((event) => event.type)).toEqual([
      "start_session",
      "track",
      "track",
    ]);
  }, 10000);

  test.each([4999, 60001])(
    "setFlushInterval refuses %i and the interval stays as it was",
    async (refused) => {
      const { sdk, server, logs } = await startSdk();
      sdk.setLogging(true);
      sdk.setFlushInterval(5000);

      sdk.setFlushInterval(refused);
      expect(logs).toEqual(["Flush interval must be between 5000ms and 60000ms."]);

      const startedAt = Date.now();
      sdk.start("checkout_screen");
      sdk.track("checkout_screen", tap("pay"));

      const [request] = await server.waitForRequests("POST", EVENTS_PATH, {
        timeoutMs: 7000,
      });
      expect(request.time - startedAt).toBeGreaterThanOrEqual(4900);
    },
    10000
  );

  test("setFlushInterval given no interval lets it through, as in 1.0.13, and the timer fires at once", async () => {
    const { sdk, server } = await startSdk();
    sdk.setFlushInterval(5000);

    sdk.setFlushInterval(undefined);
    const startedAt = Date.now();
    sdk.start("checkout_screen");
    sdk.track("checkout_screen", tap("pay"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.time - startedAt).toBeLessThan(1000);
  });

  test("setFlushInterval accepts its upper limit of 60000 without a word", async () => {
    const { sdk, logs } = await startSdk();
    sdk.setLogging(true);

    sdk.setFlushInterval(60000);

    expect(logs).toEqual([]);
  });
});
