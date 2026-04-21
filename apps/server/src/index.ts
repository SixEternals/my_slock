import cors from "@fastify/cors";
import Fastify from "fastify";
import type {
  CreateMessageInput,
  CreateRunInput,
  StartGitHubAuthInput,
  UpdateProviderProfileInput
} from "@slock-lite/shared";
import {
  createChannelMessage,
  getChannelDetail,
  getChannelStreamSnapshot,
  getProviders,
  getWorkspaceOverview,
  runChannelOrchestration,
  updateProviderProfile
} from "./lib/database.js";
import { subscribeToChannelSnapshots } from "./lib/channel-stream.js";
import { createProviderStep } from "./lib/providers.js";
import {
  cancelGitHubAuth,
  getGitHubAuthState,
  startGitHubAuth
} from "./lib/github-auth.js";
import {
  cancelCopilotAuth,
  getCopilotAuthState,
  startCopilotAuth
} from "./lib/copilot-auth.js";

const app = Fastify({
  logger: true
});

await app.register(cors, {
  origin: true
});

app.get("/health", async () => ({
  ok: true,
  service: "slock-lite-api",
  storage: "sqlite"
}));

app.get("/api/overview", async () => getWorkspaceOverview());

app.get("/api/providers", async () => getProviders());

app.post("/api/providers/:providerId/test", async (request, reply) => {
  const { providerId } = request.params as { providerId: string };
  const payload = (request.body ?? {}) as { prompt?: string; executionMode?: "text" | "tools" };
  const profile = getProviders().find((provider) => provider.id === providerId) ?? null;

  if (!profile) {
    reply.code(404);
    return {
      ok: false,
      message: `provider ${providerId} not found`
    };
  }

  const startedAt = Date.now();

  try {
    const prompt = payload.prompt?.trim() || "Reply with OK only.";
    const executionMode = payload.executionMode === "tools" ? "tools" : "text";

    const result = await createProviderStep({
      prompt,
      executionMode,
      agent: {
        id: "agent-probe",
        name: "Probe",
        role: "provider probe",
        provider: profile.kind,
        providerProfileId: profile.id,
        status: "idle",
        capabilities: ["healthcheck"]
      },
      channel: {
        id: "channel-probe",
        teamId: "team-probe",
        name: "provider-test",
        purpose: "provider probe",
        agentIds: []
      },
      sequence: 1,
      priorOutputs: [],
      profile
    });

    return {
      ok: true,
      providerId,
      kind: profile.kind,
      elapsedMs: Date.now() - startedAt,
      title: result.title,
      output: result.output
    };
  } catch (error) {
    reply.code(502);
    return {
      ok: false,
      providerId,
      kind: profile.kind,
      elapsedMs: Date.now() - startedAt,
      message: error instanceof Error ? error.message : "provider probe failed"
    };
  }
});

app.get("/api/github/auth", async () => getGitHubAuthState());

app.get("/api/copilot/auth", async () => getCopilotAuthState());

app.post("/api/copilot/auth/check", async () => getCopilotAuthState(true));

app.post("/api/copilot/auth/start", async () => {
  try {
    return await startCopilotAuth();
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : "unable to start copilot auth"
    };
  }
});

app.post("/api/copilot/auth/cancel", async () => cancelCopilotAuth());

app.post("/api/github/auth/start", async (request, reply) => {
  const payload = request.body as StartGitHubAuthInput;
  const gitProtocol = payload?.gitProtocol;

  if (gitProtocol !== "https" && gitProtocol !== "ssh") {
    reply.code(400);
    return {
      message: "gitProtocol must be https or ssh"
    };
  }

  try {
    return startGitHubAuth(gitProtocol);
  } catch (error) {
    reply.code(500);
    return {
      message: error instanceof Error ? error.message : "unable to start github auth"
    };
  }
});

app.post("/api/github/auth/cancel", async () => cancelGitHubAuth());

app.get("/api/channels/:channelId", async (request, reply) => {
  const { channelId } = request.params as { channelId: string };
  const detail = getChannelDetail(channelId);

  if (!detail) {
    reply.code(404);
    return {
      message: `channel ${channelId} not found`
    };
  }

  return detail;
});

app.get("/api/channels/:channelId/events", async (request, reply) => {
  const { channelId } = request.params as { channelId: string };
  const snapshot = getChannelStreamSnapshot(channelId);

  if (!snapshot) {
    reply.code(404);
    return {
      message: `channel ${channelId} not found`
    };
  }

  reply.hijack();
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });

  const sendSnapshot = (nextSnapshot = snapshot) => {
    reply.raw.write(`event: snapshot\n`);
    reply.raw.write(`data: ${JSON.stringify(nextSnapshot)}\n\n`);
  };

  const unsubscribe = subscribeToChannelSnapshots(channelId, sendSnapshot);
  const heartbeat = setInterval(() => {
    reply.raw.write(`event: heartbeat\n`);
    reply.raw.write(`data: {"channelId":"${channelId}","emittedAt":"${new Date().toISOString()}"}\n\n`);
  }, 15_000);

  const cleanup = () => {
    clearInterval(heartbeat);
    unsubscribe();
  };

  request.raw.on("close", cleanup);
  request.raw.on("end", cleanup);

  sendSnapshot();
});

app.patch("/api/providers/:providerId", async (request, reply) => {
  const { providerId } = request.params as { providerId: string };
  const payload = request.body as UpdateProviderProfileInput;
  const provider = updateProviderProfile(providerId, payload ?? {});

  if (!provider) {
    reply.code(404);
    return {
      message: `provider ${providerId} not found`
    };
  }

  return provider;
});

app.post("/api/channels/:channelId/messages", async (request, reply) => {
  const { channelId } = request.params as { channelId: string };
  const payload = request.body as CreateMessageInput;

  if (!payload?.body?.trim()) {
    reply.code(400);
    return {
      message: "body is required"
    };
  }

  const detail = createChannelMessage(channelId, payload);

  if (!detail) {
    reply.code(404);
    return {
      message: `channel ${channelId} not found`
    };
  }

  return detail;
});

app.post("/api/channels/:channelId/runs", async (request, reply) => {
  const { channelId } = request.params as { channelId: string };
  const payload = request.body as CreateRunInput;

  if (!payload?.prompt?.trim()) {
    reply.code(400);
    return {
      message: "prompt is required"
    };
  }

  try {
    const detail = runChannelOrchestration(channelId, payload);

    if (!detail) {
      reply.code(404);
      return {
        message: `channel ${channelId} not found`
      };
    }

    reply.code(202);
    return detail;
  } catch (error) {
    reply.code(500);
    return {
      message: error instanceof Error ? error.message : "run failed"
    };
  }
});

const host = process.env.HOST ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 8787);

try {
  await app.listen({ host, port });
  app.log.info(`server ready on http://${host}:${port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
