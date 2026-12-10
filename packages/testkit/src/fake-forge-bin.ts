/**
 * Standalone fake Forge for the journey (`ops/compose.journey.yaml`): JWKS, a fake Jira behind
 * `/rest/`, and a FIT minter at `POST /fit`. Test only; never part of a production compose file.
 */
import { startFakeForge } from './fake-forge.js';

const port = Number(process.env.PORT ?? 4020);
await startFakeForge({ port, host: '0.0.0.0' });
process.stdout.write(`fake forge on ${port}\n`);
