import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Build config only. There is no vite dev server: the Effect http server
// serves `dist/` in development exactly as it does in production, so there is
// one origin, and no proxy table to keep in step with the routes the server
// owns. This builds the browser half into `dist/client`. The server half needs
// no build: the Effect server imports the same App and renders it
// (server/routes/client.ts).
export default defineConfig({
    root: "client",
    publicDir: "../public",
    build: {
        outDir: "../dist/client",
        emptyOutDir: true,
    },
    plugins: [tailwindcss()],
});
