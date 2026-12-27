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
 * Requires DEEPSEEK_API_KEY.
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { StringEnum } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const API_URL = "https://api.deepseek.com/v1/tools/ocr";
const MAX_BYTES = 100 * 1024 * 1024; // 100 MiB (documented limit)
const MAX_TIMEOUT_MS = 200_000; // API caps at 180 s; leave a little headroom
const DEFAULT_MAX_CHARS = 30_000;

type OcrDetails = {
	path: string;
	purpose: string;
	pageCount?: number;
	length?: number;
	truncated?: boolean;
	outputPath?: string;
	status?: number;
	error?: string;
};

type OcrPage = { index: number; text?: string; finish_reason?: string };

type OcrResponse = {
	id?: string;
	purpose?: string;
	page_count?: number;
	pages?: OcrPage[];
	usage?: unknown;
	error?: { message?: string; type?: string };
};

function apiKey(): string {
	const key = process.env.DEEPSEEK_API_KEY?.trim();
	if (!key) throw new Error("DEEPSEEK_API_KEY is not set (needed for deepseek_ocr)");
	return key;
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
		"Use deepseek_ocr only when the local OCR pipeline (document_parse) fails or gives poor text, or when you need layout boxes; it uploads the file to DeepSeek and costs $0.225 per 1000 pages.",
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
				description: "Where to write the full text when it does not fit inline (default: <input path>.ocr.md)",
			}),
		),
		maxChars: Type.Optional(
			Type.Number({
				description: `Maximum characters returned inline before writing the full text to a file (default ${DEFAULT_MAX_CHARS})`,
			}),
		),
	}),

	async execute(_toolCallId, params, signal, onUpdate, ctx): Promise<{ content: { type: "text"; text: string }[]; details: OcrDetails; isError?: boolean }> {
		const purpose = params.purpose ?? "text_recognition";
		const maxChars = params.maxChars ?? DEFAULT_MAX_CHARS;
		const absolutePath = resolve(ctx.cwd, params.path);

		const info = await stat(absolutePath).catch(() => null);
		if (!info || !info.isFile()) {
			throw new Error(`deepseek_ocr: file not found: ${absolutePath}`);
		}
		if (info.size > MAX_BYTES) {
			throw new Error(
				`deepseek_ocr: file is ${(info.size / 1048576).toFixed(1)} MiB — the API limit is 100 MiB. Split it into smaller files first.`,
			);
		}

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
		form.append("file", new Blob([new Uint8Array(buffer)]), basename(absolutePath));

		const timeout = AbortSignal.timeout(MAX_TIMEOUT_MS);
		const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

		const res = await fetch(API_URL, {
			method: "POST",
			headers: { Authorization: `Bearer ${apiKey()}` },
			body: form,
			signal: requestSignal,
		});

		const raw = await res.text();
		let data: OcrResponse | null = null;
		try {
			data = JSON.parse(raw) as OcrResponse;
		} catch {
			/* keep null: handled below */
		}

		if (data?.error || !res.ok) {
			const message = data?.error?.message ?? (raw.slice(0, 300) || "unknown error");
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

		let outputPath: string | undefined;
		let inline = text;
		let truncated = false;

		if (maxChars > 0 && text.length > maxChars) {
			outputPath = params.output ? resolve(ctx.cwd, params.output) : `${absolutePath}.ocr.md`;
			await writeFile(outputPath, text, "utf8");
			inline = text.slice(0, maxChars);
			truncated = true;
		} else if (params.output) {
			outputPath = resolve(ctx.cwd, params.output);
			await writeFile(outputPath, text, "utf8");
		}

		const headerParts = [`OCR (${purpose}): ${pageCount} page(s), ${text.length} chars`];
		if (outputPath) headerParts.push(`full text saved to ${outputPath}`);
		const header = `[${headerParts.join(" — ")}]\n\n`;
		const footer = truncated
			? `\n\n[truncated: returned ${maxChars} of ${text.length} characters; full text: ${outputPath}]`
			: "";

		return {
			content: [{ type: "text", text: `${header}${inline}${footer}` }],
			details: { path: absolutePath, purpose, pageCount, length: text.length, truncated, outputPath, status: res.status },
		};
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(deepseekOcrTool);
}
