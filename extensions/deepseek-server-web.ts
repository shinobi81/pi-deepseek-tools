/**
 * DeepSeek server-side web tools
 *
 * Adds DeepSeek's server-side "web tools" to every DeepSeek request:
 *   - deepseek_web_search : web search (or deep thinking search with thinking enabled)
 *   - deepseek_read_url   : read the URLs found in the user's last message
 *
 * Both run on DeepSeek's servers (the client never executes them) and are not
 * billed as search requests — only the model's tokens are billed. The search
 * results / page text are added to the context, so they do count as input
 * tokens on that request.
 *
 * Documented for the `deepseek-flash` model; available on Chat Completions,
 * Responses and Messages (Anthropic-compatible) APIs. Models whose id contains
 * "pro" are skipped, as are providers other than DeepSeek / any provider whose
 * baseUrl host is not *.deepseek.com — unless `DEEPSEEK_SERVER_WEB=force`.
 *
 * Environment variables:
 *   DEEPSEEK_SERVER_WEB=0|false|off|no   disable the injection
 *   DEEPSEEK_SERVER_WEB=force            inject regardless of provider / model id
 *   DEEPSEEK_SERVER_WEB_DEBUG=1          log a line to stderr for each injection
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type AnyRecord = Record<string, unknown>;

const SERVER_TOOL_TYPES = ["deepseek_web_search", "deepseek_read_url"] as const;

function envValue(): string {
	return (process.env.DEEPSEEK_SERVER_WEB ?? "1").trim().toLowerCase();
}

function debugEnabled(): boolean {
	const raw = (process.env.DEEPSEEK_SERVER_WEB_DEBUG ?? "").trim().toLowerCase();
	return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
}

function isDeepSeekBaseUrl(baseUrl: string | undefined): boolean {
	if (!baseUrl) return false;
	try {
		return /(^|\.)deepseek\.com$/i.test(new URL(baseUrl).hostname);
	} catch {
		return false;
	}
}

function shouldInject(provider: string | undefined, modelId: string | undefined, baseUrl: string | undefined): boolean {
	const mode = envValue();
	if (mode === "0" || mode === "false" || mode === "off" || mode === "no") return false;
	if (mode === "force") return true;
	if (provider !== "deepseek" && !isDeepSeekBaseUrl(baseUrl)) return false;
	// The docs target deepseek-flash; skip *-pro models just in case.
	if (modelId && /pro/i.test(modelId)) return false;
	return true;
}

export default function deepseekServerWeb(pi: ExtensionAPI) {
	pi.on("before_provider_request", (event, ctx) => {
		const model = ctx.model;
		if (!shouldInject(model?.provider, model?.id, model?.baseUrl)) return;

		const payload = event.payload as AnyRecord | undefined;
		if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;

		// Respect an explicit "no tools" request.
		if (payload.tool_choice === "none") return;

		const existing = Array.isArray(payload.tools) ? (payload.tools as AnyRecord[]) : [];
		const isMessagesApi = model?.api === "anthropic-messages";

		const tools = [...existing];
		const added: string[] = [];
		for (const type of SERVER_TOOL_TYPES) {
			const already = tools.some((t) => t && typeof t === "object" && (t as AnyRecord).type === type);
			if (already) continue;
			// Messages API (Anthropic-compatible) wants a `name` next to `type`.
			tools.push(isMessagesApi ? { type, name: type } : { type });
			added.push(type);
		}

		if (debugEnabled()) {
			console.error(
				`[deepseek-server-web] model=${model?.provider}/${model?.id} api=${model?.api ?? "?"} injected=${JSON.stringify(added)}`,
			);
		}

		return { ...payload, tools };
	});
}
