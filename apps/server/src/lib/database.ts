import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Agent,
  Channel,
  ChannelDetail,
  ChannelMessage,
  ChannelRun,
  ChannelRunStep,
  ChannelStreamSnapshot,
  CopilotExecutionMode,
  CreateMessageInput,
  CreateRunInput,
  ProviderProfile,
  Team,
  UpdateProviderProfileInput,
  WorkspaceOverview
} from "@slock-lite/shared";
import { createId } from "./id.js";
import { publishChannelSnapshot } from "./channel-stream.js";
import { computeProviderHealth, createProviderStep } from "./providers.js";

type TableInfoRow = {
  name: string;
};

type TeamRow = {
  id: string;
  name: string;
  description: string;
  member_count: number;
};

type ChannelRow = {
  id: string;
  team_id: string;
  name: string;
  purpose: string;
};

type AgentRow = {
  id: string;
  name: string;
  role: string;
  provider: Agent["provider"];
  provider_profile_id: string | null;
  status: Agent["status"];
  capabilities_json: string;
};

type ProviderRow = {
  id: string;
  name: string;
  kind: ProviderProfile["kind"];
  base_url: string;
  model: string;
  api_key_hint: string;
  is_enabled: number;
  supports_tools: number;
};

type ChannelAgentRow = {
  channel_id: string;
  agent_id: string;
};

type MessageRow = {
  id: string;
  channel_id: string;
  run_id: string | null;
  agent_id: string | null;
  author_type: ChannelMessage["authorType"];
  author_name: string;
  body: string;
  created_at: string;
};

type RunRow = {
  id: string;
  channel_id: string;
  prompt: string;
  execution_mode: CopilotExecutionMode;
  status: ChannelRun["status"];
  started_at: string;
  finished_at: string | null;
};

type StepRow = {
  id: string;
  run_id: string;
  agent_id: string;
  title: string;
  output: string;
  sequence: number;
  created_at: string;
};

const dataDirectory = resolve(process.cwd(), process.env.SLOCK_DATA_DIR ?? "data");
const databasePath = resolve(dataDirectory, "slock-lite.sqlite");

mkdirSync(dataDirectory, { recursive: true });

const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    member_count INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS provider_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    api_key_hint TEXT NOT NULL,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    supports_tools INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    capabilities_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS channel_agents (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, agent_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    run_id TEXT,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    author_type TEXT NOT NULL,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    prompt TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT
  );

  CREATE TABLE IF NOT EXISTS run_steps (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    output TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
`);

ensureColumn("agents", "provider_profile_id", "TEXT");
ensureColumn("runs", "execution_mode", "TEXT NOT NULL DEFAULT 'text'");
seedProviderProfiles();
seedWorkspace();
assignDefaultProviderProfiles();
ensureCopilotBuilderDefault();
ensureCopilotProviderDefaults();

function ensureColumn(tableName: string, columnName: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as TableInfoRow[];

  if (columns.some((column) => column.name === columnName)) {
    return;
  }

  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

function seedProviderProfiles() {
  const insertProvider = db.prepare(`
    INSERT INTO provider_profiles (id, name, kind, base_url, model, api_key_hint, is_enabled, supports_tools)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const providerRows: Array<[
    string,
    string,
    ProviderProfile["kind"],
    string,
    string,
    string,
    number,
    number
  ]> = [
    [
      "provider-copilot-cli",
      "Copilot CLI",
      "copilot-cli",
      "local://copilot-cli",
      "default",
      "copilot login",
      1,
      1
    ],
    [
      "provider-codex",
      "Codex Local",
      "codex",
      "https://api.openai.com/v1",
      "gpt-5-codex",
      "env:OPENAI_API_KEY",
      1,
      1
    ],
    [
      "provider-openai",
      "OpenAI General",
      "openai",
      "https://api.openai.com/v1",
      "gpt-5.2",
      "env:OPENAI_API_KEY",
      1,
      1
    ],
    [
      "provider-claude",
      "Claude Code",
      "claude-code",
      "https://api.anthropic.com",
      "claude-sonnet-4.5",
      "env:ANTHROPIC_API_KEY",
      0,
      1
    ],
    [
      "provider-custom",
      "Custom Local",
      "custom",
      "http://localhost:11434/v1",
      "custom-agent-runtime",
      "",
      1,
      0
    ]
  ];

  for (const row of providerRows) {
    const exists = db.prepare("SELECT id FROM provider_profiles WHERE id = ?").get(row[0]) as ProviderRow | undefined;

    if (exists) {
      continue;
    }

    insertProvider.run(...row);
  }
}

function seedWorkspace() {
  const existingTeam = db.prepare("SELECT id FROM teams LIMIT 1").get() as TeamRow | undefined;

  if (existingTeam) {
    return;
  }

  db.exec("BEGIN");

  try {
    db.prepare(
      "INSERT INTO teams (id, name, description, member_count) VALUES (?, ?, ?, ?)"
    ).run(
      "team-feng",
      "fengTeam",
      "本地协作空间，用于同时推进多个独立项目。",
      2
    );

    db.prepare(
      "INSERT INTO channels (id, team_id, name, purpose) VALUES (?, ?, ?, ?)"
    ).run(
      "channel-core",
      "team-feng",
      "core-platform",
      "管理台、Agent 编排、Provider 接入"
    );

    db.prepare(
      "INSERT INTO channels (id, team_id, name, purpose) VALUES (?, ?, ?, ?)"
    ).run(
      "channel-quant",
      "team-feng",
      "quant-lab",
      "量化交易适配、审计和风控扩展"
    );

    const insertAgent = db.prepare(`
      INSERT INTO agents (id, name, role, provider, provider_profile_id, status, capabilities_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    insertAgent.run(
      "agent-architect",
      "Architect",
      "负责拆分系统边界和领域模型",
      "custom",
      "provider-custom",
      "idle",
      JSON.stringify(["system-design", "planning", "api-contracts"])
    );

    insertAgent.run(
      "agent-builder",
      "Builder",
      "负责实现后端 API、前端页面和基础接入层",
      "copilot-cli",
      "provider-copilot-cli",
      "idle",
      JSON.stringify(["typescript", "react", "fastify"])
    );

    insertAgent.run(
      "agent-auditor",
      "Auditor",
      "负责量化执行的审计、权限和风险控制",
      "openai",
      "provider-openai",
      "idle",
      JSON.stringify(["risk-control", "compliance", "logging"])
    );

    const insertChannelAgent = db.prepare(
      "INSERT INTO channel_agents (channel_id, agent_id) VALUES (?, ?)"
    );

    insertChannelAgent.run("channel-core", "agent-architect");
    insertChannelAgent.run("channel-core", "agent-builder");
    insertChannelAgent.run("channel-quant", "agent-builder");
    insertChannelAgent.run("channel-quant", "agent-auditor");

    const now = new Date().toISOString();
    const insertMessage = db.prepare(`
      INSERT INTO messages (id, channel_id, run_id, agent_id, author_type, author_name, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertMessage.run(
      createId("msg"),
      "channel-core",
      null,
      null,
      "system",
      "System",
      "Workspace initialized. SQLite persistence is active for channels, runs, and messages.",
      now
    );

    insertMessage.run(
      createId("msg"),
      "channel-quant",
      null,
      null,
      "system",
      "System",
      "Quant channel is ready for adapters, risk checks, and execution reviews.",
      now
    );

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function ensureCopilotBuilderDefault() {
  const builder = db.prepare("SELECT * FROM agents WHERE id = ?").get("agent-builder") as AgentRow | undefined;

  if (!builder) {
    return;
  }

  if (builder.provider === "copilot-cli" && builder.provider_profile_id === "provider-copilot-cli") {
    return;
  }

  db.prepare(`
    UPDATE agents
    SET provider = ?, provider_profile_id = ?
    WHERE id = ?
  `).run("copilot-cli", "provider-copilot-cli", "agent-builder");
}

function ensureCopilotProviderDefaults() {
  db.prepare(`
    UPDATE provider_profiles
    SET model = ?
    WHERE id = ? AND model = ?
  `).run("default", "provider-copilot-cli", "gpt-5");
}

function assignDefaultProviderProfiles() {
  const providers = getProviderRows();
  const providerIdByKind = new Map(providers.map((provider) => [provider.kind, provider.id]));
  const agents = db.prepare("SELECT * FROM agents ORDER BY name").all() as AgentRow[];

  for (const agent of agents) {
    if (agent.provider_profile_id) {
      continue;
    }

    const providerProfileId = providerIdByKind.get(agent.provider) ?? null;

    if (!providerProfileId) {
      continue;
    }

    db.prepare("UPDATE agents SET provider_profile_id = ? WHERE id = ?").run(providerProfileId, agent.id);
  }
}

function mapTeam(row: TeamRow): Team {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    memberCount: row.member_count
  };
}

function mapProvider(row: ProviderRow): ProviderProfile {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    model: row.model,
    apiKeyHint: row.api_key_hint,
    isEnabled: row.is_enabled === 1,
    supportsTools: row.supports_tools === 1,
    health: computeProviderHealth({
      kind: row.kind,
      apiKeyHint: row.api_key_hint,
      isEnabled: row.is_enabled === 1
    })
  };
}

function mapAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    provider: row.provider,
    providerProfileId: row.provider_profile_id,
    status: row.status,
    capabilities: JSON.parse(row.capabilities_json) as string[]
  };
}

function mapChannel(row: ChannelRow, agentIds: string[]): Channel {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    purpose: row.purpose,
    agentIds
  };
}

function mapMessage(row: MessageRow): ChannelMessage {
  return {
    id: row.id,
    channelId: row.channel_id,
    runId: row.run_id,
    agentId: row.agent_id,
    authorType: row.author_type,
    authorName: row.author_name,
    body: row.body,
    createdAt: row.created_at
  };
}

function mapRun(row: RunRow): ChannelRun {
  return {
    id: row.id,
    channelId: row.channel_id,
    prompt: row.prompt,
    executionMode: row.execution_mode ?? "text",
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at
  };
}

function mapStep(row: StepRow): ChannelRunStep {
  return {
    id: row.id,
    runId: row.run_id,
    agentId: row.agent_id,
    title: row.title,
    output: row.output,
    sequence: row.sequence,
    createdAt: row.created_at
  };
}

function getProviderRows() {
  return db.prepare("SELECT * FROM provider_profiles ORDER BY kind, name").all() as ProviderRow[];
}

function getProviderMap() {
  return new Map(getProviderRows().map((row) => [row.id, mapProvider(row)]));
}

function getChannelAgentRows() {
  return db.prepare("SELECT channel_id, agent_id FROM channel_agents ORDER BY channel_id, agent_id").all() as ChannelAgentRow[];
}

function buildAgentMap() {
  return new Map(
    (db.prepare("SELECT * FROM agents ORDER BY name").all() as AgentRow[]).map((row) => [
      row.id,
      mapAgent(row)
    ])
  );
}

function getAgentIdsByChannel() {
  const lookup = new Map<string, string[]>();

  for (const row of getChannelAgentRows()) {
    const entries = lookup.get(row.channel_id) ?? [];
    entries.push(row.agent_id);
    lookup.set(row.channel_id, entries);
  }

  return lookup;
}

function getChannelRow(channelId: string) {
  return db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId) as ChannelRow | undefined;
}

function updateAgentStatus(agentId: string, status: Agent["status"]) {
  db.prepare("UPDATE agents SET status = ? WHERE id = ?").run(status, agentId);
}

function getProviderRow(providerId: string) {
  return db.prepare("SELECT * FROM provider_profiles WHERE id = ?").get(providerId) as ProviderRow | undefined;
}

function getChannelProviders(agents: Agent[], providerMap: Map<string, ProviderProfile>) {
  return Array.from(
    new Map(
      agents
        .map((agent) => agent.providerProfileId)
        .filter((providerProfileId): providerProfileId is string => Boolean(providerProfileId))
        .map((providerProfileId) => {
          const provider = providerMap.get(providerProfileId);
          return provider ? [provider.id, provider] : null;
        })
        .filter((entry): entry is [string, ProviderProfile] => entry !== null)
    ).values()
  );
}

function normalizeString(value: string | undefined, fallback: string) {
  if (value === undefined) {
    return fallback;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export function getProviders() {
  return getProviderRows().map(mapProvider);
}

export function updateProviderProfile(providerId: string, input: UpdateProviderProfileInput) {
  const providerRow = getProviderRow(providerId);

  if (!providerRow) {
    return null;
  }

  const nextName = normalizeString(input.name, providerRow.name);
  const nextBaseUrl = normalizeString(input.baseUrl, providerRow.base_url);
  const nextModel = normalizeString(input.model, providerRow.model);
  const nextApiKeyHint = input.apiKeyHint === undefined ? providerRow.api_key_hint : input.apiKeyHint.trim();
  const nextIsEnabled = input.isEnabled === undefined ? providerRow.is_enabled === 1 : input.isEnabled;

  db.prepare(`
    UPDATE provider_profiles
    SET name = ?, base_url = ?, model = ?, api_key_hint = ?, is_enabled = ?
    WHERE id = ?
  `).run(nextName, nextBaseUrl, nextModel, nextApiKeyHint, nextIsEnabled ? 1 : 0, providerId);

  const updated = getProviderRow(providerId);
  return updated ? mapProvider(updated) : null;
}

export function getWorkspaceOverview(): WorkspaceOverview {
  const teams = (db.prepare("SELECT * FROM teams ORDER BY name").all() as TeamRow[]).map(mapTeam);
  const agents = (db.prepare("SELECT * FROM agents ORDER BY name").all() as AgentRow[]).map(mapAgent);
  const channelAgentIds = getAgentIdsByChannel();
  const channels = (db.prepare("SELECT * FROM channels ORDER BY name").all() as ChannelRow[]).map((row) =>
    mapChannel(row, channelAgentIds.get(row.id) ?? [])
  );

  return {
    generatedAt: new Date().toISOString(),
    teams,
    channels,
    agents,
    providers: getProviders()
  };
}

export function getChannelDetail(channelId: string): ChannelDetail | null {
  const channelRow = getChannelRow(channelId);

  if (!channelRow) {
    return null;
  }

  const agentMap = buildAgentMap();
  const providerMap = getProviderMap();
  const agentIds = getAgentIdsByChannel().get(channelId) ?? [];
  const agents = agentIds
    .map((agentId) => agentMap.get(agentId))
    .filter((agent): agent is Agent => agent !== undefined);
  const messages = (
    db.prepare("SELECT * FROM messages WHERE channel_id = ? ORDER BY datetime(created_at), id").all(channelId) as MessageRow[]
  ).map(mapMessage);
  const runs = (
    db.prepare("SELECT * FROM runs WHERE channel_id = ? ORDER BY datetime(started_at) DESC, id DESC").all(channelId) as RunRow[]
  ).map(mapRun);
  const steps = (
    db.prepare(`
      SELECT run_steps.*
      FROM run_steps
      INNER JOIN runs ON runs.id = run_steps.run_id
      WHERE runs.channel_id = ?
      ORDER BY datetime(run_steps.created_at) ASC, run_steps.sequence ASC
    `).all(channelId) as StepRow[]
  ).map(mapStep);

  return {
    channel: mapChannel(channelRow, agentIds),
    agents,
    providers: getChannelProviders(agents, providerMap),
    messages,
    runs,
    steps
  };
}

function createChannelSnapshot(channelId: string): ChannelStreamSnapshot | null {
  const detail = getChannelDetail(channelId);

  if (!detail) {
    return null;
  }

  return {
    type: "snapshot",
    channelId,
    detail,
    overview: getWorkspaceOverview(),
    emittedAt: new Date().toISOString()
  };
}

function publishChannelUpdate(channelId: string) {
  const snapshot = createChannelSnapshot(channelId);

  if (!snapshot) {
    return;
  }

  publishChannelSnapshot(snapshot);
}

export function getChannelStreamSnapshot(channelId: string) {
  return createChannelSnapshot(channelId);
}

export function createChannelMessage(channelId: string, input: CreateMessageInput) {
  const channelRow = getChannelRow(channelId);

  if (!channelRow) {
    return null;
  }

  const messageId = createId("msg");
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO messages (id, channel_id, run_id, agent_id, author_type, author_name, body, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    messageId,
    channelId,
    null,
    null,
    "user",
    input.authorName?.trim() || "Operator",
    input.body.trim(),
    createdAt
  );

  publishChannelUpdate(channelId);
  return getChannelDetail(channelId);
}

async function executeRun(runId: string, channelDetail: ChannelDetail, prompt: string, executionMode: CopilotExecutionMode) {
  const providerMap = new Map(channelDetail.providers.map((provider) => [provider.id, provider]));
  const priorOutputs: string[] = [];

  try {
    for (const [index, agent] of channelDetail.agents.entries()) {
      const sequence = index + 1;
      const provider = agent.providerProfileId ? providerMap.get(agent.providerProfileId) ?? null : null;

      updateAgentStatus(agent.id, "running");
      publishChannelUpdate(channelDetail.channel.id);

      const step = await createProviderStep({
        prompt,
        executionMode,
        agent,
        channel: channelDetail.channel,
        sequence,
        priorOutputs,
        profile: provider
      });
      const stepTime = new Date().toISOString();

      db.prepare(`
        INSERT INTO run_steps (id, run_id, agent_id, title, output, sequence, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(createId("step"), runId, agent.id, step.title, step.output, sequence, stepTime);

      db.prepare(`
        INSERT INTO messages (id, channel_id, run_id, agent_id, author_type, author_name, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        createId("msg"),
        channelDetail.channel.id,
        runId,
        agent.id,
        "agent",
        agent.name,
        step.output,
        stepTime
      );

      updateAgentStatus(agent.id, "idle");
      priorOutputs.push(`${agent.name}: ${step.title}`);
      publishChannelUpdate(channelDetail.channel.id);
    }

    const finishedAt = new Date().toISOString();
    const summaryBody = `Run ${runId} completed with ${channelDetail.agents.length} agent steps and ${channelDetail.providers.length} provider profiles in scope.`;

    db.prepare("UPDATE runs SET status = ?, finished_at = ? WHERE id = ?").run("completed", finishedAt, runId);
    db.prepare(`
      INSERT INTO messages (id, channel_id, run_id, agent_id, author_type, author_name, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      createId("msg"),
      channelDetail.channel.id,
      runId,
      null,
      "system",
      "System",
      summaryBody,
      finishedAt
    );
    publishChannelUpdate(channelDetail.channel.id);
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : "unknown run failure";

    db.prepare("UPDATE runs SET status = ?, finished_at = ? WHERE id = ?").run("failed", finishedAt, runId);
    db.prepare(`
      INSERT INTO messages (id, channel_id, run_id, agent_id, author_type, author_name, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      createId("msg"),
      channelDetail.channel.id,
      runId,
      null,
      "system",
      "System",
      `Run failed: ${message}`,
      finishedAt
    );

    for (const agent of channelDetail.agents) {
      updateAgentStatus(agent.id, "error");
    }

    publishChannelUpdate(channelDetail.channel.id);

    setTimeout(() => {
      for (const agent of channelDetail.agents) {
        updateAgentStatus(agent.id, "idle");
      }

      publishChannelUpdate(channelDetail.channel.id);
    }, 0);
  }
}

export function runChannelOrchestration(channelId: string, input: CreateRunInput) {
  const channelDetail = getChannelDetail(channelId);

  if (!channelDetail) {
    return null;
  }

  const prompt = input.prompt.trim();
  const executionMode = input.executionMode === "tools" ? "tools" : "text";
  const startedAt = new Date().toISOString();
  const runId = createId("run");

  db.prepare(`
    INSERT INTO messages (id, channel_id, run_id, agent_id, author_type, author_name, body, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createId("msg"),
    channelId,
    runId,
    null,
    "user",
    "Operator",
    prompt,
    startedAt
  );

  db.prepare(`
    INSERT INTO runs (id, channel_id, prompt, execution_mode, status, started_at, finished_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(runId, channelId, prompt, executionMode, "running", startedAt, null);

  for (const agent of channelDetail.agents) {
    updateAgentStatus(agent.id, "running");
  }

  publishChannelUpdate(channelId);
  void executeRun(runId, channelDetail, prompt, executionMode);

  return getChannelDetail(channelId);
}
