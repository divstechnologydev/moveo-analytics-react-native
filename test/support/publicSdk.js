import { startTestServer } from "./testServer";

const servers = [];

/**
 * A fresh copy of the public class, so no test sees another's shared
 * instance, together with a server of its own standing in for the services.
 *
 * Integrators' instances have their addresses fixed in the SDK, so this is
 * the one place a test swaps them: the copy is loaded with the production
 * addresses replaced by the server's. Everything else about the production
 * environment, and all of the SDK's code, is the real thing. No test may let
 * `MoveoOne` reach the real services.
 *
 * The server is closed after the current test, once the requests the
 * instances made when they were created have been answered. A test that turns
 * logging on turns it off again before it ends.
 */
export async function loadMoveoOne() {
  const server = await startTestServer();
  servers.push(server);
  let MoveoOne;
  jest.isolateModules(() => {
    jest.doMock("../../src/internal/MoveoOneCore", () => {
      const actual = jest.requireActual("../../src/internal/MoveoOneCore");
      return {
        ...actual,
        PRODUCTION_ENVIRONMENT: Object.freeze({
          ...actual.PRODUCTION_ENVIRONMENT,
          eventServiceUrl: server.url,
          dolphinUrl: server.url,
        }),
      };
    });
    ({ MoveoOne } = require("../../src/MoveoOne"));
  });
  jest.dontMock("../../src/internal/MoveoOneCore");
  return { MoveoOne, server };
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.quiet();
    await server.close();
  }
});
