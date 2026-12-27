/**
 * Credential resolution and error formatting shared by the DeepSeek API tools.
 *
 * The advice text is what the model sees: DeepSeek documents which failures are
 * worth retrying, and a bare "HTTP 402" gives the model nothing to act on.
 */

export type ApiTool = "deepseek_fetch" | "deepseek_ocr";

export type KeyContext = {
	modelRegistry?: { getApiKeyForProvider?: (provider: string) => Promise<string | undefined> };
};

export async function resolveApiKey(ctx: KeyContext | undefined, tool: ApiTool): Promise<string> {
	const envKey = process.env.DEEPSEEK_API_KEY?.trim();
	if (envKey) return envKey;
	const stored = (await ctx?.modelRegistry?.getApiKeyForProvider?.("deepseek"))?.trim();
	if (stored) return stored;
	throw new Error(`DEEPSEEK_API_KEY is not set and no DeepSeek credential is configured in Pi (needed for ${tool})`);
}

const TRANSIENT = new Set([408, 429, 500, 502, 503, 504]);

/** One-line guidance for the model, derived from the HTTP status. */
export function retryAdvice(tool: ApiTool, status: number): string {
	if (status === 401) return "check the API key";
	if (status === 402) return "top up the account before retrying";
	if (tool === "deepseek_fetch") {
		if (TRANSIENT.has(status)) return "temporary failure; safe to retry after a short wait";
		if (status === 403) return "rejected by the security policy; do not retry";
		if (status === 404) return "the page is unavailable; do not retry the same URL";
		if (status === 400 || status === 413) return "invalid request; do not retry";
		return "do not retry without changing the request";
	}
	if (status === 400) return "the file cannot be processed; do not retry without changing it";
	if (status === 408) return "the upload was too slow; retry, or send a smaller file";
	if (status === 413) return "the file is too large; split it and retry";
	if (status === 429) return "too many recognitions in progress; wait for one to finish";
	if (TRANSIENT.has(status)) return "the service is busy; safe to retry later";
	return "do not retry blindly; the recognition may still be running and billed";
}

export function formatApiError(input: {
	tool: ApiTool;
	status: number;
	raw: string;
	data: { error?: { message?: string } } | null;
	retryAfter?: string | null;
}): string {
	const base = input.data?.error?.message ?? (input.raw.slice(0, 300) || "unknown error");
	const retryAfter = input.retryAfter ? ` (retry-after: ${input.retryAfter})` : "";
	return `${input.tool} failed (HTTP ${input.status}): ${base}${retryAfter} — ${retryAdvice(input.tool, input.status)}`;
}
