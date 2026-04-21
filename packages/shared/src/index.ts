export type ProviderKind = "copilot-cli" | "codex" | "claude-code" | "openai" | "custom";
export type GitProtocol = "https" | "ssh";
export type CopilotExecutionMode = "text" | "tools";

export type AgentStatus = "idle" | "running" | "error";
export type MessageAuthorType = "user" | "agent" | "system";
export type RunStatus = "queued" | "running" | "completed" | "failed";
export type ProviderHealth = "ready" | "needs-key" | "disabled";
export type GitHubAuthSessionStatus =
  | "idle"
  | "starting"
  | "awaiting-browser"
  | "waiting-for-completion"
  | "completed"
  | "failed"
  | "cancelled";
export type CopilotAuthSessionStatus =
  | "idle"
  | "starting"
  | "waiting-for-completion"
  | "completed"
  | "failed"
  | "cancelled";

export interface Team {
  id: string;
  name: string;
  description: string;
  memberCount: number;
}

export interface Channel {
  id: string;
  teamId: string;
  name: string;
  purpose: string;
  agentIds: string[];
}

export interface Agent {
  id: string;
  name: string;
  role: string;
  provider: ProviderKind;
  providerProfileId: string | null;
  status: AgentStatus;
  capabilities: string[];
}

export interface ProviderProfile {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKeyHint: string;
  health: ProviderHealth;
  isEnabled: boolean;
  supportsTools: boolean;
}

export interface WorkspaceOverview {
  generatedAt: string;
  teams: Team[];
  channels: Channel[];
  agents: Agent[];
  providers: ProviderProfile[];
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  runId: string | null;
  agentId: string | null;
  authorType: MessageAuthorType;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface ChannelRun {
  id: string;
  channelId: string;
  prompt: string;
  executionMode: CopilotExecutionMode;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
}

export interface ChannelRunStep {
  id: string;
  runId: string;
  agentId: string;
  title: string;
  output: string;
  sequence: number;
  createdAt: string;
}

export interface ChannelDetail {
  channel: Channel;
  agents: Agent[];
  providers: ProviderProfile[];
  messages: ChannelMessage[];
  runs: ChannelRun[];
  steps: ChannelRunStep[];
}

export interface ChannelStreamSnapshot {
  type: "snapshot";
  channelId: string;
  detail: ChannelDetail;
  overview: WorkspaceOverview;
  emittedAt: string;
}

export interface CreateMessageInput {
  body: string;
  authorName?: string;
}

export interface CreateRunInput {
  prompt: string;
  executionMode?: CopilotExecutionMode;
}

export interface UpdateProviderProfileInput {
  name?: string;
  baseUrl?: string;
  model?: string;
  apiKeyHint?: string;
  isEnabled?: boolean;
}

export interface GitHubAuthSession {
  status: GitHubAuthSessionStatus;
  gitProtocol: GitProtocol;
  deviceCode: string | null;
  deviceUrl: string;
  log: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export interface GitHubAuthState {
  ghInstalled: boolean;
  loggedIn: boolean;
  gitProtocol: GitProtocol;
  user: string | null;
  statusText: string;
  session: GitHubAuthSession | null;
}

export interface StartGitHubAuthInput {
  gitProtocol: GitProtocol;
}

export interface CopilotAuthSession {
  status: CopilotAuthSessionStatus;
  deviceCode: string | null;
  deviceUrl: string;
  log: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export interface CopilotAuthState {
  cliInstalled: boolean;
  authenticated: boolean;
  logoutSupported: boolean;
  statusText: string;
  checkedAt: string | null;
  session: CopilotAuthSession | null;
}
