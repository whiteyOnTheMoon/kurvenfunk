import { z } from 'zod';

/**
 * The web Content-Security-Policy forbids eval. Zod 4 probes for eval
 * (`Function("")`) to build JIT validators and falls back when it is
 * blocked; the probe itself is reported as a CSP violation. Opt out of the
 * probe in the browser so every reported violation stays meaningful.
 */
z.config({ jitless: true });
