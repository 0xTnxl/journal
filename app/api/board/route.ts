import { getSession, sameOrigin } from "@/lib/server/auth";

const MAX_CHARS = 80_000;

const SYSTEM = `You turn a person's private journal pages into a concise work board.
Return ONLY a JSON object with this shape:
{
  "summary": string,                              // 2-3 sentences on what is going on
  "tasks":  [{ "text": string, "due"?: string }], // actionable, start with a verb; "due" as YYYY-MM-DD when clear
  "events": [{ "title": string, "when"?: string }],
  "work":   [{ "title": string, "notes": string }], // projects/themes, 1-2 sentence notes
  "ideas":  [string]
}
Rules:
- Only include what is actually in the pages. Do not invent.
- Merge duplicates across pages. Skip tasks the writing says are already done.
- Resolve relative dates ("tomorrow", "next friday") using today's date.
- Pages are ordered newest first. Prefer newer information when they conflict.
- Keep everything short. Empty arrays are fine.`;

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = (v: unknown, max = 40) => (Array.isArray(v) ? v.slice(0, max) : []);

function clean(raw: unknown) {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  return {
    summary: str(o.summary, 600),
    tasks: arr(o.tasks)
      .map((t) => ({ text: str(obj(t).text), due: str(obj(t).due, 40) || undefined }))
      .filter((t) => t.text),
    events: arr(o.events)
      .map((e) => ({ title: str(obj(e).title), when: str(obj(e).when, 60) || undefined }))
      .filter((e) => e.title),
    work: arr(o.work)
      .map((w) => ({ title: str(obj(w).title), notes: str(obj(w).notes, 500) }))
      .filter((w) => w.title),
    ideas: arr(o.ideas)
      .map((i) => str(i))
      .filter(Boolean),
  };
}

export async function POST(req: Request) {
  // the LLM key is yours: only signed-in users may spend it
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden." }, { status: 403 });
  if (!getSession(req)) return Response.json({ error: "Sign in to build the board." }, { status: 401 });

  const model = process.env.LLM_MODEL;
  if (!model) {
    return Response.json(
      { error: "LLM not configured. Set LLM_MODEL (and LLM_API_KEY) in .env.local." },
      { status: 501 },
    );
  }
  const base = (process.env.LLM_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");

  let body: { pages?: { text?: unknown; updated?: unknown }[]; today?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }
  const pages = arr(body.pages, 500) as { text?: unknown; updated?: unknown }[];
  let budget = MAX_CHARS;
  const parts: string[] = [];
  for (const p of pages) {
    const text = typeof p?.text === "string" ? p.text.slice(0, budget) : "";
    if (!text.trim()) continue;
    budget -= text.length;
    const when = typeof p.updated === "number" ? new Date(p.updated).toISOString().slice(0, 16) : "?";
    parts.push(`### Page (last edited ${when})\n${text}`);
    if (budget <= 0) break;
  }
  if (!parts.length) return Response.json({ error: "No pages to read." }, { status: 400 });

  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.LLM_API_KEY ? { authorization: `Bearer ${process.env.LLM_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Today is ${str(body.today, 100)}.\n\n${parts.join("\n\n")}` },
        ],
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) return Response.json({ error: `LLM error (${res.status}).` }, { status: 502 });

    const data = await res.json();
    const content: string = data?.choices?.[0]?.message?.content ?? "";
    const json = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    return Response.json({ board: clean(JSON.parse(json)) });
  } catch {
    return Response.json({ error: "LLM request failed or returned invalid JSON." }, { status: 502 });
  }
}
