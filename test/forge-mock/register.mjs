// Loaded with `node --import`: points @forge/kvs and @forge/api at in-memory fakes so the app's own modules can be tested.
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
