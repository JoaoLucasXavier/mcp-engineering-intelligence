// Entry point. The composition root (gateways, store, MCP server) is wired in later tasks.
// stdout is reserved for the MCP stdio protocol, so diagnostics go to stderr.
import { EnvError, loadEnv } from './config/env.js';

try {
  loadEnv();
} catch (error) {
  if (!(error instanceof EnvError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

process.stderr.write('mcp-engineering-intelligence: starting\n');
