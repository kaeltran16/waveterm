import react from "@vitejs/plugin-react-swc";
import svgr from "vite-plugin-svgr";
import tsconfigPaths from "vite-tsconfig-paths";
import { configDefaults, defineConfig } from "vitest/config";

export const TEST_EXCLUDES = [
    ...configDefaults.exclude.filter((p) => !p.includes("vitest")),
    "**/{karma,rollup,webpack,vite,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*",
    "**/.claude/**",
    "**/.worktrees/**",
    "**/.waveterm/worktrees/**",
    // gitignored scratch (mockups, mod probes) whose tests need deps the repo does not install
    "**/.superpowers/**",
];

// the limit only has to stop a hung test, well inside verify's 10 min on the whole run. a test or hook that starts git
// can take ~50x longer in a loaded final stage than alone: a tsmutate.test.mjs test with 8 git starts took 33.2 s
// against 0.7 s, three more tests took 21-24 s, and blindreview.test.mjs's beforeAll (~20 git commands) passed 30 s
const SPAWNING_TIMEOUT_MS = 120_000;

export default defineConfig({
    plugins: [
        tsconfigPaths(),
        svgr({
            svgrOptions: { exportType: "default", ref: true, svgo: false, titleProp: true },
            include: "**/*.svg",
        }),
        react({}),
    ],
    css: {
        preprocessorOptions: {
            scss: {
                silenceDeprecations: ["mixed-decls"],
            },
        },
    },
    test: {
        // git worktrees under .claude/, .worktrees/, or .waveterm/worktrees/ carry a full copy of the suite;
        // vitest's default glob walks the repo root, so without this it runs every sibling session's tests
        // too (a stale copy of a just-edited file produces silently misleading green runs).
        exclude: TEST_EXCLUDES,
        // the suite is bound by starting workers and loading modules, not by the tests; a thread starts faster than
        // a forked process on windows: ~27 s against ~35 s for the whole suite
        pool: "threads",
        poolMatchGlobs: [
            // process.env.TZ is ignored in a worker thread; this file's DST case sets it
            ["**/usagestats.test.ts", "forks"],
            // a test that starts a process runs in a fork, never a thread. windows children inherit every handle
            // made inheritable at spawn time, so a child one thread starts takes the pipes of another thread's
            // concurrent spawn; a spawnSync there blocks its thread until that unrelated child exits, which hung
            // the full suite past 10 min under load (vitest.config.test.ts guards this)
            // vitest matches these against the absolute path, so a glob needs its leading **/
            ["**/scripts/**", "forks"],
            ["**/codesymbolquery.test.ts", "forks"],
        ],
        testTimeout: SPAWNING_TIMEOUT_MS,
        hookTimeout: SPAWNING_TIMEOUT_MS,
        reporters: ["verbose", "junit"],
        outputFile: {
            junit: "test-results.xml",
        },
        coverage: {
            provider: "istanbul",
            reporter: ["lcov"],
            reportsDirectory: "./coverage",
        },
        typecheck: {
            tsconfig: "tsconfig.json",
        },
    },
});
