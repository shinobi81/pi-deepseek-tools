/**
 * DeepSeek Fetch tool
 *
 * Registers `deepseek_fetch`: fetch a single web page through DeepSeek's Fetch
 * API (POST https://api.deepseek.com/v1/tools/fetch) and return its title and
 * content as Markdown.
 *
 * Useful as a fallback when the local fetch tool (`web_fetch`, e.g. from
 * rpiv-web-tools, when installed) fails or returns empty / broken content
 * (JS-heavy pages, anti-bot, blocked IPs), because the request is made from
 * DeepSeek's servers.
 *
 * Requires a DeepSeek credential: DEEPSEEK_API_KEY in the environment or the
 * credential configured in Pi (e.g. auth.json).
 * Cost: $0.75 per 1000 successful fetches ($0.00075 each); failed fetches,
 * timeouts and empty pages are not billed. QPS limit: 25 (+ per-domain limit).
 */
import { Type } from "typebox";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const API_URL = "https://api.deepseek.com/v1/tools/fetch";
const DEFAULT_MAX_CHARS = 40_000;
const MAX_URL_LENGTH = 8192;
const REQUEST_TIMEOUT_MS = 60_000;

type FetchDetails = {
	url: string;
	title?: string;
	length?: number;
	truncated?: boolean;
	status?: number;
	error?: string;
};

type FetchResponse = {
	title?: string;
	content?: string;
	error?: { message?: string; type?: string };
};

type KeyContext = {
	modelRegistry?: { getApiKeyForProvider?: (provider: string) => Promise<string | undefined> };
};

async function resolveApiKey(ctx: KeyContext | undefined): Promise<string> {
	const envKey = process.env.DEEPSEEK_API_KEY?.trim();
	if (envKey) return envKey;
	const stored = (await ctx?.modelRegistry?.getApiKeyForProvider?.("deepseek"))?.trim();
	if (stored) return stored;
	throw new Error(
		"DEEPSEEK_API_KEY is not set and no DeepSeek credential is configured in Pi (needed for deepseek_fetch)",
	);
}

function assertHttpUrl(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length > MAX_URL_LENGTH) {
		throw new Error(`deepseek_fetch: URL too long (max ${MAX_URL_LENGTH} characters)`);
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`deepseek_fetch: invalid URL: ${value}`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(`deepseek_fetch: only http/https URLs are supported: ${value}`);
	}
	if (parsed.username || parsed.password) {
		throw new Error("deepseek_fetch: URLs with credentials are not allowed");
	}
	// Return the normalized URL (never the raw string, which could contain
	// whitespace that URL parsing strips).
	return parsed.href;
}

const deepseekFetchTool = defineTool({
	name: "deepseek_fetch",
	label: "DeepSeek Fetch",
	description:
		"Fetch a single web page through the DeepSeek Fetch API (https://api.deepseek.com/v1/tools/fetch) and return its title and content as Markdown. " +
		"The page is fetched server-side by DeepSeek, so it can succeed where a local HTTP fetch fails (anti-bot, JS-heavy, blocked pages). " +
		"Use it as a fallback when another fetch tool (such as web_fetch, when installed) fails or returns unusable content. " +
		"Cost: $0.75 per 1000 successful fetches (failed fetches are free).",
	promptSnippet: "Fetch a URL as clean Markdown via DeepSeek's server-side fetcher (fallback for web_fetch)",
	promptGuidelines: [
		"Use deepseek_fetch only when web_fetch (or another local fetch tool) fails or returns empty/unusable content for a URL; it is a paid API call ($0.00075 per successful fetch).",
	],
	parameters: Type.Object({
		url: Type.String({ description: "HTTP(S) URL to fetch (max 8192 chars, no credentials)" }),
		maxChars: Type.Optional(
			Type.Number({
				minimum: 0,
				description: `Maximum characters of Markdown returned to the model (default ${DEFAULT_MAX_CHARS}; 0 = no limit)`,
			}),
		),
	}),

	async execute(
		_toolCallId,
		params,
		signal,
		_onUpdate,
		ctx,
	): Promise<{ content: { type: "text"; text: string }[]; details: FetchDetails; isError?: boolean }> {
		const url = assertHttpUrl(params.url);
		const apiKey = await resolveApiKey(ctx);

		const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
		const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

		let res: Response;
		try {
			res = await fetch(API_URL, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${apiKey}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ url }),
				signal: requestSignal,
			});
		} catch (err) {
			const aborted = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
			const message = aborted
				? `deepseek_fetch timed out after ${REQUEST_TIMEOUT_MS / 1000} s or was cancelled`
				: `deepseek_fetch request failed: ${err instanceof Error ? err.message : String(err)}`;
			return {
				isError: true,
				content: [{ type: "text", text: message }],
				details: { url, error: message },
			};
		}

		const raw = await res.text();
		let data: FetchResponse | null = null;
		try {
			data = JSON.parse(raw) as FetchResponse;
		} catch {
			/* leave null: handled below */
		}

		if (data?.error || !res.ok) {
			const retryAfter = res.headers.get("retry-after");
			const base = data?.error?.message ?? (raw.slice(0, 300) || "unknown error");
			const message = `${base}${retryAfter ? ` (retry-after: ${retryAfter})` : ""}`;
			return {
				isError: true,
				content: [{ type: "text", text: `deepseek_fetch failed (HTTP ${res.status}): ${message}` }],
				details: { url, status: res.status, error: message },
			};
		}

		const title = data?.title ?? "";
		const fullLength = (data?.content ?? "").length;
		let content = data?.content ?? "";
		if (!content.trim()) {
			return {
				isError: true,
				content: [{ type: "text", text: `deepseek_fetch: no usable page content returned for ${url}` }],
				details: { url, title, status: res.status, error: "empty content" },
			};
		}

		const limit = Math.max(0, params.maxChars ?? DEFAULT_MAX_CHARS);
		let truncated = false;
		if (limit > 0 && content.length > limit) {
			content = content.slice(0, limit);
			truncated = true;
		}

		const header = title ? `# ${title}\n\n` : `# ${url}\n\n`;
		const footer = truncated ? `\n\n[truncated to ${limit} of ${fullLength} characters]` : "";

		return {
			content: [{ type: "text", text: `${header}${content}${footer}` }],
			details: { url, title, length: fullLength, truncated, status: res.status },
		};
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(deepseekFetchTool);
}
