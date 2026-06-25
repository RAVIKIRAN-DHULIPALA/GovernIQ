"use client";

import { useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneLight } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Renderer } from "@openuidev/react-lang";
import { openuiChatLibrary, ThemeProvider, createTheme, defaultLightTheme } from "@openuidev/react-ui";
import "@openuidev/react-ui/defaults.css";
import { CITATIONS_DELIMITER } from "@/lib/chatConstants";

interface CitationDoc {
  clause: string;
  title: string;
  source_document: string;
  score: number;
}

interface Message {
  role: "user" | "assistant";
  content: string;
  citations?: CitationDoc[];
}

function parseStream(raw: string): { content: string; citations: CitationDoc[] | null } {
  const idx = raw.indexOf(CITATIONS_DELIMITER);
  if (idx === -1) return { content: raw, citations: null };
  const content = raw.slice(0, idx);
  try {
    const citations = JSON.parse(raw.slice(idx + CITATIONS_DELIMITER.length));
    return { content, citations: Array.isArray(citations) ? citations : null };
  } catch {
    return { content, citations: null };
  }
}

function CitationsBlock({ citations }: { citations: CitationDoc[] }) {
  if (citations.length === 0) return null;
  return (
    <div className="chat-citations">
      <p className="kicker" style={{ marginBottom: 6, marginTop: 12 }}>
        Sources · indexed knowledge base
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {citations.map((c, i) => (
          <span key={i} className="chat-citation-bubble" title={`${c.title}\n${c.source_document}`}>
            <span className="mono" style={{ fontWeight: 700 }}>{c.clause}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function AssistantText({ content }: { content: string }) {
  return (
    <div className="chat-text">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className ?? "");
            const isBlock = !props.ref;
            return isBlock && match ? (
              <SyntaxHighlighter
                style={oneLight}
                language={match[1]}
                PreTag="div"
                customStyle={{
                  margin: "0 0 8px",
                  borderRadius: 4,
                  border: "1px solid var(--rule)",
                  fontSize: "12.5px",
                }}
              >
                {String(children).replace(/\n$/, "")}
              </SyntaxHighlighter>
            ) : (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

const STARTERS = [
  "What controls apply to a high-risk AI decision system?",
  "Explain the difference between Annex A.6.2 and A.8.4",
  "What is required for an AIMS register?",
  "Which ISO 42001 clauses cover data governance for AI?"
];

export default function ChatPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  async function send(text: string) {
    if (!text.trim() || streaming) return;
    setError(null);

    const userMsg: Message = { role: "user", content: text.trim() };
    const history = [...messages, userMsg];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setStreaming(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history.map((m) => ({ role: m.role, content: m.content }))
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Chat failed (HTTP ${res.status})`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No response body");
      const decoder = new TextDecoder();
      let accumulated = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        const { content } = parseStream(accumulated);
        setMessages([...history, { role: "assistant", content }]);
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      }

      // Stream complete — parse final content + citations.
      const { content, citations } = parseStream(accumulated);
      setMessages([...history, { role: "assistant", content, citations: citations ?? [] }]);
    } catch (e) {
      setError((e as Error).message);
      setMessages(history);
    } finally {
      setStreaming(false);
    }
  }

  function handleAction(event: { type: string; humanFriendlyMessage?: string }) {
    if (event.type === "continue_conversation" && event.humanFriendlyMessage) {
      send(event.humanFriendlyMessage);
    }
  }

  return (
    <div className="chat-page">
      <h1 className="page-title rise">ISO 42001 Knowledge Assistant</h1>
      <p className="page-lede rise-2">
        Answers grounded exclusively in the indexed knowledge base — no external knowledge used.
      </p>

      <div className="chat-shell rise-3">
        <div className="chat-messages">
          {messages.length === 0 && (
            <div className="chat-empty">
              <p className="kicker" style={{ marginBottom: 12 }}>Suggested questions</p>
              <div className="chat-starters">
                {STARTERS.map((q) => (
                  <button key={q} className="scenario-chip" onClick={() => send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`chat-msg chat-msg--${m.role}`}>
              <span className="kicker" style={{ marginBottom: 4 }}>
                {m.role === "user" ? "You" : "ISO Assistant"}
              </span>
              {m.role === "assistant" ? (
                m.content ? (
                  <>
                    <div className="chat-renderer">
                      {/```/.test(m.content) ? (
                        <ThemeProvider lightTheme={createTheme(defaultLightTheme)}>
                          <Renderer
                            library={openuiChatLibrary}
                            response={m.content}
                            onAction={handleAction}
                          />
                        </ThemeProvider>
                      ) : (
                        <AssistantText content={m.content} />
                      )}
                    </div>
                    {m.citations && m.citations.length > 0 && (
                      <CitationsBlock citations={m.citations} />
                    )}
                  </>
                ) : (
                  <span className="chat-typing">Thinking…</span>
                )
              ) : (
                <div className="chat-user-bubble">{m.content}</div>
              )}
            </div>
          ))}

          <div ref={bottomRef} />
        </div>

        {error && (
          <div className="error-box" role="alert" style={{ marginTop: 8 }}>
            {error}
          </div>
        )}

        <form
          className="chat-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <input
            className="chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about ISO 42001 controls, requirements, or compliance…"
            disabled={streaming}
            autoFocus
          />
          <button className="btn" type="submit" disabled={!input.trim() || streaming}>
            {streaming ? "…" : "Ask"}
          </button>
        </form>
      </div>
    </div>
  );
}
