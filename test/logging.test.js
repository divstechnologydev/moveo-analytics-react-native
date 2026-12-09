import { loadMoveoOne } from "./support/publicSdk";
import { EVENTS_PATH, TOKEN, startSdk } from "./support/testSdk";

describe("logging", () => {
  test("with logging on, the SDK's lines reach the function given at construction", async () => {
    const { sdk, logs } = await startSdk();
    sdk.setLogging(true);

    sdk.start("checkout_screen");

    expect(logs).toEqual(["start", "flush", "setting flush timeout"]);
  });

  test("with logging left off, the SDK logs nothing", async () => {
    const { sdk, server, logs } = await startSdk();

    sdk.start("checkout_screen");
    sdk.flush();
    await server.waitForRequests("POST", EVENTS_PATH);

    expect(logs).toEqual([]);
  });

  test("an Integrator's instance prints with console.log", async () => {
    const { MoveoOne } = await loadMoveoOne();
    const printed = jest.spyOn(console, "log").mockImplementation(() => {});
    const sdk = new MoveoOne(TOKEN);
    try {
      sdk.setFlushInterval(1); // rejected: logs, and touches no network
      expect(printed).not.toHaveBeenCalled();

      sdk.setLogging(true);
      sdk.setFlushInterval(1);

      expect(printed.mock.calls).toEqual([
        ["MoveoOne ->", "Flush interval must be between 5000ms and 60000ms."],
      ]);
    } finally {
      sdk.setLogging(false);
      printed.mockRestore();
    }
  });
});
