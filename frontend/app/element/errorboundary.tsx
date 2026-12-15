// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlert } from "lucide-react";
import React from "react";

export class NullErrorBoundary extends React.Component<
    { children: React.ReactNode; debugName?: string },
    { hasError: boolean }
> {
    constructor(props: { children: React.ReactNode; debugName?: string }) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo) {
        console.error(`${this.props.debugName ?? "NullErrorBoundary"} error boundary caught error`, error, info);
    }

    render() {
        if (this.state.hasError) {
            return null;
        }
        return this.props.children;
    }
}

interface MessageErrorBoundaryProps {
    children: React.ReactNode;
    title: string;
    hint: string;
    // a new value draws the children again after an error
    resetKey: unknown;
}

interface MessageErrorBoundaryState {
    error: { message: string } | null;
    resetKey: unknown;
}

// what it wraps shows why it failed in its own place, and everything around it keeps working
export class MessageErrorBoundary extends React.Component<MessageErrorBoundaryProps, MessageErrorBoundaryState> {
    constructor(props: MessageErrorBoundaryProps) {
        super(props);
        this.state = { error: null, resetKey: props.resetKey };
    }

    static getDerivedStateFromError(error: unknown): Partial<MessageErrorBoundaryState> {
        return { error: { message: error instanceof Error ? error.message : String(error) } };
    }

    static getDerivedStateFromProps(
        props: MessageErrorBoundaryProps,
        state: MessageErrorBoundaryState
    ): MessageErrorBoundaryState | null {
        return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
    }

    componentDidCatch(error: unknown, info: React.ErrorInfo) {
        console.error(`${this.props.title}:`, error, info);
    }

    // draws the children again after an error; children that drew are left as they are
    retry() {
        if (this.state.error != null) {
            this.setState({ error: null });
        }
    }

    render() {
        if (this.state.error == null) {
            return this.props.children;
        }
        return (
            <div
                role="alert"
                data-error-boundary
                className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[10px] px-[40px] pb-[40px] text-center"
            >
                <CircleAlert size={20} strokeWidth={1.8} className="flex-none text-error" aria-hidden />
                <div className="text-[13px] font-semibold text-primary">{this.props.title}</div>
                <div className="line-clamp-6 max-w-[460px] font-mono text-[11.5px] leading-[1.5] [overflow-wrap:anywhere] text-ink-mid">
                    {this.state.error.message}
                </div>
                <div className="max-w-[420px] text-[12px] leading-[1.5] text-muted">{this.props.hint}</div>
            </div>
        );
    }
}
