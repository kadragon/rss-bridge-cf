import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "rss-bridge-cf",
		compatibilityDate: "2024-12-01",
		entrypoint: "src/index.ts",
		workersDev: true,
		previewUrls: false,
		placement: {
			mode: "smart",
		},
		observability: {
			enabled: true,
			headSamplingRate: 1,
		},
		triggers: [
			triggers.scheduled({
				schedule: "0 * * * *",
			}),
		],
		env: {
			// Vite only exposes declared .dev.vars keys to the local Worker.
			...(mode === "development" ? { ALLOWED_ORIGIN: bindings.secret() } : {}),
			DB: bindings.d1({
				name: "opinion-parser-db",
				id: "50920e3e-2d3f-47b5-a118-04055e9ea8c3",
			}),
		},
	},
}));
