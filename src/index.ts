import { Hono } from "hono";
import { handleCron } from "./cron/handler";
import { createCorsMiddleware } from "./middleware/cors";
import feed from "./routes/feed";
import type { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

const cors = createCorsMiddleware();
app.get("/", cors, (c) => c.redirect("/api/feed/all"));
app.use("/api/feed/*", cors);
app.route("/api/feed", feed);

export default {
	fetch: app.fetch,
	async scheduled(_event: ScheduledController, env: Env) {
		await handleCron(env.DB);
	},
};
