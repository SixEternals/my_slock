import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { CopilotAuthSession, CopilotAuthState } from "@slock-lite/shared";

const DEVICE_URL = "https://github.com/login/device";
const STATUS_PROMPT = "Reply with OK only. Do not call tools.";
const STATUS_TIMEOUT_MS = 15_000;

let activeChild: ChildProcessWithoutNullStreams | null = null;
let currentSession: CopilotAuthSession | null = null;
let lastState: Omit<CopilotAuthState, "session"> = {
  cliInstalled: true,
  authenticated: false,
  logoutSupported: false,
  statusText: "not checked",
  checkedAt: null
};

function parseDeviceCode(text: string) {
  return text.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/)?.[1] ?? null;
}

function runStatusProbe() {
  return new Promise<Omit<CopilotAuthState, "session">>((resolve) => {
    const child = spawn(
      "copilot",
      [
        "-p",
        STATUS_PROMPT,
        "-s",
        "--allow-all-tools",
        "--allow-all-paths",
        "--allow-all-urls"
      ],
      {
        cwd: process.cwd(),
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    let stdout = "";
    let stderr = "";
    let finished = false;

    const finish = (state: Omit<CopilotAuthState, "session">) => {
      if (finished) {
        return;
      }

      finished = true;
      resolve(state);
    };

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({
        cliInstalled: true,
        authenticated: false,
        logoutSupported: false,
        statusText: `copilot check timed out after ${STATUS_TIMEOUT_MS}ms`,
        checkedAt: new Date().toISOString()
      });
    }, STATUS_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      finish({
        cliInstalled: false,
        authenticated: false,
        logoutSupported: false,
        statusText: error.message,
        checkedAt: new Date().toISOString()
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);

      const output = stdout.trim();
      const errorOutput = stderr.trim();

      if (code === 0 && output === "OK") {
        finish({
          cliInstalled: true,
          authenticated: true,
          logoutSupported: false,
          statusText: "copilot CLI authenticated and responding",
          checkedAt: new Date().toISOString()
        });
        return;
      }

      finish({
        cliInstalled: true,
        authenticated: false,
        logoutSupported: false,
        statusText: errorOutput || output || `copilot exited with code ${code ?? "unknown"}`,
        checkedAt: new Date().toISOString()
      });
    });
  });
}

function appendSessionLog(chunk: string) {
  if (!currentSession) {
    return;
  }

  const nextLog = `${currentSession.log}${chunk}`;
  currentSession.log = nextLog.slice(-8000);
  currentSession.deviceCode = currentSession.deviceCode ?? parseDeviceCode(currentSession.log);

  if (currentSession.deviceCode) {
    currentSession.status = "waiting-for-completion";
  }
}

function finishSession(status: CopilotAuthSession["status"], error: string | null = null) {
  if (!currentSession) {
    return;
  }

  currentSession.status = status;
  currentSession.error = error;
  currentSession.finishedAt = new Date().toISOString();
  activeChild = null;
}

export async function getCopilotAuthState(forceCheck = false): Promise<CopilotAuthState> {
  if (forceCheck || !lastState.checkedAt) {
    lastState = await runStatusProbe();
  }

  return {
    ...lastState,
    session: currentSession
  };
}

export async function startCopilotAuth(): Promise<CopilotAuthState> {
  if (activeChild && currentSession) {
    return getCopilotAuthState();
  }

  currentSession = {
    status: "starting",
    deviceCode: null,
    deviceUrl: DEVICE_URL,
    log: "",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null
  };

  activeChild = spawn("script", ["-qefc", "copilot login", "/dev/null"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      BROWSER: "/usr/bin/true"
    },
    stdio: "pipe"
  });

  const handleChunk = (buffer: Buffer) => {
    appendSessionLog(buffer.toString("utf8"));
  };

  activeChild.stdout.on("data", handleChunk);
  activeChild.stderr.on("data", handleChunk);

  activeChild.on("error", (error) => {
    finishSession("failed", error.message);
  });

  activeChild.on("close", async (code) => {
    if (!currentSession) {
      return;
    }

    if (currentSession.status === "cancelled") {
      finishSession("cancelled");
      return;
    }

    if (code === 0) {
      finishSession("completed");
      lastState = await runStatusProbe();
      return;
    }

    const errorLine = currentSession.log.trim().split("\n").filter(Boolean).at(-1);
    finishSession("failed", errorLine ?? `copilot login exited with code ${code ?? "unknown"}`);
    lastState = await runStatusProbe();
  });

  return getCopilotAuthState();
}

export async function cancelCopilotAuth(): Promise<CopilotAuthState> {
  if (!activeChild || !currentSession) {
    return getCopilotAuthState();
  }

  currentSession.status = "cancelled";
  currentSession.finishedAt = new Date().toISOString();
  activeChild.kill("SIGTERM");
  return getCopilotAuthState();
}
