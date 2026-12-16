// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A small radio menu anchored to an inline trigger: the avatar popup composer's harness and destination
// menus. Portaled, so no host's overflow-hidden clips it (the popup's panel did at 440x420); flip opens it
// below when there is no room above, and shift keeps it off the viewport edges.

import { PopoverReveal } from "@/app/element/popoverreveal";
import { cn } from "@/util/util";
import {
    autoUpdate,
    flip,
    FloatingPortal,
    offset,
    shift,
    useClick,
    useDismiss,
    useFloating,
    useInteractions,
    useListNavigation,
    useRole,
    type Placement,
} from "@floating-ui/react";
import { Check } from "lucide-react";
import { useRef, useState, type ButtonHTMLAttributes, type HTMLProps, type KeyboardEvent, type ReactNode } from "react";

export type AnchoredMenu = ReturnType<typeof useAnchoredMenu>;

// selectedIndex is the checked row: opened from the keyboard, focus lands on it
export function useAnchoredMenu(placement: Placement, selectedIndex: number | null) {
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState<number | null>(null);
    const listRef = useRef<Array<HTMLElement | null>>([]);
    const { refs, floatingStyles, context } = useFloating({
        open,
        onOpenChange: setOpen,
        placement,
        strategy: "fixed",
        middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
        whileElementsMounted: autoUpdate,
    });
    const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
        useClick(context),
        useDismiss(context),
        useRole(context, { role: "menu" }),
        useListNavigation(context, { listRef, activeIndex, selectedIndex, onNavigate: setActiveIndex, loop: true }),
    ]);

    // a row unmounts with the menu and focus would fall to the body, out of a host dialog that owns the keys
    const pick = () => {
        setOpen(false);
        (refs.domReference.current as HTMLElement | null)?.focus();
    };
    // React bubbles keydown out of the portal and from the trigger to the host, and the avatar popup closes
    // on Escape from any target: while open, Escape is the menu's alone
    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || !open) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        pick();
    };

    return {
        open,
        placement: context.placement,
        pick,
        setTrigger: refs.setReference,
        getTriggerProps: () => getReferenceProps({ onKeyDown }),
        setFloating: refs.setFloating,
        floatingStyles,
        getFloatingProps: () => getFloatingProps({ onKeyDown }),
        getItemProps: (index: number, props: HTMLProps<HTMLButtonElement>) =>
            getItemProps({
                ...props,
                ref: (node: HTMLElement | null) => {
                    listRef.current[index] = node;
                },
            }),
    };
}

// the panel scales from the corner nearest its trigger, wherever flip put it
export function revealOrigin(placement: Placement): string {
    const [side, align] = placement.split("-");
    const vertical = side === "bottom" ? "top" : "bottom";
    return `${vertical} ${align === "end" ? "right" : "left"}`;
}

interface AnchoredMenuPanelProps {
    menu: AnchoredMenu;
    label: string;
    className?: string;
    children: ReactNode;
}

export function AnchoredMenuPanel({ menu, label, className, children }: AnchoredMenuPanelProps) {
    return (
        <FloatingPortal>
            {/* above the avatar popup's z-[65] and ModalShell's z-[70] */}
            <div
                ref={menu.setFloating}
                style={menu.floatingStyles}
                {...menu.getFloatingProps()}
                // the positioner stays mounted for the exit animation; closed, it is no menu
                role={menu.open ? "menu" : undefined}
                aria-labelledby={undefined}
                aria-label={menu.open ? label : undefined}
                className="z-[80] focus:outline-none"
            >
                <PopoverReveal
                    open={menu.open}
                    origin={revealOrigin(menu.placement)}
                    className={cn(
                        "rounded-[11px] border border-border bg-surface p-[5px] shadow-popover-md",
                        className
                    )}
                >
                    <div className="px-[9px] pb-1.5 pt-1 font-mono text-[10.5px] font-bold uppercase tracking-[.1em] text-muted">
                        {label}
                    </div>
                    {children}
                </PopoverReveal>
            </div>
        </FloatingPortal>
    );
}

interface MenuRadioRowProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> {
    menu: AnchoredMenu;
    index: number;
    checked: boolean;
    onPick: () => void;
    checkClassName?: string;
}

export function MenuRadioRow({
    menu,
    index,
    checked,
    onPick,
    disabled,
    className,
    checkClassName,
    children,
    ...rest
}: MenuRadioRowProps) {
    return (
        <button
            type="button"
            {...menu.getItemProps(index, {
                ...(rest as HTMLProps<HTMLButtonElement>),
                role: "menuitemradio",
                "aria-checked": checked,
                disabled,
                onClick: () => {
                    onPick();
                    menu.pick();
                },
                className: cn(
                    "flex w-full rounded-[8px] px-[9px] text-left focus:outline-none",
                    checked ? "bg-surface-raised" : "bg-transparent",
                    disabled
                        ? "cursor-default opacity-70"
                        : "cursor-pointer hover:bg-surface-hover focus:bg-surface-hover",
                    className
                ),
            })}
        >
            {children}
            {checked ? (
                <Check aria-hidden="true" size={12} className={cn("flex-none text-accent", checkClassName)} />
            ) : null}
        </button>
    );
}
