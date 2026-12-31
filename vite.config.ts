import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const licenses = ["@run-slicer/vf/LICENSE", "@run-slicer/vf/LICENSE-VF", "fflate/LICENSE", "@fontsource-variable/jetbrains-mono/LICENSE"];

export default defineConfig({
  base: "./",
  build: { target: "esnext", chunkSizeWarningLimit: 5000 },
  worker: { format: "es" },
  plugins: [
    {
      name: "licenses",
      generateBundle() {
        const source = licenses.map((file) => `${file}\n\n${readFileSync(`node_modules/${file}`, "utf8").trim()}\n`).join("\n\n");
        this.emitFile({ type: "asset", fileName: "licenses.txt", source });
      },
    },
  ],
  optimizeDeps: { exclude: ["@run-slicer/vf"] },
});
