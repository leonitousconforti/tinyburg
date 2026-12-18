import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Builds the browser half into `dist/client`. The server half needs no build:
// the Effect server imports the same App and serves both (routes/client.ts).
export default defineConfig({
    root: "client",
    build: {
        outDir: "../dist/client",
        emptyOutDir: true,
    },
    plugins: [tailwindcss()],
});
