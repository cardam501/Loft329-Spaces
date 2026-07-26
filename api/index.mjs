// Vercel Node serverless function that wraps the TanStack Start SSR bundle.
// The build emits dist/server/server.js whose default export is { fetch(Request) }.
// Load it lazily so Vercel does not statically inspect the SSR bundle for its
// own route config exports during the function build step.
let handlerPromise;

function getHandler() {
  if (!handlerPromise) {
    handlerPromise = import("../dist/server/server.js").then(
      (module) => module.default,
    );
  }

  return handlerPromise;
}

// Convert a Node IncomingMessage + ServerResponse into a Web fetch Request,
// call the SSR handler, then stream its Response back to Node.
export default async function (req, res) {
  try {
    const url = new URL(
      req.url || "/",
      `https://${req.headers.host || "localhost"}`,
    );

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else if (v !== undefined) {
        headers.set(k, String(v));
      }
    }

    const method = req.method || "GET";
    let body;
    if (method !== "GET" && method !== "HEAD") {
      // Buffer the request body — small payloads only; for large uploads
      // switch to a stream. Sufficient for SSR + form posts.
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      body = Buffer.concat(chunks);
    }

    const request = new Request(url.toString(), { method, headers, body });
    const handler = await getHandler();
    const response = await handler.fetch(request);

    res.statusCode = response.status;
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });

    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    }
    res.end();
  } catch (err) {
    console.error("[ssr] handler error", err);
    res.statusCode = 500;
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end("Internal Server Error");
  }
}
