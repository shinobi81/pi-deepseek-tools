import assert from "node:assert/strict";
import test from "node:test";
import { isDeepSeekBaseUrl, shouldInject, withServerTools } from "../extensions/lib/server-tools";
import { loadExtension } from "./helpers";

test("isDeepSeekBaseUrl matches deepseek.com hosts only", () => {
	assert.equal(isDeepSeekBaseUrl("https://api.deepseek.com"), true);
	assert.equal(isDeepSeekBaseUrl("https://deepseek.com/v1"), true);
	assert.equal(isDeepSeekBaseUrl("https://api.deepseek.com.evil.test"), false);
	assert.equal(isDeepSeekBaseUrl("https://notdeepseek.com"), false);
	assert.equal(isDeepSeekBaseUrl("not a url"), false);
	assert.equal(isDeepSeekBaseUrl(undefined), false);
});

test("shouldInject: deepseek provider or a *.deepseek.com baseUrl", () => {
	assert.equal(shouldInject("deepseek", "deepseek-flash", undefined), true);
	assert.equal(shouldInject("openrouter", "deepseek-flash", "https://api.deepseek.com"), true);
	assert.equal(shouldInject("openrouter", "deepseek-flash", "https://openrouter.ai/api"), false);
	assert.equal(shouldInject(undefined, undefined, undefined), false);
});

test("shouldInject skips pro models but not ids that merely contain 'pro'", () => {
	assert.equal(shouldInject("deepseek", "deepseek-v4-pro", undefined), false);
	assert.equal(shouldInject("deepseek", "deepseek-pro", undefined), false);
	assert.equal(shouldInject("deepseek", "deepseek-flash", undefined), true);
	assert.equal(shouldInject("deepseek", "deepseek-flash-preview", undefined), true);
	assert.equal(shouldInject("deepseek", "deepseek-coder-prod", undefined), true);
	// "pro" inside a word is not a pro model
	assert.equal(shouldInject("deepseek", "deepseekpro", undefined), true);
	assert.equal(shouldInject("deepseek", "deepseek-v4pro", undefined), true);
});

test("withServerTools appends the chat-completions shape once", () => {
	const payload = { tools: [{ type: "function", function: { name: "read" } }] };
	const first = withServerTools(payload, { messagesApi: false });
	assert.deepEqual(first.added, ["deepseek_web_search", "deepseek_read_url"]);
	assert.deepEqual(first.payload.tools, [
		{ type: "function", function: { name: "read" } },
		{ type: "deepseek_web_search" },
		{ type: "deepseek_read_url" },
	]);

	const again = withServerTools(first.payload, { messagesApi: false });
	assert.deepEqual(again.added, []);
	assert.equal(again.payload, first.payload);
});

test("withServerTools respects tool_choice none in both API shapes", () => {
	const chat = { tools: [], tool_choice: "none" };
	assert.equal(withServerTools(chat, { messagesApi: false }).payload, chat);
	const messages = { tools: [], tool_choice: { type: "none" } };
	assert.equal(withServerTools(messages, { messagesApi: true }).payload, messages);
});

test("withServerTools uses the Messages API shape and creates a missing tools array", () => {
	const { payload, added } = withServerTools({}, { messagesApi: true });
	assert.deepEqual(added, ["deepseek_web_search", "deepseek_read_url"]);
	assert.deepEqual(payload.tools, [
		{ type: "deepseek_web_search", name: "deepseek_web_search" },
		{ type: "deepseek_read_url", name: "deepseek_read_url" },
	]);
});

test("extension injects for deepseek-flash and respects tool_choice none", async () => {
	const { handlers } = await loadExtension("deepseek-server-web.ts");
	const handler = handlers.get("before_provider_request");
	assert.ok(handler);
	const model = {
		provider: "deepseek",
		id: "deepseek-flash",
		baseUrl: "https://api.deepseek.com",
		api: "openai-completions",
	};

	const injected = handler({ type: "before_provider_request", payload: { messages: [] } }, { model }) as {
		tools: unknown[];
	};
	assert.equal(injected.tools.length, 2);

	const none = handler({ type: "before_provider_request", payload: { messages: [], tool_choice: "none" } }, { model });
	assert.equal(none, undefined);
});

test("extension leaves non-deepseek requests and odd payloads alone", async () => {
	const { handlers } = await loadExtension("deepseek-server-web.ts");
	const handler = handlers.get("before_provider_request");
	assert.ok(handler);

	const other = handler(
		{ type: "before_provider_request", payload: { messages: [] } },
		{ model: { provider: "openai", id: "gpt-5", api: "openai-responses" } },
	);
	assert.equal(other, undefined);
	assert.equal(
		handler({ type: "before_provider_request", payload: "nope" }, { model: { provider: "deepseek" } }),
		undefined,
	);
	assert.equal(
		handler({ type: "before_provider_request", payload: [] }, { model: { provider: "deepseek" } }),
		undefined,
	);
});
