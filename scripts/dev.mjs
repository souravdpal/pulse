import { spawn } from "node:child_process";

const vercel = spawn("npx", ["--yes", "vercel", "dev", "--listen", "3001", "--local", "--yes"], {
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => vercel.kill(signal));
}

vercel.on("error", (error) => {
  console.error("Could not start Vercel's local runtime:", error.message);
  process.exitCode = 1;
});

vercel.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : code ?? 1;
});
