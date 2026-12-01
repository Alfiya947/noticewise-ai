import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../app/api/category-hint/route.ts";

const request = (data, origin = "https://noticewise.example") => new Request("https://noticewise.example/api/category-hint", {
  method: "POST", headers: { origin }, body: JSON.stringify(data)
});

function configureProviders(t, overrides = {}) {
  const config = {
    NOTICEWISE_ENABLE_FREE_AI: "true",
    NOTICEWISE_FREE_GEMINI_KEY: "mock-google",
    NOTICEWISE_FREE_GROQ_KEY: "mock-groq",
    NOTICEWISE_FREE_OPENROUTER_KEY: "mock-openrouter",
    NOTICEWISE_FREE_OPENROUTER_MODEL: "example/model:free",
    ...overrides,
  };
  for (const [key, value] of Object.entries(config)) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test("uses validated free routes in order and sends only the title", async (t) => {
  configureProviders(t);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) return new Response(null, { status: 429 });
    if (calls.length === 2) return Response.json({ choices: [{ message: { content: "Invalid output" } }] });
    return Response.json({ choices: [{ message: { content: "Workshop" } }] });
  });
  const result = await POST(request({ title: "Campus Design Event", profile: "private-test-data" }));
  assert.deepEqual(await result.json(), { category: "Workshop", provider: "OpenRouter" });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers["x-goog-api-key"], "mock-google");
  assert.equal(calls[1].options.headers.Authorization, "Bearer mock-groq");
  assert.equal(JSON.parse(calls[1].options.body).model, "openai/gpt-oss-20b");
  assert.equal(JSON.parse(calls[2].options.body).provider.max_price.completion, 0);
  assert.ok(calls.every(({ options }) => !options.body.includes("private-test-data")));
});

test("rejects other origins and contact-like titles without calling a provider", async (t) => {
  configureProviders(t);
  const fetchMock = t.mock.method(globalThis, "fetch");
  assert.equal((await POST(request({ title: "Campus Event" }, "https://elsewhere.example"))).status, 403);
  assert.equal((await POST(request({ title: "Student 1234567890" }))).status, 400);
  assert.equal((await POST(request({ title: "contact@example.com" }))).status, 400);
  assert.equal((await POST(request({ title: "x".repeat(1400) }))).status, 413);
  assert.equal((await POST(request({ title: "Campus Event\n" }))).status, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("rejects a paid OpenRouter model and returns no hint after provider failure", async (t) => {
  configureProviders(t, { NOTICEWISE_FREE_OPENROUTER_MODEL: "example/paid-model" });
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  assert.deepEqual(await (await POST(request({ title: "Campus Event" }))).json(), { category: null });
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("cloud mode is off unless explicitly enabled", async (t) => {
  configureProviders(t, { NOTICEWISE_ENABLE_FREE_AI: undefined });
  const fetchMock = t.mock.method(globalThis, "fetch");
  assert.deepEqual(await (await POST(request({ title: "Campus Event" }))).json(), { category: null });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("falls back after a timeout and stops at the first valid result", async (t) => {
  configureProviders(t);
  const deadline = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", (milliseconds) => {
    assert.equal(milliseconds, 2400);
    return deadline(1);
  });
  const calls = [];
  let firstFailure;
  t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    calls.push(new URL(url).hostname);
    if (calls.length === 1) {
      await new Promise((resolve, reject) => {
        const keepAlive = setTimeout(resolve, 1000);
        signal.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          firstFailure = signal.reason;
          reject(signal.reason);
        }, { once: true });
      });
      throw new Error("Provider did not time out");
    }
    return Response.json({ choices: [{ message: { content: "Workshop" } }] });
  });
  const result = await POST(request({ title: "Campus Design Event" }));
  assert.deepEqual(await result.json(), { category: "Workshop", provider: "Groq" });
  assert.equal(firstFailure?.name, "TimeoutError");
  assert.deepEqual(calls, ["generativelanguage.googleapis.com", "api.groq.com"]);
});

test("accepts the Gemini answer after a thought part and skips other providers", async (t) => {
  configureProviders(t);
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{ content: { parts: [{ text: "Thought", thought: true }, { text: " Workshop " }] } }],
  }));
  const result = await POST(request({ title: "Campus Design Event" }));
  assert.deepEqual(await result.json(), { category: "Workshop", provider: "Gemini" });
  assert.equal(fetchMock.mock.callCount(), 1);
});
