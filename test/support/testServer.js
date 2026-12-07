import http from "http";

/**
 * An HTTP server on the loopback interface that stands in for the Event
 * Service and for Dolphin. It records every request it receives and answers
 * with whatever the test configured.
 *
 * A response is one of:
 *   { status = 200, body = {}, delayMs = 0 }  answer, optionally late
 *   { hold: true }                            accept the request, never answer
 *   { drop: true }                            close the connection, no answer
 *
 * Requests with no configured response get `200 {}`.
 */
export async function startTestServer() {
  const requests = [];
  const responses = [];
  const waiters = [];
  const timers = new Set();

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const request = {
        address: `${url}${req.url}`,
        path: req.url,
        method: req.method,
        authorization: req.headers.authorization,
        body: parseBody(Buffer.concat(chunks).toString("utf8")),
        time: Date.now(),
      };
      requests.push(request);
      notifyWaiters();
      answer(request, req, res);
    });
  });

  function answer(request, req, res) {
    const configured = responses.find(
      (entry) => entry.method === request.method && entry.path === request.path
    );
    const response = configured ? configured.response : {};
    if (response.hold) {
      return;
    }
    if (response.drop) {
      req.socket.destroy();
      return;
    }
    const send = () => {
      res.writeHead(response.status ?? 200, {
        "Content-Type": "application/json",
      });
      res.end(JSON.stringify(response.body ?? {}));
    };
    if (response.delayMs) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        send();
      }, response.delayMs);
      timers.add(timer);
    } else {
      send();
    }
  }

  function notifyWaiters() {
    for (const waiter of [...waiters]) {
      const found = requests.filter(waiter.matches);
      if (found.length >= waiter.count) {
        waiters.splice(waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(found);
      }
    }
  }

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    /** Base address, with no trailing slash. */
    url,

    /** Every request received so far, oldest first. */
    requests,

    /** The requests received so far for one method and path. */
    requestsTo(method, path) {
      return requests.filter(matcher(method, path));
    },

    /** Sets the response for a method and path, replacing any earlier one. */
    respondTo(method, path, response) {
      const existing = responses.find(
        (entry) => entry.method === method && entry.path === path
      );
      if (existing) {
        existing.response = response;
      } else {
        responses.push({ method, path, response });
      }
    },

    /**
     * Resolves with the requests for a method and path once `count` of them
     * have arrived; rejects if they have not within `timeoutMs`.
     */
    waitForRequests(method, path, { count = 1, timeoutMs = 2000 } = {}) {
      return new Promise((resolve, reject) => {
        const waiter = { matches: matcher(method, path), count, resolve };
        waiter.timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1);
          reject(
            new Error(
              `Expected ${count} ${method} ${path} request(s) within ${timeoutMs}ms, ` +
                `got ${requests.filter(waiter.matches).length}`
            )
          );
        }, timeoutMs);
        waiters.push(waiter);
        notifyWaiters();
      });
    },

    /** Stops the server and cuts every connection, held ones included. */
    async close() {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
      }
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

function matcher(method, path) {
  return (request) => request.method === method && request.path === path;
}

function parseBody(text) {
  if (text === "") {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    return text;
  }
}
