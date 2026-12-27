import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { formatPages, MAX_OCR_BYTES, ocrInputError } from "../extensions/lib/ocr";
import { jsonResponse, loadExtension, stubFetch, testCtx, withEnv } from "./helpers";

async function ocrTool() {
	const { tools } = await loadExtension("deepseek-ocr.ts");
	const tool = tools[0];
	assert.ok(tool);
	return tool;
}

async function tempPng(content = "not really a png"): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "deepseek-ocr-test-"));
	const file = join(dir, "scan.png");
	await writeFile(file, content, "utf8");
	return file;
}

test("formatPages numbers pages and marks truncated ones", () => {
	const text = formatPages([
		{ index: 0, text: "one", finish_reason: "stop" },
		{ index: 1, text: "two", finish_reason: "length" },
	]);
	assert.equal(text, "<!-- page 1 -->\none\n\n<!-- page 2 — output truncated (finish_reason=length) -->\ntwo");
});

test("ocrInputError enforces the extension allowlist and the size limit", () => {
	assert.match(ocrInputError({ path: "/tmp/a.txt", extension: ".txt", size: 10 }) ?? "", /unsupported file type/);
	assert.equal(ocrInputError({ path: "/tmp/a.png", extension: ".png", size: 10 }), undefined);
	assert.match(
		ocrInputError({ path: "/tmp/a.pdf", extension: ".pdf", size: MAX_OCR_BYTES + 1 }) ?? "",
		/the API limit is 100 MiB/,
	);
});

test("deepseek_ocr returns page text and reports how many pages were truncated", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const file = await tempPng();
	const restoreFetch = stubFetch(async () =>
		jsonResponse({
			id: "ocr-123",
			purpose: "text_recognition",
			page_count: 2,
			pages: [
				{ index: 0, text: "first page", finish_reason: "stop" },
				{ index: 1, text: "second page", finish_reason: "length" },
			],
		}),
	);
	try {
		const tool = await ocrTool();
		const result = await tool.execute("id", { path: file }, undefined, undefined, testCtx);
		assert.equal(result.isError, undefined);
		const text = result.content[0]?.text ?? "";
		assert.match(text, /^\[OCR \(text_recognition\): 2 page\(s\), \d+ chars — 1 of 2 page\(s\) truncated\]/);
		assert.match(text, /<!-- page 1 -->\nfirst page/);
		assert.equal(result.details.id, "ocr-123");
		assert.equal(result.details.pageCount, 2);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_ocr rejects a bad input before any upload", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const file = await tempPng();
	let calls = 0;
	const restoreFetch = stubFetch(async () => {
		calls += 1;
		return jsonResponse({ pages: [{ index: 0, text: "x" }] });
	});
	try {
		const tool = await ocrTool();
		await assert.rejects(tool.execute("id", { path: `${file}.txt` }, undefined, undefined, testCtx), /cannot access/);
		await assert.rejects(
			tool.execute("id", { path: file, output: file }, undefined, undefined, testCtx),
			/output path must not be the input file/,
		);
		assert.equal(calls, 0, "no request is made for a rejected input");
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_ocr spills long text next to the input and keeps a short one inline", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const file = await tempPng();
	const page = { index: 0, text: "x".repeat(200), finish_reason: "stop" };
	const restoreFetch = stubFetch(async () => jsonResponse({ pages: [page] }));
	try {
		const tool = await ocrTool();
		const result = await tool.execute("id", { path: file, maxChars: 50 }, undefined, undefined, testCtx);
		assert.equal(result.details.truncated, true);
		assert.equal(result.details.outputPath, `${file}.ocr.md`);
		const saved = await readFile(`${file}.ocr.md`, "utf8");
		assert.match(saved, /x{200}/);
		assert.match(result.content[0]?.text ?? "", /\[truncated: returned 50 of \d+ characters; full text:/);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});

test("deepseek_ocr gives status advice and does not retry", async () => {
	const restoreEnv = withEnv("DEEPSEEK_API_KEY", "env-key");
	const file = await tempPng();
	let calls = 0;
	const restoreFetch = stubFetch(async () => {
		calls += 1;
		return jsonResponse({ error: { message: "Insufficient Balance" } }, 402);
	});
	try {
		const tool = await ocrTool();
		const result = await tool.execute("id", { path: file }, undefined, undefined, testCtx);
		assert.equal(result.isError, true);
		assert.equal(calls, 1);
		assert.match(result.content[0]?.text ?? "", /HTTP 402.*top up/i);
	} finally {
		restoreFetch();
		restoreEnv();
	}
});
