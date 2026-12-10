export {
  assertPersonaSwitch,
  assertPersonaTarget,
  assertSetupCaller,
  demoAvailability,
  type DemoAccessInput,
  type DemoAvailability,
  type PersonaTarget,
} from './access.js';
export { FaultStore, registerFaultEventHook, settleLateFaults, type FaultArmer } from './faults.js';
export { listPersonas } from './personas.js';
export { resetPersonaSession } from './reset.js';
export { DEFAULT_DEMO_DIR, loadDemoSeed } from './seed-config.js';
export {
  DEMO_SETUP_ROUTE_ID,
  demoSetupMessage,
  setupDemo,
  type DemoSetupInput,
  type DemoSetupResult,
} from './setup.js';
