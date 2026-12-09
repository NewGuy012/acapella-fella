import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import App from "./App.tsx";

describe("App smoke render", () => {
	test("renders studio header, 4 track tiles, and transport bar", () => {
		const html = renderToStaticMarkup(<App />);
		expect(html).toContain("Acapella Fella");
		expect(html).toContain("Record Soprano");
		expect(html).toContain("Record Alto");
		expect(html).toContain("Record Tenor");
		expect(html).toContain("Record Bass");
		expect(html).toContain("Play All");
		expect(html).toContain("Export 2x2");
		expect(html).toContain('aria-label="Grid zoom"');
		expect(html).toContain("--grid-zoom:1");
		expect(html.indexOf('class="header-controls"')).toBeGreaterThan(
			html.indexOf("</header>"),
		);
	});
});
