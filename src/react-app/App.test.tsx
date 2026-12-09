import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";

describe("App smoke render", () => {
	test("renders studio header, 4 track tiles, and transport bar", () => {
		const html = renderToStaticMarkup(<App />);
		expect(html).toContain("Acapella Fella");
		expect(html).toContain("Record Track 1");
		expect(html).toContain("Record Track 2");
		expect(html).toContain("Record Track 3");
		expect(html).toContain("Record Track 4");
		expect(html).toContain("Play All");
		expect(html).toContain("Export 2x2");
	});
});
