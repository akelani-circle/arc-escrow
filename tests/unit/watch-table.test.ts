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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POLL_INTERVAL_MS, watchTable, type Change } from "@/lib/watch-table";

type Item = { id: string; status: string; note?: string };
type Result = { data: Item[] | null; error: { message: string } | null };

/** A Supabase client whose loads, session and Realtime events the test controls. */
function fakeSupabase() {
  const loads: ((result: Result) => void)[] = [];
  let user = "alice";
  let onStatus: (status: string) => void = () => {};
  let onEvent: (payload: unknown) => void = () => {};
  let authorize = () => {};
  const channel = {
    on: vi.fn((_type: string, _filter: unknown, cb: typeof onEvent) => {
      onEvent = cb;
      return channel;
    }),
    subscribe: vi.fn((cb: typeof onStatus) => {
      onStatus = cb;
      return channel;
    }),
  };
  const query = {
    select: () => query,
    eq: vi.fn(() => query),
    order: () => new Promise<Result>((resolve) => loads.push(resolve)),
  };
  const removeChannel = vi.fn();
  const client = {
    auth: { getSession: async () => ({ data: { session: user ? { user: { id: user } } : null } }) },
    realtime: { setAuth: () => new Promise<void>((resolve) => (authorize = resolve)) },
    from: () => query,
    channel: vi.fn(() => channel),
    removeChannel,
  };
  const settle = () => vi.advanceTimersByTimeAsync(0);

  return {
    client: client as unknown as SupabaseClient,
    channelNames: () => client.channel.mock.calls.map(([name]: unknown[]) => name),
    channel,
    query,
    removeChannel,
    loadCount: () => loads.length,
    signInAs: (id: string) => (user = id),
    async authorize() {
      authorize();
      await settle();
    },
    async finishLoad(rows: Item[] | null, error: Result["error"] = null) {
      await settle();
      loads.at(-1)!({ data: rows, error });
      await settle();
    },
    async status(status: string) {
      onStatus(status);
      await settle();
    },
    event: (eventType: string, row: Partial<Item>) =>
      onEvent({ eventType, new: eventType === "DELETE" ? {} : row, old: { id: row.id } }),
  };
}

let db: ReturnType<typeof fakeSupabase>;
let onChanges: ReturnType<typeof vi.fn<(changes: Change<Item>[]) => void>>;
let stop: () => void;

const a = { id: "a", status: "PENDING" };
const aDone = { id: "a", status: "COMPLETE" };
const b = { id: "b", status: "PENDING" };
const nextPoll = () => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
const watch = () => watchTable<Item>(db.client, { table: "items", compare: ["status"] }, onChanges);

beforeEach(async () => {
  vi.useFakeTimers();
  db = fakeSupabase();
  onChanges = vi.fn();
  stop = watch();
  await db.authorize();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("watchTable while Realtime is not connected", () => {
  it("polls and reports only what changed, once", async () => {
    await db.finishLoad([a, b]);
    expect(onChanges).not.toHaveBeenCalled();

    await nextPoll();
    await db.finishLoad([{ id: "c", status: "PENDING" }, aDone]);
    expect(onChanges.mock.calls).toEqual([
      [
        [
          { type: "INSERT", row: { id: "c", status: "PENDING" } },
          { type: "UPDATE", row: aDone },
          { type: "DELETE", row: { id: "b" } },
        ],
      ],
    ]);

    await nextPoll();
    await db.finishLoad([{ id: "c", status: "PENDING" }, aDone]);
    expect(onChanges).toHaveBeenCalledTimes(1);
  });

  it("ignores columns that are not compared", async () => {
    await db.finishLoad([a]);
    await nextPoll();
    await db.finishLoad([{ ...a, note: "edited" }]);
    expect(onChanges).not.toHaveBeenCalled();
  });

  it("never overlaps loads when one is slow", async () => {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 5);
    expect(db.loadCount()).toBe(1);
  });

  it("keeps the known rows after a failed load, and retries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.finishLoad([a]);
    await nextPoll();
    await db.finishLoad(null, { message: "offline" });
    expect(onChanges).not.toHaveBeenCalled();
    await nextPoll();
    await db.finishLoad([aDone]);
    expect(onChanges).toHaveBeenCalledExactlyOnceWith([{ type: "UPDATE", row: aDone }]);
  });

  it.each(["", "bob"])("does not read as another user (%j)", async (someoneElse) => {
    await db.finishLoad([a]);
    db.signInAs(someoneElse);
    await nextPoll();
    expect(db.loadCount()).toBe(1);

    db.signInAs("alice");
    await nextPoll();
    await db.finishLoad([a]);
    expect(onChanges).not.toHaveBeenCalled();
  });
});

describe("watchTable with Realtime", () => {
  it("joins only once the session and the first rows are known", async () => {
    expect(db.channel.subscribe).not.toHaveBeenCalled();
    await db.finishLoad([a]);
    expect(db.channel.subscribe).toHaveBeenCalledTimes(1);

    db = fakeSupabase();
    const stopThis = watch();
    await db.finishLoad([a]);
    expect(db.channel.subscribe).not.toHaveBeenCalled();
    await db.authorize();
    expect(db.channel.subscribe).toHaveBeenCalledTimes(1);
    stopThis();
  });

  it("loads once more on connecting, then never polls", async () => {
    await db.finishLoad([a]);
    await db.status("SUBSCRIBED");
    await db.finishLoad([aDone]);
    expect(onChanges).toHaveBeenCalledExactlyOnceWith([{ type: "UPDATE", row: aDone }]);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);
    expect(db.loadCount()).toBe(2);
  });

  it("passes events on, and does not report them again after reconnecting", async () => {
    await db.finishLoad([a]);
    await db.status("SUBSCRIBED");
    await db.finishLoad([a]);
    db.event("UPDATE", aDone);
    db.event("INSERT", b);
    db.event("DELETE", b);
    expect(onChanges.mock.calls).toEqual([
      [[{ type: "UPDATE", row: aDone }]],
      [[{ type: "INSERT", row: b }]],
      [[{ type: "DELETE", row: { id: "b" } }]],
    ]);

    await db.status("CHANNEL_ERROR");
    await db.finishLoad([aDone]);
    expect(onChanges).toHaveBeenCalledTimes(3);
  });

  it("ignores an insert of a row it already knows", async () => {
    await db.finishLoad([aDone]);
    await db.status("SUBSCRIBED");
    db.event("INSERT", a);
    await db.finishLoad([aDone]);
    expect(onChanges).not.toHaveBeenCalled();
  });

  it("does not report an event again, or undo it, when a load was already running", async () => {
    await db.finishLoad([a]);
    await db.status("SUBSCRIBED");
    db.event("UPDATE", aDone);
    await db.finishLoad([a]); // Read before that change.
    await db.status("CLOSED");
    await db.finishLoad([aDone]);
    expect(onChanges).toHaveBeenCalledExactlyOnceWith([{ type: "UPDATE", row: aDone }]);
  });

  it.each(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"])(
    "polls after %s, and stops on reconnecting",
    async (lost) => {
      await db.finishLoad([a]);
      await db.status("SUBSCRIBED");
      await db.finishLoad([a]);

      await db.status(lost);
      await db.finishLoad([a]);
      await nextPoll();
      expect(db.loadCount()).toBe(4);
      await db.finishLoad([a]);

      await db.status("SUBSCRIBED");
      await db.finishLoad([a]);
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);
      expect(db.loadCount()).toBe(5);
    }
  );
});

describe("watchTable", () => {
  it("applies the filter to both, on a channel of its own", async () => {
    const stopOther = watchTable<Item>(
      db.client,
      { table: "items", filter: { column: "owner", value: "1" }, compare: ["status"] },
      onChanges
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(db.channel.on).toHaveBeenLastCalledWith(
      "postgres_changes",
      { event: "*", schema: "public", table: "items", filter: "owner=eq.1" },
      expect.any(Function)
    );
    expect(db.query.eq).toHaveBeenCalledWith("owner", "1");
    expect(new Set(db.channelNames()).size).toBe(2);
    stopOther();
  });

  it("does nothing more once stopped", async () => {
    stop();
    await db.finishLoad([a]);
    await db.status("CLOSED");
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(onChanges).not.toHaveBeenCalled();
    expect(db.loadCount()).toBe(1);
    expect(db.removeChannel).toHaveBeenCalledWith(db.channel);
  });
});
