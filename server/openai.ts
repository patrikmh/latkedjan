interface JsonSchemaFormat {
  name: string;
  schema: Record<string, unknown>;
}

function outputText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const data = payload as {
    output_text?: string;
    output?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  if (data.output_text) return data.output_text;
  const chunks: string[] = [];
  for (const item of data.output ?? []) {
    for (const part of item.content ?? []) {
      if (part.text) chunks.push(part.text);
    }
  }
  return chunks.join("\n");
}

export async function openaiJson<T>(options: {
  model: string;
  system: string;
  user: string;
  format: JsonSchemaFormat;
  timeoutMs: number;
  webSearch?: boolean;
}): Promise<T> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY saknas");

  const body: Record<string, unknown> = {
    model: options.model,
    input: [
      { role: "system", content: options.system },
      { role: "user", content: options.user },
    ],
    reasoning: { effort: "low" },
    text: {
      format: {
        type: "json_schema",
        name: options.format.name,
        strict: true,
        schema: options.format.schema,
      },
    },
  };
  if (options.webSearch) {
    body.tools = [{ type: "web_search", search_context_size: "low" }];
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`openai ${response.status}: ${detail.slice(0, 300)}`);
    }
    const payload = await response.json();
    const text = outputText(payload);
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function judgeModel(): string {
  return process.env.OPENAI_MODEL_JUDGE || "gpt-6.2-sol";
}

export function themeModel(): string {
  return process.env.OPENAI_MODEL_THEMES || "gpt-6.2-sol";
}

export function hasOpenAI(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}
