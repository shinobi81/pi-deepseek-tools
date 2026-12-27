export type RegisteredTool = {
	name: string;
	execute: (
		toolCallId: string,
		params: Record<string, unknown>,
		signal: AbortSignal | undefined,
		onUpdate: unknown,
		ctx: unknown,
	) => Promise<{ content: { type: string; text: string }[]; details: Record<string, unknown>; isError?: boolean }>;
};

export type RegisteredHandler = (event: unknown, ctx: unknown) => unknown;

export type LoadedExtension = {
	tools: RegisteredTool[];
	handlers: Map<string, RegisteredHandler>;
};

/** Load an extension from `extensions/`, capturing what it registers on the fake pi API. */
export async function loadExtension(file: string): Promise<LoadedExtension> {
	const mod = (await import(new URL(`../extensions/${file}`, import.meta.url).href)) as {
		default: (pi: unknown) => void;
	};
	const tools: RegisteredTool[] = [];
	const handlers = new Map<string, RegisteredHandler>();
	const pi = {
		registerTool: (tool: RegisteredTool) => {
			tools.push(tool);
		},
		on: (event: string, handler: RegisteredHandler) => {
			handlers.set(event, handler);
			return () => {};
		},
	};
	mod.default(pi);
	return { tools, handlers };
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), { status, headers });
}

export function textResponse(text: string, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(text, { status, headers });
}

/** Replace globalThis.fetch for one test; restored by the returned function. */
export function stubFetch(impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>): () => void {
	const original = globalThis.fetch;
	globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => impl(input, init)) as typeof fetch;
	return () => {
		globalThis.fetch = original;
	};
}

export function withEnv(name: string, value: string): () => void {
	const before = process.env[name];
	process.env[name] = value;
	return () => {
		if (before === undefined) delete process.env[name];
		else process.env[name] = before;
	};
}

export const testCtx = { cwd: process.cwd(), modelRegistry: { getApiKeyForProvider: async () => "pi-stored-key" } };
