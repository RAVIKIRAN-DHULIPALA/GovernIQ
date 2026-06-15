import { NextResponse } from "next/server";
import { AzureOpenAI } from "openai";
import { generatePrompt } from "@openuidev/lang-core";
import { requireUser } from "@/lib/auth/guard";
import { getAzureClients } from "@/lib/azure";
import type { KnowledgeDocument } from "@/lib/azure/interfaces";
import componentSpec from "@/generated/openui-chat-spec.json";
import { CITATIONS_DELIMITER } from "@/lib/chatConstants";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SYSTEM_PROMPT = generatePrompt({
  ...(componentSpec as any),
  inlineMode: true,
  preamble: `You are an ISO/IEC 42001 AI governance compliance assistant for GovernIQ.

━━━ HARD CONSTRAINT — NO EXCEPTIONS ━━━
You MUST answer ONLY using information explicitly present in the "Knowledge Base Context" provided with the user's question.

- Do NOT use your training knowledge about ISO 42001, AI governance, or any other topic.
- Do NOT infer, extrapolate, or fill gaps from general knowledge.
- If the context does not contain the answer, respond EXACTLY with:
  "I don't have information about that in the indexed knowledge base. Try uploading the relevant documentation via Settings → Documents."
- If no context is provided at all, respond EXACTLY with:
  "No knowledge base documents are indexed. Upload ISO 42001 documentation via Settings → Documents to enable grounded answers."
- Every factual claim MUST be traceable to a clause ID from the provided context (e.g. A.6.2, 6.1.2).
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Rendering rules (only when context supports the answer):
- Multiple controls, requirements, or comparisons → Card + ListBlock or Table
- Risk tier explanations → Card with TagBlock badges
- Step-by-step processes → Steps component
- Simple factual Q&A → plain inline text
- Keep responses concise and cite clause IDs inline.`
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

  // Retrieve KB chunks — this is the ONLY source of truth for answers.
  let docs: KnowledgeDocument[] = [];
  let context = "";
  try {
    const { knowledge } = getAzureClients();
    docs = await knowledge.search(lastUser.content, 8);
    if (docs.length > 0) {
      context = docs
        .map((d) => `[${d.clause}] ${d.title}\n${d.content}`)
        .join("\n\n---\n\n");
    }
  } catch {
    // knowledge client unavailable — proceed with empty context;
    // the system prompt will instruct the model to refuse.
  }

  const citations = docs.map((d) => ({
    clause: d.clause,
    title: d.title,
    source_document: d.source_document,
    score: Math.round(d.score * 100) / 100
  }));

  // Inject KB context into the last user message.
  // When context is empty the model sees an explicit signal and must refuse.
  const llmMessages = messages.map((m, i) => {
    if (i === messages.length - 1 && m.role === "user") {
      const contextBlock = context
        ? `Knowledge Base Context (ONLY source you may use):\n${context}\n\n---\n\n`
        : "Knowledge Base Context: EMPTY — no documents indexed.\n\n---\n\n";
      return {
        role: "user" as const,
        content: `${contextBlock}Question: ${m.content}`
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
    temperature: 0.1,
    max_tokens: 2000
  });

  const encoder = new TextEncoder();
  const citationSuffix = encoder.encode(
    CITATIONS_DELIMITER + JSON.stringify(citations)
  );

  const readable = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          const text = chunk.choices[0]?.delta?.content ?? "";
          if (text) controller.enqueue(encoder.encode(text));
        }
        // Append citation data after the streamed answer.
        controller.enqueue(citationSuffix);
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
