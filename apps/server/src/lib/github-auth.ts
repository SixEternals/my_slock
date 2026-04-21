import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { GitHubAuthSession, GitHubAuthState, GitProtocol } from "@slock-lite/shared";

const DEVICE_URL = "https://github.com/login/device";
const HOST = "github.com";

let activeChild: ChildProcessWithoutNullStreams | null = null;
let currentSession: GitHubAuthSession | null = null;
let lastKnownState: Omit<GitHubAuthState, "session"> | null = null;

function stripAnsi(value: string) {
  return value.replaceAll(/\u001B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
}

function detectGitProtocol(output: string): GitProtocol {
  const normalized = output.toLowerCase();
  return normalized.includes("git_protocol=ssh") || normalized.includes("git_protocol: ssh") ? "ssh" : "https";
}

function readGhState(): Omit<GitHubAuthState, "session"> {
  try {
    const statusOutput = execFileSync("gh", ["auth", "status"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
    const configOutput = execFileSync("gh", ["config", "list", "--host", HOST], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
    const userMatch = statusOutput.match(/Logged in to github\.com as ([^\s]+)/);

    return {
      ghInstalled: true,
      loggedIn: true,
      gitProtocol: detectGitProtocol(configOutput),
      user: userMatch?.[1] ?? null,
      statusText: statusOutput
    };
  } catch (error) {
    const message =
      typeof error === "object" &&
      error !== null &&
      "stderr" in error &&
      typeof (error as { stderr?: Buffer | string }).stderr !== "undefined"
        ? String((error as { stderr?: Buffer | string }).stderr ?? "").trim()
        : error instanceof Error
          ? error.message
          : "gh unavailable";

    try {
      const configOutput = execFileSync("gh", ["config", "list", "--host", HOST], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
      }).trim();

      return {
        ghInstalled: true,
        loggedIn: false,
        gitProtocol: detectGitProtocol(configOutput),
        user: null,
        statusText: message
      };
    } catch {
      return {
        ghInstalled: false,
        loggedIn: false,
        gitProtocol: "https",
        user: null,
        statusText: message
      };
    }
  }
}

function appendSessionLog(chunk: string) {
  if (!currentSession) {
    return;
  }

  const nextLog = `${currentSession.log}${chunk}`;
  currentSession.log = nextLog.slice(-8000);

  const codeMatch = currentSession.log.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);

  if (codeMatch && !currentSession.deviceCode) {
    currentSession.deviceCode = codeMatch[1];
  }

  if (currentSession.log.includes("Press Enter to open github.com in your browser")) {
    if (currentSession.status === "starting" || currentSession.status === "awaiting-browser") {
      currentSession.status = "awaiting-browser";
      activeChild?.stdin.write("\n");
      currentSession.status = "waiting-for-completion";
    }
  }

  if (currentSession.log.toLowerCase().includes("authentication complete")) {
    currentSession.status = "completed";
  }
}

function finishSession(status: GitHubAuthSession["status"], error: string | null = null) {
  if (!currentSession) {
    return;
  }

  currentSession.status = status;
  currentSession.error = error;
  currentSession.finishedAt = new Date().toISOString();
  activeChild = null;
  lastKnownState = readGhState();
}

export function getGitHubAuthState(): GitHubAuthState {
  lastKnownState = readGhState();

  return {
    ...lastKnownState,
    session: currentSession
  };
}

export function startGitHubAuth(gitProtocol: GitProtocol) {
  if (activeChild && currentSession) {
    return getGitHubAuthState();
  }

  execFileSync("gh", ["config", "set", "git_protocol", gitProtocol, "--host", HOST], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });

  currentSession = {
    status: "starting",
    gitProtocol,
    deviceCode: null,
    deviceUrl: DEVICE_URL,
    log: "",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null
  };

  activeChild = spawn("script", ["-qefc", `gh auth login --hostname ${HOST} --web`, "/dev/null"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      BROWSER: "/usr/bin/true"
    },
    stdio: "pipe"
  });

  const handleChunk = (buffer: Buffer) => {
    appendSessionLog(stripAnsi(buffer.toString("utf8")));
  };

  activeChild.stdout.on("data", handleChunk);
  activeChild.stderr.on("data", handleChunk);

  activeChild.on("error", (error) => {
    finishSession("failed", error.message);
  });

  activeChild.on("close", (code) => {
    if (!currentSession) {
      return;
    }

    if (currentSession.status === "cancelled") {
      finishSession("cancelled");
      return;
    }

    if (code === 0) {
      finishSession("completed");
      return;
    }

    const errorLine = currentSession.log
      .trim()
      .split("\n")
      .filter(Boolean)
      .at(-1);

    finishSession("failed", errorLine ?? `gh auth login exited with code ${code ?? "unknown"}`);
  });

  return getGitHubAuthState();
}

export function cancelGitHubAuth() {
  if (!activeChild || !currentSession) {
    return getGitHubAuthState();
  }

  currentSession.status = "cancelled";
  currentSession.finishedAt = new Date().toISOString();
  activeChild.kill("SIGTERM");
  return getGitHubAuthState();
}
