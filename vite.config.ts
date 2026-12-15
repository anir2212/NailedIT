import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import fs from "fs";
import { fetchPinPicture, LinkError } from "./src/lib/pinterest";

/** `/design-link?url=…` answers with the picture of a Pinterest pin. */
const designLink: Plugin = {
  name: "design-link",
  configureServer(server) {
    server.middlewares.use("/design-link", async (req, res) => {
      const say = (status: number, text: string) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(text);
      };
      if (req.method !== "GET") return say(405, "Only GET is supported.");
      try {
        const { type, data } = await fetchPinPicture(new URL(req.url ?? "", "http://localhost").searchParams.get("url") ?? "");
        res.setHeader("Content-Type", type);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.end(Buffer.from(data));
      } catch (e) {
        if (e instanceof LinkError) say(422, e.message);
        else say(502, "Could not reach Pinterest. Check the internet connection and try again.");
      }
    });
  },
};

// BASE_PATH is set by the GitHub Pages workflow (e.g. /NailedIT/); locally it is /.
export default defineConfig(({ mode }) => ({
  base: process.env.BASE_PATH ?? "/",
  server: {
    host: "::",
    port: 8080,
    // `npm run dev:phone`: phones only open the camera on https pages.
    https: mode === "phone" ? { key: fs.readFileSync(".phone-cert/key.pem"), cert: fs.readFileSync(".phone-cert/cert.pem") } : undefined,
    hmr: {
      overlay: false,
    },
    // The nail finder only listens on this computer. Going through the page's
    // own address lets a phone on the same Wi-Fi reach it too.
    proxy: {
      "/nail-finder": {
        target: "http://127.0.0.1:8767",
        rewrite: (path) => path.replace(/^\/nail-finder/, ""),
      },
    },
  },
  plugins: [react(), designLink],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
}));