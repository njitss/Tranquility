import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    api: { host: "127.0.0.1" },
    include: ["test/**/*.{test.ts,test.tsx}"],
  },
});
