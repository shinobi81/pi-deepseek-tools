/**
 * Bounded retry for the DeepSeek Fetch API.
 *
 * The Fetch API docs: retry HTTP 408, 429 and server errors after a wait; do not
 * retry other 4xx. Failed requests and timeouts are not billed, so retrying is
 * free — but it is still bounded, abort-aware, and a `retry-after` longer than
 * `maxDelayMs` is reported back to the caller instead of waited out.
 */

/** Statuses worth another attempt: the documented transient failures. */
export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);

export type Sleep = (ms: number) => Promise<void>;

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export type RetryOptions = {
	maxAttempts?: number;
	baseDelayMs?: number;
	maxDelayMs?: number;
	sleep?: Sleep;
	signal?: AbortSignal;
};

export async function fetchWithRetry(doFetch: () => Promise<Response>, options: RetryOptions = {}): Promise<Response> {
	const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
	const baseDelayMs = options.baseDelayMs ?? 250;
	const maxDelayMs = options.maxDelayMs ?? 5000;
	const sleep = options.sleep ?? defaultSleep;
	const signal = options.signal;

	let attempt = 0;
	for (;;) {
		attempt += 1;
		let response: Response;
		try {
			response = await doFetch();
		} catch (err) {
			// Never retry a cancellation or the overall timeout.
			if (attempt >= maxAttempts || signal?.aborted || isAbort(err)) throw err;
			await wait(baseDelayMs * 2 ** (attempt - 1), sleep, signal);
			continue;
		}
		if (!RETRYABLE_STATUSES.has(response.status) || attempt >= maxAttempts) return response;
		const delay = retryDelay(response, attempt, baseDelayMs);
		if (delay === undefined || delay > maxDelayMs) return response;
		// Release the body before the next attempt so the connection can be reused.
		await response.body?.cancel().catch(() => {});
		await wait(delay, sleep, signal);
	}
}

/** Sleep, but give up immediately if the caller cancels the request meanwhile. */
async function wait(ms: number, sleep: Sleep, signal: AbortSignal | undefined): Promise<void> {
	if (!signal) {
		await sleep(ms);
		return;
	}
	if (signal.aborted) throw abortError(signal);
	let onAbort: (() => void) | undefined;
	const cancelled = new Promise<never>((_, reject) => {
		onAbort = () => reject(abortError(signal));
		signal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		await Promise.race([sleep(ms), cancelled]);
	} finally {
		if (onAbort) signal.removeEventListener("abort", onAbort);
	}
}

function abortError(signal: AbortSignal): Error {
	const reason: unknown = signal.reason;
	return reason instanceof Error ? reason : new DOMException("The operation was aborted", "AbortError");
}

function retryDelay(response: Response, attempt: number, baseDelayMs: number): number | undefined {
	const header = response.headers.get("retry-after");
	if (header) {
		const seconds = Number(header);
		if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
		const date = Date.parse(header);
		if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
		// An unparseable retry-after is not a reason to guess.
		return undefined;
	}
	return baseDelayMs * 2 ** (attempt - 1);
}

function isAbort(err: unknown): boolean {
	return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}
