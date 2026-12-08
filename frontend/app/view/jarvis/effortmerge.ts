// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// An initiative's final Merge, one call for every place that offers it (the Hub band, Waiting on you's card, the
// report footer), with the notice each shows after it.

import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { LAND_STATE_LANDED, LAND_TIMEOUT_MS } from "./petactrun";

// the Merge re-runs Check and Verify on the merged result, as a run's land does
export const mergeEffort = (effortoid: string): Promise<RunLand> =>
    RpcApi.EffortMergeCommand(TabRpcClient, { effortoid }, { timeout: LAND_TIMEOUT_MS });

// a merge that holds is not a failed call: it says why
export const mergeNotice = (result: RunLand | null | undefined, title: string): string =>
    result?.state === LAND_STATE_LANDED
        ? `Merged · ${title}`
        : ["Merge held", result?.reason].filter(Boolean).join(" · ");
