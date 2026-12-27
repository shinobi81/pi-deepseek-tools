/**
 * DeepSeek server-side web tool injection.
 *
 * Pure helpers so the rules can be tested without a Pi session: which models get
 * the tools, and what the injected `tools` array looks like per API shape.
 */

export type AnyRecord = Record<string, unknown>;

export const SERVER_TOOL_TYPES = ["deepseek_web_search", "deepseek_read_url"] as const;

export function isDeepSeekBaseUrl(baseUrl: string | undefined): boolean {
	if (!baseUrl) return false;
	try {
		return /(^|\.)deepseek\.com$/i.test(new URL(baseUrl).hostname);
	} catch {
		return false;
	}
}

export function shouldInject(
	provider: string | undefined,
	modelId: string | undefined,
	baseUrl: string | undefined,
): boolean {
	if (provider !== "deepseek" && !isDeepSeekBaseUrl(baseUrl)) return false;
	// The docs target deepseek-flash; skip *-pro models (but not ids that merely
	// contain "pro", such as deepseek-flash-preview or deepseek-coder-prod).
	if (modelId && /(^|[-_.])pro($|[-_.])/i.test(modelId)) return false;
	return true;
}

/** `tool_choice: "none"`, or the Messages API object form `{ type: "none" }`. */
function isToolChoiceNone(choice: unknown): boolean {
	if (choice === "none") return true;
	return typeof choice === "object" && choice !== null && (choice as AnyRecord).type === "none";
}

/**
 * Return the payload with the server tools appended, or the same payload object
 * untouched when there is nothing to add. Respects `tool_choice: "none"`.
 */
export function withServerTools(
	payload: AnyRecord,
	options: { messagesApi: boolean },
): { payload: AnyRecord; added: string[] } {
	if (isToolChoiceNone(payload.tool_choice)) return { payload, added: [] };

	const existing = Array.isArray(payload.tools) ? (payload.tools as AnyRecord[]) : [];
	const tools = [...existing];
	const added: string[] = [];
	for (const type of SERVER_TOOL_TYPES) {
		const already = tools.some((tool) => tool && typeof tool === "object" && tool.type === type);
		if (already) continue;
		// Messages API (Anthropic-compatible) wants a `name` next to `type`.
		tools.push(options.messagesApi ? { type, name: type } : { type });
		added.push(type);
	}
	if (added.length === 0) return { payload, added };
	return { payload: { ...payload, tools }, added };
}
