import { startTransition, useEffect, useState } from "react";
import type {
  ChannelDetail,
  ChannelStreamSnapshot,
  CopilotExecutionMode,
  CopilotAuthState,
  CreateMessageInput,
  CreateRunInput,
  GitHubAuthState,
  ProviderProfile,
  StartGitHubAuthInput,
  UpdateProviderProfileInput,
  WorkspaceOverview
} from "@slock-lite/shared";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8787";

type ProviderDraft = {
  name: string;
  baseUrl: string;
  model: string;
  apiKeyHint: string;
  isEnabled: boolean;
};

type ChannelStreamState = "idle" | "connecting" | "live" | "retrying";

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json"
    },
    ...init
  });

  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }

  return response.json() as Promise<T>;
}

function createProviderDraft(provider: ProviderProfile): ProviderDraft {
  return {
    name: provider.name,
    baseUrl: provider.baseUrl,
    model: provider.model,
    apiKeyHint: provider.apiKeyHint,
    isEnabled: provider.isEnabled
  };
}

function hasActiveRun(detail: ChannelDetail | null) {
  if (!detail) {
    return false;
  }

  return detail.runs.some((run) => run.status === "queued" || run.status === "running");
}

function getActiveRuns(detail: ChannelDetail | null) {
  if (!detail) {
    return [];
  }

  return detail.runs.filter((run) => run.status === "queued" || run.status === "running");
}

export function App() {
  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [detail, setDetail] = useState<ChannelDetail | null>(null);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null);
  const [providerTestResult, setProviderTestResult] = useState<string | null>(null);
  const [githubAuth, setGitHubAuth] = useState<GitHubAuthState | null>(null);
  const [copilotAuth, setCopilotAuth] = useState<CopilotAuthState | null>(null);
  const [gitProtocolChoice, setGitProtocolChoice] = useState<"https" | "ssh">("https");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runPrompt, setRunPrompt] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [isSubmittingRun, setIsSubmittingRun] = useState(false);
  const [isSubmittingNote, setIsSubmittingNote] = useState(false);
  const [isSubmittingProvider, setIsSubmittingProvider] = useState(false);
  const [isTestingProvider, setIsTestingProvider] = useState(false);
  const [isStartingGitHubAuth, setIsStartingGitHubAuth] = useState(false);
  const [isCheckingCopilotAuth, setIsCheckingCopilotAuth] = useState(false);
  const [isStartingCopilotAuth, setIsStartingCopilotAuth] = useState(false);
  const [runExecutionMode, setRunExecutionMode] = useState<CopilotExecutionMode>("text");
  const [channelStreamState, setChannelStreamState] = useState<ChannelStreamState>("idle");

  const allProviders = overview?.providers ?? [];
  const channelProviderIds = new Set((detail?.providers ?? []).map((provider) => provider.id));
  const selectedProvider =
    allProviders.find((provider) => provider.id === selectedProviderId) ??
    detail?.providers.find((provider) => provider.id === selectedProviderId) ??
    null;
  const activeRuns = getActiveRuns(detail);
  const latestActiveRun = activeRuns[0] ?? null;

  async function refreshOverview() {
    const nextOverview = await requestJson<WorkspaceOverview>("/api/overview");

    startTransition(() => {
      setOverview(nextOverview);
      setSelectedChannelId((current) => current ?? nextOverview.channels[0]?.id ?? null);
    });

    return nextOverview;
  }

  async function refreshChannel(channelId: string) {
    const nextDetail = await requestJson<ChannelDetail>(`/api/channels/${channelId}`);

    startTransition(() => {
      setDetail(nextDetail);
    });
  }

  async function refreshGitHubAuth() {
    const nextAuth = await requestJson<GitHubAuthState>("/api/github/auth");

    startTransition(() => {
      setGitHubAuth(nextAuth);
      setGitProtocolChoice(nextAuth.gitProtocol);
    });

    return nextAuth;
  }

  async function refreshCopilotAuth(forceCheck = false) {
    const path = forceCheck ? "/api/copilot/auth/check" : "/api/copilot/auth";
    const method = forceCheck ? "POST" : "GET";
    const nextAuth = await requestJson<CopilotAuthState>(path, { method });

    startTransition(() => {
      setCopilotAuth(nextAuth);
    });

    return nextAuth;
  }

  useEffect(() => {
    setLoading(true);

    Promise.all([refreshOverview(), refreshGitHubAuth(), refreshCopilotAuth()])
      .catch((reason: unknown) => {
        const message = reason instanceof Error ? reason.message : "unknown error";
        setError(message);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!selectedChannelId) {
      setChannelStreamState("idle");
      return;
    }

    refreshChannel(selectedChannelId).catch((reason: unknown) => {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    });
  }, [selectedChannelId]);

  useEffect(() => {
    if (!selectedChannelId) {
      return;
    }

    setChannelStreamState("connecting");

    const stream = new EventSource(`${API_BASE_URL}/api/channels/${selectedChannelId}/events`);

    const handleSnapshot = (event: MessageEvent<string>) => {
      const snapshot = JSON.parse(event.data) as ChannelStreamSnapshot;

      startTransition(() => {
        setDetail(snapshot.detail);
        setOverview(snapshot.overview);
        setChannelStreamState("live");
      });
    };

    const handleOpen = () => {
      setChannelStreamState("live");
    };

    const handleError = () => {
      setChannelStreamState("retrying");
    };

    stream.addEventListener("snapshot", handleSnapshot as EventListener);
    stream.addEventListener("open", handleOpen as EventListener);
    stream.onerror = handleError;

    return () => {
      stream.removeEventListener("snapshot", handleSnapshot as EventListener);
      stream.removeEventListener("open", handleOpen as EventListener);
      stream.close();
      setChannelStreamState("idle");
    };
  }, [selectedChannelId]);

  useEffect(() => {
    if (!githubAuth?.session) {
      return;
    }

    if (
      githubAuth.session.status !== "starting" &&
      githubAuth.session.status !== "awaiting-browser" &&
      githubAuth.session.status !== "waiting-for-completion"
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      refreshGitHubAuth().catch(() => undefined);
    }, 2000);

    return () => window.clearInterval(timer);
  }, [githubAuth?.session?.status]);

  useEffect(() => {
    if (!copilotAuth?.session) {
      return;
    }

    if (
      copilotAuth.session.status !== "starting" &&
      copilotAuth.session.status !== "waiting-for-completion"
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      refreshCopilotAuth().catch(() => undefined);
    }, 2000);

    return () => window.clearInterval(timer);
  }, [copilotAuth?.session?.status]);

  useEffect(() => {
    if (!overview) {
      return;
    }

    const nextProvider =
      overview.providers.find((provider) => provider.id === selectedProviderId) ??
      overview.providers[0] ??
      null;

    startTransition(() => {
      setSelectedProviderId(nextProvider?.id ?? null);
      setProviderDraft(nextProvider ? createProviderDraft(nextProvider) : null);
    });
  }, [overview, selectedProviderId]);

  useEffect(() => {
    if (!selectedProvider) {
      return;
    }

    setProviderDraft(createProviderDraft(selectedProvider));
    setProviderTestResult(null);
  }, [selectedProvider?.id]);

  useEffect(() => {
    if (!selectedChannelId || !hasActiveRun(detail) || channelStreamState === "live") {
      return;
    }

    const timer = window.setInterval(() => {
      refreshChannel(selectedChannelId)
        .then(() => refreshOverview())
        .catch(() => undefined);
    }, 2500);

    return () => window.clearInterval(timer);
  }, [channelStreamState, detail, selectedChannelId]);

  async function submitNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedChannelId || !noteDraft.trim()) {
      return;
    }

    setIsSubmittingNote(true);
    setError(null);

    try {
      const payload: CreateMessageInput = {
        body: noteDraft
      };
      const nextDetail = await requestJson<ChannelDetail>(`/api/channels/${selectedChannelId}/messages`, {
        method: "POST",
        body: JSON.stringify(payload)
      });

      startTransition(() => {
        setDetail(nextDetail);
        setNoteDraft("");
      });
      await refreshOverview();
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    } finally {
      setIsSubmittingNote(false);
    }
  }

  async function submitRun(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedChannelId || !runPrompt.trim()) {
      return;
    }

    setIsSubmittingRun(true);
    setError(null);

    try {
      const payload: CreateRunInput = {
        prompt: runPrompt,
        executionMode: runExecutionMode
      };
      const nextDetail = await requestJson<ChannelDetail>(`/api/channels/${selectedChannelId}/runs`, {
        method: "POST",
        body: JSON.stringify(payload)
      });

      startTransition(() => {
        setDetail(nextDetail);
        setRunPrompt("");
      });
      await refreshOverview();
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    } finally {
      setIsSubmittingRun(false);
    }
  }

  async function submitProvider(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedProviderId || !providerDraft || !selectedChannelId) {
      return;
    }

    setIsSubmittingProvider(true);
    setError(null);

    try {
      const payload: UpdateProviderProfileInput = {
        name: providerDraft.name,
        baseUrl: providerDraft.baseUrl,
        model: providerDraft.model,
        apiKeyHint: providerDraft.apiKeyHint,
        isEnabled: providerDraft.isEnabled
      };

      await requestJson<ProviderProfile>(`/api/providers/${selectedProviderId}`, {
        method: "PATCH",
        body: JSON.stringify(payload)
      });

      await refreshOverview();
      await refreshChannel(selectedChannelId);
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    } finally {
      setIsSubmittingProvider(false);
    }
  }

  async function testProvider() {
    if (!selectedProviderId) {
      return;
    }

    setIsTestingProvider(true);
    setError(null);
    setProviderTestResult(null);

    try {
      const response = await requestJson<{ ok: boolean; output?: string; message?: string }>(
        `/api/providers/${selectedProviderId}/test`,
        {
          method: "POST",
          body: JSON.stringify({
            prompt: "Reply with OK only.",
            executionMode: "text"
          })
        }
      );

      if (response.ok) {
        setProviderTestResult(response.output ?? "(empty output)");
        return;
      }

      setProviderTestResult(response.message ?? "probe failed");
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setProviderTestResult(message);
    } finally {
      setIsTestingProvider(false);
    }
  }

  async function startGitHubLogin() {
    setIsStartingGitHubAuth(true);
    setError(null);

    try {
      const payload: StartGitHubAuthInput = {
        gitProtocol: gitProtocolChoice
      };
      const nextAuth = await requestJson<GitHubAuthState>("/api/github/auth/start", {
        method: "POST",
        body: JSON.stringify(payload)
      });

      startTransition(() => {
        setGitHubAuth(nextAuth);
      });

      window.open(nextAuth.session?.deviceUrl ?? "https://github.com/login/device", "_blank", "noopener,noreferrer");
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    } finally {
      setIsStartingGitHubAuth(false);
    }
  }

  async function cancelGitHubLogin() {
    try {
      const nextAuth = await requestJson<GitHubAuthState>("/api/github/auth/cancel", {
        method: "POST"
      });

      startTransition(() => {
        setGitHubAuth(nextAuth);
      });
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    }
  }

  async function checkCopilotAuth() {
    setIsCheckingCopilotAuth(true);
    setError(null);

    try {
      await refreshCopilotAuth(true);
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    } finally {
      setIsCheckingCopilotAuth(false);
    }
  }

  async function startCopilotLogin() {
    setIsStartingCopilotAuth(true);
    setError(null);

    try {
      const nextAuth = await requestJson<CopilotAuthState>("/api/copilot/auth/start", {
        method: "POST"
      });

      startTransition(() => {
        setCopilotAuth(nextAuth);
      });

      window.open(nextAuth.session?.deviceUrl ?? "https://github.com/login/device", "_blank", "noopener,noreferrer");
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    } finally {
      setIsStartingCopilotAuth(false);
    }
  }

  async function cancelCopilotLogin() {
    try {
      const nextAuth = await requestJson<CopilotAuthState>("/api/copilot/auth/cancel", {
        method: "POST"
      });

      startTransition(() => {
        setCopilotAuth(nextAuth);
      });
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      setError(message);
    }
  }

  return (
    <main className="app-shell">
      <section className="hero">
        <div>
          <p className="eyebrow">Local Multi-Agent Control Plane</p>
          <h1>Slock Lite</h1>
        </div>
        <p className="hero-copy">
          SQLite、Channel 消息流和最小编排已经接好。这个版本继续往前推进了一层：
          provider profile 可持久化、可编辑，Agent Run 会根据 provider adapter 生成不同风格的协作输出。
        </p>
      </section>

      {error ? (
        <section className="panel danger">
          <h2>请求失败</h2>
          <p>{error}</p>
        </section>
      ) : null}

      {loading && !overview ? (
        <section className="panel">
          <h2>正在加载</h2>
          <p>读取 SQLite 工作台概览和 provider profiles。</p>
        </section>
      ) : null}

      {overview ? (
        <>
          <section className="grid four-up">
            <article className="panel stat">
              <span>{overview.teams.length}</span>
              <p>Teams</p>
            </article>
            <article className="panel stat">
              <span>{overview.channels.length}</span>
              <p>Channels</p>
            </article>
            <article className="panel stat">
              <span>{overview.agents.length}</span>
              <p>Agents</p>
            </article>
            <article className="panel stat">
              <span>{overview.providers.length}</span>
              <p>Providers</p>
            </article>
          </section>

          <section className="panel github-panel">
            <div className="panel-head">
              <div>
                <h2>GitHub Auth</h2>
                <p className="subtle">
                  走 GitHub CLI 官方 `gh auth login --web` 浏览器链路。这个面板负责登录 GitHub，
                  不会伪造 Copilot 私有接口。
                </p>
              </div>
              <span className={`badge ${githubAuth?.loggedIn ? "badge-health-ready" : "badge-health-needs-key"}`}>
                {githubAuth?.loggedIn ? `logged in${githubAuth.user ? ` · ${githubAuth.user}` : ""}` : "not logged in"}
              </span>
            </div>

            <div className="github-grid">
              <div className="github-controls">
                <div className="protocol-group">
                  <span>Git protocol</span>
                  <label>
                    <input
                      checked={gitProtocolChoice === "https"}
                      name="git-protocol"
                      onChange={() => setGitProtocolChoice("https")}
                      type="radio"
                    />
                    <span>HTTPS</span>
                  </label>
                  <label>
                    <input
                      checked={gitProtocolChoice === "ssh"}
                      name="git-protocol"
                      onChange={() => setGitProtocolChoice("ssh")}
                      type="radio"
                    />
                    <span>SSH</span>
                  </label>
                </div>

                <div className="auth-actions">
                  <button
                    disabled={isStartingGitHubAuth || !githubAuth?.ghInstalled}
                    onClick={startGitHubLogin}
                    type="button"
                  >
                    {isStartingGitHubAuth ? "Starting..." : "Start Official Login"}
                  </button>
                  {githubAuth?.session &&
                  (githubAuth.session.status === "starting" ||
                    githubAuth.session.status === "awaiting-browser" ||
                    githubAuth.session.status === "waiting-for-completion") ? (
                    <button className="ghost-button" onClick={cancelGitHubLogin} type="button">
                      Cancel
                    </button>
                  ) : null}
                </div>

                <p className="subtle auth-note">
                  这台机器如果无法自动拉起浏览器，页面会直接给你 GitHub 官方设备登录页和一次性 code。
                </p>
              </div>

              <div className="github-session">
                <strong>Status</strong>
                <p>{githubAuth?.statusText ?? "waiting for gh status"}</p>

                {githubAuth?.session ? (
                  <div className="session-card">
                    <div className="agent-row">
                      <strong>{githubAuth.session.status}</strong>
                      <small>{githubAuth.session.gitProtocol}</small>
                    </div>
                    <p>
                      Device code: <code>{githubAuth.session.deviceCode ?? "waiting..."}</code>
                    </p>
                    <div className="auth-actions">
                      <a
                        className="link-button"
                        href={githubAuth.session.deviceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        Open GitHub Device Login
                      </a>
                    </div>
                    <pre className="session-log">{githubAuth.session.log || "No session output yet."}</pre>
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="panel github-panel">
            <div className="panel-head">
              <div>
                <h2>Copilot Auth</h2>
                <p className="subtle">
                  这个面板检查本机 `copilot` CLI 是否已经可用，并支持重新发起官方 `copilot login`
                  设备流。当前 CLI 没有公开 `logout` 子命令。
                </p>
              </div>
              <span className={`badge ${copilotAuth?.authenticated ? "badge-health-ready" : "badge-health-needs-key"}`}>
                {copilotAuth?.authenticated ? "copilot ready" : "copilot unavailable"}
              </span>
            </div>

            <div className="github-grid">
              <div className="github-controls">
                <div className="auth-actions">
                  <button
                    disabled={isCheckingCopilotAuth || !copilotAuth?.cliInstalled}
                    onClick={checkCopilotAuth}
                    type="button"
                  >
                    {isCheckingCopilotAuth ? "Checking..." : "Check Copilot"}
                  </button>
                  <button
                    disabled={isStartingCopilotAuth || !copilotAuth?.cliInstalled}
                    onClick={startCopilotLogin}
                    type="button"
                  >
                    {isStartingCopilotAuth ? "Starting..." : "Re-login Copilot"}
                  </button>
                  {copilotAuth?.session &&
                  (copilotAuth.session.status === "starting" ||
                    copilotAuth.session.status === "waiting-for-completion") ? (
                    <button className="ghost-button" onClick={cancelCopilotLogin} type="button">
                      Cancel
                    </button>
                  ) : null}
                </div>

                <div className="session-card">
                  <strong>Official Boundaries</strong>
                  <p className="subtle">
                    支持的官方路径：`copilot login`、环境变量令牌、BYOK provider。
                    当前没有公开的通用 Copilot 私有协议给这个项目直接调用。
                  </p>
                  <p className="subtle">
                    Logout: {copilotAuth?.logoutSupported ? "supported" : "not exposed by current CLI"}
                  </p>
                </div>
              </div>

              <div className="github-session">
                <strong>Status</strong>
                <p>{copilotAuth?.statusText ?? "waiting for copilot status"}</p>

                {copilotAuth?.session ? (
                  <div className="session-card">
                    <div className="agent-row">
                      <strong>{copilotAuth.session.status}</strong>
                      <small>{copilotAuth.checkedAt ? new Date(copilotAuth.checkedAt).toLocaleString() : ""}</small>
                    </div>
                    <p>
                      Device code: <code>{copilotAuth.session.deviceCode ?? "waiting..."}</code>
                    </p>
                    <div className="auth-actions">
                      <a
                        className="link-button"
                        href={copilotAuth.session.deviceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        Open Copilot Device Login
                      </a>
                    </div>
                    <pre className="session-log">{copilotAuth.session.log || "No session output yet."}</pre>
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="workspace">
            <aside className="panel sidebar">
              <div className="panel-head">
                <h2>Channels</h2>
                <small>{new Date(overview.generatedAt).toLocaleString()}</small>
              </div>
              <div className="stack">
                {overview.channels.map((channel) => {
                  const isActive = channel.id === selectedChannelId;

                  return (
                    <button
                      className={`channel-card ${isActive ? "active" : ""}`}
                      key={channel.id}
                      onClick={() => setSelectedChannelId(channel.id)}
                      type="button"
                    >
                      <strong>{channel.name}</strong>
                      <span>{channel.purpose}</span>
                      <small>{channel.agentIds.length} linked agents</small>
                    </button>
                  );
                })}
              </div>
            </aside>

            <section className="panel main-panel">
              {detail ? (
                <>
                  <div className="panel-head">
                    <div>
                      <h2>{detail.channel.name}</h2>
                      <p className="subtle">{detail.channel.purpose}</p>
                    </div>
                    <div className="badge-group">
                      {detail.agents.map((agent) => {
                        const provider = allProviders.find((item) => item.id === agent.providerProfileId);

                        return (
                          <span className={`badge badge-${agent.status}`} key={agent.id}>
                            {agent.name}
                            {provider ? ` · ${provider.name}` : ""}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="provider-strip">
                    {allProviders.map((provider) => {
                      const isSelected = provider.id === selectedProviderId;
                      const isInChannel = channelProviderIds.has(provider.id);

                      return (
                        <button
                          className={`provider-card ${isSelected ? "active" : ""}`}
                          key={provider.id}
                          onClick={() => {
                            setSelectedProviderId(provider.id);
                            setProviderDraft(createProviderDraft(provider));
                          }}
                          type="button"
                        >
                          <div className="provider-card-head">
                            {isInChannel ? <span className="badge badge-idle">in channel</span> : null}
                            <strong>{provider.name}</strong>
                            <span className={`badge badge-health-${provider.health}`}>{provider.health}</span>
                          </div>
                          <span>
                            {provider.kind} / {provider.model}
                          </span>
                          <small>{provider.baseUrl}</small>
                        </button>
                      );
                    })}
                  </div>

                  <div className="composer-grid">
                    <form className="composer" onSubmit={submitRun}>
                      <label htmlFor="runPrompt">Launch Agent Run</label>
                      <textarea
                        id="runPrompt"
                        onChange={(event) => setRunPrompt(event.target.value)}
                        placeholder="例如：把 provider adapter 的接口拆出来，并给 quant channel 补上审计点。"
                        rows={4}
                        value={runPrompt}
                      />
                      <div className="mode-group">
                        <span>Copilot Mode</span>
                        <label>
                          <input
                            checked={runExecutionMode === "text"}
                            name="run-execution-mode"
                            onChange={() => setRunExecutionMode("text")}
                            type="radio"
                          />
                          <span>Text only</span>
                        </label>
                        <label>
                          <input
                            checked={runExecutionMode === "tools"}
                            name="run-execution-mode"
                            onChange={() => setRunExecutionMode("tools")}
                            type="radio"
                          />
                          <span>Tools enabled</span>
                        </label>
                      </div>
                      <p className="subtle">
                        `text` 模式只让 Copilot 直接回答；`tools` 模式允许它读取工作区和运行命令，耗时与不确定性都会更高。
                      </p>
                      <button disabled={isSubmittingRun || !runPrompt.trim()} type="submit">
                        {isSubmittingRun ? "Running..." : "Dispatch Run"}
                      </button>
                    </form>

                    <form className="composer" onSubmit={submitNote}>
                      <label htmlFor="noteDraft">Add Note</label>
                      <textarea
                        id="noteDraft"
                        onChange={(event) => setNoteDraft(event.target.value)}
                        placeholder="手动补一条频道记录，比如风险备注、任务要求、上下文说明。"
                        rows={4}
                        value={noteDraft}
                      />
                      <button disabled={isSubmittingNote || !noteDraft.trim()} type="submit">
                        {isSubmittingNote ? "Saving..." : "Save Note"}
                      </button>
                    </form>
                  </div>

                  {latestActiveRun ? (
                    <section className="run-status-banner">
                      <div className="run-status-copy">
                        <div className="status-dot" aria-hidden="true" />
                        <div>
                          <strong>后台执行中</strong>
                          <p className="subtle">
                            当前 Run 已进入 {latestActiveRun.status} 状态。
                            {channelStreamState === "live"
                              ? " 页面正通过 SSE 实时接收消息、步骤和 Agent 状态更新。"
                              : " 实时流正在重连，前端会暂时回退到每 2.5 秒轮询刷新。"}
                          </p>
                        </div>
                      </div>
                      <div className="run-status-meta">
                        <span className={`badge ${channelStreamState === "live" ? "badge-live" : "badge-health-needs-key"}`}>
                          {channelStreamState === "live" ? "stream live" : "stream retrying"}
                        </span>
                        <span className="badge badge-idle">{latestActiveRun.executionMode}</span>
                        <span className={`badge badge-${latestActiveRun.status}`}>{latestActiveRun.status}</span>
                        <small>{new Date(latestActiveRun.startedAt).toLocaleString()}</small>
                      </div>
                    </section>
                  ) : null}

                  <div className="message-list">
                    {detail.messages.length === 0 ? (
                      <div className="message empty">
                        <p>这个 Channel 还没有消息。</p>
                      </div>
                    ) : (
                      detail.messages.map((message) => (
                        <article className={`message message-${message.authorType}`} key={message.id}>
                          <div className="message-meta">
                            <strong>{message.authorName}</strong>
                            <small>{new Date(message.createdAt).toLocaleString()}</small>
                          </div>
                          <p>{message.body}</p>
                        </article>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <p className="subtle">选择一个 Channel 查看消息流和运行轨迹。</p>
              )}
            </section>

            <aside className="panel timeline-panel">
              {selectedProvider && providerDraft ? (
                <form className="provider-form" onSubmit={submitProvider}>
                  <div className="panel-head">
                    <div>
                      <h2>Provider</h2>
                      <p className="subtle">
                        {selectedProvider.kind} / {selectedProvider.health}
                      </p>
                    </div>
                    <span className={`badge badge-health-${selectedProvider.health}`}>{selectedProvider.health}</span>
                  </div>

                  <div className="field-grid">
                    <label className="field">
                      <span>Name</span>
                      <input
                        onChange={(event) =>
                          setProviderDraft((current) => (current ? { ...current, name: event.target.value } : current))
                        }
                        value={providerDraft.name}
                      />
                    </label>
                    <label className="field">
                      <span>Model</span>
                      <input
                        onChange={(event) =>
                          setProviderDraft((current) => (current ? { ...current, model: event.target.value } : current))
                        }
                        value={providerDraft.model}
                      />
                    </label>
                    <label className="field field-full">
                      <span>Base URL</span>
                      <input
                        onChange={(event) =>
                          setProviderDraft((current) =>
                            current ? { ...current, baseUrl: event.target.value } : current
                          )
                        }
                        value={providerDraft.baseUrl}
                      />
                    </label>
                    <label className="field field-full">
                      <span>API Key Hint</span>
                      <input
                        onChange={(event) =>
                          setProviderDraft((current) =>
                            current ? { ...current, apiKeyHint: event.target.value } : current
                          )
                        }
                        placeholder="env:OPENAI_API_KEY"
                        value={providerDraft.apiKeyHint}
                      />
                    </label>
                  </div>

                  <label className="toggle">
                    <input
                      checked={providerDraft.isEnabled}
                      onChange={(event) =>
                        setProviderDraft((current) =>
                          current ? { ...current, isEnabled: event.target.checked } : current
                        )
                      }
                      type="checkbox"
                    />
                    <span>Provider enabled</span>
                  </label>

                  <button disabled={isSubmittingProvider} type="submit">
                    {isSubmittingProvider ? "Saving..." : "Save Provider"}
                  </button>

                  <button className="ghost-button" disabled={isTestingProvider} onClick={testProvider} type="button">
                    {isTestingProvider ? "Testing..." : "Test Provider"}
                  </button>

                  {providerTestResult ? (
                    <div className="session-card">
                      <strong>Test Output</strong>
                      <pre className="session-log">{providerTestResult}</pre>
                    </div>
                  ) : null}
                </form>
              ) : (
                <div className="panel-section">
                  <h2>Provider</h2>
                  <p className="subtle">当前 Channel 还没有可编辑的 provider profile。</p>
                </div>
              )}

              <div className="panel-section runs-section">
                <div className="panel-head">
                  <h2>Runs</h2>
                  <small>agent coordination log</small>
                </div>

                {detail ? (
                  <>
                    <div className="stack run-stack">
                      {detail.runs.map((run) => (
                        <div className="card" key={run.id}>
                          <div className="agent-row">
                            <div className="badge-group">
                              <span className={`badge badge-${run.status}`}>{run.status}</span>
                              <span className="badge badge-idle">{run.executionMode}</span>
                            </div>
                            <small>
                              {run.finishedAt
                                ? new Date(run.finishedAt).toLocaleString()
                                : new Date(run.startedAt).toLocaleString()}
                            </small>
                          </div>
                          <p>{run.prompt}</p>
                        </div>
                      ))}
                    </div>

                    <div className="timeline">
                      {detail.steps.map((step) => {
                        const agent = detail.agents.find((item) => item.id === step.agentId);

                        return (
                          <div className="timeline-item" key={step.id}>
                            <small>{agent?.name ?? step.agentId}</small>
                            <strong>{step.title}</strong>
                            <p>{step.output}</p>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : null}
              </div>
            </aside>
          </section>
        </>
      ) : null}
    </main>
  );
}
