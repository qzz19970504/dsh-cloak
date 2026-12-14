#!/usr/bin/env node
import { Cloak } from './cloak.js'
import { serve } from './mcp.js'
import { requestSecrets } from './prompt.js'

try {
  await serve(new Cloak(requestSecrets))
} catch {
  // Keep diagnostics free of protocol data. Let Node finish all pending cleanup.
  process.exitCode = 1
}
