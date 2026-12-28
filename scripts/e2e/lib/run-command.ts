import { spawn } from "node:child_process";

/** runs the command given on this script's own command line with the env loaded so far, and exits the way it does */
export function runCommandFromArgv(script: string): void {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error(
      `usage: node --experimental-strip-types ${script} <command> [...args]`,
    );
    process.exit(1);
  }

  const child = spawn(command, args, {
    stdio: "inherit",
    env: process.env,
    shell: process.platform === "win32",
  });

  child.once("error", (error: NodeJS.ErrnoException) => {
    const message =
      error.code === "ENOENT"
        ? `${command}: command not found on PATH`
        : error.message;
    console.error(`[${script}] ${message}`);
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}
