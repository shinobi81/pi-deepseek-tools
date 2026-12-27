/** URL validation shared by the tools that send a URL to a DeepSeek API. */

export const MAX_URL_LENGTH = 8192;

export function assertHttpUrl(value: string, options: { maxLength?: number; label?: string } = {}): string {
	const label = options.label ?? "deepseek_fetch";
	const maxLength = options.maxLength ?? MAX_URL_LENGTH;
	const trimmed = value.trim();
	if (trimmed.length > maxLength) {
		throw new Error(`${label}: URL too long (max ${maxLength} characters)`);
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`${label}: invalid URL: ${value}`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(`${label}: only http/https URLs are supported: ${value}`);
	}
	if (parsed.username || parsed.password) {
		throw new Error(`${label}: URLs with credentials are not allowed`);
	}
	// Return the normalized URL (never the raw string, which could contain
	// whitespace that URL parsing strips).
	return parsed.href;
}
