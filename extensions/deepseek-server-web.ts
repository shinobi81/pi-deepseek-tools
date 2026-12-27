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
 * baseUrl host is not *.deepseek.com.
 *
 * There is no toggle: the injection is always active for matching requests.
 * Disable it by removing this extension from the package (or not installing
 * it). DEEPSEEK_SERVER_WEB_DEBUG=1 logs one line to stderr per injection.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type AnyRecord, shouldInject, withServerTools } from "./lib/server-tools";

function debugEnabled(): boolean {
	const raw = (process.env.DEEPSEEK_SERVER_WEB_DEBUG ?? "").trim().toLowerCase();
	return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
}

export default function deepseekServerWeb(pi: ExtensionAPI) {
	pi.on("before_provider_request", (event, ctx) => {
		const model = ctx.model;
		if (!shouldInject(model?.provider, model?.id, model?.baseUrl)) return;

		const payload = event.payload as AnyRecord | undefined;
		if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;

		const result = withServerTools(payload, { messagesApi: model?.api === "anthropic-messages" });
		if (result.added.length === 0) return;

		if (debugEnabled()) {
			console.error(
				`[deepseek-server-web] model=${model?.provider}/${model?.id} api=${model?.api ?? "?"} injected=${JSON.stringify(result.added)}`,
			);
		}

		return result.payload;
	});
}
