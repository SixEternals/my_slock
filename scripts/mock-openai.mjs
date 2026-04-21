import http from "node:http";

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (!body.trim()) {
        resolve(null);
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

const port = Number(process.env.PORT ?? 9997);
const modelId = process.env.MOCK_MODEL ?? "mock-codex";
const fixedAnswer = process.env.MOCK_ANSWER ?? "OK";

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/v1/models") {
      sendJson(res, 200, {
        object: "list",
        data: [
          {
            id: modelId,
            object: "model",
            created: Math.floor(Date.now() / 1000),
            owned_by: "local"
          }
        ]
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      await readJson(req);
      sendJson(res, 200, {
        id: `chatcmpl-${Date.now()}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: modelId,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: fixedAnswer },
            finish_reason: "stop"
          }
        ]
      });
      return;
    }

    sendJson(res, 404, { message: "not found" });
  } catch (error) {
    sendJson(res, 500, { message: error instanceof Error ? error.message : "server error" });
  }
});

server.listen(port, "127.0.0.1", () => {
  // eslint-disable-next-line no-console
  console.log(`mock openai server listening on http://127.0.0.1:${port}/v1`);
});

