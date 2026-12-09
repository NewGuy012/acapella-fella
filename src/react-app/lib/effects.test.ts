import { describe, expect, test } from "bun:test";
import {
	clampEffects,
	DEFAULT_EFFECTS,
	FX_PRESETS,
	hasActiveEffects,
} from "./effects.ts";

describe("vocal effects helpers", () => {
	test("clamps partial and out-of-range effect settings", () => {
		expect(clampEffects(undefined)).toEqual(DEFAULT_EFFECTS);

		expect(
			clampEffects({
				reverb: 2.5,
				echo: -0.2,
				echoTimeMs: 40,
				tone: "warm",
				compressor: true,
			}),
		).toEqual({
			reverb: 1,
			echo: 0,
			echoTimeMs: 80,
			tone: "warm",
			compressor: true,
		});

		expect(
			clampEffects({
				echoTimeMs: 999,
				tone: "unknown" as never,
			}),
		).toEqual({
			reverb: 0,
			echo: 0,
			echoTimeMs: 600,
			tone: "natural",
			compressor: false,
		});
	});

	test("detects active effects and validates preset definitions", () => {
		expect(hasActiveEffects(DEFAULT_EFFECTS)).toBe(false);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, reverb: 0.25 })).toBe(true);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, echo: 0.2 })).toBe(true);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, tone: "bright" })).toBe(true);
		expect(hasActiveEffects({ ...DEFAULT_EFFECTS, compressor: true })).toBe(
			true,
		);

		const dryPreset = FX_PRESETS.find((preset) => preset.id === "dry");
		expect(dryPreset).toBeDefined();
		if (dryPreset) {
			expect(hasActiveEffects(dryPreset.effects)).toBe(false);
		}
		for (const preset of FX_PRESETS) {
			expect(clampEffects(preset.effects)).toEqual(preset.effects);
		}
	});
});
