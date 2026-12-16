// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Settings as a place you navigate: the section index on the left (grouped, with a changed-count and a
// search that reaches rows it does not render), one section at a time on the right. settingsmodel.ts
// owns which rows exist and what they say; this file owns the controls and where each value lives.
//
// One commit model throughout — every control writes as you change it, text fields on blur or Enter.
// There are no Save buttons; a per-row Revert and a per-section Reset replace them.

import { formatBuildTime, versionInfoAtom } from "@/app/cockpit/versioninfo";
import { DrawCheck } from "@/app/element/drawcheck";
import { errorNudge, MOTION } from "@/app/element/motiontokens";
import { searchFieldKeys } from "@/app/element/searchfieldkeys";
import { atoms, getApi, getSettingsKeyAtom } from "@/app/store/global";
import { buildSettingsBindings } from "@/app/store/keybindings/bindings";
import { useKeybindings } from "@/app/store/keybindings/store";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { REGION_LABEL } from "@/app/view/jarvis/briefstyle";
import { parseJiraError } from "@/app/view/jarvis/jiraticket";
import { termScrollback } from "@/app/view/term/termutil";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtom, useAtomValue } from "jotai";
import { Check, Folder, KeyRound, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentsViewModel, SurfaceKey } from "./agents";
import {
    CLAUDE_ACCOUNT_EXPIRED_LINE,
    CLAUDE_ACCOUNT_HINT,
    CLAUDE_ACCOUNT_NO_LOGIN,
    CLAUDE_ACCOUNT_NO_NEW,
    CLAUDE_APIKEY_SAVE_TIMEOUT_MS,
    CLAUDE_APIKEY_SWITCHED,
    claudeAccountView,
    noNewLogin,
    switchedStatusLine,
    type ClaudeAccountRow,
    type ClaudeApiKeyRow,
} from "./claudeaccountmodel";
import { syncClaudeApiKeyActive } from "./claudeapikeystore";
import {
    coerceFontSize,
    coerceScrollback,
    coerceStartupSurface,
    DEFAULT_STARTUP_SURFACE,
    startupSurfaceAtom,
    startupSurfaceOptions,
    vaultPathError,
} from "./cockpitprefsstore";
import { DEFAULT_MONO, DEFAULT_SANS, MONO_FONTS, SANS_FONTS, termFontId, termFontPatch } from "./fonts";
import { fontMonoAtom, fontSansAtom } from "./fontstore";
import { harnessPickerItems } from "./harnesspicker";
import { harnessPreferenceAtom, setPreferredRoute } from "./harnessstore";
import { RUNTIME_FLAGS, type Runtime } from "./launch";
import { DEFAULT_REMEMBER_FLAGS, naFlagsAtom, naRememberFlagsAtom } from "./naflagsstore";
import { ITEMS } from "./navrail";
import { DEFAULT_RAIL_VISIBLE, railVisibleAtom } from "./railstore";
import { forgetRateLimit } from "./ratelimitstore";
import { remoteSetupPatch, remoteStatusLines, remoteSwitch, type RemoteSetupField } from "./remotemodel";
import { remoteStatusAtom, saveRemoteSetup, setRemoteOn } from "./remotestore";
import { DEFAULT_VIEW_MODE, defaultViewModeAtom, type ViewMode } from "./renderedmode";
import { RoutePicker } from "./routepicker";
import {
    changedCount,
    commitFieldGate,
    countLabel,
    filterSections,
    FLAG_RUNTIMES,
    flagRowId,
    groupSections,
    JIRA_SECRET_NAME,
    jiraConnectionLine,
    jiraSiteError,
    OPENROUTER_SECRET_NAME,
    resolveSelection,
    rowKeys,
    settingsSections,
    shownFlagRuntime,
    VAULT_SYNC_OUTCOME_HOLD_MS,
    vaultStatusLine,
    vaultStatusPollMs,
    vaultSyncButton,
    vaultSyncFailureNote,
    vaultSyncOutcome,
    visibleRowIds,
    type SettingRowDef,
    type SettingSectionDef,
    type VaultSyncMode,
    type VaultSyncOutcome,
} from "./settingsmodel";
import {
    pendingSettingsSectionAtom,
    settingsSectionAtom,
    takePendingSettingsSection,
    writeConfig,
} from "./settingsstore";
import { navSummary } from "./storagemodel";
import { StorageHeaderActions, StorageSection } from "./storagesection";
import { loadStorage, startStoragePoll, storageReportAtom } from "./storagestore";
import { SurfaceToolbar } from "./surfacescaffold";
import { ACCENT_SWATCHES, activePalette, colorOf, THEMES, type OverrideRole } from "./themes";
import { DEFAULT_THEME_PRESET, themeOverridesAtom, themePresetAtom } from "./themestore";

const LABEL: Record<SurfaceKey, string> = Object.fromEntries(ITEMS.map((i) => [i.key, i.label])) as Record<
    SurfaceKey,
    string
>;

const OVERRIDE_ROLES: OverrideRole[] = ["accent", "success", "warning", "error"];

// The settings as they ship, before the user's settings.json merges over them. The only way the surface
// can say which rows were changed and what Revert restores. Null against a backend older than the field:
// an empty map would read as "every set key was changed", so the marks stay off instead of lying.
const defaultSettingsAtom = atom(
    (get) => (get(atoms.fullConfigAtom)?.defaultsettings ?? null) as Record<string, unknown> | null
);

// Every value here is a scalar, so identity is enough; the ?? folds an absent key and an explicit null
// together, since both mean "not set".
function sameValue(a: unknown, b: unknown): boolean {
    return (a ?? null) === (b ?? null);
}

type LocalBinding = { changed: boolean; revert: () => void };

// Which rows differ from their default, and how to put each one back. Lives at the surface rather than
// inside the section components because the left pane counts changed rows for sections it never renders.
function useRowBindings(sections: SettingSectionDef[]) {
    const settings = (useAtomValue(atoms.settingsAtom) ?? {}) as unknown as Record<string, unknown>;
    const defaults = useAtomValue(defaultSettingsAtom);
    const [preset, setPreset] = useAtom(themePresetAtom);
    const [overrides, setOverrides] = useAtom(themeOverridesAtom);
    const [sans, setSans] = useAtom(fontSansAtom);
    const [mono, setMono] = useAtom(fontMonoAtom);
    const [storedStartup, setStartup] = useAtom(startupSurfaceAtom);
    const startup = coerceStartupSurface(storedStartup);
    const [rail, setRail] = useAtom(railVisibleAtom);
    const [viewDefault, setViewDefault] = useAtom(defaultViewModeAtom);
    const [flags, setFlags] = useAtom(naFlagsAtom);
    const [remember, setRemember] = useAtom(naRememberFlagsAtom);

    const local: Record<string, LocalBinding> = {
        "appearance.theme": {
            changed: preset !== DEFAULT_THEME_PRESET,
            revert: () => setPreset(DEFAULT_THEME_PRESET),
        },
        "fonts.sans": { changed: sans !== DEFAULT_SANS, revert: () => setSans(DEFAULT_SANS) },
        "fonts.mono": { changed: mono !== DEFAULT_MONO, revert: () => setMono(DEFAULT_MONO) },
        "general.startup": {
            changed: startup !== DEFAULT_STARTUP_SURFACE,
            revert: () => setStartup(DEFAULT_STARTUP_SURFACE),
        },
        "general.rail": { changed: rail !== DEFAULT_RAIL_VISIBLE, revert: () => setRail(DEFAULT_RAIL_VISIBLE) },
        "general.view": {
            changed: viewDefault !== DEFAULT_VIEW_MODE,
            revert: () => setViewDefault(DEFAULT_VIEW_MODE),
        },
        "newagent.remember": {
            changed: remember !== DEFAULT_REMEMBER_FLAGS,
            revert: () => setRemember(DEFAULT_REMEMBER_FLAGS),
        },
    };
    for (const role of OVERRIDE_ROLES) {
        local[`appearance.${role}`] = {
            changed: overrides[role] != null,
            revert: () =>
                setOverrides((prev) => {
                    const next = { ...prev };
                    delete next[role];
                    return next;
                }),
        };
    }
    // every runtime's, not only the one on screen: a flag left on for claude still counts while Codex is shown
    for (const { id: runtime } of FLAG_RUNTIMES) {
        for (const f of RUNTIME_FLAGS[runtime]) {
            local[flagRowId(runtime, f.id)] = {
                changed: !!flags[runtime]?.[f.id],
                revert: () => setFlags((prev) => ({ ...prev, [runtime]: { ...prev[runtime], [f.id]: false } })),
            };
        }
    }

    const defs = new Map<string, SettingRowDef>();
    const changed = new Set<string>();
    for (const section of sections) {
        for (const row of section.rows) {
            defs.set(row.id, row);
            const isChanged = row.config
                ? defaults != null && rowKeys(row).some((k) => !sameValue(settings[k], defaults[k]))
                : !!local[row.id]?.changed;
            if (isChanged) {
                changed.add(row.id);
            }
        }
    }

    const revert = (id: string) => {
        const def = defs.get(id);
        if (def?.config) {
            writeConfig(Object.fromEntries(rowKeys(def).map((k) => [k, null])));
            return;
        }
        local[id]?.revert();
    };

    // One config write for the whole section, so reverting Terminal doesn't queue five settings.json
    // rewrites back to back.
    const resetSection = (section: SettingSectionDef) => {
        const patch: Record<string, unknown> = {};
        for (const row of section.rows) {
            if (!changed.has(row.id)) {
                continue;
            }
            if (row.config) {
                for (const k of rowKeys(row)) {
                    patch[k] = null;
                }
            } else {
                local[row.id]?.revert();
            }
        }
        if (Object.keys(patch).length > 0) {
            writeConfig(patch);
        }
    };

    return { defs, changed, revert, resetSection };
}

type RowCtxValue = {
    defs: Map<string, SettingRowDef>;
    // Row ids the active search left standing, or null when there is no search.
    visible: Set<string> | null;
    changed: ReadonlySet<string>;
    revert: (id: string) => void;
};

const RowCtx = createContext<RowCtxValue>({
    defs: new Map(),
    visible: null,
    changed: new Set(),
    revert: () => {},
});

export function SettingsSurface({ model }: { model: AgentsViewModel }) {
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    const [query, setQuery] = useState("");
    const [flagRuntime, setFlagRuntime] = useState<Runtime>("claude");
    // a store atom, not component state: Settings unmounts on a surface switch, and the section picked survives it
    const [wanted, setWanted] = useAtom(settingsSectionAtom);

    const sections = useMemo(() => settingsSections(), []);
    const visibleSections = useMemo(() => filterSections(sections, query), [sections, query]);
    const selected = resolveSelection(visibleSections, wanted);
    const bindings = useRowBindings(sections);
    // stable array: run() reads the DOM, so it never needs rebuilding
    const keys = useMemo(() => buildSettingsBindings(), []);
    useKeybindings(keys);

    // keyed on the atom so a deep link made while Settings is already open still moves the selection
    const pendingSection = useAtomValue(pendingSettingsSectionAtom);
    useEffect(() => {
        const want = takePendingSettingsSection();
        if (want != null) {
            setQuery("");
            setWanted(want);
        }
    }, [pendingSection]);

    // the index shows the Storage report's totals, so it loads with the surface, not with the section
    useEffect(() => {
        fireAndForget(loadStorage);
        return startStoragePoll();
    }, []);

    // DEV-ONLY: installed with the surface so CDP can set a fixture before the Storage section opens
    useEffect(() => {
        if (import.meta.env.DEV) {
            void import("./storagedevmock").then((m) => {
                window.__setStorageScenario = m.setStorageScenario;
            });
        }
    }, []);

    const section = sections.find((s) => s.id === selected) ?? null;
    const ctx: RowCtxValue = {
        defs: bindings.defs,
        visible: visibleRowIds(section, query),
        changed: bindings.changed,
        revert: bindings.revert,
    };
    const sectionChanged = section != null ? changedCount(section, bindings.changed) : 0;

    return (
        <div className="flex h-full min-h-0 flex-col bg-background">
            <SurfaceToolbar
                title="Settings"
                actions={
                    <div className="flex w-[240px] items-center gap-2 rounded border border-border bg-surface-raised px-2.5 py-1.5">
                        <Search size={12} className="flex-none text-muted" />
                        <input
                            data-settings-search
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={searchFieldKeys(() => setQuery(""))}
                            placeholder="Search settings"
                            spellCheck={false}
                            className="min-w-0 flex-1 border-0 bg-transparent text-[12px] text-primary outline-none placeholder:text-muted"
                        />
                    </div>
                }
            />
            <div className="flex min-h-0 flex-1">
                <SectionIndex
                    groups={groupSections(visibleSections)}
                    selected={selected}
                    onSelect={setWanted}
                    changed={bindings.changed}
                />
                <div className="flex min-w-0 flex-1 flex-col">
                    {section == null ? (
                        <div className="flex h-full items-center justify-center text-[13px] text-muted">
                            No setting matches that.
                        </div>
                    ) : (
                        <>
                            <div className="flex flex-none items-start justify-between gap-5 border-b border-edge-faint px-[28px] pb-4 pt-5">
                                <div className="min-w-0">
                                    <div className="text-[19px] font-bold tracking-[-0.01em] text-primary">
                                        {section.name}
                                    </div>
                                    <div className="mt-[5px] max-w-[520px] text-[12.5px] leading-[1.5] text-secondary">
                                        {section.blurb}
                                    </div>
                                </div>
                                {section.id === "storage" ? (
                                    <StorageHeaderActions />
                                ) : sectionChanged > 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => bindings.resetSection(section)}
                                        className="flex-none cursor-pointer rounded border border-edge-mid px-[13px] py-[7px] text-[12px] font-semibold text-secondary transition-colors hover:border-edge-strong hover:text-primary"
                                    >
                                        Reset section
                                    </button>
                                ) : null}
                            </div>
                            <motion.div
                                key={section.id}
                                data-settings-section={section.id}
                                initial={reduce ? false : { opacity: 0 }}
                                animate={{ opacity: 1 }}
                                transition={{ duration: MOTION.durMicro, ease: MOTION.easeFluid }}
                                className="@container min-w-0 flex-1 overflow-y-auto px-[28px] pb-12 pt-2"
                            >
                                <RowCtx.Provider value={ctx}>
                                    <SectionBody
                                        id={section.id}
                                        model={model}
                                        runtime={flagRuntime}
                                        onRuntime={setFlagRuntime}
                                    />
                                </RowCtx.Provider>
                            </motion.div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

function SectionIndex({
    groups,
    selected,
    onSelect,
    changed,
}: {
    groups: { label: string; sections: SettingSectionDef[] }[];
    selected: string | null;
    onSelect: (id: string) => void;
    changed: ReadonlySet<string>;
}) {
    const storage = navSummary(useAtomValue(storageReportAtom));
    const pill = "flex-none rounded-sm px-1.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.06em]";
    return (
        <div className="flex w-[340px] flex-none flex-col border-r border-border">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-10 pt-3">
                {groups.map((g) => (
                    <div key={g.label} className="mb-3.5">
                        <div className="flex items-center gap-2.5 px-1 pb-2">
                            <span className={cn(REGION_LABEL, "text-accent-soft")}>{g.label}</span>
                            <span className="h-px flex-1 bg-edge-faint" />
                            <span className="font-mono text-[10.5px] text-muted">{g.sections.length}</span>
                        </div>
                        <div className="flex flex-col gap-[2px]">
                            {g.sections.map((s) => {
                                const on = s.id === selected;
                                const n = changedCount(s, changed);
                                const isStorage = s.id === "storage";
                                return (
                                    <button
                                        key={s.id}
                                        type="button"
                                        data-section={s.id}
                                        onClick={() => onSelect(s.id)}
                                        className={cn(
                                            "flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] border px-3 py-[8px] text-left transition-colors",
                                            on
                                                ? "border-accent bg-surface-hover"
                                                : "border-transparent hover:bg-surface-hover"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "min-w-0 flex-1 truncate text-[13px] font-semibold",
                                                on ? "text-primary" : "text-secondary"
                                            )}
                                        >
                                            {s.name}
                                        </span>
                                        {n > 0 ? (
                                            <span
                                                className={cn(
                                                    pill,
                                                    on ? "bg-accentbg text-accent" : "bg-accentbg/70 text-accent-soft"
                                                )}
                                            >
                                                {n} changed
                                            </span>
                                        ) : null}
                                        {isStorage && storage.pill != null ? (
                                            <span className={cn(pill, "bg-warning/12 text-warning")}>
                                                {storage.pill}
                                            </span>
                                        ) : null}
                                        <span className="flex-none font-mono text-[10.5px] text-muted">
                                            {isStorage ? storage.count : countLabel(s.rows.length)}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>
            <div className="flex flex-none flex-col gap-1.5 border-t border-edge-faint px-4 py-[11px]">
                <Legend scope="synced" text="synced — settings.json" />
                <Legend scope="local" text="this machine only" />
            </div>
        </div>
    );
}

function Legend({ scope, text }: { scope: "synced" | "local"; text: string }) {
    return (
        <div className="flex items-center gap-[7px] font-mono text-[10.5px] text-muted">
            <ScopeDot scope={scope} />
            {text}
        </div>
    );
}

function ScopeDot({ scope }: { scope: "synced" | "local" }) {
    return (
        <span
            className={cn("h-1.5 w-1.5 flex-none rounded-[2px]", scope === "synced" ? "bg-success" : "bg-ink-faint")}
        />
    );
}

// Labeled settings row. `stacked` drops the control onto its own full-width line for the controls that
// cannot sit in a right-hand slot (the theme grid, the flag list, the runtime radios). Every other row stacks
// the same way once the pane is narrower than w600 (the pane is the @container): its fixed-width fields would
// otherwise squeeze the text column to a word per line.
function SettingRow({ id, stacked, children }: { id: string; stacked?: boolean; children?: ReactNode }) {
    const ctx = useContext(RowCtx);
    const def = ctx.defs.get(id);
    if (def == null || (ctx.visible != null && !ctx.visible.has(id))) {
        return null;
    }
    const changed = ctx.changed.has(id);
    const header = (
        <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-semibold text-primary">{def.title}</span>
                {changed ? (
                    <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] text-accent">
                        <span className="h-[5px] w-[5px] rounded-full bg-accent" />
                        changed
                    </span>
                ) : null}
            </div>
            <div className="mt-[3px] max-w-[440px] text-[12px] leading-[1.5] text-muted">{def.desc}</div>
            {def.key != null ? (
                <div className="mt-1.5 flex items-center gap-[7px] font-mono text-[10.5px] text-muted">
                    {def.scope != null ? <ScopeDot scope={def.scope} /> : null}
                    {rowKeys(def).join(" · ")}
                </div>
            ) : null}
        </div>
    );
    const revert = changed ? (
        <button
            type="button"
            onClick={() => ctx.revert(id)}
            className="flex-none cursor-pointer text-[11.5px] font-semibold text-muted transition-colors hover:text-primary"
        >
            Revert
        </button>
    ) : null;

    if (stacked) {
        return (
            <div data-setting-row={id} className="border-b border-edge-faint py-[15px]">
                <div className="flex items-start justify-between gap-6">
                    {header}
                    {revert}
                </div>
                <div className="mt-3">{children}</div>
            </div>
        );
    }
    return (
        <div
            data-setting-row={id}
            className="flex items-center justify-between gap-6 border-b border-edge-faint py-[15px] @max-w600:flex-col @max-w600:items-stretch @max-w600:gap-3"
        >
            {header}
            <div className="flex flex-none flex-wrap items-center gap-2.5">
                {children}
                {revert}
            </div>
        </div>
    );
}

function Note({
    tone = "warning",
    testId,
    children,
}: {
    tone?: "warning" | "error";
    testId?: string;
    children: ReactNode;
}) {
    return (
        <div
            data-testid={testId}
            className={cn(
                "mt-4 flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3 text-[12.5px] leading-[1.55]",
                tone === "warning"
                    ? "border-warning/35 bg-warning/[0.08] text-warning-soft"
                    : "border-error/40 bg-error/[0.08] text-error"
            )}
        >
            {children}
        </div>
    );
}

function Mono({ children, warn }: { children: ReactNode; warn?: boolean }) {
    return <span className={cn("font-mono text-[12.5px]", warn ? "text-warning" : "text-secondary")}>{children}</span>;
}

export function Toggle({
    on,
    onToggle,
    label,
    disabled,
}: {
    on: boolean;
    onToggle: () => void;
    label: string;
    disabled?: boolean;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={label}
            disabled={disabled}
            onClick={onToggle}
            className={cn(
                "relative h-[23px] w-[42px] shrink-0 rounded-full transition-colors",
                disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer",
                on ? "bg-accent" : "bg-surface-selected"
            )}
        >
            <span
                className={cn(
                    "absolute top-[2px] h-[19px] w-[19px] rounded-full bg-white shadow-popover-line transition-all",
                    on ? "left-[21px]" : "left-[2px]"
                )}
            />
        </button>
    );
}

// Segmented pill group. Labels render in the UI font (matching the design).
function Segmented<T extends string>({
    options,
    value,
    onChange,
}: {
    options: { id: T; label: string }[];
    value: T;
    onChange: (id: T) => void;
}) {
    return (
        <div className="flex overflow-hidden rounded border border-edge-mid bg-surface-raised">
            {options.map((o, i) => (
                <button
                    key={o.id}
                    type="button"
                    onClick={() => onChange(o.id)}
                    className={cn(
                        "cursor-pointer whitespace-nowrap px-3 py-[6px] text-[11.5px] font-semibold transition-colors",
                        i > 0 && "border-l border-border",
                        value === o.id ? "bg-accentbg text-accent" : "text-secondary hover:text-primary"
                    )}
                >
                    {o.label}
                </button>
            ))}
        </div>
    );
}

// +/- stepper. onStep receives -1 or 1; the caller applies its own step size.
function Stepper({ value, onStep, ariaLabel }: { value: number; onStep: (dir: -1 | 1) => void; ariaLabel: string }) {
    return (
        <div className="flex items-center overflow-hidden rounded border border-edge-mid bg-surface-raised">
            <button
                type="button"
                aria-label={`Decrease ${ariaLabel}`}
                onClick={() => onStep(-1)}
                className="h-[28px] w-[28px] cursor-pointer border-r border-border text-[15px] font-semibold text-secondary hover:bg-surface-hover"
            >
                −
            </button>
            <div className="min-w-[52px] px-2 text-center font-mono text-[12px] text-primary">{value}</div>
            <button
                type="button"
                aria-label={`Increase ${ariaLabel}`}
                onClick={() => onStep(1)}
                className="h-[28px] w-[28px] cursor-pointer border-l border-border text-[15px] font-semibold text-secondary hover:bg-surface-hover"
            >
                +
            </button>
        </div>
    );
}

// A text field that commits on blur or Enter and abandons on Escape — the page's one commit model,
// minus a settings.json write per keystroke. The stored value only overwrites the draft when it moves
// on its own (a Revert, or another window's write), so committing never flashes the old text back.
function CommitText({
    value,
    placeholder,
    disabled,
    width = "w-[300px] max-w-full",
    onCommit,
    children,
}: {
    value: string;
    placeholder: string;
    disabled?: boolean;
    width?: string;
    onCommit: (v: string) => void;
    children?: ReactNode;
}) {
    const [draft, setDraft] = useState(value);
    const [gate] = useState(commitFieldGate);
    const external = useRef(value);
    useEffect(() => {
        if (value !== external.current) {
            external.current = value;
            setDraft(value);
        }
    }, [value]);
    const commit = () => {
        const next = draft.trim();
        external.current = next;
        if (next !== value) {
            onCommit(next);
        }
    };
    return (
        <div className={cn("relative", width)}>
            <input
                type="text"
                value={draft}
                placeholder={placeholder}
                disabled={disabled}
                spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => gate.blur() && commit()}
                onKeyDown={(e) => {
                    if (e.key === "Escape") {
                        setDraft(value);
                    }
                    if (gate.key(e.key)) {
                        e.currentTarget.blur();
                    }
                }}
                className={cn(
                    "w-full rounded border border-edge-mid bg-surface-raised py-[6px] pl-2.5 font-mono text-[12px] text-primary outline-none focus:border-accent-700",
                    children != null ? "pr-9" : "pr-2.5",
                    disabled && "cursor-not-allowed opacity-40"
                )}
            />
            {children}
        </div>
    );
}

// Write-only key field. There is nothing to sync down from, so it keeps its own draft and clears only
// once the key actually lands — a failed write leaves what you pasted in place.
function SecretInput({ placeholder, onCommit }: { placeholder: string; onCommit: (v: string) => Promise<boolean> }) {
    const [draft, setDraft] = useState("");
    const [gate] = useState(commitFieldGate);
    const commit = () => {
        const v = draft.trim();
        if (v === "") {
            return;
        }
        fireAndForget(async () => {
            if (await onCommit(v)) {
                setDraft("");
            }
        });
    };
    return (
        <input
            type="password"
            value={draft}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => gate.blur() && commit()}
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    setDraft("");
                }
                if (gate.key(e.key)) {
                    e.currentTarget.blur();
                }
            }}
            className="w-[300px] max-w-full rounded border border-edge-mid bg-surface-raised px-2.5 py-[6px] font-mono text-[12px] text-primary outline-none focus:border-accent-700"
        />
    );
}

function SectionBody({
    id,
    model,
    runtime,
    onRuntime,
}: {
    id: string;
    model: AgentsViewModel;
    runtime: Runtime;
    onRuntime: (r: Runtime) => void;
}) {
    switch (id) {
        case "appearance":
            return <AppearanceSection />;
        case "fonts":
            return <FontsSection />;
        case "general":
            return <GeneralSection />;
        case "remote":
            return <RemoteSection />;
        case "newagent":
            return <NewAgentSection runtime={runtime} onRuntime={onRuntime} />;
        case "claudeaccount":
            return <ClaudeAccountSection />;
        case "run":
            return <RunRouteSection />;
        case "terminal":
            return <TerminalSection />;
        case "memory":
            return <MemorySection />;
        case "headless":
            return <HeadlessAISection />;
        case "jira":
            return <JiraSection />;
        case "storage":
            return <StorageSection model={model} />;
        case "about":
            return <AboutSection />;
        default:
            return null;
    }
}

function AppearanceSection() {
    const [preset, setPreset] = useAtom(themePresetAtom);
    const [overrides, setOverrides] = useAtom(themeOverridesAtom);
    const palette = activePalette(preset);
    const setOverride = (role: OverrideRole, hex: string) => setOverrides((prev) => ({ ...prev, [role]: hex }));
    const accent = colorOf(palette, overrides, "accent");
    const statusRoles: OverrideRole[] = ["success", "warning", "error"];
    return (
        <div>
            <SettingRow id="appearance.theme" stacked>
                <div data-theme-presets className="grid grid-cols-3 gap-2.5">
                    {THEMES.map((t) => {
                        const on = t.id === preset;
                        return (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => setPreset(t.id)}
                                className={cn(
                                    "flex cursor-pointer items-center gap-2.5 rounded-[11px] border p-[10px] text-left transition-colors",
                                    on ? "border-accent-700 bg-surface-hover" : "border-border hover:border-edge-strong"
                                )}
                            >
                                <div className="grid flex-none grid-cols-2 gap-[3px]">
                                    <Swatch color={t.palette.bg} />
                                    <Swatch color={t.palette.surface} />
                                    <Swatch color={t.palette.accent} />
                                    <Swatch color={t.palette.success} />
                                </div>
                                <span
                                    className={cn(
                                        "min-w-0 flex-1 truncate text-[12.5px] font-semibold",
                                        on ? "text-primary" : "text-secondary"
                                    )}
                                >
                                    {t.name}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </SettingRow>

            <SettingRow id="appearance.accent">
                <div className="flex items-center gap-[7px]">
                    {ACCENT_SWATCHES.map((hex) => (
                        <button
                            key={hex}
                            type="button"
                            title={hex}
                            onClick={() => setOverride("accent", hex)}
                            className="h-[22px] w-[22px] cursor-pointer rounded-sm border-2 p-0"
                            style={{
                                background: hex,
                                borderColor:
                                    hex.toLowerCase() === accent.toLowerCase() ? "var(--color-primary)" : "transparent",
                            }}
                        />
                    ))}
                    <label
                        title="Custom hex"
                        className="relative flex h-[22px] w-[22px] flex-none cursor-pointer items-center justify-center overflow-hidden rounded-sm border border-edge-mid"
                    >
                        <span className="pointer-events-none absolute font-mono text-[12px] font-bold text-muted">
                            +
                        </span>
                        <input
                            type="color"
                            value={accent}
                            onChange={(e) => setOverride("accent", e.target.value)}
                            className="h-[36px] w-[36px] cursor-pointer opacity-0"
                        />
                    </label>
                </div>
            </SettingRow>

            {statusRoles.map((role) => {
                const hex = colorOf(palette, overrides, role);
                return (
                    <SettingRow key={role} id={`appearance.${role}`}>
                        <div className="flex items-center gap-[9px]">
                            <span className="font-mono text-[11px] text-muted">{hex}</span>
                            <label className="block h-[24px] w-[34px] cursor-pointer overflow-hidden rounded border border-edge-mid">
                                <input
                                    type="color"
                                    value={hex}
                                    onChange={(e) => setOverride(role, e.target.value)}
                                    className="m-[-5px] h-[34px] w-[44px] cursor-pointer"
                                />
                            </label>
                        </div>
                    </SettingRow>
                );
            })}
        </div>
    );
}

function Swatch({ color }: { color: string }) {
    return <span className="h-[13px] w-[13px] rounded-[4px]" style={{ background: color }} />;
}

// Interface (--font-sans) and Code (--font-mono) are cockpit CSS-var overrides; Terminal is the backend
// term:fontfamily config key.
function FontsSection() {
    const [sans, setSans] = useAtom(fontSansAtom);
    const [mono, setMono] = useAtom(fontMonoAtom);
    const termFont = termFontId((useAtomValue(getSettingsKeyAtom("term:fontfamily")) as string) ?? "");
    const shippedTermFont = useAtomValue(defaultSettingsAtom)?.["term:fontfamily"] as string | undefined;
    const sansOpts = SANS_FONTS.map((f) => ({ id: f.id, label: f.label }));
    const monoOpts = MONO_FONTS.map((f) => ({ id: f.id, label: f.label }));
    return (
        <div>
            <SettingRow id="fonts.sans">
                <Segmented options={sansOpts} value={sans} onChange={setSans} />
            </SettingRow>
            <SettingRow id="fonts.mono">
                <Segmented options={monoOpts} value={mono} onChange={setMono} />
            </SettingRow>
            <SettingRow id="fonts.term">
                <Segmented
                    options={monoOpts}
                    value={termFont}
                    onChange={(id) => writeConfig({ "term:fontfamily": termFontPatch(id, shippedTermFont) })}
                />
            </SettingRow>
        </div>
    );
}

function GeneralSection() {
    const [storedStartup, setStartup] = useAtom(startupSurfaceAtom);
    const startup = coerceStartupSurface(storedStartup);
    const [railVisible, setRailVisible] = useAtom(railVisibleAtom);
    const [viewDefault, setViewDefault] = useAtom(defaultViewModeAtom);
    const options = startupSurfaceOptions();
    return (
        <div>
            {/* stacked: the startup choices are a full-width grid — as a right-hand segmented group they
                would push the row past the pane on a narrow window. */}
            <SettingRow id="general.startup" stacked>
                <div
                    className="grid overflow-hidden rounded border border-edge-mid bg-surface-raised"
                    style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
                >
                    {options.map((k, i) => (
                        <button
                            key={k}
                            type="button"
                            onClick={() => setStartup(k)}
                            className={cn(
                                "cursor-pointer whitespace-nowrap px-2 py-[8px] text-[12px] font-semibold transition-colors",
                                i > 0 && "border-l border-border",
                                startup === k ? "bg-accentbg text-accent" : "text-secondary hover:text-primary"
                            )}
                        >
                            {LABEL[k] ?? k}
                        </button>
                    ))}
                </div>
            </SettingRow>
            <SettingRow id="general.rail">
                <Toggle
                    on={railVisible}
                    onToggle={() => setRailVisible((v) => !v)}
                    label="Show details rail by default"
                />
            </SettingRow>
            <SettingRow id="general.view">
                <Segmented<ViewMode> options={VIEW_MODE_OPTIONS} value={viewDefault} onChange={setViewDefault} />
            </SettingRow>
        </div>
    );
}

const VIEW_MODE_OPTIONS: { id: ViewMode; label: string }[] = [
    { id: "rendered", label: "Rendered" },
    { id: "terminal", label: "Terminal" },
];

// the status comes from the app bar's remote:status subscription; a switch change lands there too
function RemoteSection() {
    const status = useAtomValue(remoteStatusAtom);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const sw = remoteSwitch(status);
    const lines = remoteStatusLines(status);
    const toggle = () =>
        fireAndForget(async () => {
            setError(null);
            setBusy(true);
            try {
                await setRemoteOn(!sw.on);
            } catch (e) {
                setError(String(e));
            } finally {
                setBusy(false);
            }
        });
    const save = async (field: RemoteSetupField, value: string): Promise<boolean> => {
        setError(null);
        const patch = remoteSetupPatch(field, value);
        if ("error" in patch) {
            setError(patch.error);
            return false;
        }
        setBusy(true);
        try {
            await saveRemoteSetup(patch);
            return true;
        } catch (e) {
            setError(String(e));
            return false;
        } finally {
            setBusy(false);
        }
    };
    const field = (id: Exclude<RemoteSetupField, "tunneltoken">, value: string, placeholder: string) => (
        <SettingRow id={`remote.${id}`}>
            <CommitText
                value={value}
                placeholder={placeholder}
                disabled={busy}
                onCommit={(v) => fireAndForget(() => save(id, v))}
            />
        </SettingRow>
    );
    const tokenStored = status != null && !(status.missing ?? []).includes("tunneltoken");
    return (
        <div>
            <SettingRow id="remote.mode">
                <Toggle on={sw.on} onToggle={toggle} label="Remote mode" disabled={!sw.enabled || busy} />
            </SettingRow>
            {sw.note ? (
                <Note testId="remote-switch-note">
                    <span className="font-mono">{sw.note}</span>
                </Note>
            ) : null}
            {error ? (
                <Note tone="error" testId="remote-error">
                    {error}
                </Note>
            ) : null}
            <SettingRow id="remote.status" stacked>
                <div role="status" aria-live="polite" className="flex flex-col gap-1 font-mono text-[12px]">
                    {lines.map((l) => (
                        <div key={l.id} data-remote-line={l.id} className={l.error ? "text-error" : "text-secondary"}>
                            {l.text}
                        </div>
                    ))}
                </div>
            </SettingRow>
            <SettingRow id="remote.tunneltoken">
                <SecretInput
                    placeholder={tokenStored ? "Stored. Paste a new one to replace it" : "Paste the tunnel token"}
                    onCommit={(v) => save("tunneltoken", v)}
                />
            </SettingRow>
            {field("hostname", status?.hostname ?? "", "arc.example.com")}
            {field("port", String(status?.port ?? ""), "")}
            {field("team", status?.team ?? "", "acme")}
            {field("aud", status?.aud ?? "", "Access application AUD tag")}
            {field("email", status?.email ?? "", "you@example.com")}
        </div>
    );
}

function NewAgentSection({ runtime: picked, onRuntime }: { runtime: Runtime; onRuntime: (r: Runtime) => void }) {
    const [flags, setFlags] = useAtom(naFlagsAtom);
    const [remember, setRemember] = useAtom(naRememberFlagsAtom);
    const runtime = shownFlagRuntime(picked, useContext(RowCtx).visible);
    const catalog = RUNTIME_FLAGS[runtime];
    const runtimeFlags = flags[runtime] ?? {};
    const setFlag = (id: string, on: boolean) =>
        setFlags((prev) => ({ ...prev, [runtime]: { ...prev[runtime], [id]: on } }));
    return (
        <div>
            <SettingRow id="newagent.remember">
                <Toggle on={remember} onToggle={() => setRemember((v) => !v)} label="Remember flags" />
            </SettingRow>
            <SettingRow id="newagent.runtime">
                <Segmented
                    options={FLAG_RUNTIMES.map((r) => ({ id: r.id, label: r.name }))}
                    value={runtime}
                    onChange={onRuntime}
                />
            </SettingRow>
            {catalog.length === 0 ? (
                <div className="py-4 text-[12px] text-muted">
                    {FLAG_RUNTIMES.find((r) => r.id === runtime)?.name} takes no launch flags.
                </div>
            ) : (
                catalog.map((f) => {
                    const on = !!runtimeFlags[f.id];
                    return (
                        <SettingRow key={f.id} id={flagRowId(runtime, f.id)}>
                            <Toggle on={on} onToggle={() => setFlag(f.id, !on)} label={f.flag} />
                        </SettingRow>
                    );
                })
            )}
        </div>
    );
}

const ACCOUNT_BUTTON = "flex-none rounded border px-[13px] py-[7px] text-[12px] font-semibold transition-colors";
const ACCOUNT_BUTTON_ON = "cursor-pointer border-edge-mid text-secondary hover:border-edge-strong hover:text-primary";

// Opening the section lists, and listing captures the live login, so a /login made in any claude session
// shows up here without a separate step.
function ClaudeAccountSection() {
    const [data, setData] = useState<ClaudeAccountsRtnData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [switched, setSwitched] = useState<string | null>(null);
    const [noNew, setNoNew] = useState(false);
    const [keyDraft, setKeyDraft] = useState("");
    const [saving, setSaving] = useState(false);
    const list = async (): Promise<ClaudeAccountsRtnData | null> => {
        try {
            const d = await RpcApi.ClaudeAccountsCommand(TabRpcClient);
            setData(d);
            syncClaudeApiKeyActive(d);
            return d;
        } catch (e) {
            setError(String(e));
            return null;
        }
    };
    useEffect(() => {
        fireAndForget(list);
    }, []);
    // every action clears the previous action's notes, runs, then re-lists whether it worked or not
    const act = (fn: () => Promise<void>) =>
        fireAndForget(async () => {
            setError(null);
            setNoNew(false);
            setSwitched(null);
            try {
                await fn();
            } catch (e) {
                setError(String(e));
            }
            await list();
        });
    const check = () =>
        fireAndForget(async () => {
            const before = data?.accounts?.length ?? 0;
            setError(null);
            setNoNew(false);
            const d = await list();
            if (d != null) {
                setNoNew(noNewLogin(before, d));
            }
        });
    const switchTo = (row: ClaudeAccountRow) =>
        act(async () => {
            await RpcApi.ClaudeAccountSwitchCommand(TabRpcClient, { accountuuid: row.uuid });
            // the saved usage donut belongs to the previous account; switching back from the API key to the
            // login underneath keeps it
            if (!row.live) {
                forgetRateLimit("claude");
            }
            setSwitched(switchedStatusLine(row.email));
        });
    const remove = (row: ClaudeAccountRow) =>
        act(() => RpcApi.ClaudeAccountRemoveCommand(TabRpcClient, { accountuuid: row.uuid }));
    const switchToApiKey = () =>
        act(async () => {
            await RpcApi.ClaudeApiKeySwitchCommand(TabRpcClient);
            setSwitched(CLAUDE_APIKEY_SWITCHED);
        });
    const removeApiKey = () => act(() => RpcApi.ClaudeApiKeyRemoveCommand(TabRpcClient));
    const saveApiKey = () =>
        act(async () => {
            setSaving(true);
            try {
                await RpcApi.ClaudeApiKeySaveCommand(
                    TabRpcClient,
                    { key: keyDraft },
                    { timeout: CLAUDE_APIKEY_SAVE_TIMEOUT_MS }
                );
                setKeyDraft("");
            } finally {
                setSaving(false);
            }
        });
    const view = claudeAccountView(data, Date.now());
    const apiKeyItem =
        view.apiKey != null ? (
            <ClaudeApiKeyItem row={view.apiKey} onSwitch={switchToApiKey} onRemove={removeApiKey} />
        ) : null;
    const canSave = keyDraft.trim() !== "" && !saving;
    return (
        <div>
            <SettingRow id="claudeaccount.accounts" stacked>
                {view.showNoLogin ? <Note testId="claude-account-nologin">{CLAUDE_ACCOUNT_NO_LOGIN}</Note> : null}
                <div className={cn("flex flex-col gap-1.5", view.showNoLogin && "mt-3")}>
                    {view.apiKeyFirst ? apiKeyItem : null}
                    {view.rows.map((row) => (
                        <ClaudeAccountItem
                            key={row.uuid}
                            row={row}
                            onSwitch={() => switchTo(row)}
                            onRemove={() => remove(row)}
                        />
                    ))}
                    {view.apiKeyFirst ? null : apiKeyItem}
                </div>
                {switched != null ? (
                    <div role="status" className="mt-2.5 flex items-start gap-2 text-[12px] leading-[1.5] text-ink-mid">
                        <Check size={14} strokeWidth={2.2} aria-hidden className="mt-0.5 flex-none text-success" />
                        <span>{switched}</span>
                    </div>
                ) : null}
                {view.showHint ? (
                    <div data-testid="claude-account-hint" className="mt-2.5 text-[12px] leading-[1.5] text-muted">
                        {CLAUDE_ACCOUNT_HINT}
                    </div>
                ) : null}
                {error ? (
                    <div role="alert">
                        <Note tone="error" testId="claude-account-error">
                            {error}
                        </Note>
                    </div>
                ) : null}
            </SettingRow>
            <SettingRow id="claudeaccount.add">
                {noNew ? (
                    <span data-testid="claude-account-nonew" role="status" className="text-[12px] text-muted">
                        {CLAUDE_ACCOUNT_NO_NEW}
                    </span>
                ) : null}
                <button
                    type="button"
                    data-testid="claude-account-check"
                    onClick={check}
                    className={cn(ACCOUNT_BUTTON, ACCOUNT_BUTTON_ON)}
                >
                    Check now
                </button>
            </SettingRow>
            <SettingRow id="claudeaccount.apikey">
                <input
                    type="password"
                    data-testid="claude-apikey-input"
                    aria-label="Anthropic API key"
                    value={keyDraft}
                    placeholder="sk-ant-…"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setKeyDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" && canSave) {
                            saveApiKey();
                        }
                    }}
                    className="w-[300px] max-w-full rounded border border-edge-mid bg-surface-raised px-2.5 py-[6px] font-mono text-[12px] text-primary outline-none focus:border-accent-700"
                />
                <button
                    type="button"
                    data-testid="claude-apikey-save"
                    disabled={!canSave}
                    onClick={saveApiKey}
                    className={cn(
                        ACCOUNT_BUTTON,
                        canSave ? ACCOUNT_BUTTON_ON : "cursor-not-allowed border-edge-faint text-ink-faint"
                    )}
                >
                    {saving ? "Checking…" : "Save"}
                </button>
            </SettingRow>
        </div>
    );
}

// The shell an account row and the API key row share: avatar, two lines, then Active or Remove and Switch in
// a fixed-width slot so the buttons line up across rows.
function ClaudeLoginRow({
    testId,
    buttonIdPrefix,
    attrs,
    active,
    avatar,
    title,
    sub,
    removable,
    switchable,
    removeLabel,
    onSwitch,
    onRemove,
}: {
    testId: string;
    buttonIdPrefix: string;
    attrs?: Record<string, string>;
    active: boolean;
    avatar: ReactNode;
    title: string;
    sub: ReactNode;
    removable: boolean;
    switchable: boolean;
    removeLabel: string;
    onSwitch: () => void;
    onRemove: () => void;
}) {
    return (
        <div
            data-testid={testId}
            {...attrs}
            data-active={active ? "" : undefined}
            className={cn(
                "flex items-center gap-3 rounded-[10px] border px-4 py-[11px]",
                active ? "border-edge-strong bg-surface-selected" : "border-edge-mid bg-surface-raised"
            )}
        >
            <span
                className={cn(
                    "flex h-[30px] w-[30px] flex-none items-center justify-center rounded-full border text-[13px] font-bold",
                    active
                        ? "border-rt-claude-line bg-rt-claude-soft text-rt-claude"
                        : "border-edge-mid bg-surface-hover text-ink-mid"
                )}
            >
                {avatar}
            </span>
            <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-semibold text-primary">{title}</div>
                {sub}
            </div>
            <div className="flex w-[150px] flex-none items-center justify-end gap-2.5">
                {active ? (
                    <span className="flex items-center gap-[7px] py-[7px] text-[12px] font-semibold text-success">
                        <span className="h-[7px] w-[7px] rounded-full bg-success" />
                        Active
                    </span>
                ) : (
                    <>
                        {removable ? (
                            <button
                                type="button"
                                data-testid={`${buttonIdPrefix}-remove`}
                                aria-label={removeLabel}
                                onClick={onRemove}
                                className="cursor-pointer px-0.5 py-[7px] text-[11.5px] font-semibold text-muted transition-colors hover:text-primary"
                            >
                                Remove
                            </button>
                        ) : null}
                        <button
                            type="button"
                            data-testid={`${buttonIdPrefix}-switch`}
                            disabled={!switchable}
                            onClick={onSwitch}
                            className={cn(
                                ACCOUNT_BUTTON,
                                switchable ? ACCOUNT_BUTTON_ON : "cursor-not-allowed border-edge-faint text-ink-faint"
                            )}
                        >
                            Switch
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

const LOGIN_META = "mt-0.5 truncate font-mono text-[11px] text-ink-mid";

function ClaudeAccountItem({
    row,
    onSwitch,
    onRemove,
}: {
    row: ClaudeAccountRow;
    onSwitch: () => void;
    onRemove: () => void;
}) {
    return (
        <ClaudeLoginRow
            testId="claude-account-row"
            buttonIdPrefix="claude-account"
            attrs={{ "data-account-uuid": row.uuid }}
            active={row.active}
            avatar={row.initial}
            title={row.email}
            sub={
                row.expired ? (
                    <div
                        data-testid="claude-account-expired"
                        className="mt-[3px] flex items-center gap-1.5 text-[12px] text-warning"
                    >
                        <span className="h-1.5 w-1.5 flex-none rounded-full bg-warning" />
                        {CLAUDE_ACCOUNT_EXPIRED_LINE}
                    </div>
                ) : (
                    <div className={LOGIN_META}>{row.meta}</div>
                )
            }
            removable={row.removable}
            switchable={row.switchable}
            removeLabel={`Remove ${row.email}`}
            onSwitch={onSwitch}
            onRemove={onRemove}
        />
    );
}

function ClaudeApiKeyItem({
    row,
    onSwitch,
    onRemove,
}: {
    row: ClaudeApiKeyRow;
    onSwitch: () => void;
    onRemove: () => void;
}) {
    return (
        <ClaudeLoginRow
            testId="claude-apikey-row"
            buttonIdPrefix="claude-apikey"
            active={row.active}
            avatar={<KeyRound size={14} strokeWidth={2} aria-hidden />}
            title={row.label}
            sub={<div className={LOGIN_META}>{row.meta}</div>}
            removable={!row.active}
            switchable={!row.active}
            removeLabel="Remove the API key"
            onSwitch={onSwitch}
            onRemove={onRemove}
        />
    );
}

function RunRouteSection() {
    const preference = useAtomValue(harnessPreferenceAtom);
    const planSkillRaw = useAtomValue(getSettingsKeyAtom("run:planskill")) as string | undefined;
    // the backend maps an empty or unknown value to the shipped default, plan
    const planSkill = planSkillRaw === "writing-plans" ? "writing-plans" : "plan";
    return (
        <div>
            <SettingRow id="run.route">
                <RoutePicker
                    value={preference.route}
                    canInherit={false}
                    onChange={(route) => route && setPreferredRoute(route)}
                />
            </SettingRow>
            <SettingRow id="run.planskill">
                <Segmented
                    options={[
                        { id: "plan", label: "arc:plan" },
                        { id: "writing-plans", label: "writing-plans" },
                    ]}
                    value={planSkill}
                    onChange={(v) => writeConfig({ "run:planskill": v })}
                />
            </SettingRow>
            {preference.error ? <Note tone="error">{preference.error}</Note> : null}
        </div>
    );
}

function TerminalSection() {
    const fontSize = (useAtomValue(getSettingsKeyAtom("term:fontsize")) as number) ?? 12;
    const scrollback = termScrollback(useAtomValue(getSettingsKeyAtom("term:scrollback")) as number);
    const cursorRaw = (useAtomValue(getSettingsKeyAtom("term:cursor")) as string) ?? "block";
    const cursorBlink = (useAtomValue(getSettingsKeyAtom("term:cursorblink")) as boolean) ?? false;
    const copyOnSelect = (useAtomValue(getSettingsKeyAtom("term:copyonselect")) as boolean) ?? false;

    const cursor = cursorRaw === "bar" || cursorRaw === "underline" ? cursorRaw : "block";

    const stepFontSize = (dir: -1 | 1) => {
        const next = coerceFontSize(String(fontSize + dir));
        if (next != null && next !== fontSize) writeConfig({ "term:fontsize": next });
    };
    const stepScrollback = (dir: -1 | 1) => {
        const next = coerceScrollback(String(Math.max(100, scrollback + dir * 250)));
        if (next != null && next !== scrollback) writeConfig({ "term:scrollback": next });
    };

    return (
        <div>
            <SettingRow id="terminal.fontsize">
                <Stepper value={fontSize} onStep={stepFontSize} ariaLabel="font size" />
            </SettingRow>
            <SettingRow id="terminal.cursor">
                <Segmented
                    options={[
                        { id: "block", label: "Block" },
                        { id: "bar", label: "Bar" },
                        { id: "underline", label: "Underline" },
                    ]}
                    value={cursor}
                    onChange={(v) => writeConfig({ "term:cursor": v })}
                />
            </SettingRow>
            <SettingRow id="terminal.cursorblink">
                <Toggle
                    on={cursorBlink}
                    onToggle={() => writeConfig({ "term:cursorblink": !cursorBlink })}
                    label="Cursor blink"
                />
            </SettingRow>
            <SettingRow id="terminal.scrollback">
                <Stepper value={scrollback} onStep={stepScrollback} ariaLabel="scrollback" />
            </SettingRow>
            <SettingRow id="terminal.copyonselect">
                <Toggle
                    on={copyOnSelect}
                    onToggle={() => writeConfig({ "term:copyonselect": !copyOnSelect })}
                    label="Copy on select"
                />
            </SettingRow>
        </div>
    );
}

// a waited sync runs a pull and a push; the 5 s default rpc timeout would give up on it mid-run
const VAULT_SYNC_TIMEOUT_MS = 120_000;

// the check stays mounted so turning `done` draws it rather than showing it already drawn
function VaultSyncIcon({ mode, enabled }: { mode: VaultSyncMode; enabled: boolean }) {
    return (
        <>
            {mode === "syncing" ? (
                <RefreshCw size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />
            ) : null}
            {mode === "failed" ? <TriangleAlert size={12} aria-hidden className="text-error" /> : null}
            {mode === "idle" && enabled ? <RefreshCw size={12} aria-hidden /> : null}
            <DrawCheck done={mode === "synced"} className="text-success" />
        </>
    );
}

function MemorySection() {
    const stored = (useAtomValue(getSettingsKeyAtom("memory:vaultpath")) as string) ?? "";
    const [error, setError] = useState<string | null>(null);
    const [status, setStatus] = useState<VaultStatusRtnData | null>(null);
    const [remoteError, setRemoteError] = useState<string | null>(null);
    const [clicking, setClicking] = useState(false);
    const [outcome, setOutcome] = useState<VaultSyncOutcome | null>(null);
    useEffect(() => {
        if (outcome == null) {
            return;
        }
        const t = setTimeout(() => setOutcome(null), VAULT_SYNC_OUTCOME_HOLD_MS);
        return () => clearTimeout(t);
    }, [outcome]);
    const reloadStatus = async (): Promise<VaultStatusRtnData | null> => {
        try {
            const s = await RpcApi.VaultStatusCommand(TabRpcClient);
            setStatus(s);
            return s;
        } catch (e) {
            setRemoteError(String(e));
            return null;
        }
    };
    const loadStatus = () => fireAndForget(reloadStatus);
    // a new vault path is a different vault, with its own remote and last sync
    useEffect(() => {
        loadStatus();
    }, [stored]);
    const pollMs = vaultStatusPollMs(status, clicking);
    useEffect(() => {
        if (pollMs == null) {
            return;
        }
        const t = setTimeout(loadStatus, pollMs);
        return () => clearTimeout(t);
    }, [status, pollMs]);
    const setRemote = (url: string) =>
        fireAndForget(async () => {
            setRemoteError(null);
            try {
                await RpcApi.VaultSetRemoteCommand(TabRpcClient, { url: url.trim() });
            } catch (e) {
                setRemoteError(String(e));
            }
            loadStatus();
        });
    const syncNow = () =>
        fireAndForget(async () => {
            setRemoteError(null);
            setOutcome(null);
            setClicking(true);
            try {
                await RpcApi.VaultSyncCommand(TabRpcClient, { wait: true }, { timeout: VAULT_SYNC_TIMEOUT_MS });
                setOutcome(vaultSyncOutcome(await reloadStatus()));
            } catch (e) {
                const note = vaultSyncFailureNote(String(e), await reloadStatus());
                if (note != null) {
                    setRemoteError(note);
                }
                setOutcome("failed");
            } finally {
                setClicking(false);
            }
        });
    // a click shows as running before the reloaded status can say so
    const shown = clicking && status != null ? { ...status, running: true } : status;
    const statusLine = vaultStatusLine(shown);
    const syncButton = vaultSyncButton(status, clicking, outcome);
    // validate before persisting: an empty path clears the override (falls back to the default vault),
    // otherwise the folder must exist and be a directory. reuses FileInfoCommand (bare local path, ~
    // expanded by the backend) instead of a dedicated RPC — mirrors the New Project picker's stat check.
    const commit = (path: string) =>
        fireAndForget(async () => {
            setError(null);
            if (path !== "") {
                try {
                    const info = await RpcApi.FileInfoCommand(TabRpcClient, { info: { path } });
                    const err = vaultPathError(info);
                    if (err) {
                        setError(err);
                        return;
                    }
                } catch (e) {
                    setError(String(e));
                    return;
                }
            }
            writeConfig({ "memory:vaultpath": path });
        });
    // native OS folder picker (Tauri dialog plugin), mirroring newprojectmodal's browse. dynamic import
    // keeps non-Tauri contexts (preview, vitest) clean.
    const browse = () =>
        fireAndForget(async () => {
            try {
                const { open } = await import("@tauri-apps/plugin-dialog");
                const picked = await open({ directory: true, multiple: false, title: "Select vault folder" });
                if (typeof picked === "string" && picked) {
                    commit(picked);
                }
            } catch (e) {
                console.error("vault folder picker failed", e);
            }
        });
    return (
        <div>
            <SettingRow id="memory.vaultpath">
                <CommitText value={stored} placeholder="~/vault" onCommit={commit}>
                    <button
                        type="button"
                        onClick={browse}
                        title="Browse for folder"
                        aria-label="Browse for folder"
                        className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-hover hover:text-primary"
                    >
                        <Folder size={14} />
                    </button>
                </CommitText>
            </SettingRow>
            {error ? <Note tone="error">{error}</Note> : null}
            <SettingRow id="memory.remote">
                <CommitText value={status?.remoteurl ?? ""} placeholder="git@host:you/vault.git" onCommit={setRemote} />
                {/* a failed click nudges the button it came from (moment 13); a success draws its check (16) */}
                <motion.button
                    type="button"
                    data-testid="vault-sync-now"
                    disabled={!syncButton.enabled}
                    onClick={syncNow}
                    variants={errorNudge}
                    initial={false}
                    animate={syncButton.mode === "failed" ? "animate" : "initial"}
                    className={cn(
                        "flex w-[96px] flex-none items-center justify-center gap-1.5 rounded border py-[7px] text-[12px] font-semibold transition-colors",
                        syncButton.mode === "syncing"
                            ? "cursor-default border-edge-mid text-ink-mid"
                            : syncButton.enabled
                              ? cn(
                                    "cursor-pointer border-edge-mid hover:border-edge-strong hover:text-primary",
                                    syncButton.mode === "synced" ? "text-success-soft" : "text-secondary"
                                )
                              : "cursor-not-allowed border-edge-faint text-ink-faint"
                    )}
                >
                    <VaultSyncIcon mode={syncButton.mode} enabled={syncButton.enabled} />
                    {syncButton.label}
                </motion.button>
            </SettingRow>
            {remoteError ? (
                <Note tone="error" testId="vault-sync-error">
                    {remoteError}
                </Note>
            ) : null}
            {statusLine ? (
                <div
                    data-testid="vault-sync-status"
                    role="status"
                    aria-live="polite"
                    className={cn(
                        "px-1 pb-2 font-mono text-[11.5px]",
                        shown?.lasterror && !shown.running ? "text-error" : "text-muted"
                    )}
                >
                    {statusLine}
                </div>
            ) : null}
        </div>
    );
}

function HeadlessAISection() {
    const runtime = (useAtomValue(getSettingsKeyAtom("headless:runtime")) as string) ?? "";
    const cheapModel = (useAtomValue(getSettingsKeyAtom("headless:openroutercheapmodel")) as string) ?? "";

    const [hasKey, setHasKey] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [harnesses, setHarnesses] = useState<HarnessInfo[]>([]);
    useEffect(() => {
        fireAndForget(async () => {
            try {
                const names = await RpcApi.GetSecretsNamesCommand(TabRpcClient);
                setHasKey((names ?? []).includes(OPENROUTER_SECRET_NAME));
            } catch (_) {
                // best-effort probe; the key warning below simply stays "missing" on failure
            }
        });
        fireAndForget(async () => {
            try {
                const rtn = await RpcApi.ListHarnessesCommand(TabRpcClient);
                setHarnesses(rtn?.harnesses ?? []);
            } catch (_) {
                // best-effort probe; a failed catalog leaves the selector with openrouter only
            }
        });
    }, []);

    // Write-only in both directions: the UI can ask whether a key exists, never what it is.
    const saveKey = async (key: string): Promise<boolean> => {
        setError(null);
        try {
            await RpcApi.SetSecretsCommand(TabRpcClient, { [OPENROUTER_SECRET_NAME]: key });
            setHasKey(true);
            return true;
        } catch (e) {
            setError(String(e));
            return false;
        }
    };

    // A null value deletes the secret (wshserver_secrets takes map[string]*string). The generated client
    // types values as string, so expressing "delete" needs the cast.
    const clearKey = () =>
        fireAndForget(async () => {
            setError(null);
            try {
                await RpcApi.SetSecretsCommand(TabRpcClient, { [OPENROUTER_SECRET_NAME]: null } as unknown as Record<
                    string,
                    string
                >);
                setHasKey(false);
            } catch (e) {
                setError(String(e));
            }
        });

    // empty setting means openrouter (the backend default); only openrouter reads the model keys.
    const isOpenRouter = runtime === "" || runtime === "openrouter";
    const effectiveRuntime = isOpenRouter ? "openrouter" : runtime;

    const harnessRows = harnessPickerItems(harnesses, effectiveRuntime, "consult");
    const options = [
        {
            id: "openrouter",
            label: "OpenRouter",
            mono: "openrouter",
            selectable: true,
            isDefault: true,
            notInstalled: false,
        },
        ...harnessRows.map((h) => ({
            id: h.runtime,
            label: h.label,
            mono: h.runtime,
            selectable: h.selectable,
            isDefault: false,
            notInstalled: h.unavailableReason === "not-installed",
        })),
    ];

    const modelRow = (id: string, value: string, placeholder: string, key: string) => (
        <SettingRow id={id}>
            {!isOpenRouter ? (
                <span className="font-mono text-[10.5px] tracking-[0.02em] text-muted">openrouter only</span>
            ) : null}
            <CommitText
                value={value}
                placeholder={placeholder}
                disabled={!isOpenRouter}
                onCommit={(v) => writeConfig({ [key]: v })}
            />
        </SettingRow>
    );

    return (
        <div>
            {/* stacked: the runtime list carries an install/key status per option, which does not fit a
                right-hand control slot. */}
            <SettingRow id="headless.runtime" stacked>
                <div role="radiogroup" aria-label="headless runtime" className="flex flex-col gap-1.5">
                    {options.map((o) => {
                        const on = o.id === effectiveRuntime;
                        return (
                            <button
                                key={o.id}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                disabled={!o.selectable}
                                onClick={() => writeConfig({ "headless:runtime": o.id })}
                                className={cn(
                                    "flex w-full cursor-pointer items-center gap-2.5 rounded-[11px] border p-[10px] text-left transition-colors",
                                    on
                                        ? "border-accent-700 bg-surface-hover"
                                        : "border-border hover:border-edge-strong",
                                    !o.selectable && "cursor-not-allowed opacity-55 hover:border-border"
                                )}
                            >
                                <span
                                    className={cn(
                                        "flex h-4 w-4 flex-none items-center justify-center rounded-full border-2 transition-colors",
                                        on ? "border-accent" : "border-edge-strong"
                                    )}
                                >
                                    {on ? <span className="h-2 w-2 rounded-full bg-accent" /> : null}
                                </span>
                                <span
                                    className={cn(
                                        "min-w-0 flex-1 truncate text-[13px] font-semibold",
                                        on ? "text-primary" : "text-secondary"
                                    )}
                                >
                                    {o.label}
                                </span>
                                <span className="font-mono text-[10.5px] font-normal tracking-[0.02em] text-muted">
                                    {o.mono}
                                </span>
                                <span
                                    className={cn(
                                        "flex flex-none items-center gap-1.5 text-[11px] font-semibold",
                                        o.isDefault
                                            ? hasKey
                                                ? "text-accent-soft"
                                                : "text-warning-soft"
                                            : o.notInstalled
                                              ? "text-muted"
                                              : "text-success-soft"
                                    )}
                                >
                                    <span
                                        className={cn(
                                            "h-1.5 w-1.5 rounded-full",
                                            o.isDefault
                                                ? hasKey
                                                    ? "bg-accent"
                                                    : "bg-warning"
                                                : o.notInstalled
                                                  ? "bg-ink-faint"
                                                  : "bg-success"
                                        )}
                                    />
                                    {o.isDefault
                                        ? hasKey
                                            ? "default · key stored"
                                            : "default · key missing"
                                        : o.notInstalled
                                          ? "not installed"
                                          : "installed"}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </SettingRow>
            <SettingRow id="headless.apikey">
                <span className={cn("text-[12px] font-semibold", hasKey ? "text-success-soft" : "text-muted")}>
                    {hasKey ? "A key is stored." : "No key stored."}
                </span>
                <SecretInput
                    placeholder={hasKey ? "••••••••  (enter a new key to replace)" : "sk-or-…"}
                    onCommit={saveKey}
                />
                {hasKey ? (
                    <button
                        type="button"
                        onClick={clearKey}
                        className="flex-none cursor-pointer rounded border border-edge-mid px-3 py-[6px] text-[12px] font-semibold text-secondary transition-colors hover:border-error/50 hover:text-error"
                    >
                        Clear
                    </button>
                ) : null}
            </SettingRow>
            {modelRow("headless.cheap", cheapModel, "deepseek/deepseek-v4-flash", "headless:openroutercheapmodel")}
            {isOpenRouter && !hasKey ? (
                <Note>OpenRouter key not set — background AI features stay off until a key is stored.</Note>
            ) : null}
            {error ? <Note tone="error">{error}</Note> : null}
        </div>
    );
}

const JIRA_TOKEN_URL = "https://id.atlassian.com/manage-profile/security/api-tokens";

const JIRA_BUTTON =
    "flex-none cursor-pointer rounded border border-edge-mid px-3 py-[5px] text-[12px] font-semibold text-secondary transition-colors hover:border-edge-strong hover:text-primary disabled:cursor-default disabled:opacity-60";

const JIRA_DOT: Record<"idle" | "ok" | "error", string> = {
    idle: "bg-ink-faint",
    ok: "bg-success",
    error: "bg-error",
};

// Site and email are settings; the token is write-only in the secret store, so the UI only ever learns
// whether one exists. The Connection row shows what wavesrv last saw and calls Jira only on Test again.
function JiraSection() {
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    const site = (useAtomValue(getSettingsKeyAtom("jira:site")) as string) ?? "";
    const email = (useAtomValue(getSettingsKeyAtom("jira:email")) as string) ?? "";

    const [hasToken, setHasToken] = useState(false);
    // bumps on every saved token: replacing one leaves hasToken true, and the line must still be read again
    const [tokenRev, setTokenRev] = useState(0);
    const [replacing, setReplacing] = useState(false);
    const [siteError, setSiteError] = useState<string | null>(null);
    const [tokenError, setTokenError] = useState<string | null>(null);
    const [conn, setConn] = useState<JiraConnection | null>(null);
    const [connError, setConnError] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);

    useEffect(() => {
        fireAndForget(async () => {
            try {
                const names = await RpcApi.GetSecretsNamesCommand(TabRpcClient);
                setHasToken((names ?? []).includes(JIRA_SECRET_NAME));
            } catch (_) {
                // best-effort probe; the row stays on its input when the names cannot be read
            }
        });
    }, []);

    const readConnection = async (test: boolean) => {
        try {
            setConn(await RpcApi.JiraConnectionCommand(TabRpcClient, { test }));
            setConnError(null);
        } catch (e) {
            setConnError(parseJiraError(e).message);
        }
    };

    // a changed site, email or token changes what is missing, so the line is read again (never a Jira call)
    useEffect(() => {
        fireAndForget(() => readConnection(false));
    }, [site, email, hasToken, tokenRev]);

    const testAgain = () =>
        fireAndForget(async () => {
            setTesting(true);
            try {
                await readConnection(true);
            } finally {
                setTesting(false);
            }
        });

    const commitSite = (v: string) => {
        const err = jiraSiteError(v);
        setSiteError(err);
        if (err == null) {
            writeConfig({ "jira:site": v.replace(/\/+$/, "") });
        }
    };

    const saveToken = async (token: string): Promise<boolean> => {
        setTokenError(null);
        try {
            await RpcApi.SetSecretsCommand(TabRpcClient, { [JIRA_SECRET_NAME]: token });
            setHasToken(true);
            setTokenRev((n) => n + 1);
            setReplacing(false);
            return true;
        } catch (e) {
            setTokenError(String(e));
            return false;
        }
    };

    const line =
        connError != null
            ? { tone: "error" as const, text: connError, checked: undefined }
            : conn != null
              ? jiraConnectionLine(conn, Date.now())
              : null;
    const fade = {
        initial: reduce ? (false as const) : { opacity: 0 },
        animate: { opacity: 1 },
        transition: { duration: MOTION.durMicro, ease: MOTION.easeFluid },
    };

    return (
        <div>
            <SettingRow id="jira.site">
                <div className="flex flex-col items-end gap-1.5">
                    <CommitText value={site} placeholder="https://[site].atlassian.net" onCommit={commitSite} />
                    {siteError != null ? (
                        <motion.span data-jira-site-error {...fade} className="text-[11.5px] text-error">
                            {siteError}
                        </motion.span>
                    ) : null}
                </div>
            </SettingRow>
            <SettingRow id="jira.email">
                <CommitText
                    value={email}
                    placeholder="you@example.com"
                    onCommit={(v) => writeConfig({ "jira:email": v })}
                />
            </SettingRow>
            <SettingRow id="jira.token">
                <div className="flex flex-col items-end gap-1.5">
                    {hasToken && !replacing ? (
                        <span data-jira-token-saved className="flex items-center gap-2">
                            <span className="flex items-center gap-1.5 text-[12px] text-secondary">
                                <Check size={12} className="text-success" />
                                Saved
                            </span>
                            <button type="button" onClick={() => setReplacing(true)} className={JIRA_BUTTON}>
                                Replace token
                            </button>
                        </span>
                    ) : (
                        <SecretInput placeholder="API token" onCommit={saveToken} />
                    )}
                    <button
                        type="button"
                        onClick={() => getApi().openExternal(JIRA_TOKEN_URL)}
                        className="cursor-pointer text-[11.5px] text-accent-soft transition-colors hover:text-accent"
                    >
                        Create a token at id.atlassian.com ↗
                    </button>
                    {tokenError != null ? <span className="text-[11.5px] text-error">{tokenError}</span> : null}
                </div>
            </SettingRow>
            <SettingRow id="jira.connection">
                <div className="flex flex-col items-end gap-1.5">
                    <div className="flex items-center gap-2.5">
                        {line != null ? (
                            <motion.span
                                key={`${line.tone}:${line.text}`}
                                data-jira-connection-line={line.tone}
                                {...fade}
                                className={cn(
                                    "flex max-w-[260px] items-center gap-1.5 text-[12px]",
                                    line.tone === "error" ? "text-error" : "text-secondary"
                                )}
                            >
                                <span className={cn("h-[7px] w-[7px] flex-none rounded-full", JIRA_DOT[line.tone])} />
                                {line.text}
                            </motion.span>
                        ) : null}
                        <button
                            type="button"
                            data-jira-test
                            disabled={testing}
                            onClick={testAgain}
                            className={cn(JIRA_BUTTON, "w-[92px]")}
                        >
                            {testing ? "Testing…" : "Test again"}
                        </button>
                    </div>
                    {line?.checked != null ? (
                        <span data-jira-checked className="text-[11.5px] text-muted">
                            {line.checked}
                        </span>
                    ) : null}
                </div>
            </SettingRow>
        </div>
    );
}

// App + backend version, so the pair is inspectable rather than only shouted about by the app-bar
// pill when they disagree.
function AboutSection() {
    const version = useAtomValue(versionInfoAtom);
    return (
        <div>
            <SettingRow id="about.app">
                <Mono>{version.app}</Mono>
            </SettingRow>
            <SettingRow id="about.server">
                <Mono warn={version.mismatch}>{version.server}</Mono>
            </SettingRow>
            <SettingRow id="about.buildtime">
                <Mono>{formatBuildTime(version.buildTime)}</Mono>
            </SettingRow>
            <SettingRow id="about.platform">
                <Mono>{version.platform}</Mono>
            </SettingRow>
            {version.mismatch ? (
                <Note>
                    The backend does not match the app — dist/bin is stale. Run `task build:backend` and restart.
                </Note>
            ) : null}
        </div>
    );
}
