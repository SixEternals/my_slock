import { spawn } from "node:child_process";
import type {
  Agent,
  Channel,
  CopilotExecutionMode,
  ProviderHealth,
  ProviderKind,
  ProviderProfile
} from "@slock-lite/shared";

const COPILOT_TEXT_TIMEOUT_MS = 90_000;
const COPILOT_TOOLS_TIMEOUT_MS = 180_000;
const OPENAI_TEXT_TIMEOUT_MS = 60_000;
const OPENAI_TOOLS_TIMEOUT_MS = 120_000;

export interface ProviderStepInput {
  prompt: string;
  executionMode: CopilotExecutionMode;
  agent: Agent;
  channel: Channel;
  sequence: number;
  priorOutputs: string[];
  profile: ProviderProfile | null;
}

export interface ProviderStepResult {
  title: string;
  output: string;
}

interface ProviderAdapter {
  kind: ProviderKind;
  generateStep(input: ProviderStepInput): Promise<ProviderStepResult>;
}

function joinUrl(baseUrl: string, path: string) {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  const nextPath = path.startsWith("/") ? path : `/${path}`;
  return `${trimmed}${nextPath}`;
}

function resolveApiKey(profile: ProviderProfile | null) {
  const hint = profile?.apiKeyHint?.trim() ?? "";

  if (!hint) {
    return null;
  }

  if (hint === "none" || hint === "null") {
    return null;
  }

  if (hint.startsWith("env:")) {
    const envName = hint.slice("env:".length).trim();
    const value = envName ? process.env[envName] : undefined;
    return value?.trim() ? value.trim() : null;
  }

  if (hint.startsWith("bearer:")) {
    const value = hint.slice("bearer:".length).trim();
    return value ? value : null;
  }

  return hint;
}

function describeHealth(profile: ProviderProfile | null) {
  if (!profile) {
    return "未绑定 provider profile，当前回落到内置模拟器。";
  }

  if (profile.health === "disabled") {
    return `Provider ${profile.name} 当前被禁用。`;
  }

  if (profile.health === "needs-key") {
    return `Provider ${profile.name} 缺少认证信息或前置登录。`;
  }

  return `Provider ${profile.name} 已就绪，模型 ${profile.model}，端点 ${profile.baseUrl}。`;
}

function createLead(priorOutputs: string[]) {
  return priorOutputs.length > 0 ? `已参考前序结论：${priorOutputs.join(" | ")}。` : "这是该轮协作的起点。";
}

function createFallbackResult(args: {
  prompt: string;
  agent: Agent;
  channel: Channel;
  sequence: number;
  priorOutputs: string[];
  profile: ProviderProfile | null;
  instruction: string;
  adapterName: string;
}) {
  const { prompt, agent, channel, sequence, priorOutputs, profile, instruction, adapterName } = args;

  return {
    title: `Step ${sequence}: ${agent.name} via ${profile?.name ?? adapterName}`,
    output: `${createLead(priorOutputs)} ${describeHealth(profile)} 当前角色：${agent.role}。频道目标：${channel.purpose}。针对“${prompt}”，${instruction}`
  };
}

function runCopilotPrompt(profile: ProviderProfile | null, prompt: string, executionMode: CopilotExecutionMode) {
  return new Promise<string>((resolve, reject) => {
    const args = ["-p", prompt, "-s"];

    if (executionMode === "tools") {
      args.push("--allow-all-tools", "--allow-all-paths", "--allow-all-urls");
    }

    const model = profile?.model.trim();
    const timeoutMs = executionMode === "tools" ? COPILOT_TOOLS_TIMEOUT_MS : COPILOT_TEXT_TIMEOUT_MS;

    if (model && model !== "default" && model !== "auto") {
      args.push("--model", model);
    }

    const child = spawn("copilot", args, {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timer);

      if (timedOut) {
        reject(new Error(`copilot request timed out after ${timeoutMs}ms`));
        return;
      }

      if (code !== 0) {
        const message = stderr.trim() || stdout.trim() || `copilot exited with code ${code ?? "unknown"}`;
        reject(new Error(message));
        return;
      }

      const output = stdout.trim();

      if (!output) {
        reject(new Error("copilot returned an empty response"));
        return;
      }

      resolve(output);
    });
  });
}

async function runOpenAICompatibleChat(profile: ProviderProfile, systemPrompt: string, userPrompt: string, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const apiKey = resolveApiKey(profile);
    const url = joinUrl(profile.baseUrl, "/chat/completions");

    const response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify({
        model: profile.model?.trim() || "default",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.2
      })
    });

    const text = await response.text();

    if (!response.ok) {
      const snippet = text.length > 800 ? `${text.slice(0, 800)}…` : text;
      throw new Error(`provider ${profile.kind} http ${response.status}: ${snippet || response.statusText}`);
    }

    const data = text ? (JSON.parse(text) as any) : null;
    const content =
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text ??
      data?.output_text ??
      null;

    if (typeof content !== "string" || !content.trim()) {
      throw new Error(`provider ${profile.kind} returned empty response`);
    }

    return content.trim();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`provider ${profile.kind} request timed out after ${timeoutMs}ms`);
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const copilotCliAdapter: ProviderAdapter = {
  kind: "copilot-cli",
  async generateStep({ prompt, executionMode, agent, channel, sequence, priorOutputs, profile }) {
    const runtimePrompt = [
      "你正在作为本地多 Agent 协作平台中的一个执行 Agent 工作。",
      `Agent 名称：${agent.name}`,
      `Agent 角色：${agent.role}`,
      `Agent 能力：${agent.capabilities.join(", ")}`,
      `Channel 名称：${channel.name}`,
      `Channel 目标：${channel.purpose}`,
      `Provider：${profile?.name ?? "copilot-cli"}`,
      `执行模式：${executionMode === "tools" ? "tools" : "text"}`,
      priorOutputs.length > 0 ? `前序结论：${priorOutputs.join(" | ")}` : "前序结论：暂无，这是第一步。",
      `用户任务：${prompt}`,
      "请输出简洁中文纯文本，不要使用 Markdown 标题，不要解释你是谁。",
      executionMode === "tools"
        ? "你可以在确有必要时调用工具、读取当前工作区文件或运行命令，但应保持动作最少，并优先直接给出结论。"
        : "不要调用任何工具，不要读取文件，不要运行命令，只根据上述上下文直接作答。",
      "请直接给出这一轮你作为该 Agent 的可执行结论、风险提醒和交接给下一个 Agent 的重点。"
    ].join("\n");

    const output = await runCopilotPrompt(profile, runtimePrompt, executionMode);

    return {
      title: `Step ${sequence}: ${agent.name} via ${profile?.name ?? "Copilot CLI"}`,
      output
    };
  }
};

const codexAdapter: ProviderAdapter = {
  kind: "codex",
  async generateStep({ prompt, executionMode, agent, channel, sequence, priorOutputs, profile }) {
    if (!profile || profile.health === "disabled") {
      return createFallbackResult({
        prompt,
        agent,
        channel,
        sequence,
        priorOutputs,
        profile,
        adapterName: "Codex Adapter",
        instruction: `先拆执行边界，再把 ${agent.capabilities.join(", ")} 汇成可交付实现点。`
      });
    }

    const systemPrompt = [
      "你正在作为本地多 Agent 协作平台中的一个执行 Agent 工作。",
      `Agent 名称：${agent.name}`,
      `Agent 角色：${agent.role}`,
      `Agent 能力：${agent.capabilities.join(", ")}`,
      `Channel 名称：${channel.name}`,
      `Channel 目标：${channel.purpose}`,
      `Provider：${profile.name}`,
      `执行模式：${executionMode === "tools" ? "tools" : "text"}`,
      "要求：输出简洁中文纯文本，不要使用 Markdown 标题，不要解释你是谁。",
      executionMode === "tools"
        ? "说明：当前 provider 仅提供文本推理，不会真的执行命令；请把需要的命令/动作列为建议步骤。"
        : "不要调用任何工具，只根据上下文直接作答。"
    ].join("\n");
    const userPrompt =
      priorOutputs.length > 0
        ? `前序结论：${priorOutputs.join(" | ")}\n用户任务：${prompt}`
        : `前序结论：暂无，这是第一步。\n用户任务：${prompt}`;

    const timeoutMs = executionMode === "tools" ? OPENAI_TOOLS_TIMEOUT_MS : OPENAI_TEXT_TIMEOUT_MS;
    const output = await runOpenAICompatibleChat(profile, systemPrompt, userPrompt, timeoutMs);

    return {
      title: `Step ${sequence}: ${agent.name} via ${profile.name}`,
      output
    };
  }
};

const openAiAdapter: ProviderAdapter = {
  kind: "openai",
  async generateStep({ prompt, executionMode, agent, channel, sequence, priorOutputs, profile }) {
    if (!profile || profile.health === "disabled") {
      return createFallbackResult({
        prompt,
        agent,
        channel,
        sequence,
        priorOutputs,
        profile,
        adapterName: "OpenAI Adapter",
        instruction: "优先生成结构化分析、风险边界和下一步动作，使后续 Agent 能直接接力。"
      });
    }

    const systemPrompt = [
      "你正在作为本地多 Agent 协作平台中的一个执行 Agent 工作。",
      `Agent 名称：${agent.name}`,
      `Agent 角色：${agent.role}`,
      `Agent 能力：${agent.capabilities.join(", ")}`,
      `Channel 名称：${channel.name}`,
      `Channel 目标：${channel.purpose}`,
      `Provider：${profile.name}`,
      `执行模式：${executionMode === "tools" ? "tools" : "text"}`,
      "要求：输出简洁中文纯文本，不要使用 Markdown 标题，不要解释你是谁。",
      executionMode === "tools"
        ? "说明：当前 provider 仅提供文本推理，不会真的执行命令；请把需要的命令/动作列为建议步骤。"
        : "不要调用任何工具，只根据上下文直接作答。"
    ].join("\n");
    const userPrompt =
      priorOutputs.length > 0
        ? `前序结论：${priorOutputs.join(" | ")}\n用户任务：${prompt}`
        : `前序结论：暂无，这是第一步。\n用户任务：${prompt}`;

    const timeoutMs = executionMode === "tools" ? OPENAI_TOOLS_TIMEOUT_MS : OPENAI_TEXT_TIMEOUT_MS;
    const output = await runOpenAICompatibleChat(profile, systemPrompt, userPrompt, timeoutMs);

    return {
      title: `Step ${sequence}: ${agent.name} via ${profile.name}`,
      output
    };
  }
};

const claudeCodeAdapter: ProviderAdapter = {
  kind: "claude-code",
  async generateStep({ prompt, agent, channel, sequence, priorOutputs, profile }) {
    return createFallbackResult({
      prompt,
      agent,
      channel,
      sequence,
      priorOutputs,
      profile,
      adapterName: "Claude Code Adapter",
      instruction: "优先输出可审阅的实现说明、权衡点和改造顺序。"
    });
  }
};

const customAdapter: ProviderAdapter = {
  kind: "custom",
  async generateStep({ prompt, agent, channel, sequence, priorOutputs, profile }) {
    return createFallbackResult({
      prompt,
      agent,
      channel,
      sequence,
      priorOutputs,
      profile,
      adapterName: "Custom Adapter",
      instruction: "先保持本地可运行，再把后续接真实 provider 的边界显式留出。"
    });
  }
};

const adapters = new Map<ProviderKind, ProviderAdapter>(
  [copilotCliAdapter, codexAdapter, openAiAdapter, claudeCodeAdapter, customAdapter].map((adapter) => [
    adapter.kind,
    adapter
  ])
);

export function computeProviderHealth(profile: Pick<ProviderProfile, "kind" | "apiKeyHint" | "isEnabled">): ProviderHealth {
  if (!profile.isEnabled) {
    return "disabled";
  }

  if (profile.kind === "custom" || profile.kind === "copilot-cli") {
    return "ready";
  }

  return profile.apiKeyHint.trim() ? "ready" : "needs-key";
}

export async function createProviderStep(input: ProviderStepInput): Promise<ProviderStepResult> {
  const adapter = adapters.get(input.profile?.kind ?? input.agent.provider) ?? customAdapter;
  return adapter.generateStep(input);
}
