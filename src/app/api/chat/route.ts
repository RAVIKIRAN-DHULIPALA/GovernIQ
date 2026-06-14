import { NextResponse } from "next/server";
import { AzureOpenAI } from "openai";
import { generatePrompt } from "@openuidev/lang-core";
import { requireUser } from "@/lib/auth/guard";
import { getAzureClients } from "@/lib/azure";
import componentSpec from "@/generated/openui-chat-spec.json";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Built once per cold start — deterministic for the library version.
const SYSTEM_PROMPT = generatePrompt({
  ...(componentSpec as any),
  inlineMode: true,
  preamble: `You are an ISO/IEC 42001 AI governance compliance expert for GovernIQ. Help users understand AI management system requirements, controls, risk tiers, and compliance obligations.

Use the Knowledge Base excerpts provided in each question to ground your answers. Always cite clause IDs (e.g. A.6.2, 6.1.2) when referencing specific requirements.

Rendering rules:
- Multiple controls, requirements, or comparisons → render as Card + ListBlock or Table
- Risk tier explanations → Card with TagBlock badges
- Step-by-step processes → Steps component
- Simple factual Q&A → plain inline text (no UI block needed)
- Keep responses concise and actionable`
});

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  let body: { messages?: ChatMessage[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const messages = body.messages ?? [];
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  if (!lastUser) {
    return NextResponse.json({ error: "No user message in messages array" }, { status: 400 });
  }

  // Retrieve relevant KB chunks for the latest question (non-fatal on failure).
  let context = "";
  try {
    const { knowledge } = getAzureClients();
    const docs = await knowledge.search(lastUser.content, 5);
    if (docs.length > 0) {
      context = docs
        .map((d) => `[${d.clause}] ${d.title}\n${d.content}`)
        .join("\n\n---\n\n");
    }
  } catch {
    // Proceed without grounding rather than blocking the chat.
  }

  // Inject KB context into the last user message only.
  const llmMessages = messages.map((m, i) => {
    if (i === messages.length - 1 && m.role === "user" && context) {
      return {
        role: "user" as const,
        content: `Knowledge Base Context:\n${context}\n\n---\n\nQuestion: ${m.content}`
      };
    }
    return { role: m.role, content: m.content };
  });

  const openai = new AzureOpenAI({
    endpoint: process.env.AZURE_OPENAI_ENDPOINT!,
    apiKey: process.env.AZURE_OPENAI_API_KEY!,
    apiVersion: process.env.AZURE_OPENAI_API_VERSION ?? "2024-10-21"
  });

  const stream = await openai.chat.completions.create({
    model: process.env.AZURE_OPENAI_DEPLOYMENT_MINI ?? "gpt-4o-mini",
    messages: [{ role: "system", content: SYSTEM_PROMPT }, ...llmMessages],
    stream: true,
    temperature: 0.3,
    max_tokens: 2000
  });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          const text = chunk.choices[0]?.delta?.content ?? "";
          if (text) controller.enqueue(encoder.encode(text));
        }
      } finally {
        controller.close();
      }
    }
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
