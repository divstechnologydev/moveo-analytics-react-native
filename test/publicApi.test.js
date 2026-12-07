const NOT_A_TOKEN = ["", "   ", undefined, null, 42, {}, ["token"]];

/** A fresh copy of the public class, so no test sees another's shared instance. */
function loadMoveoOne() {
  let MoveoOne;
  jest.isolateModules(() => {
    ({ MoveoOne } = require("../src/MoveoOne"));
  });
  return MoveoOne;
}

describe("MoveoOne, as Integrators construct it", () => {
  test("getInstance returns the same shared instance every time", () => {
    const MoveoOne = loadMoveoOne();

    const first = MoveoOne.getInstance("token-a");

    expect(first).toBeInstanceOf(MoveoOne);
    expect(MoveoOne.getInstance("token-a")).toBe(first);
    expect(MoveoOne.getInstance("token-b")).toBe(first);
    expect(MoveoOne.getInstance()).toBe(first);
    expect(first.getToken()).toBe("token-a");
    expect(MoveoOne.instance).toBe(first);
  });

  test("the shared instance of one test is not visible to the next", () => {
    const MoveoOne = loadMoveoOne();

    expect(MoveoOne.instance).toBeNull();
    expect(MoveoOne.getInstance("token-c").getToken()).toBe("token-c");
  });

  test("the constructor builds a separate instance each time", () => {
    const MoveoOne = loadMoveoOne();

    const shared = MoveoOne.getInstance("token-a");
    const own = new MoveoOne("token-b");

    expect(own).toBeInstanceOf(MoveoOne);
    expect(own).not.toBe(shared);
    expect(own.getToken()).toBe("token-b");
    expect(shared.getToken()).toBe("token-a");
  });

  test.each(NOT_A_TOKEN)("getInstance throws for the token %p", (token) => {
    const MoveoOne = loadMoveoOne();

    expect(() => MoveoOne.getInstance(token)).toThrow("Invalid token provided");
    expect(MoveoOne.instance).toBeNull();
  });

  test.each(NOT_A_TOKEN)("the constructor throws for the token %p", (token) => {
    const MoveoOne = loadMoveoOne();

    expect(() => new MoveoOne(token)).toThrow("Invalid token provided");
  });

  test("an instance starts in the state it did in 1.0.13", () => {
    const MoveoOne = loadMoveoOne();
    const sdk = new MoveoOne("token-a");

    expect(sdk.getToken()).toBe("token-a");
    expect(sdk.isStarted()).toBe(false);
    expect(sdk.getContext()).toBe("");
    expect(sdk.isCustomFlush()).toBe(false);
    expect(sdk.customFlush()).toEqual([]);
  });

  test("every public member of 1.0.13 is still there", () => {
    const MoveoOne = loadMoveoOne();
    const sdk = new MoveoOne("token-a");

    for (const member of [
      "initialize",
      "getToken",
      "setLogging",
      "setFlushInterval",
      "isCustomFlush",
      "calculateLatency",
      "start",
      "track",
      "tick",
      "updateSessionMetadata",
      "updateAdditionalMetadata",
      "flush",
      "customFlush",
      "isStarted",
      "getContext",
      "predict",
    ]) {
      expect(typeof sdk[member]).toBe("function");
    }
    expect(typeof MoveoOne.getInstance).toBe("function");
  });

  test("the predict timeout and the max buffer size can be set on an Integrator's instance", () => {
    const MoveoOne = loadMoveoOne();
    const sdk = MoveoOne.getInstance("token-a");
    const printed = jest.spyOn(console, "log").mockImplementation(() => {});
    try {
      sdk.setLogging(true);

      expect(sdk.setPredictTimeout(800)).toBeUndefined();
      expect(sdk.setMaxBufferSize(100)).toBeUndefined();
      sdk.setPredictTimeout(50);
      sdk.setMaxBufferSize("many");

      expect(printed.mock.calls).toEqual([
        ["MoveoOne ->", "Predict timeout 50ms is outside 100ms to 5000ms; using 100ms."],
        ["MoveoOne ->", 'Max buffer size "many" is not a whole number; keeping 100 events.'],
      ]);
    } finally {
      printed.mockRestore();
    }
  });

  test("neither the constructor nor getInstance takes anything but a token", () => {
    const MoveoOne = loadMoveoOne();

    expect(MoveoOne).toHaveLength(1);
    expect(MoveoOne.getInstance).toHaveLength(1);
  });
});
