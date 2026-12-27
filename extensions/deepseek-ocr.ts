/**
 * DeepSeek OCR tool
 *
 * Registers `deepseek_ocr`: run OCR on a local PDF, Word (DOC/DOCX),
 * PowerPoint (PPT/PPTX) or image (PNG/JPEG/WebP/GIF/BMP/TIFF) through the
 * DeepSeek OCR API (POST https://api.deepseek.com/v1/tools/ocr) and return the
 * text page by page.
 *
 *   purpose=text_recognition        (default) plain text per page (HTML tables for
 *                                    table-like blocks); Word/PPT without images
 *                                    are extracted directly
 *   purpose=rich_layout_recognition layout labels + boxes with coordinates:
 *                                    <|ref|>title<|/ref|><|box|>[[x1,y1,x2,y2]]<|/box|>
 *                                    (coordinates normalized 0-1000, origin top-left)
 *
 * Limits (API): 100 MiB, 1000 pages, 180 s total per request, 15 concurrent
 * recognitions per account.
 * Cost: $0.225 per 1000 pages ($0.000225/page), billed only on success; a
 * disconnect does not cancel a recognition that already started.
 *
 * The file is uploaded to DeepSeek's servers: do not use it on documents that
 * must stay local.
 *
 * Requires a DeepSeek credential: DEEPSEEK_API_KEY in the environment or the
 * credential configured in Pi (e.g. auth.json).
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { StringEnum } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const API_URL = "https://api.deepseek.com/v1/tools/ocr";
const MAX_BYTES = 100 * 1024 * 1024; // 100 MiB (documented limit)
const MAX_TIMEOUT_MS = 200_000; // API caps at 180 s; leave a little headroom
const DEFAULT_MAX_CHARS = 30_000;

const ALLOWED_EXTENSIONS = new Set([
	".pdf",
	".doc",
	".docx",
	".ppt",
	".pptx",
	".png",
	".jpg",
	".jpeg",
	".webp",
	".gif",
	".bmp",
	".tif",
	".tiff",
]);

type OcrDetails = {
	path: string;
	purpose: string;
	pageCount?: number;
	length?: number;
	truncated?: boolean;
	outputPath?: string;
	writeError?: string;
	status?: number;
	error?: string;
};

type OcrPurpose = "text_recognition" | "rich_layout_recognition";

type OcrPage = { index: number; text?: string; finish_reason?: string };

type OcrResponse = {
	id?: string;
	purpose?: string;
	page_count?: number;
	pages?: OcrPage[];
	usage?: unknown;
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
		"DEEPSEEK_API_KEY is not set and no DeepSeek credential is configured in Pi (needed for deepseek_ocr)",
	);
}

function formatPages(pages: OcrPage[]): string {
	return pages
		.map((page) => {
			const number = (page.index ?? 0) + 1;
			const truncated = page.finish_reason === "length" ? " — output truncated (finish_reason=length)" : "";
			return `<!-- page ${number}${truncated} -->\n${page.text ?? ""}`;
		})
		.join("\n\n");
}

const deepseekOcrTool = defineTool({
	name: "deepseek_ocr",
	label: "DeepSeek OCR",
	description:
		"Run OCR on a local PDF, Word (DOC/DOCX), PowerPoint (PPT/PPTX) or image (PNG/JPEG/WebP/GIF/BMP/TIFF) through the DeepSeek OCR API " +
		"(https://api.deepseek.com/v1/tools/ocr) and return the text page by page. " +
		"purpose=text_recognition (default): text per page (HTML tables for table-like blocks). " +
		"purpose=rich_layout_recognition: also layout labels and boxes with coordinates. " +
		"Limits: 100 MiB / 1000 pages / 180 s per request. Cost: $0.225 per 1000 pages, only on success. " +
		"The file is uploaded to DeepSeek's servers.",
	promptSnippet: "OCR a local PDF/Office file/image with DeepSeek's OCR API (page by page, optional layout boxes)",
	promptGuidelines: [
		"Use deepseek_ocr only when the local OCR tooling (e.g. document_parse from pi-docparser, when installed) fails or gives poor text, or when you need layout boxes; it uploads the file to DeepSeek and costs $0.225 per 1000 pages.",
	],
	parameters: Type.Object({
		path: Type.String({ description: "Local file path (absolute, or relative to the working directory)" }),
		purpose: Type.Optional(
			StringEnum(["text_recognition", "rich_layout_recognition"] as const, {
				description: "Default: text_recognition",
			}),
		),
		output: Type.Optional(
			Type.String({
				description:
					"Where to write the full text (written whenever provided; when omitted, written to <input path>.ocr.md only if the text exceeds maxChars)",
			}),
		),
		maxChars: Type.Optional(
			Type.Number({
				minimum: 0,
				description: `Maximum characters returned inline before writing the full text to a file (default ${DEFAULT_MAX_CHARS}; 0 = never spill to a file, return everything inline)`,
			}),
		),
	}),

	async execute(
		_toolCallId,
		params,
		signal,
		onUpdate,
		ctx,
	): Promise<{ content: { type: "text"; text: string }[]; details: OcrDetails; isError?: boolean }> {
		// Pi's schema validation rejects unknown values before execute() runs, so this is
		// type narrowing for StringEnum's `{}` static type rather than a runtime guard.
		const purpose: OcrPurpose =
			params.purpose === "rich_layout_recognition" ? "rich_layout_recognition" : "text_recognition";
		const maxChars = Math.floor(Math.max(0, params.maxChars ?? DEFAULT_MAX_CHARS));
		const absolutePath = resolve(ctx.cwd, params.path);

		let info: Awaited<ReturnType<typeof stat>>;
		try {
			info = await stat(absolutePath);
		} catch (err) {
			throw new Error(
				`deepseek_ocr: cannot access ${absolutePath}: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		if (!info.isFile()) {
			throw new Error(`deepseek_ocr: not a regular file: ${absolutePath}`);
		}
		const extension = extname(absolutePath).toLowerCase();
		if (!ALLOWED_EXTENSIONS.has(extension)) {
			throw new Error(
				`deepseek_ocr: unsupported file type "${extension || "(none)"}" — supported: ${[...ALLOWED_EXTENSIONS].join(", ")}`,
			);
		}
		if (info.size > MAX_BYTES) {
			throw new Error(
				`deepseek_ocr: file is ${(info.size / 1048576).toFixed(1)} MiB — the API limit is 100 MiB. Split it into smaller files first.`,
			);
		}

		// Validate the caller's output path before uploading: the recognition is billed
		// and takes seconds to minutes, so a request that cannot be saved must not start.
		let requestedOutput: string | undefined;
		if (params.output) {
			requestedOutput = resolve(ctx.cwd, params.output);
			if (requestedOutput === absolutePath) {
				throw new Error("deepseek_ocr: output path must not be the input file");
			}
		}

		const apiKey = await resolveApiKey(ctx);

		onUpdate?.({
			content: [
				{
					type: "text",
					text: `Uploading ${basename(absolutePath)} (${(info.size / 1048576).toFixed(2)} MiB) to DeepSeek OCR (${purpose})...`,
				},
			],
			details: { path: absolutePath, purpose } as OcrDetails,
		});

		const buffer = await readFile(absolutePath);
		const form = new FormData();
		form.append("purpose", purpose);
		form.append("file", new Blob([buffer]), basename(absolutePath));

		const timeout = AbortSignal.timeout(MAX_TIMEOUT_MS);
		const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

		let res: Response;
		try {
			res = await fetch(API_URL, {
				method: "POST",
				headers: { Authorization: `Bearer ${apiKey}` },
				body: form,
				signal: requestSignal,
			});
		} catch (err) {
			const aborted = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
			const message = aborted
				? `deepseek_ocr timed out after ${MAX_TIMEOUT_MS / 1000} s (API cap is 180 s) or was cancelled. ` +
					"The recognition may still be running and billed — do not retry blindly."
				: `deepseek_ocr request failed: ${err instanceof Error ? err.message : String(err)}`;
			return {
				isError: true,
				content: [{ type: "text", text: message }],
				details: { path: absolutePath, purpose, error: message },
			};
		}

		const raw = await res.text();
		let data: OcrResponse | null = null;
		try {
			data = JSON.parse(raw) as OcrResponse;
		} catch {
			/* keep null: handled below */
		}

		if (data?.error || !res.ok) {
			const retryAfter = res.headers.get("retry-after");
			const base = data?.error?.message ?? (raw.slice(0, 300) || "unknown error");
			const message = `${base}${retryAfter ? ` (retry-after: ${retryAfter})` : ""}`;
			return {
				isError: true,
				content: [{ type: "text", text: `deepseek_ocr failed (HTTP ${res.status}): ${message}` }],
				details: { path: absolutePath, purpose, status: res.status, error: message },
			};
		}

		const pages = Array.isArray(data?.pages) ? data.pages : [];
		if (pages.length === 0) {
			return {
				isError: true,
				content: [{ type: "text", text: `deepseek_ocr: the API returned no pages for ${basename(absolutePath)}` }],
				details: { path: absolutePath, purpose, status: res.status, error: "no pages" },
			};
		}

		const pageCount = data?.page_count ?? pages.length;
		const text = formatPages(pages);

		let outputPath: string | undefined = requestedOutput;
		if (!outputPath && maxChars > 0 && text.length > maxChars) {
			outputPath = `${absolutePath}.ocr.md`;
		}

		let writeError: string | undefined;
		if (outputPath) {
			try {
				await mkdir(dirname(outputPath), { recursive: true });
				await writeFile(outputPath, text, "utf8");
			} catch (err) {
				writeError = err instanceof Error ? err.message : String(err);
			}
		}

		const truncated = maxChars > 0 && text.length > maxChars;
		const inline = truncated ? text.slice(0, maxChars) : text;

		const headerParts = [`OCR (${purpose}): ${pageCount} page(s), ${text.length} chars`];
		if (outputPath && !writeError) headerParts.push(`full text saved to ${outputPath}`);
		if (writeError) headerParts.push(`could not save full text to ${outputPath}: ${writeError}`);
		const header = `[${headerParts.join(" — ")}]\n\n`;
		const footer = truncated
			? `\n\n[truncated: returned ${maxChars} of ${text.length} characters${outputPath && !writeError ? `; full text: ${outputPath}` : ""}]`
			: "";

		return {
			content: [{ type: "text", text: `${header}${inline}${footer}` }],
			details: {
				path: absolutePath,
				purpose,
				pageCount,
				length: text.length,
				truncated,
				outputPath,
				writeError,
				status: res.status,
			},
		};
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(deepseekOcrTool);
}
