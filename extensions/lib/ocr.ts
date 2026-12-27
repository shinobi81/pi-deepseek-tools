/** DeepSeek OCR input validation and page formatting, kept free of I/O. */

export const MAX_OCR_BYTES = 100 * 1024 * 1024; // 100 MiB (documented limit)

export const ALLOWED_OCR_EXTENSIONS: ReadonlySet<string> = new Set([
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

export type OcrPage = { index: number; text?: string; finish_reason?: string };

export function formatPages(pages: OcrPage[]): string {
	return pages
		.map((page) => {
			const number = (page.index ?? 0) + 1;
			const truncated = page.finish_reason === "length" ? " — output truncated (finish_reason=length)" : "";
			return `<!-- page ${number}${truncated} -->\n${page.text ?? ""}`;
		})
		.join("\n\n");
}

/** Number of pages whose output hit the model's length limit. */
export function countTruncatedPages(pages: OcrPage[]): number {
	return pages.filter((page) => page.finish_reason === "length").length;
}

/** Returns the error message for an unusable input, or undefined when it is usable. */
export function ocrInputError(input: { path: string; extension: string; size: number }): string | undefined {
	if (!ALLOWED_OCR_EXTENSIONS.has(input.extension)) {
		return `deepseek_ocr: unsupported file type "${input.extension || "(none)"}" — supported: ${[...ALLOWED_OCR_EXTENSIONS].join(", ")}`;
	}
	if (input.size > MAX_OCR_BYTES) {
		return `deepseek_ocr: file is ${(input.size / 1048576).toFixed(1)} MiB — the API limit is 100 MiB. Split it into smaller files first.`;
	}
	return undefined;
}
