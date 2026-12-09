import { describe, expect, test } from "bun:test";
import worker from "./index.ts";

describe("worker fetch handler", () => {
	const callFetch = async (url: string, method = "GET") => {
		const request = new Request(url, {
			method,
		}) as unknown as Request<unknown, IncomingRequestCfProperties<unknown>>;
		const response = await worker.fetch?.(request, {}, {} as ExecutionContext);
		if (!response) throw new Error("Expected fetch handler response");
		return response;
	};

	test("returns health payload on GET /api/health and 404 elsewhere", async () => {
		const okRes = await callFetch("https://example.com/api/health");
		expect(okRes.status).toBe(200);
		expect(await okRes.json()).toEqual({ ok: true, service: "acapella-fella" });

		const wrongMethod = await callFetch(
			"https://example.com/api/health",
			"POST",
		);
		expect(wrongMethod.status).toBe(404);

		const unknownRoute = await callFetch("https://example.com/api/unknown");
		expect(unknownRoute.status).toBe(404);
	});
});
