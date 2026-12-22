import type { Server } from "node:http";
import { defineConfig, type Plugin } from "vite";

/** Online rooms while developing, on the same port as the page */
const rooms = (): Plugin => ({
  name: "skerry-rooms",
  apply: "serve",
  async configureServer(s) {
    if (!s.httpServer) return;
    const { attachRooms } = await import("./server/rooms.ts");
    const r = attachRooms(s.httpServer as Server);
    s.httpServer.on("close", () => r.close());
  },
});

export default defineConfig({
  base: "./", // works from any folder on any static host
  plugins: [rooms()],
  build: { target: "es2022", chunkSizeWarningLimit: 700 },
});
