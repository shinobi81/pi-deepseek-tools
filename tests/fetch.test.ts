import assert from "node:assert/strict";
import test from "node:test";
import { assertHttpUrl } from "../extensions/lib/http-url";
import { fetchWithRetry } from "../extensions/lib/retry";
import { jsonResponse, loadExtension, stubFetch, testCtx, textResponse, withEnv } from "./helpers";

async function fetchTool() {
	const { tools } = await loadExtension("deepseek-fetch.ts");
	const tool = tools[0];
	assert.ok(tool);
	return tool;
}

test("assertHttpUrl normalizes and rejects bad URLs", () => {
	assert.equal(assertHttpUrl("  https://example.com/a b  "), "https://example.com/a%20b");
	assert.throws(() => assertHttpUrl("ftp://example.com"), /only http\/https/);
	assert.throws(() => assertHttpUrl("https://user:pw@example.com"), /credentials are not allowed/);
	assert.throws(() => assertHttpUrl("not a url"), /invalid URL/);
	assert.throws(() => assertHttpUrl(`https://example.com/${"a".repeat(8200)}`), /too long/);
});

test("fetchWithRetry retries retryable statuses and returns the first success", async () => {
	const calls: string[] = [];
	const sleeps: number[] = [];
	const responses = [
		jsonResponse({ error: { message: "busy" } }, 503),
		jsonResponse({ error: { message: "busy" } }, 429, { "retry-after": "1" }),
		jsonResponse({ title: "ok", content: "hello" }, 200),
	];
	const res = await fetchWithRetry(
		async () => {
			const next = responses[calls.length];
			calls.push(`call-${calls.length + 1}`);
			return next ?? jsonResponse({}, 500);
		},
		{ sleep: async (ms) => void sleeps.push(ms) },
	);
	assert.equal(res.status, 200);
	assert.deepEqual(calls, ["call-1", "call-2", "call-3"]);
	assert.deepEqual(sleeps, [250, 1000], "first retry uses the backoff, second honours retry-after");
});

test("fetchWithRetry gives up on non-retryable statuses and after maxAttempts", async () => {
	let calls = 0;
	const notFound = await fetchWithRetry(
		async () => {
			calls += 1;
			return textResponse("missing", 404);
		},
		{ sleep: async () => {} },
	);
	assert.equal(notFound.status, 404);
	assert.equal(calls, 1);

	calls = 0;
	const busy = await fetchWithRetry(
		async () => {
			calls += 1;
			return textResponse("busy", 503);
		},
		{ sleep: async () => {}, maxAttempts: 3 },
	);
	assert.equal(busy.status, 503);
	assert.equal(calls, 3);
});

test("fetchWithRetry retries exactly the documented transient statuses", async () => {
	for (const status of [408, 429, 500, 502, 503, 504]) {
		let calls = 0;
		const res = await fetchWithRetry(
			async () => {
				calls += 1;
				return calls === 1 ? textResponse("busy", status) : textResponse("ok", 200);
			},
			{ sleep: async () => {} },
		);
		assert.equal(res.status, 200, `HTTP ${status} is retryable`);
		assert.equal(calls, 2);
	}
	for (const status of [400, 401, 402, 403, 404, 413, 501]) {
		let calls = 0;
		const res = await fetchWithRetry(
			async () => {
				calls += 1;
				return textResponse("no", status);
			},
			{ sleep: async () => {} },
		);
		assert.equal(res.status, status, `HTTP ${status} is not retryable`);
		assert.equal(calls, 1);
	}
});

test("fetchWithRetry retries a thrown network error but never a cancellation", async () => {
	let calls = 0;
	await assert.rejects(
		fetchWithRetry(
			async () => {
				calls += 1;
				throw new TypeError("network down");
			},
			{ sleep: async () => {} },
		),
		/network down/,
	);
	assert.equal(calls, 3, "a network error is retried up to maxAttempts");

	calls = 0;
	const aborted = Object.assign(new Error("cancelled"), { name: "AbortError" });
	await assert.rejects(
		fetchWithRetry(
			async () => {
				calls += 1;
				throw aborted;
			},
			{ sleep: async () => {} },
		),
		/cancelled/,
	);
	assert.equal(calls, 1, "a cancellation is not retried");

	calls = 0;
	const controller = new AbortController();
	controller.abort(new Error("user cancelled"));
	await assert.rejects(
		fetchWithRetry(
			async () => {
				calls += 1;
				throw new TypeError("boom");
			},
			{ sleep: async () => {}, signal: controller.signal },
		),
		/boom/,
	);
	assert.equal(calls, 1, "an aborted signal stops the retry loop even with a non-abort error");
});

test("fetchWithRetry stops waiting as soon as the signal aborts", async () => {
	const controller = new AbortController();
	const slowSleep = () => {
		controller.abort(new Error("too slow"));
		return new Promise<void>(() => {});
	};
	const raced = Promise.race([
		fetchWithRetry(async () => textResponse("busy", 503), { sleep: slowSleep, signal: controller.signal }),
		new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error("test timed out: sleep not abort-aware")), 1000),
		),
	]);
	await assert.rejects(raced, /too slow/);
});

test("fetchWithRetry does not wait past the delay cap", async () => {
	let calls = 0;
	const sleeps: number[] = [];
	const res = await fetchWithRetry(
		async () => {
			calls += 1;
			return textResponse("slow down", 429, { "retry-after": "120" });
		},
		{ sleep: async (ms) => void sleeps.push(ms), maxDelayMs: 5000 },
	);
	assert.equal(res.status, 429);
	assert.equal(calls, 1, "a retry-after longer than the cap is not waited out");
	assert.deepEqual(sleeps, []);
});

test("deepseek_fetch returns the title and Markdown on success", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const restoreFetch = stubFetch(async () => jsonResponse({ title: "Example", content: "body text" }));
	try {
		const tool = await fetchTool();
		const result = await tool.execute("id", { url: "https://example.com" }, undefined, undefined, testCtx);
		assert.equal(result.isError, undefined);
		assert.equal(result.content[0]?.text, "# Example\n\nbody text");
		assert.deepEqual(result.details, {
			url: "https://example.com/",
			title: "Example",
			length: 9,
			truncated: false,
			status: 200,
		});
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_fetch truncates to maxChars and honours 0 as no limit", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const restoreFetch = stubFetch(async () => jsonResponse({ title: "", content: "abcdefghij" }));
	try {
		const tool = await fetchTool();
		const truncated = await tool.execute(
			"id",
			{ url: "https://example.com", maxChars: 4 },
			undefined,
			undefined,
			testCtx,
		);
		assert.match(truncated.content[0]?.text ?? "", /^# https:\/\/example\.com\/\n\nabcd/);
		assert.match(truncated.content[0]?.text ?? "", /\[truncated to 4 of 10 characters\]$/);
		assert.equal(truncated.details.truncated, true);

		const unlimited = await tool.execute(
			"id",
			{ url: "https://example.com", maxChars: 0 },
			undefined,
			undefined,
			testCtx,
		);
		assert.match(unlimited.content[0]?.text ?? "", /abcdefghij$/);
		assert.equal(unlimited.details.truncated, false);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_fetch reports an error field returned with HTTP 200", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const restoreFetch = stubFetch(async () => jsonResponse({ error: { message: "failed to fetch URL" } }, 200));
	try {
		const tool = await fetchTool();
		const result = await tool.execute("id", { url: "https://example.com" }, undefined, undefined, testCtx);
		assert.equal(result.isError, true);
		assert.match(result.content[0]?.text ?? "", /deepseek_fetch failed \(HTTP 200\): failed to fetch URL/);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_fetch gives status advice and never retries a payment failure", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	let calls = 0;
	const restoreFetch = stubFetch(async () => {
		calls += 1;
		return jsonResponse({ error: { message: "Insufficient Balance" } }, 402);
	});
	try {
		const tool = await fetchTool();
		const result = await tool.execute("id", { url: "https://example.com" }, undefined, undefined, testCtx);
		assert.equal(result.isError, true);
		assert.equal(calls, 1);
		assert.match(result.content[0]?.text ?? "", /HTTP 402.*top up/i);
		assert.equal(result.details.status, 402);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_fetch reports empty pages and network failures as tool errors", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	let restoreFetch = stubFetch(async () => jsonResponse({ title: "Empty", content: "   " }));
	try {
		const tool = await fetchTool();
		const empty = await tool.execute("id", { url: "https://example.com" }, undefined, undefined, testCtx);
		assert.equal(empty.isError, true);
		assert.match(empty.content[0]?.text ?? "", /no usable page content/);
	} finally {
		restoreFetch();
		restoreEnv();
	}
	restoreFetch = stubFetch(async () => {
		throw new TypeError("network down");
	});
	try {
		const tool = await fetchTool();
		const failed = await tool.execute("id", { url: "https://example.com" }, undefined, undefined, testCtx);
		assert.equal(failed.isError, true);
		assert.match(failed.content[0]?.text ?? "", /request failed: network down/);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_fetch falls back to the Pi credential when the env var is unset", async () => {
	const before = process.env.DEEPSEEK_API_KEY;
	delete process.env.DEEPSEEK_API_KEY;
	let seenAuth: string | undefined;
	const restoreFetch = stubFetch(async (_input, init) => {
		seenAuth = new Headers(init?.headers).get("authorization") ?? undefined;
		return jsonResponse({ title: "t", content: "c" });
	});
	try {
		const tool = await fetchTool();
		await tool.execute("id", { url: "https://example.com" }, undefined, undefined, testCtx);
		assert.equal(seenAuth, "Bearer pi-stored-key");
		await assert.rejects(
			tool.execute("id", { url: "https://example.com" }, undefined, undefined, { cwd: process.cwd() }),
			/DEEPSEEK_API_KEY is not set/,
		);
	} finally {
		restoreFetch();
		if (before !== undefined) process.env.DEEPSEEK_API_KEY = before;
	}
});
