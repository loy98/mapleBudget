import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

function servePublicDocuments(server) {
  server.middlewares.use((req, _res, next) => {
    if (req.url) {
      req.url = req.url.replace(/^\/(guide|legal-notice|(?:privacy|terms)(?:-20261213|-20270113)?)\/?(?=\?|$)/, "/$1.html");
    }
    next();
  });
}

export default defineConfig({
  build: {
    rollupOptions: {
      input: { main: "index.html", analytics: "src/lib/analytics.js" },
      output: {
        entryFileNames: (chunk) => chunk.name === "analytics" ? "analytics.js" : "assets/[name]-[hash].js",
      },
    },
  },
  plugins: [
    {
      name: "public-document-routes",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === "/analytics.js") req.url = "/src/lib/analytics.js";
          next();
        });
        servePublicDocuments(server);
      },
      configurePreviewServer: servePublicDocuments,
    },

    react(),
    VitePWA({
      registerType: "autoUpdate",
      workbox: {
        navigateFallbackDenylist: [/^\/(guide|legal-notice|(?:privacy|terms)(?:-20261213|-20270113)?)(?:\.html)?\/?(?:\?|$)/],
      },
      includeAssets: ["favicon.svg"],
      manifest: {
        name: "메이플 MVP작 효율 계산기",
        short_name: "MVP작 계산기",
        description: "메이플스토리 MVP 등급작(엠작) 최적 비용 계산기 · 거래 기록 · 13주 달력",
        lang: "ko",
        theme_color: "#0b0e15",
        background_color: "#0b0e15",
        display: "standalone",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      }
    })
  ]
});
