/**
 * Copyright 2026 Circle Internet Group, Inc.  All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const POLL_INTERVAL_MS = 3_000;

type Row = { id: string };
export type Change<T> =
  | { type: "INSERT" | "UPDATE"; row: T }
  | { type: "DELETE"; row: Row };

interface Options<T> {
  table: string;
  /** Only watch the rows where `column` is `value`. */
  filter?: { column: string; value: string };
  /** The columns whose changes matter when polling. */
  compare: (keyof T)[];
}

// Watchers must not share a channel: a channel can only be subscribed to once.
let channelCount = 0;

function applyChange<T extends Row>(rows: Map<string, T>, { type, row }: Change<T>) {
  if (type === "DELETE") rows.delete(row.id);
  // Realtime leaves out large columns that did not change.
  else rows.set(row.id, { ...rows.get(row.id), ...row });
}

function findChanges<T extends Row>(
  before: Map<string, T>,
  after: Map<string, T>,
  compare: (keyof T)[]
): Change<T>[] {
  const changes: Change<T>[] = [];
  for (const row of after.values()) {
    const old = before.get(row.id);
    if (!old) changes.push({ type: "INSERT", row });
    else if (compare.some((column) => old[column] !== row[column])) {
      changes.push({ type: "UPDATE", row });
    }
  }
  for (const { id } of before.values()) {
    if (!after.has(id)) changes.push({ type: "DELETE", row: { id } });
  }
  return changes;
}

/**
 * Reports changes to the rows of `table` that the signed-in user can see.
 *
 * Realtime delivers them. While it is not connected (some hosts block websockets),
 * the table is polled and compared with the last known rows instead. Each time
 * Realtime connects, the rows load once more to pick up anything missed.
 *
 * A row can change more than once between two polls. Only its latest state is
 * reported then, so an INSERT may carry a row that has already moved on.
 *
 * Returns a function that stops watching.
 */
export function watchTable<T extends Row>(
  supabase: SupabaseClient,
  { table, filter, compare }: Options<T>,
  onChanges: (changes: Change<T>[]) => void
): () => void {
  let userId: string | undefined;
  let rows: Map<string, T> | undefined;
  let live = false;
  let stopped = false;
  let loading = false;
  let loadAgain = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Changes received during a load, which its result may not include yet.
  let changesDuringLoad: Change<T>[] = [];

  /** The current rows, or null if they could not be read. */
  async function fetchRows(): Promise<Map<string, T> | null> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    userId ??= session?.user.id;
    // Signed out, or someone else signed in from another tab: they see other rows,
    // which would look like changes.
    if (!userId || session?.user.id !== userId) return null;

    let query = supabase.from(table).select("*");
    if (filter) query = query.eq(filter.column, filter.value);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) {
      console.error(`Failed to fetch ${table}:`, error.message);
      return null;
    }
    return new Map((data as T[]).map((row) => [row.id, row]));
  }

  async function load() {
    if (loading) {
      loadAgain = true;
      return;
    }
    clearTimeout(timer);
    loading = true;

    let failed: boolean;
    do {
      loadAgain = false;
      changesDuringLoad = [];

      const latest = await fetchRows();
      if (stopped) return;

      failed = latest === null;
      if (latest) {
        for (const change of changesDuringLoad) applyChange(latest, change);
        const changes = rows ? findChanges(rows, latest, compare) : [];
        rows = latest;
        if (changes.length > 0) onChanges(changes);
      }
    } while (loadAgain);

    loading = false;
    if (!live || failed) timer = setTimeout(load, POLL_INTERVAL_MS);
  }

  const channel = supabase
    .channel(`${table}-changes-${channelCount++}`, {
      // Report SUBSCRIBED only once changes are really being delivered.
      config: { postgres_changes_options: { wait: true } },
    })
    .on<T>(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table,
        ...(filter && { filter: `${filter.column}=eq.${filter.value}` }),
      },
      (payload) => {
        const change: Change<T> =
          payload.eventType === "DELETE"
            ? { type: "DELETE", row: payload.old as Row }
            : { type: payload.eventType, row: payload.new };
        // Realtime can deliver a row created just before it connected, already loaded.
        if (change.type === "INSERT" && rows?.has(change.row.id)) return;
        if (loading) changesDuringLoad.push(change);
        if (rows) applyChange(rows, change);
        onChanges([change]);
      }
    );

  // A channel that joins before the session is known joins as a signed-out visitor.
  // Row level security then hides every change from it, though it looks connected.
  // The rows come first, so that a change can be told from what was already there.
  void Promise.all([supabase.realtime.setAuth(), load()]).then(() => {
    if (stopped) return;
    channel.subscribe((status) => {
      if (stopped) return;
      const wasLive = live;
      live = status === "SUBSCRIBED";
      if (live || wasLive) void load();
    });
  });

  return () => {
    stopped = true;
    clearTimeout(timer);
    void supabase.removeChannel(channel);
  };
}
