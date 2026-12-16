// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { switchSurface } from "@/app/view/jarvis/returnsurface";
import { cn } from "@/util/util";
import useResizeObserver from "@react-hook/resize-observer";
import { useAtomValue } from "jotai";
import {
    Bot,
    FileCode2,
    FileCog,
    Gauge,
    GitCompare,
    LayoutDashboard,
    Settings,
    Shapes,
    SquareStack,
    Waypoints,
} from "lucide-react";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import type { AgentsViewModel, SurfaceKey } from "./agents";
import { navBadgesAtomFor } from "./cockpitsessionstore";
import { navRailCollapsed } from "./navrailwidth";

const iconProps = { size: 20, strokeWidth: 1.8 } as const;

// Cockpit navigation icons. Runtime logos stay as image assets; app controls use Lucide components.
export const ICON: Record<SurfaceKey, ReactNode> = {
    cockpit: <LayoutDashboard {...iconProps} />,
    jarvis: <Waypoints {...iconProps} />,
    agent: <Bot {...iconProps} />,
    sessions: <SquareStack {...iconProps} />,
    files: <GitCompare {...iconProps} />,
    usage: <Gauge {...iconProps} />,
    code: <FileCode2 {...iconProps} />,
    setup: <FileCog {...iconProps} />,
    settings: <Settings {...iconProps} />,
    boards: <Shapes {...iconProps} />,
};

export const ITEMS: { key: SurfaceKey; label: string }[] = [
    { key: "cockpit", label: "Cockpit" },
    { key: "jarvis", label: "Hub" },
    { key: "agent", label: "Agent" },
    { key: "code", label: "Code" },
    { key: "files", label: "Diff" },
    { key: "sessions", label: "Sessions" },
    { key: "boards", label: "Boards" },
    { key: "usage", label: "Usage" },
];

export function NavRail({ model }: { model: AgentsViewModel }) {
    const active = useAtomValue(model.surfaceAtom);
    // each badge sits on the surface that shows what it counts, and the two add up to the needs-you list
    const { cockpit, hub } = useAtomValue(navBadgesAtomFor(model));
    const badges: Partial<Record<SurfaceKey, number>> = { cockpit, jarvis: hub };
    const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
    useEffect(() => {
        const onResize = () => setWindowWidth(window.innerWidth);
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);
    // the rail stretches to the space between the app bar and the hints footer, so its own height is the room it has
    const [nav, setNav] = useState<HTMLElement | null>(null);
    const [railHeight, setRailHeight] = useState(0);
    useLayoutEffect(() => {
        if (nav) setRailHeight(nav.offsetHeight);
    }, [nav]);
    useResizeObserver(nav, () => setRailHeight(nav?.offsetHeight ?? 0));
    const narrow = navRailCollapsed(windowWidth, railHeight);
    const renderItem = (key: SurfaceKey, label: string, badge = 0) => {
        const isActive = active === key;
        return (
            <button
                key={key}
                type="button"
                onClick={() => switchSurface(model.surfaceAtom, key)}
                // the label carries the item's name, so a 56px rail needs the accessible name here
                aria-label={label}
                title={label}
                className={cn(
                    "relative mx-2 flex cursor-pointer flex-col items-center gap-[5px] rounded-[10px] border-0 bg-transparent py-[11px] text-muted hover:text-muted-foreground",
                    isActive && "text-accent-soft"
                )}
            >
                {isActive ? (
                    <>
                        <span className="absolute inset-0 rounded-[10px] bg-accent/10" />
                        <span className="absolute left-[-8px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-[3px] bg-accent" />
                    </>
                ) : null}
                <span className="relative z-[1]">
                    {ICON[key]}
                    {badge > 0 ? (
                        <span className="absolute -right-2 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-asking px-1 font-mono text-[10.5px] leading-none font-bold text-background">
                            {badge}
                        </span>
                    ) : null}
                </span>
                {narrow ? null : <span className="relative z-[1] text-[10.5px] font-semibold">{label}</span>}
            </button>
        );
    };
    return (
        <nav
            ref={setNav}
            className={cn(
                "flex shrink-0 flex-col gap-[3px] border-r border-border bg-surface py-2.5",
                narrow ? "w-[56px]" : "w-[78px]"
            )}
        >
            {ITEMS.map(({ key, label }) => renderItem(key, label, badges[key] ?? 0))}
            <div className="flex-1" />
            {renderItem("setup", "Setup")}
            {renderItem("settings", "Settings")}
        </nav>
    );
}
