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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryBuilder, queueTables } from "../helpers/supabase-mock";

const user = vi.hoisted(() => ({
  from: vi.fn(),
  auth: { exchangeCodeForSession: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn() },
}));
const admin = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase/server-client", () => ({ createSupabaseServerClient: async () => user }));
vi.mock("@/lib/supabase/admin-client", () => ({ createSupabaseAdminClient: () => admin }));
vi.mock("@/lib/utils/create-user-wallet", () => ({ createUserWallet: vi.fn() }));

import { GET, HEAD } from "@/app/auth/callback/route";

const call = (query: string) => GET(new Request(`https://app.example.com/auth/callback?${query}`));
const location = (res: Response) => res.headers.get("location");

beforeEach(() => {
  user.from.mockReset();
  admin.from.mockReset();
  user.auth.exchangeCodeForSession.mockReset();
  user.auth.verifyOtp.mockReset().mockResolvedValue({
    data: { user: { id: "auth-1", email: "a@example.com" } },
    error: null,
  });
  user.auth.exchangeCodeForSession.mockResolvedValue({
    data: { user: { id: "auth-1", email: "a@example.com" } },
    error: null,
  });
  queueTables(admin, { profiles: [queryBuilder({ data: { id: "p-1" } })] });
  queueTables(user, { wallets: [queryBuilder({ data: { id: "w-1" } })] });
});

describe("GET /auth/callback", () => {
  it("sends the user to the requested path on this site", async () => {
    expect(location(await call("code=abc&next=/dashboard/reset-password"))).toBe(
      "/dashboard/reset-password"
    );
  });

  it("keeps the query and the hash", async () => {
    expect(location(await call(`code=abc&next=${encodeURIComponent("/dashboard?tab=1#top")}`))).toBe(
      "/dashboard?tab=1#top"
    );
  });

  it.each([
    ["a protocol-relative URL", "//evil.example"],
    ["an absolute URL", "https://evil.example"],
    ["a backslash trick", "/\\evil.example"],
    ["a tab trick", "/\t/evil.example"],
    ["a newline trick", "/\n/evil.example"],
    ["a dot trick", "/.//evil.example"],
    ["a path not starting with a slash", "evil.example"],
    ["nothing", ""],
  ])("does not redirect off-site for %s", async (_name, next) => {
    const res = await call(`code=abc&next=${encodeURIComponent(next)}`);
    // Relative, so it stays on the public host when a proxy rewrites the Host header.
    expect(location(res)).toBe("/");
  });

  it("syncs the profile email with the secret key, since users cannot write it", async () => {
    const profile = queryBuilder({ data: { id: "p-1" } });
    queueTables(admin, { profiles: [profile] });
    await call("code=abc");
    expect(profile.update).toHaveBeenCalledWith({ email: "a@example.com" });
    expect(user.from).not.toHaveBeenCalledWith("profiles");
  });

  it("goes to the error page when the code is invalid", async () => {
    user.auth.exchangeCodeForSession.mockResolvedValue({ data: {}, error: { message: "bad" } });
    expect(location(await call("code=bad"))).toBe("/auth/auth-error");
    expect(location(await call(""))).toBe("/auth/auth-error");
  });
});

describe("GET /auth/callback from the password reset email", () => {
  it("verifies the token and opens the reset page", async () => {
    const res = await call("next=/dashboard/reset-password&token_hash=pkce_abc");
    expect(user.auth.verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "pkce_abc" });
    expect(user.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(location(res)).toBe("/dashboard/reset-password");
  });

  it("does not redirect off-site", async () => {
    expect(location(await call("next=%2F%2Fevil.example&token_hash=pkce_abc"))).toBe("/");
  });

  it("says so when the link is expired, used or tampered with", async () => {
    user.auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "expired" } });
    const res = await call("next=/dashboard/reset-password&token_hash=bad");
    expect(location(res)).toBe("/forgot-password");
    expect(decodeURIComponent(res.headers.get("set-cookie")!)).toContain("invalid or has expired");
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("does not use up the link when a scanner only checks it", () => {
    expect(HEAD().status).toBe(200);
    expect(user.auth.verifyOtp).not.toHaveBeenCalled();
  });
});
