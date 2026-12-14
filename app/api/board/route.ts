import { getSession, sameOrigin } from "@/lib/server/auth";
import { StorageNotConfigured } from "@/lib/server/kv";

// the LLM call can take a while
export const maxDuration = 120;

const MAX_CHARS = 80_000;

const SYSTEM = `You turn a person's private journal pages into their board: a short first-person comic strip
of their recent life, followed by what they need to do. Write as the journal's author ("I", "me").
Tone: warm, dry, self-aware humour, like a good autobiographical comic. Funny, but never mean,
never mocking, and serious when the writing is serious (grief, health, stress: be gentle, skip the jokes).

Return ONLY a JSON object with this shape:
{
  "title":  string,   // episode title, e.g. "In Which I Fight the Inbox and Lose"
  "strip":  [{ "caption": string, "says"?: string, "thinks"?: string }],
            // 3-6 panels, in order. caption: the scene, narrated ("Tuesday. Me vs. the dentist.").
            // says: a line I say out loud. thinks: my inner voice. Keep each under ~20 words.
  "summary": string,  // 1-2 sentences, first person, the gist of what's going on
  "tasks":  [{ "text": string, "due"?: string }], // plain and actionable, start with a verb, no jokes; "due" as YYYY-MM-DD when clear
  "events": [{ "title": string, "when"?: string }], // plain
  "work":   [{ "title": string, "notes": string }], // projects/themes; notes are 1-2 first-person sentences, may be wry
  "ideas":  [string]  // in my own voice
}
Rules:
- Only use what is actually in the pages. The strip dramatises real moments; it never invents events, people or facts.
- Tasks and events must be accurate and complete; the humour lives in the title, strip and notes.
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
    title: str(o.title, 120),
    strip: arr(o.strip, 6)
      .map((p) => ({
        caption: str(obj(p).caption, 200),
        says: str(obj(p).says, 200) || undefined,
        thinks: str(obj(p).thinks, 200) || undefined,
      }))
      .filter((p) => p.caption || p.says || p.thinks),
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
  let session;
  try {
    session = await getSession(req);
  } catch (e) {
    const msg = e instanceof StorageNotConfigured ? e.message : "Server error.";
    return Response.json({ error: msg }, { status: 503 });
  }
  if (!session) return Response.json({ error: "Sign in to build the board." }, { status: 401 });

  const model = process.env.LLM_MODEL;
  if (!model) {
    return Response.json(
      { error: "LLM not configured. Set LLM_MODEL (and LLM_API_KEY) in .env.local." },
      { status: 501 },
    );
  }
  const key = process.env.LLM_API_KEY?.trim();
  // Gemini: a gemini/gemma model, or a Google key ("AIza…" or the newer "AQ.…").
  // Use Gemini's OpenAI-compatible endpoint unless LLM_BASE_URL says otherwise.
  const isGeminiKey = !!key && /^(AIza|AQ\.)/.test(key);
  const gemini = /^(models\/)?(gemini|gemma)/i.test(model) || isGeminiKey;
  const base = (
    process.env.LLM_BASE_URL?.trim() ||
    (gemini ? "https://generativelanguage.googleapis.com/v1beta/openai" : "https://api.openai.com/v1")
  ).replace(/\/$/, "");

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

  const messages = [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Today is ${str(body.today, 100)}.\n\n${parts.join("\n\n")}` },
  ];
  const ask = (strictJson: boolean, signal: AbortSignal) =>
    fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({
        model: model.trim(),
        temperature: 0.2,
        ...(strictJson ? { response_format: { type: "json_object" } } : {}),
        messages,
      }),
      signal,
    });

  try {
    const signal = AbortSignal.timeout(90_000);
    let res = await ask(true, signal);
    // some OpenAI-compatible services reject response_format: ask again without it (the prompt already demands JSON)
    if (res.status === 400) {
      const peek = await res.clone().text();
      if (/response_format|json_object|mime/i.test(peek)) res = await ask(false, signal);
    }
    if (!res.ok) {
      // pass on the provider's reason (wrong key, unknown model, no credit…) without echoing anything secret
      const detail = await res.json().catch(() => null);
      const why = str(detail?.error?.message ?? detail?.error ?? detail?.message, 200);
      console.error(`board: LLM ${res.status} from ${new URL(base).host} model=${model}: ${why}`);
      const hint =
        isGeminiKey && !/gemini|gemma/i.test(model)
          ? ` LLM_MODEL is "${model}", but the key is a Gemini key: set LLM_MODEL to a Gemini model, e.g. gemini-2.5-flash.`
          : " Check LLM_MODEL, LLM_API_KEY and LLM_BASE_URL in Vercel.";
      return Response.json(
        { error: `The AI service said no (${res.status}${why ? `: ${why}` : ""}).${hint}` },
        { status: 502 },
      );
    }

    const data = await res.json();
    const content: string = data?.choices?.[0]?.message?.content ?? "";
    // tolerate ```json fences or a sentence around the object
    const fenced = content.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
    const start = fenced.indexOf("{");
    const end = fenced.lastIndexOf("}");
    const json = start >= 0 && end > start ? fenced.slice(start, end + 1) : fenced;
    return Response.json({ board: clean(JSON.parse(json)) });
  } catch (e) {
    console.error("board: LLM request failed", e);
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return Response.json(
      { error: timeout ? "The AI service took too long. Try redraw." : "The AI service failed or sent back something unreadable." },
      { status: 502 },
    );
  }
}
