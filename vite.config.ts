// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import {
  defineConfig,
  type LovableViteTanstackOptions,
} from "@lovable.dev/vite-tanstack-config";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/tanstack/vite";

const CLIENT_OPTIMIZE_DEPS_EXCLUDE = [
  "@tanstack/router-core",
  "@tanstack/router-core/ssr/client",
  "@tanstack/router-core/ssr/server",
  "@tanstack/router-core/isServer",
  "@tanstack/history",
  "cookie-es",
  "seroval",
  "seroval-plugins",
  "postgres",
  "drizzle-orm",
  "bcryptjs",
  "h3-v2",
  "@lovable.dev/mcp-js",
  "@lovable.dev/mcp-js/stacks/tanstack",
];

const CLIENT_OPTIMIZE_DEPS_INCLUDE = [
  "@tanstack/react-query",
  "@supabase/supabase-js",
  "lucide-react",
  "zod",
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
  "sonner",
  "input-otp",
  "qrcode",
  "recharts",
  "pdf-lib",
  "@pdf-lib/fontkit",
  "bidi-js",
  "arabic-persian-reshaper",
  "cmdk",
  "vaul",
  "react-day-picker",
  "react-hook-form",
  "react-resizable-panels",
  "embla-carousel-react",
];

export default defineConfig({
  vite: {
    server: {
      host: "0.0.0.0",
      port: 3000,
    },
    optimizeDeps: {
      exclude: CLIENT_OPTIMIZE_DEPS_EXCLUDE,
      include: CLIENT_OPTIMIZE_DEPS_INCLUDE,
    },
    environments: {
      client: {
        optimizeDeps: {
          exclude: CLIENT_OPTIMIZE_DEPS_EXCLUDE,
          include: CLIENT_OPTIMIZE_DEPS_INCLUDE,
        },
      },
    },
  },
  nitro: {
    preset: process.env.NITRO_PRESET || "node-server",
    // Disable Nitro auto-detection of root index.html so TanStack Start SSR owns /**
    renderer: false,
    rolldownConfig: {
      onwarn(warning: { code?: string }, warn: (warning: { code?: string }) => void) {
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" ||
          warning.code === "EVAL" ||
          warning.code === "CIRCULAR_DEPENDENCY" ||
          warning.code === "THIS_IS_UNDEFINED" ||
          warning.code === "EMPTY_BUNDLE"
        ) {
          return;
        }
        warn(warning);
      },
    },
  } as LovableViteTanstackOptions["nitro"],
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  plugins: [mcpPlugin()],
});
